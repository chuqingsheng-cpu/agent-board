import { Injectable } from '@nestjs/common';
import {
  BlockBody,
  CommentBody,
  CompleteBody,
  ProgressBody,
  ProposeBody,
  TransitionError,
} from '@ab/shared';
import type { AgentRow } from '../auth/agents.service';
import { NotFound } from '../common/errors.filter';
import { ProjectsService, projectDto, type ProjectRow } from '../projects/projects.service';
import { eventDto, taskDto } from '../tasks/task.dto';
import { TaskQueries, parseStatuses } from '../tasks/task.queries';
import { TaskStore } from '../tasks/task.store';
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
    return { task: taskDto(t), project: projectDto(project), events: events.map(eventDto) };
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
    // 建议的后续任务自动变成待审核的提议
    const proposed = [];
    for (const title of b.followups ?? []) {
      proposed.push(
        await this.store.proposeByAgent(a.id, {
          projectId: t.project_id,
          parentId: t.id,
          title,
          descriptionMd: `来自 ${taskDto(t).code} 的完成报告。`,
        }),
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
      parentId: parent?.id,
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
