import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import {
  BlockBody,
  CommentBody,
  CompleteBody,
  ProgressBody,
  ProposeBody,
  TransitionError,
} from '@ab/shared';
import type { AgentRow } from '../auth/agents.service';
import { AgentGuard, CurrentAgent } from '../auth/guards';
import { NotFound } from '../common/errors.filter';
import { ProjectsService, projectDto, type ProjectRow } from '../projects/projects.service';
import { eventDto, taskDto } from '../tasks/task.dto';
import { TaskQueries, parseStatuses } from '../tasks/task.queries';
import { TaskStore } from '../tasks/task.store';
import { agentActor } from '../tasks/task.types';

/**
 * agent 用的接口。MCP 和命令行都只是这些接口的包装。
 * 所有任务操作都限定在 agent 令牌能进的项目里。
 */
@Controller('api/agent')
@UseGuards(AgentGuard)
export class AgentController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly store: TaskStore,
    private readonly queries: TaskQueries,
  ) {}

  @Get('projects')
  async listProjects(@CurrentAgent() a: AgentRow) {
    return { projects: (await this.projects.byIds(a.project_ids)).map(projectDto) };
  }

  @Get('tasks')
  async listTasks(
    @CurrentAgent() a: AgentRow,
    @Query('project') project?: string,
    @Query('repo_url') repoUrl?: string,
    @Query('status') status?: string,
  ) {
    const scope = await this.projects.byIds(a.project_ids);
    let ids = scope.map((p) => p.id);
    let current: ProjectRow | null = null;
    if (project || repoUrl) {
      current = await this.projects.resolve(scope, { project, repoUrl });
      if (!current) {
        throw new NotFound(
          repoUrl
            ? `没有项目登记了仓库 ${repoUrl}，或你没有它的权限`
            : `找不到项目 ${project}，或你没有它的权限`,
          { projects: scope.map(projectDto) },
        );
      }
      ids = [current.id];
    }
    const rows = await this.queries.forAgent(a.id, ids, parseStatuses(status));
    return {
      project: current ? projectDto(current) : null,
      tasks: rows.map((t) => ({ ...taskDto(t), reviewNote: t.review_note })),
    };
  }

  @Get('tasks/:id')
  async getTask(@CurrentAgent() a: AgentRow, @Param('id') id: string) {
    const t = await this.visibleTask(a, id);
    const [project, events] = await Promise.all([
      this.projects.get(t.project_id),
      this.store.events(t.id),
    ]);
    return { task: taskDto(t), project: projectDto(project), events: events.map(eventDto) };
  }

  @Post('tasks/:id/claim')
  @HttpCode(200)
  async claim(@CurrentAgent() a: AgentRow, @Param('id') id: string) {
    await this.visibleTask(a, id);
    return { task: taskDto(await this.store.claim(id, a.id)) };
  }

  @Post('tasks/:id/progress')
  @HttpCode(200)
  async progress(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    const b = ProgressBody.parse(body);
    await this.visibleTask(a, id);
    return { task: taskDto(await this.store.progress(id, a.id, b.message, b.percent)) };
  }

  @Post('tasks/:id/complete')
  @HttpCode(200)
  async complete(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    const b = CompleteBody.parse(body);
    await this.visibleTask(a, id);
    const t = await this.store.act(id, agentActor(a.id), 'complete', { report: b });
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

  @Post('tasks/:id/block')
  @HttpCode(200)
  async block(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    const b = BlockBody.parse(body);
    await this.visibleTask(a, id);
    return { task: taskDto(await this.store.act(id, agentActor(a.id), 'block', { block: b })) };
  }

  @Post('tasks/:id/release')
  @HttpCode(200)
  async release(
    @CurrentAgent() a: AgentRow,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    await this.visibleTask(a, id);
    const message = body?.reason?.trim() ? `放弃任务：${body.reason.trim()}` : undefined;
    return { task: taskDto(await this.store.act(id, agentActor(a.id), 'release', { message })) };
  }

  @Post('tasks/:id/comments')
  @HttpCode(201)
  async comment(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    const b = CommentBody.parse(body);
    await this.visibleTask(a, id);
    await this.store.comment(id, agentActor(a.id), b.body);
    return { ok: true };
  }

  @Post('tasks')
  @HttpCode(201)
  async propose(@CurrentAgent() a: AgentRow, @Body() body: unknown) {
    const b = ProposeBody.parse(body);
    const scope = await this.projects.byIds(a.project_ids);
    const p = await this.projects.resolve(scope, b);
    if (!p) throw new NotFound('找不到项目，或你没有它的权限', { projects: scope.map(projectDto) });
    const t = await this.store.proposeByAgent(a.id, {
      projectId: p.id,
      title: b.title,
      descriptionMd: b.description,
      acceptanceMd: b.acceptance,
      priority: b.priority,
      labels: b.labels,
      parentId: b.parentId,
    });
    return { task: taskDto(t) };
  }

  /** agent 看不到的任务一律当作不存在，不泄露草稿和别的项目。 */
  private async visibleTask(a: AgentRow, id: string) {
    const t = /^[0-9a-f-]{36}$/i.test(id) ? await this.store.get(id) : null;
    if (!t || !this.queries.agentCanSee(t, a.id, a.project_ids)) {
      throw new TransitionError('任务不存在', 'not_found');
    }
    return t;
  }
}
