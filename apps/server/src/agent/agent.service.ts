import { Injectable } from '@nestjs/common';
import {
  AskBody,
  BlockBody,
  CommentBody,
  CompleteBody,
  ProgressBody,
  ProposeBody,
  SubtaskBody,
  TransitionError,
} from '@ab/shared';
import type { AgentRow } from '../auth/agents.service';
import { NotFound } from '../common/errors.filter';
import { ProjectsService, projectDto, type ProjectRow } from '../projects/projects.service';
import { AttachmentStore } from '../tasks/attachment.store';
import { eventDto, taskDto } from '../tasks/task.dto';
import { TaskQueries, parseStatuses } from '../tasks/task.queries';
import { TaskStore, answerText } from '../tasks/task.store';
import { agentActor } from '../tasks/task.types';

/**
 * agent 能做的事。HTTP 接口（/api/agent）和远程 MCP（/mcp）都调这里，
 * 所以两边的权限和规则完全一样。所有操作都限定在 agent 令牌能进的项目里。
 * 任务参数可以是 id，也可以是编号 T-0042。
 */
@Injectable()
export class AgentService {
  constructor(
    private readonly projects: ProjectsService,
    private readonly store: TaskStore,
    private readonly queries: TaskQueries,
    private readonly attachments: AttachmentStore,
  ) {}

  me(a: AgentRow) {
    return { id: a.id, name: a.name, kind: a.kind, projectIds: a.project_ids };
  }

  async listProjects(a: AgentRow) {
    return { projects: (await this.projects.byIds(a.project_ids)).map(projectDto) };
  }

  async listTasks(a: AgentRow, q: { project?: string; repoUrl?: string; status?: string }) {
    const scope = await this.projects.byIds(a.project_ids);
    let ids = scope.map((p) => p.id);
    let current: ProjectRow | null = null;
    if (q.project || q.repoUrl) {
      current = await this.projects.resolve(scope, q);
      if (!current) {
        throw new NotFound(
          q.project
            ? `找不到项目 ${q.project}，或你没有它的权限`
            : `没有项目登记了仓库 ${q.repoUrl}，或你没有它的权限`,
          { projects: scope.map(projectDto) },
        );
      }
      ids = [current.id];
    }
    const rows = await this.queries.forAgent(a.id, ids, parseStatuses(q.status));
    return {
      project: current ? projectDto(current) : null,
      tasks: rows.map((t) => ({ ...taskDto(t), reviewNote: t.review_note })),
    };
  }

  async getTask(a: AgentRow, ref: string) {
    const t = await this.visibleTask(a, ref);
    const [project, events] = await Promise.all([
      this.projects.get(t.project_id),
      this.store.events(t.id),
    ]);
    const subs = t.parent_id ? [] : await this.store.subtasks(t.id);
    return {
      attachments: await this.attachments.list(t.id),
      task: taskDto(t),
      project: projectDto(project),
      subtaskMode: await this.store.mode(t),
      subtasks: subs.filter((x) => x.status !== 'draft').map(taskDto),
      events: events.map(eventDto),
    };
  }

  async claim(a: AgentRow, ref: string) {
    const t = await this.visibleTask(a, ref);
    return { task: taskDto(await this.store.claim(t.id, a.id)) };
  }

  async progress(a: AgentRow, ref: string, body: unknown) {
    const b = ProgressBody.parse(body);
    const t = await this.visibleTask(a, ref);
    return { task: taskDto(await this.store.progress(t.id, a.id, b.message, b.percent)) };
  }

  async complete(a: AgentRow, ref: string, body: unknown) {
    const b = CompleteBody.parse(body);
    const cur = await this.visibleTask(a, ref);
    const t = await this.store.act(cur.id, agentActor(a.id), 'complete', { report: b });
    // 建议的后续任务直接建成可领取的任务（不用你审）
    const proposed = [];
    for (const title of b.followups ?? []) {
      proposed.push(
        await this.store.proposeByAgent(
          a.id,
          {
            projectId: t.project_id,
            originId: t.id,
            title,
            descriptionMd: `来自 ${taskDto(t).code} 的完成报告。`,
          },
          { followup: true },
        ),
      );
    }
    return { task: taskDto(t), proposed: proposed.map(taskDto) };
  }

  async block(a: AgentRow, ref: string, body: unknown) {
    const b = BlockBody.parse(body);
    const t = await this.visibleTask(a, ref);
    return { task: taskDto(await this.store.act(t.id, agentActor(a.id), 'block', { block: b })) };
  }

  async release(a: AgentRow, ref: string, reason?: string) {
    const t = await this.visibleTask(a, ref);
    const message = reason?.trim() ? `放弃任务：${reason.trim()}` : undefined;
    return { task: taskDto(await this.store.act(t.id, agentActor(a.id), 'release', { message })) };
  }

  async comment(a: AgentRow, ref: string, body: unknown) {
    const b = CommentBody.parse(body);
    const t = await this.visibleTask(a, ref);
    await this.store.comment(t.id, agentActor(a.id), b.body);
    return { ok: true as const };
  }

  /** 提问等你确认。 */
  async ask(a: AgentRow, ref: string, body: unknown) {
    const b = AskBody.parse(body);
    const t = await this.visibleTask(a, ref);
    return { task: taskDto(await this.store.ask(t.id, a.id, b)) };
  }

  /**
   * 等回复：最多等 waitSec 秒（上限 25，云函数一次请求有时长上限），有回复就返回。
   * status：answered 有回复了；open 还在等；cancelled 问题作废了；none 没有问题。
   */
  async waitAnswer(a: AgentRow, ref: string, waitSec = 25) {
    const first = await this.visibleTask(a, ref);
    const deadline = Date.now() + Math.max(0, Math.min(25, waitSec)) * 1000;
    for (let t = first; ;) {
      const q = t.question;
      if (!q) return { status: 'none' as const };
      if (q.status === 'answered') {
        await this.store.markAnswerSeen(t.id);
        return { status: 'answered' as const, question: q, text: answerText(q) };
      }
      if (q.status === 'cancelled') return { status: 'cancelled' as const, question: q };
      if (Date.now() >= deadline) return { status: 'open' as const, question: q };
      await new Promise((r) => setTimeout(r, 1500));
      t = (await this.store.get(t.id)) ?? t;
    }
  }

  /** 加附件：只能加到自己领着的或自己提议的任务上。 */
  async attach(
    a: AgentRow,
    ref: string,
    file: { name: string; mime?: string | null; data: Buffer },
  ) {
    const t = await this.visibleTask(a, ref);
    const mine =
      t.claimed_by_agent_id === a.id ||
      (t.created_by_type === 'agent' && t.created_by_agent_id === a.id);
    if (!mine) throw new TransitionError('只能给你领着的或你提议的任务加附件', 'not_owner');
    if (t.status === 'cancelled')
      throw new TransitionError('任务已取消，不能加附件', 'not_allowed');
    return { attachment: await this.attachments.add(t.id, agentActor(a.id), file) };
  }

  /** 找附件：按 id 或文件名。 */
  private async attachment(a: AgentRow, ref: string, att: string) {
    const t = await this.visibleTask(a, ref);
    const list = await this.attachments.list(t.id);
    const hit =
      list.find((x) => x.id === att) ??
      list.filter((x) => x.name === att).pop() ??
      list.filter((x) => x.name.toLowerCase() === att.toLowerCase()).pop();
    if (!hit)
      throw new TransitionError(
        `${t.title} 上没有附件 ${att}${list.length ? `。有：${list.map((x) => x.name).join('、')}` : ''}`,
        'not_found',
      );
    const row = (await this.attachments.get(hit.id))!;
    return { task: t, attachment: hit, row };
  }

  /** 读附件：文本类直接给内容，别的给下载地址。 */
  async readAttachment(a: AgentRow, ref: string, att: string) {
    const { task, attachment, row } = await this.attachment(a, ref, att);
    if (attachment.text) {
      const text = (await this.attachments.content(row)).toString('utf8');
      return { attachment, text };
    }
    return {
      attachment,
      url: `/api/agent/tasks/${task.id}/attachments/${attachment.id}/raw`,
    };
  }

  async attachmentContent(a: AgentRow, ref: string, att: string) {
    const { attachment, row } = await this.attachment(a, ref, att);
    return { attachment, data: await this.attachments.content(row) };
  }

  /** 在自己领着的任务里拆子任务。返回子任务和这次按哪种模式处理的。 */
  async createSubtask(a: AgentRow, parentRef: string, body: unknown) {
    const b = SubtaskBody.parse(body);
    const parent = await this.visibleTask(a, parentRef);
    const t = await this.store.createSubtask(parent.id, agentActor(a.id), b);
    return { task: taskDto(t), mode: t.sub_auto ? 'auto' : 'review' };
  }

  async propose(a: AgentRow, body: unknown) {
    const b = ProposeBody.parse(body);
    const scope = await this.projects.byIds(a.project_ids);
    const p = await this.projects.resolve(scope, b);
    if (!p) throw new NotFound('找不到项目，或你没有它的权限', { projects: scope.map(projectDto) });
    const parentRef = b.parentId ?? b.parent;
    const parent = parentRef ? await this.visibleTask(a, parentRef) : null;
    if (parent && parent.project_id !== p.id) {
      throw new TransitionError('来源任务不在这个项目里', 'invalid');
    }
    const t = await this.store.proposeByAgent(a.id, {
      projectId: p.id,
      title: b.title,
      descriptionMd: b.description,
      acceptanceMd: b.acceptance,
      priority: b.priority,
      labels: b.labels,
      originId: parent?.id,
    });
    return { task: taskDto(t) };
  }

  /** agent 看不到的任务一律当作不存在，不泄露草稿和别的项目。 */
  private async visibleTask(a: AgentRow, ref: string) {
    const t = await this.store.find(ref);
    if (!t || !this.queries.agentCanSee(t, a.id, a.project_ids)) {
      throw new TransitionError(`任务 ${ref} 不存在`, 'not_found');
    }
    return t;
  }
}
