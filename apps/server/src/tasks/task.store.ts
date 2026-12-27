import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  LEASE_MINUTES,
  MAX_SUBTASKS,
  TransitionError,
  resolveTransition,
  type AnswerInput,
  type AskInput,
  type SubtaskInput,
  type SubtaskMode,
  type TaskQuestion,
  type TaskAction,
  type TaskStatus,
} from '@ab/shared';
import { DB } from '../db/db.module';
import type { Db, Queryable } from '../db/db';
import { EventBus, type BoardEvent } from '../events/event-bus';
import {
  SYSTEM,
  agentActor,
  type Actor,
  type BlockInfo,
  type CompletionReport,
  type NewTask,
  type TaskEventRow,
  type TaskRow,
  codeOf,
} from './task.types';

/** 还没了结的子任务状态：父任务要等它们完成或取消。 */
const OPEN_SUB = "('review','ready','in_progress','blocked')";

/**
 * 父任务（root）在“等子任务”：有子任务等你分配、可领取（不是自动开始的）、或在别的 agent 手上。
 * 这时领着父任务的 agent 没东西可报，它的租约暂停，不会被收回。
 */
export const pausedSql = (root: string) => `EXISTS (
  SELECT 1 FROM ab_tasks ps WHERE ps.parent_id = ${root}.id AND (
    ps.status = 'review'
    OR (ps.status = 'ready' AND NOT ps.sub_auto)
    OR (ps.status IN ('in_progress','blocked') AND ps.claimed_by_agent_id IS DISTINCT FROM ${root}.claimed_by_agent_id)))`;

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
  subtaskMode?: SubtaskMode | null;
}

const EDIT_COLUMNS: Record<keyof TaskEdit, [string, string]> = {
  title: ['title', '标题'],
  descriptionMd: ['description_md', '说明'],
  acceptanceMd: ['acceptance_md', '验收标准'],
  priority: ['priority', '优先级'],
  labels: ['labels', '标签'],
  assigneeAgentId: ['assignee_agent_id', '指派'],
  subtaskMode: ['subtask_mode', '子任务模式'],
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
    const sub = /^(?:t-?)?(\d{1,12})-(\d{1,3})$/i.exec(s);
    if (sub) {
      const [t] = await this.db.query<TaskRow>(
        'SELECT * FROM ab_tasks WHERE parent_seq = $1 AND sub_no = $2',
        [sub[1], Number(sub[2])],
      );
      return t ?? null;
    }
    const m = /^(?:t-?)?(\d{1,12})$/i.exec(s);
    if (!m) return null;
    const [t] = await this.db.query<TaskRow>('SELECT * FROM ab_tasks WHERE seq = $1', [m[1]]);
    return t ?? null;
  }

  /** 一个任务的子任务，按编号排。 */
  subtasks(parentId: string): Promise<TaskRow[]> {
    return this.db.query<TaskRow>('SELECT * FROM ab_tasks WHERE parent_id = $1 ORDER BY sub_no', [
      parentId,
    ]);
  }

  /** 任务的子任务模式：任务上没设就跟项目走。 */
  mode(t: TaskRow): Promise<SubtaskMode> {
    return this.effectiveMode(this.db, t);
  }

  async effectiveMode(q: Queryable, t: TaskRow): Promise<SubtaskMode> {
    if (t.subtask_mode) return t.subtask_mode;
    const [p] = await q.query<{ subtask_mode: SubtaskMode }>(
      'SELECT subtask_mode FROM ab_projects WHERE id = $1',
      [t.project_id],
    );
    return p?.subtask_mode ?? 'auto';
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

  /**
   * agent 提议任务：进待审核。
   * followup：完成报告里建议的后续任务，你说不用审（12-27），直接可领取。
   */
  proposeByAgent(
    agentId: string,
    input: NewTask,
    opts: { followup?: boolean } = {},
  ): Promise<TaskRow> {
    const status: TaskStatus = opts.followup ? 'ready' : 'review';
    return this.run(async (q) => {
      const agent = await this.activeAgent(q, agentId);
      if (!agent.project_ids.includes(input.projectId)) {
        throw new TransitionError('这个 agent 没有该项目的权限', 'not_allowed');
      }
      await this.assertProjectExists(q, input.projectId);
      const t = await this.insertTask(
        q,
        { ...input, assigneeAgentId: null },
        status,
        'agent',
        agentId,
      );
      await this.event(
        q,
        t.id,
        { type: 'agent', agentId },
        'proposed',
        null,
        status,
        opts.followup ? '完成报告里建议的后续任务，直接可领取' : '提议新任务',
      );
      return t;
    });
  }

  // ---------- 子任务 ----------

  /**
   * 拆子任务。agent：只能在自己正领着的任务里拆，按任务的模式自动开始（直接归它、进行中）或等你分配（待审核）。
   * 你（human）：在没完结的任务下加，直接可领取。只拆一层，每个父任务最多 MAX_SUBTASKS 个。
   */
  createSubtask(parentId: string, actor: Actor, input: SubtaskInput): Promise<TaskRow> {
    return this.run(async (q) => {
      const parent = await this.getIn(q, parentId);
      if (!parent) throw new TransitionError('父任务不存在', 'not_found');
      if (parent.parent_id) throw new TransitionError('子任务不能再拆子任务', 'not_allowed');
      const agentId = actor.type === 'agent' ? actor.agentId! : null;
      let mode: SubtaskMode | 'human' = 'human';
      if (agentId) {
        await this.activeAgent(q, agentId);
        if (parent.status !== 'in_progress' || parent.claimed_by_agent_id !== agentId) {
          throw new TransitionError('只能在你正领着的任务里拆子任务', 'not_owner');
        }
        mode = await this.effectiveMode(q, parent);
        if (mode === 'off') {
          throw new TransitionError(
            '这个任务不允许拆子任务，请在完成报告里写建议的后续任务',
            'not_allowed',
          );
        }
      } else if (parent.status === 'done' || parent.status === 'cancelled') {
        throw new TransitionError('已完成或已取消的任务不能再加子任务', 'not_allowed');
      }
      const [{ n }] = await q.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM ab_tasks WHERE parent_id = $1',
        [parent.id],
      );
      if (n >= MAX_SUBTASKS) {
        throw new TransitionError(`每个任务最多 ${MAX_SUBTASKS} 个子任务`, 'not_allowed');
      }
      const auto = mode === 'auto';
      const status: TaskStatus = auto ? 'in_progress' : mode === 'review' ? 'review' : 'ready';
      let t: TaskRow;
      try {
        [t] = await q.query<TaskRow>(
          `INSERT INTO ab_tasks (project_id, parent_id, parent_seq, sub_no, sub_auto, title, description_md,
                                 acceptance_md, status, priority, labels, assignee_agent_id,
                                 claimed_by_agent_id, claimed_at, lease_expires_at, progress_pct,
                                 created_by_type, created_by_agent_id, approved_at)
           VALUES ($1, $2, $3,
                   (SELECT COALESCE(max(sub_no), 0) + 1 FROM ab_tasks WHERE parent_id = $2),
                   $4, $5, $6, $7, $8, $9, $10, $11,
                   CASE WHEN $4 THEN $11::uuid END,
                   CASE WHEN $4 THEN now() END,
                   CASE WHEN $4 THEN now() + make_interval(mins => $12::int) END,
                   CASE WHEN $4 THEN 0 END,
                   $13, $14, CASE WHEN $8 = 'review' THEN NULL ELSE now() END)
           RETURNING *`,
          [
            parent.project_id,
            parent.id,
            parent.seq,
            auto,
            input.title.trim(),
            input.requirements.trim(),
            input.acceptance.map((x) => x.trim()).join('\n'),
            status,
            input.priority ?? parent.priority,
            input.labels ?? parent.labels,
            auto ? agentId : null,
            LEASE_MINUTES,
            agentId ? 'agent' : 'human',
            agentId,
          ],
        );
      } catch (e) {
        if (/ab_tasks_parent_sub|duplicate key|23505/.test(String((e as Error).message))) {
          throw raced();
        }
        throw e;
      }
      const code = codeOf(t);
      const how = auto ? '自动开始' : mode === 'review' ? '等你分配' : '直接可领取';
      await this.event(q, t.id, actor, 'subtask_created', null, status, `拆成子任务（${how}）`, {
        parentId: parent.id,
      });
      await this.event(
        q,
        parent.id,
        actor,
        'subtask',
        null,
        null,
        `拆出子任务 ${code}：${t.title}`,
        {
          subtaskId: t.id,
          mode: auto ? 'auto' : mode,
        },
      );
      if (agentId) {
        await this.touchAgent(q, agentId);
        await this.renewFamily(q, parent.id, agentId);
      }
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
            AND (NOT t.sub_auto OR EXISTS (
                  SELECT 1 FROM ab_tasks par WHERE par.id = t.parent_id
                     AND par.status = 'in_progress' AND par.claimed_by_agent_id = $2))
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
      // 接手父任务时，之前被收回的自动开始子任务一起归它
      const subs = await q.query<{ id: string }>(
        `UPDATE ab_tasks
            SET status = 'in_progress', claimed_by_agent_id = $2, assignee_agent_id = $2, claimed_at = now(),
                lease_expires_at = now() + make_interval(mins => $3::int), progress_pct = 0,
                last_progress_msg = NULL, version = version + 1, updated_at = now()
          WHERE parent_id = $1 AND sub_auto AND status = 'ready'
        RETURNING id`,
        [taskId, agentId, LEASE_MINUTES],
      );
      for (const r of subs) {
        await this.event(
          q,
          r.id,
          { type: 'agent', agentId },
          'claim',
          'ready',
          'in_progress',
          '接手父任务，自动开始的子任务一起归它',
        );
      }
      if (t.parent_id) await this.bumpParent(q, t.parent_id);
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
      await this.renewFamily(q, t.parent_id ?? t.id, agentId);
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
      // 驳回子任务就是取消它，不回草稿
      if (action === 'reject' && cur.parent_id) {
        action = 'cancel';
        opts = { ...opts, message: `驳回：${opts.message ?? ''}`.trim() };
      }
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
      if (action === 'complete') await this.assertCanComplete(q, cur, opts.report);
      if (action === 'cancel' || action === 'finish') {
        await this.closeSubtasks(
          q,
          cur,
          action === 'cancel'
            ? '父任务取消，子任务一起取消'
            : '父任务被你标为完成，没做完的子任务一起取消',
        );
      }
      const set = this.patchFor(action, cur, opts);
      // 任务离开“进行中”（完成、受阻、放弃、取消……），还开着的问题作废
      if (cur.question?.status === 'open' && to !== 'in_progress') {
        set.question = JSON.stringify({ ...cur.question, status: 'cancelled' });
      }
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
      if (t.parent_id) {
        await this.bumpParent(q, t.parent_id);
      }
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
      if (t.parent_id && (action === 'complete' || action === 'cancel')) {
        const what =
          action === 'complete' ? '完成' : opts.message?.startsWith('驳回') ? '驳回' : '取消';
        const why =
          action === 'cancel' && opts.message ? `：${opts.message.replace(/^驳回：?/, '')}` : '';
        await this.event(
          q,
          t.parent_id,
          actor,
          'subtask',
          null,
          null,
          `${what}子任务 ${codeOf(t)}${why}`,
          {
            subtaskId: t.id,
          },
        );
      }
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

  // ---------- 等你确认 ----------

  /** agent 在自己领着的进行中任务上提问。一个任务同时只能有一个问题开着。 */
  ask(taskId: string, agentId: string, input: AskInput): Promise<TaskRow> {
    return this.run(async (q) => {
      const cur = await this.getIn(q, taskId);
      if (!cur) throw new TransitionError('任务不存在', 'not_found');
      await this.activeAgent(q, agentId);
      if (cur.status !== 'in_progress' || cur.claimed_by_agent_id !== agentId) {
        throw new TransitionError('只能在你领着的进行中任务上提问', 'not_owner');
      }
      if (cur.question?.status === 'open') {
        throw new TransitionError(
          '这个任务已经有问题在等确认，先用 wait_for_answer 等回复',
          'conflict',
        );
      }
      const question: TaskQuestion = {
        id: randomUUID(),
        agentId,
        intro: input.intro?.trim() ?? '',
        items: input.questions.map((x, i) => {
          const options = (x.options ?? []).map((o) => ({
            label: o.label.trim(),
            ...(o.note?.trim() ? { note: o.note.trim() } : {}),
            ...(o.recommended ? { recommended: true } : {}),
          }));
          return {
            id: String(i + 1),
            text: x.question.trim(),
            options,
            multiple: !!x.multiple && options.length > 1,
            allowText: options.length === 0 || !!x.allowText,
          };
        }),
        status: 'open',
        askedAt: new Date().toISOString(),
      };
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks SET question = $2, version = version + 1, updated_at = now()
          WHERE id = $1 AND version = ${Number(cur.version)} RETURNING *`,
        [taskId, JSON.stringify(question)],
      );
      if (!t) throw raced();
      await this.touchAgent(q, agentId);
      const n = question.items.length;
      await this.event(
        q,
        taskId,
        agentActor(agentId),
        'ask',
        null,
        null,
        question.intro || (n === 1 ? question.items[0].text : `${n} 个问题等你确认`),
        { question },
      );
      return t;
    });
  }

  /** 你回答问题。答完租约重新算 30 分钟，agent 接着做。 */
  answer(taskId: string, input: AnswerInput): Promise<TaskRow> {
    return this.run(async (q) => {
      const cur = await this.getIn(q, taskId);
      if (!cur) throw new TransitionError('任务不存在', 'not_found');
      const qs = cur.question;
      if (!qs || qs.id !== input.questionId || qs.status !== 'open') {
        throw new TransitionError('这个问题已经回答过或作废了，请刷新', 'conflict');
      }
      const answers = qs.items.map((item) => {
        const a = input.answers.find((x) => x.id === item.id);
        const choices = (a?.choices ?? []).filter((c) => item.options.some((o) => o.label === c));
        const text = a?.text?.trim() ?? '';
        if (!item.multiple && choices.length > 1) {
          throw new TransitionError(`第 ${item.id} 个问题只能选一个`, 'invalid');
        }
        if (!choices.length && !text) {
          throw new TransitionError(`第 ${item.id} 个问题还没回答`, 'invalid');
        }
        return { id: item.id, choices, text };
      });
      const next: TaskQuestion = {
        ...qs,
        status: 'answered',
        answers,
        answeredAt: new Date().toISOString(),
      };
      const [t] = await q.query<TaskRow>(
        `UPDATE ab_tasks SET question = $2,
                lease_expires_at = CASE WHEN status = 'in_progress'
                  THEN now() + interval '${LEASE_MINUTES} minutes' ELSE lease_expires_at END,
                version = version + 1, updated_at = now()
          WHERE id = $1 AND version = ${Number(cur.version)} RETURNING *`,
        [taskId, JSON.stringify(next)],
      );
      if (!t) throw raced();
      await this.event(q, taskId, { type: 'human' }, 'answer', null, null, answerText(next), {
        questionId: qs.id,
        answers,
      });
      return t;
    });
  }

  /** agent 取到了回复：记一下，看板上不再显示“有回复”。 */
  async markAnswerSeen(taskId: string): Promise<void> {
    await this.db.query(
      `UPDATE ab_tasks SET question = jsonb_set(question, '{seenAt}', to_jsonb(now()::text))
        WHERE id = $1 AND question->>'status' = 'answered' AND question->>'seenAt' IS NULL`,
      [taskId],
    );
  }

  /** 把租约过期的“进行中”放回“可领取”，返回被收回的任务 id。 */
  expireLeases(now: Date = new Date()): Promise<string[]> {
    return this.run(async (q) => {
      const rows = await q.query<{ id: string; agent: string; name: string | null }>(
        `WITH exp AS (
           SELECT t.id, t.claimed_by_agent_id AS agent
             FROM ab_tasks t
             JOIN ab_tasks root ON root.id = COALESCE(t.parent_id, t.id)
            WHERE t.status = 'in_progress' AND t.lease_expires_at <= $1
              -- 在等你确认的不收回
              AND t.question->>'status' IS DISTINCT FROM 'open'
              -- 父任务在等子任务（等你分配、别的 agent 在做）时，领着它的 agent 不算断线
              AND NOT (t.claimed_by_agent_id IS NOT DISTINCT FROM root.claimed_by_agent_id
                       AND root.status = 'in_progress' AND ${pausedSql('root')})
            FOR UPDATE OF t SKIP LOCKED)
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
      case 'finish': {
        if (!o.message?.trim()) throw new TransitionError('强制完成要写一句说明', 'invalid');
        return {
          report: JSON.stringify({
            summary: o.message.trim(),
            details: '你在网页上直接标为完成。',
          }),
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
      `INSERT INTO ab_tasks (project_id, origin_task_id, title, description_md, acceptance_md, status,
                             priority, labels, assignee_agent_id, created_by_type, created_by_agent_id,
                             approved_at, subtask_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $6 = 'ready' THEN now() END, $12) RETURNING *`,
      [
        i.projectId,
        i.originId ?? null,
        i.title.trim(),
        i.descriptionMd ?? '',
        i.acceptanceMd ?? '',
        status,
        i.priority ?? 'P1',
        i.labels ?? [],
        i.assigneeAgentId ?? null,
        by,
        agentId,
        i.subtaskMode ?? null,
      ],
    );
    return t;
  }

  /** 父任务交报告前：子任务要都完成或取消；子任务交报告要逐条写验收结果。 */
  private async assertCanComplete(q: Queryable, cur: TaskRow, report?: CompletionReport) {
    const open = await q.query<TaskRow>(
      `SELECT * FROM ab_tasks WHERE parent_id = $1 AND status IN ${OPEN_SUB} ORDER BY sub_no`,
      [cur.id],
    );
    if (open.length) {
      const list = open.map((x) => `${codeOf(x)} ${STATUS_TEXT[x.status]}`).join('、');
      throw new TransitionError(
        `还有 ${open.length} 个子任务没完成（${list}），完成或取消后再交`,
        'not_allowed',
      );
    }
    if (cur.parent_id && cur.acceptance_md.trim() && !report?.acceptanceResults?.length) {
      throw new TransitionError('子任务交报告要逐条写验收结果（acceptance_results）', 'invalid');
    }
  }

  /** 父任务取消或被你标为完成时，没了结的子任务一起取消。 */
  private async closeSubtasks(q: Queryable, parent: TaskRow, message: string) {
    const rows = await q.query<{ id: string; from: TaskStatus }>(
      `WITH c AS (SELECT id, status FROM ab_tasks WHERE parent_id = $1 AND status IN ${OPEN_SUB})
       UPDATE ab_tasks t
          SET status = 'cancelled', claimed_by_agent_id = NULL, claimed_at = NULL, lease_expires_at = NULL,
              progress_pct = NULL, last_progress_msg = NULL, version = t.version + 1, updated_at = now()
         FROM c WHERE t.id = c.id
       RETURNING t.id, c.status AS "from"`,
      [parent.id],
    );
    for (const r of rows) {
      await this.event(q, r.id, { type: 'human' }, 'cancel', r.from, 'cancelled', message);
    }
  }

  /**
   * 同一个 agent 手上同一家族（父任务和它的子任务）的进行中任务一起续约：
   * 做子任务时父任务不会被收回，自动开始还没动手的子任务也不会。
   */
  private renewFamily(q: Queryable, rootId: string, agentId: string) {
    return q.query(
      `UPDATE ab_tasks SET lease_expires_at = now() + make_interval(mins => $3::int)
        WHERE (id = $1 OR parent_id = $1) AND status = 'in_progress' AND claimed_by_agent_id = $2`,
      [rootId, agentId, LEASE_MINUTES],
    );
  }

  /** 子任务状态变了：父任务（和同一个 agent 手上的兄弟）重新开始算租约。 */
  private async bumpParent(q: Queryable, parentId: string) {
    const [p] = await q.query<{ claimed_by_agent_id: string | null }>(
      "SELECT claimed_by_agent_id FROM ab_tasks WHERE id = $1 AND status = 'in_progress'",
      [parentId],
    );
    if (p?.claimed_by_agent_id) await this.renewFamily(q, parentId, p.claimed_by_agent_id);
  }

  /** 只记一条时间线（比如加了附件），不改任务。 */
  async note(taskId: string, actor: Actor, type: string, message: string, payload?: unknown) {
    await this.run((q) => this.event(q, taskId, actor, type, null, null, message, payload));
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
      parent_seq: number | null;
      sub_no: number | null;
      title: string;
      agent_name: string | null;
    }>(
      `WITH ins AS (
         INSERT INTO ab_task_events (task_id, actor_type, actor_id, type, from_status, to_status, message, payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING task_id, actor_id)
       SELECT t.project_id, t.seq, t.parent_seq, t.sub_no, t.title, a.name AS agent_name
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
      taskCode: row ? codeOf(row) : undefined,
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
      sub_auto: boolean;
    }>(
      `SELECT t.status, t.assignee_agent_id, p.status AS pstatus, t.sub_auto,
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
    if (r.sub_auto) {
      return new TransitionError('这是自动开始的子任务，只归领着父任务的 agent', 'not_allowed');
    }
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
      finish: '你直接标为完成',
      cancel: '取消任务',
    } satisfies Record<TaskAction, string>
  )[action];
}

const STATUS_TEXT: Record<TaskStatus, string> = {
  draft: '草稿',
  review: '等你分配',
  ready: '可领取',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
};

/** 回答写成一段话：① 选项；补充 ② 填空…… */
export function answerText(qs: TaskQuestion): string {
  const n = ['①', '②', '③', '④', '⑤'];
  return (qs.answers ?? [])
    .map((a, i) => {
      const parts = [a.choices.join('、'), a.text].filter(Boolean).join('；');
      return `${qs.items.length > 1 ? (n[i] ?? `${i + 1}.`) + ' ' : ''}${parts}`;
    })
    .join('\n');
}
