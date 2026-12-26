import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  LEASE_MINUTES,
  TransitionError,
  resolveTransition,
  type TaskAction,
  type TaskStatus,
} from '@ab/shared';
import { DB } from '../db/db.module';
import type { Db, Queryable } from '../db/db';
import { EventBus, type BoardEvent } from '../events/event-bus';
import {
  SYSTEM,
  type Actor,
  type BlockInfo,
  type CompletionReport,
  type NewTask,
  type TaskEventRow,
  type TaskRow,
  taskCode,
} from './task.types';

export interface ActOptions {
  message?: string;
  /** 乐观锁：传了就要求任务当前版本一致，不一致报 conflict。 */
  expectedVersion?: number;
  /** complete 用 */
  report?: CompletionReport;
  /** block 用 */
  block?: BlockInfo;
  /** approve / publish / resume / reopen 时可改指派；undefined = 不改，null = 取消指派 */
  assigneeAgentId?: string | null;
}

export type CreateMode = 'draft' | 'submit' | 'publish';

/** 条件更新没改到：读完到写之间被别人改了。 */
const raced = () => new TransitionError('任务刚被别人改过，请刷新后再试', 'conflict');

export interface TaskEdit {
  title?: string;
  descriptionMd?: string;
  acceptanceMd?: string;
  priority?: 'P0' | 'P1' | 'P2';
  labels?: string[];
  assigneeAgentId?: string | null;
}

const EDIT_COLUMNS: Record<keyof TaskEdit, [string, string]> = {
  title: ['title', '标题'],
  descriptionMd: ['description_md', '说明'],
  acceptanceMd: ['acceptance_md', '验收标准'],
  priority: ['priority', '优先级'],
  labels: ['labels', '标签'],
  assigneeAgentId: ['assignee_agent_id', '指派'],
};

/**
 * 任务的唯一写入口。每个状态变化：查表校验 → 带版本号的条件更新（版本号 +1）→ 写事件，完成后把变化推给网页。
 * 并发安全不靠事务：线上 CloudBase 驱动做不到交互式事务，所以改任务的那一条 UPDATE 都带上
 * “状态 / 领取者 / 版本号没变”的条件，没改到就说明被别人抢先了，报 conflict。
 */
@Injectable()
export class TaskStore {
  private readonly pending = new WeakMap<Queryable, Omit<BoardEvent, 'at'>[]>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Optional() private readonly bus?: EventBus,
  ) {}

  /** 事务：提交成功后才推送这次的变化，回滚了就不推。 */
  private async run<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    let list: Omit<BoardEvent, 'at'>[] = [];
    const out = await this.db.tx(async (q) => {
      list = [];
      this.pending.set(q, list);
      return fn(q);
    });
    for (const e of list) this.bus?.emit(e);
    return out;
  }

  // ---------- 读 ----------

  async get(id: string): Promise<TaskRow | null> {
    const [t] = await this.db.query<TaskRow>('SELECT * FROM ab_tasks WHERE id = $1', [id]);
    return t ?? null;
  }

  /** 按 id 或编号（T-0042、t-42、42）找任务。 */
  async find(ref: string): Promise<TaskRow | null> {
    const s = ref.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))
      return this.get(s);
    const m = /^(?:t-?)?(\d{1,12})$/i.exec(s);
    if (!m) return null;
    const [t] = await this.db.query<TaskRow>('SELECT * FROM ab_tasks WHERE seq = $1', [m[1]]);
    return t ?? null;
  }

  events(taskId: string): Promise<TaskEventRow[]> {
    return this.db.query<TaskEventRow>(
      'SELECT * FROM ab_task_events WHERE task_id = $1 ORDER BY id',
      [taskId],
    );
  }

  // ---------- 新建 ----------

  /** 你建任务：存草稿、提交审核或直接发布。 */
  createByHuman(input: NewTask, mode: CreateMode = 'draft'): Promise<TaskRow> {
    const status: TaskStatus = mode === 'draft' ? 'draft' : mode === 'submit' ? 'review' : 'ready';
    const msg = { draft: '建了草稿', submit: '建了任务并提交审核', publish: '直接发布' }[mode];
    return this.run(async (q) => {
      await this.assertProjectExists(q, input.projectId);
      const t = await this.insertTask(q, input, status, 'human', null);
      await this.event(q, t.id, { type: 'human' }, 'created', null, status, msg);
      return t;
    });
  }

  /** agent 提议任务：一律进待审核。 */
  proposeByAgent(agentId: string, input: NewTask): Promise<TaskRow> {
    return this.run(async (q) => {
      const agent = await this.activeAgent(q, agentId);
      if (!agent.project_ids.includes(input.projectId)) {
        throw new TransitionError('这个 agent 没有该项目的权限', 'not_allowed');
      }
      await this.assertProjectExists(q, input.projectId);
      const t = await this.insertTask(
        q,
        { ...input, assigneeAgentId: null },
        'review',
        'agent',
        agentId,
      );
      await this.event(
        q,
        t.id,
        { type: 'agent', agentId },
        'proposed',
        null,
        'review',
        '提议新任务',
      );
      return t;
    });
  }

  // ---------- agent：领取、进度 ----------

  /** 原子领取：只有状态是可领取、项目在进行中、没指派或指派给自己、有项目权限时才成功。 */
  claim(taskId: string, agentId: string): Promise<TaskRow> {
    return this.run(async (q) => {
      await this.activeAgent(q, agentId);
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks t
            SET status = 'in_progress', claimed_by_agent_id = $2, claimed_at = now(),
                lease_expires_at = now() + make_interval(mins => $3::int),
                progress_pct = 0, last_progress_msg = NULL, block = NULL,
                version = t.version + 1, updated_at = now()
           FROM ab_projects p, ab_agents a
          WHERE t.id = $1 AND t.status = 'ready'
            AND p.id = t.project_id AND p.status = 'active'
            AND a.id = $2 AND t.project_id = ANY (a.project_ids)
            AND (t.assignee_agent_id IS NULL OR t.assignee_agent_id = $2)
        RETURNING t.*`,
        [taskId, agentId, LEASE_MINUTES],
      );
      if (!t) throw await this.whyNotClaimable(q, taskId, agentId);
      await this.touchAgent(q, agentId);
      await this.event(
        q,
        taskId,
        { type: 'agent', agentId },
        'claim',
        'ready',
        'in_progress',
        '领取任务',
      );
      return t;
    });
  }

  /** 报进度，同时续约。只有领取者能报。 */
  progress(taskId: string, agentId: string, message: string, pct?: number): Promise<TaskRow> {
    if (!message?.trim()) throw new TransitionError('进度说明不能为空', 'invalid');
    if (pct !== undefined && (!Number.isInteger(pct) || pct < 0 || pct > 100)) {
      throw new TransitionError('百分比要是 0–100 的整数', 'invalid');
    }
    return this.run(async (q) => {
      await this.activeAgent(q, agentId);
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks
            SET last_progress_msg = $3, progress_pct = COALESCE($4, progress_pct),
                lease_expires_at = now() + make_interval(mins => $5::int), updated_at = now()
          WHERE id = $1 AND status = 'in_progress' AND claimed_by_agent_id = $2
        RETURNING *`,
        [taskId, agentId, message.trim(), pct ?? null, LEASE_MINUTES],
      );
      if (!t) throw await this.ownershipError(q, taskId);
      await this.touchAgent(q, agentId);
      await this.event(
        q,
        taskId,
        { type: 'agent', agentId },
        'progress',
        null,
        null,
        message.trim(),
        {
          pct: pct ?? null,
        },
      );
      return t;
    });
  }

  // ---------- 其余状态变化 ----------

  /** 你（human）和 agent 的其他动作：审核、退回、完成、受阻、放弃、收回、恢复、重开、取消…… */
  act(taskId: string, actor: Actor, action: TaskAction, opts: ActOptions = {}): Promise<TaskRow> {
    if (action === 'claim') return this.claim(taskId, actor.agentId!);
    return this.run(async (q) => {
      const cur = await this.getIn(q, taskId);
      if (!cur) throw new TransitionError('任务不存在', 'not_found');
      if (opts.expectedVersion !== undefined && opts.expectedVersion !== cur.version) {
        throw new TransitionError('任务已被别人改过，请刷新后再试', 'conflict');
      }
      const to = resolveTransition(actor.type, action, cur.status);
      if (actor.type === 'agent') {
        await this.activeAgent(q, actor.agentId!);
        if (cur.claimed_by_agent_id !== actor.agentId) {
          throw new TransitionError('只有领取这个任务的 agent 能改它', 'not_owner');
        }
      }
      const set = this.patchFor(action, cur, opts);
      const cols = Object.keys(set);
      const assigns = cols.map((c, i) => `${c} = $${i + 3}`).join(', ');
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks SET status = $2${assigns ? ', ' + assigns : ''},
                version = version + 1, updated_at = now()
          WHERE id = $1 AND version = ${Number(cur.version)} RETURNING *`,
        [taskId, to, ...cols.map((c) => set[c])],
      );
      if (!t) throw raced();
      if (actor.type === 'agent') await this.touchAgent(q, actor.agentId!);
      await this.event(
        q,
        taskId,
        actor,
        action,
        cur.status,
        to,
        opts.message ?? defaultMessage(action),
        {
          ...(opts.report ? { report: opts.report } : {}),
          ...(opts.block ? { block: opts.block } : {}),
          ...(action === 'reopen' && cur.report ? { previousReport: cur.report } : {}),
        },
      );
      return t;
    });
  }

  /** 你编辑任务内容（不改状态）。已完成、已取消的不能改，要改先重开。 */
  edit(taskId: string, patch: TaskEdit, expectedVersion?: number): Promise<TaskRow> {
    return this.run(async (q) => {
      const cur = await this.getIn(q, taskId);
      if (!cur) throw new TransitionError('任务不存在', 'not_found');
      if (expectedVersion !== undefined && expectedVersion !== cur.version) {
        throw new TransitionError('任务已被别人改过，请刷新后再试', 'conflict');
      }
      if (cur.status === 'done' || cur.status === 'cancelled') {
        throw new TransitionError('已完成或已取消的任务不能编辑，要改请先重开', 'not_allowed');
      }
      if (patch.title !== undefined && !patch.title.trim()) {
        throw new TransitionError('标题不能为空', 'invalid');
      }
      const keys = (Object.keys(EDIT_COLUMNS) as (keyof TaskEdit)[]).filter(
        (k) => patch[k] !== undefined,
      );
      if (!keys.length) return cur;
      const assigns = keys.map((k, i) => `${EDIT_COLUMNS[k][0]} = $${i + 2}`).join(', ');
      const values = keys.map((k) => (k === 'title' ? patch.title!.trim() : patch[k]));
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks SET ${assigns}, version = version + 1, updated_at = now()
          WHERE id = $1 AND version = ${Number(cur.version)} RETURNING *`,
        [taskId, ...values],
      );
      if (!t) throw raced();
      const what = keys.map((k) => EDIT_COLUMNS[k][1]).join('、');
      await this.event(q, taskId, { type: 'human' }, 'edited', null, null, `编辑了${what}`, {
        fields: keys,
      });
      return t;
    });
  }

  /** 留言（你或 agent），不改状态。 */
  comment(taskId: string, actor: Actor, body: string): Promise<void> {
    if (!body?.trim()) throw new TransitionError('留言不能为空', 'invalid');
    return this.run(async (q) => {
      const cur = await this.getIn(q, taskId);
      if (!cur) throw new TransitionError('任务不存在', 'not_found');
      await this.event(q, taskId, actor, 'comment', null, null, body.trim());
    });
  }

  /** 把租约过期的“进行中”放回“可领取”，返回被收回的任务 id。 */
  expireLeases(now: Date = new Date()): Promise<string[]> {
    return this.run(async (q) => {
      const rows = await q.query<{ id: string; agent: string; name: string | null }>(
        `WITH exp AS (
           SELECT t.id, t.claimed_by_agent_id AS agent
             FROM ab_tasks t
            WHERE t.status = 'in_progress' AND t.lease_expires_at <= $1
            FOR UPDATE SKIP LOCKED)
         UPDATE ab_tasks t
            SET status = 'ready', claimed_by_agent_id = NULL, claimed_at = NULL,
                lease_expires_at = NULL, progress_pct = NULL, last_progress_msg = NULL,
                version = t.version + 1, updated_at = now()
           FROM exp LEFT JOIN ab_agents a ON a.id = exp.agent
          WHERE t.id = exp.id
        RETURNING t.id, exp.agent, a.name`,
        [now],
      );
      for (const r of rows) {
        await this.event(
          q,
          r.id,
          SYSTEM,
          'lease_expired',
          'in_progress',
          'ready',
          `${r.name ?? 'agent'} 超过 ${LEASE_MINUTES} 分钟没有报进度，租约过期，任务放回可领取`,
          { agentId: r.agent },
        );
      }
      return rows.map((r) => r.id);
    });
  }

  // ---------- 内部 ----------

  private patchFor(action: TaskAction, cur: TaskRow, o: ActOptions): Record<string, unknown> {
    const unclaim = {
      claimed_by_agent_id: null,
      claimed_at: null,
      lease_expires_at: null,
      progress_pct: null,
      last_progress_msg: null,
    };
    const assign = o.assigneeAgentId === undefined ? {} : { assignee_agent_id: o.assigneeAgentId };
    switch (action) {
      case 'publish':
      case 'approve':
        return { approved_at: new Date(), ...assign };
      case 'complete': {
        if (!o.report?.summary?.trim()) throw new TransitionError('完成报告要有摘要', 'invalid');
        return {
          report: JSON.stringify(o.report),
          done_at: new Date(),
          lease_expires_at: null,
          progress_pct: 100,
        };
      }
      case 'block': {
        if (!o.block?.reason?.trim() || !o.block?.need?.trim()) {
          throw new TransitionError('受阻要写明原因和需要什么', 'invalid');
        }
        return { block: JSON.stringify(o.block), lease_expires_at: null };
      }
      case 'release':
      case 'take_back':
        return unclaim;
      case 'resume':
        // 默认还交给原来那个 agent
        return { ...unclaim, block: null, assignee_agent_id: cur.claimed_by_agent_id, ...assign };
      case 'reopen':
        return {
          ...unclaim,
          report: null,
          done_at: null,
          assignee_agent_id: cur.claimed_by_agent_id,
          ...assign,
        };
      case 'cancel':
        return { ...unclaim };
      default:
        return {};
    }
  }

  private async insertTask(
    q: Queryable,
    i: NewTask,
    status: TaskStatus,
    by: 'human' | 'agent',
    agentId: string | null,
  ): Promise<TaskRow> {
    if (!i.title?.trim()) throw new TransitionError('标题不能为空', 'invalid');
    const [t] = await q.query<TaskRow>(
      `INSERT INTO ab_tasks (project_id, parent_id, title, description_md, acceptance_md, status,
                             priority, labels, assignee_agent_id, created_by_type, created_by_agent_id,
                             approved_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $6 = 'ready' THEN now() END) RETURNING *`,
      [
        i.projectId,
        i.parentId ?? null,
        i.title.trim(),
        i.descriptionMd ?? '',
        i.acceptanceMd ?? '',
        status,
        i.priority ?? 'P1',
        i.labels ?? [],
        i.assigneeAgentId ?? null,
        by,
        agentId,
      ],
    );
    return t;
  }

  private async event(
    q: Queryable,
    taskId: string,
    actor: Actor,
    type: string,
    from: TaskStatus | null,
    to: TaskStatus | null,
    message: string,
    payload?: unknown,
  ) {
    const [row] = await q.query<{
      project_id: string;
      seq: number;
      title: string;
      agent_name: string | null;
    }>(
      `WITH ins AS (
         INSERT INTO ab_task_events (task_id, actor_type, actor_id, type, from_status, to_status, message, payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING task_id, actor_id)
       SELECT t.project_id, t.seq, t.title, a.name AS agent_name
         FROM ins JOIN ab_tasks t ON t.id = ins.task_id
         LEFT JOIN ab_agents a ON a.id::text = ins.actor_id`,
      [
        taskId,
        actor.type,
        actor.agentId ?? null,
        type,
        from,
        to,
        message,
        payload ? JSON.stringify(payload) : null,
      ],
    );
    this.pending.get(q)?.push({
      kind: 'task',
      type,
      taskId,
      taskCode: row ? taskCode(row.seq) : undefined,
      taskTitle: row?.title,
      projectId: row?.project_id,
      agentId: actor.agentId,
      agentName: row?.agent_name ?? undefined,
      actorType: actor.type,
      message,
    });
  }

  private async getIn(q: Queryable, id: string) {
    const [t] = await q.query<TaskRow>('SELECT * FROM ab_tasks WHERE id = $1', [id]);
    return t ?? null;
  }

  private async assertProjectExists(q: Queryable, projectId: string) {
    const [p] = await q.query('SELECT 1 FROM ab_projects WHERE id = $1', [projectId]);
    if (!p) throw new TransitionError('项目不存在', 'not_found');
  }

  private async activeAgent(q: Queryable, agentId: string) {
    const [a] = await q.query<{ project_ids: string[]; disabled_at: Date | null }>(
      'SELECT project_ids, disabled_at FROM ab_agents WHERE id = $1',
      [agentId],
    );
    if (!a) throw new TransitionError('agent 不存在', 'not_found');
    if (a.disabled_at) throw new TransitionError('agent 已停用', 'not_allowed');
    return a;
  }

  private touchAgent(q: Queryable, agentId: string) {
    return q.query('UPDATE ab_agents SET last_seen_at = now() WHERE id = $1', [agentId]);
  }

  private async whyNotClaimable(q: Queryable, taskId: string, agentId: string) {
    const [r] = await q.query<{
      status: TaskStatus;
      assignee_agent_id: string | null;
      pstatus: string;
      allowed: boolean;
    }>(
      `SELECT t.status, t.assignee_agent_id, p.status AS pstatus,
              COALESCE(t.project_id = ANY (a.project_ids), false) AS allowed
         FROM ab_tasks t
         JOIN ab_projects p ON p.id = t.project_id
         LEFT JOIN ab_agents a ON a.id = $2
        WHERE t.id = $1`,
      [taskId, agentId],
    );
    if (!r) return new TransitionError('任务不存在', 'not_found');
    if (!r.allowed) return new TransitionError('这个 agent 没有该项目的权限', 'not_allowed');
    if (r.pstatus !== 'active')
      return new TransitionError('项目已暂停或归档，不能领取', 'not_allowed');
    if (r.status !== 'ready')
      return new TransitionError(`任务现在是 ${r.status}，不能领取`, 'conflict');
    return new TransitionError('任务已指派给别的 agent', 'not_allowed');
  }

  private async ownershipError(q: Queryable, taskId: string) {
    const t = await this.getIn(q, taskId);
    if (!t) return new TransitionError('任务不存在', 'not_found');
    if (t.status !== 'in_progress') return new TransitionError('任务不在进行中', 'conflict');
    return new TransitionError('只有领取这个任务的 agent 能报进度', 'not_owner');
  }
}

function defaultMessage(action: TaskAction): string {
  return (
    {
      submit: '提交审核',
      publish: '直接发布',
      approve: '审核通过',
      reject: '退回',
      unpublish: '撤回为草稿',
      claim: '领取任务',
      complete: '交完成报告',
      block: '报受阻',
      release: '放弃任务',
      take_back: '收回任务',
      lease_expired: '租约过期',
      resume: '已处理，恢复',
      reopen: '重开',
      cancel: '取消任务',
    } satisfies Record<TaskAction, string>
  )[action];
}
