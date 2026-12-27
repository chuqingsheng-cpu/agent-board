import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Inject,
  MessageEvent,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  Sse,
  UseGuards,
} from '@nestjs/common';
import {
  AnswerBody,
  SUBTASK_MODES,
  SubtaskBody,
  TASK_STATUSES,
  TransitionError,
  type TaskAction,
} from '@ab/shared';
import type { Request, Response } from 'express';
import { interval, map, merge, type Observable } from 'rxjs';
import { z } from 'zod';
import { AgentsService, type AgentRow } from '../auth/agents.service';
import { AdminGuard } from '../auth/guards';
import { maskToken } from '../auth/token';
import { DB } from '../db/db.module';
import type { Db } from '../db/db';
import { EventBus } from '../events/event-bus';
import { ProjectsService, projectDto } from '../projects/projects.service';
import { AttachmentStore } from '../tasks/attachment.store';
import { sendAttachment, uploaded } from '../tasks/attachment.http';
import { eventDto, taskDto } from '../tasks/task.dto';
import { TaskStore } from '../tasks/task.store';
import { SUB_COLUMNS } from '../tasks/task.queries';
import { HUMAN, codeOf, type TaskRow } from '../tasks/task.types';
import { OverviewService } from './overview.service';

const uuid = z.string().uuid();
const priority = z.enum(['P0', 'P1', 'P2']);
const subtaskMode = z.enum(SUBTASK_MODES);

const ProjectCreate = z.object({
  name: z.string().trim().min(1).max(50),
  summary: z.string().max(200).optional(),
  repoUrls: z.array(z.string().max(300)).max(10).optional(),
  subtaskMode: subtaskMode.optional(),
});
const ProjectPatch = ProjectCreate.partial().extend({
  status: z.enum(['active', 'paused', 'archived']).optional(),
});
const AgentCreate = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.string().optional(),
  projectIds: z.array(uuid).default([]),
});
const AgentPatch = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  projectIds: z.array(uuid).optional(),
  disabled: z.boolean().optional(),
});
const TaskFields = {
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).optional(),
  acceptance: z.string().max(5000).optional(),
  priority: priority.optional(),
  labels: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
  assigneeAgentId: uuid.nullable().optional(),
  /** 空 = 跟项目走 */
  subtaskMode: subtaskMode.nullable().optional(),
};
const TaskCreate = z.object({
  projectId: uuid,
  mode: z.enum(['draft', 'submit', 'publish']).default('draft'),
  ...TaskFields,
});
const TaskPatch = z
  .object({ ...TaskFields, title: TaskFields.title.optional() })
  .extend({ expectedVersion: z.number().int().optional() });
const HUMAN_ACTIONS = [
  'submit',
  'publish',
  'approve',
  'reject',
  'unpublish',
  'take_back',
  'resume',
  'reopen',
  'finish',
  'cancel',
] as const satisfies readonly TaskAction[];
const ActionBody = z.object({
  message: z.string().trim().max(2000).optional(),
  expectedVersion: z.number().int().optional(),
  assigneeAgentId: uuid.nullable().optional(),
});
/** 退回和重开要写意见：意见会交给 agent。 */
const NEEDS_MESSAGE: TaskAction[] = ['reject', 'reopen', 'finish'];

/** 网页（你）用的接口，都要登录。 */
@Controller('api/admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly overview: OverviewService,
    private readonly projects: ProjectsService,
    private readonly agents: AgentsService,
    private readonly store: TaskStore,
    private readonly bus: EventBus,
    private readonly attachments: AttachmentStore,
  ) {}

  // ---------- 首页 ----------

  @Get('overview')
  getOverview() {
    return this.overview.get();
  }

  /**
   * 实时推送：任何任务变化都推一条；每 25 秒一个心跳，防止网关断开空闲连接。
   * 云函数上（REALTIME=poll）没有常驻进程，返回 204，网页改用 /api/admin/events 定时拉。
   */
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    if (process.env.REALTIME === 'poll') throw new HttpException('', 204);
    return merge(
      this.bus.events$.pipe(map((e) => ({ type: 'change', data: e }) as MessageEvent)),
      interval(25_000).pipe(map(() => ({ type: 'ping', data: {} }) as MessageEvent)),
    );
  }

  /**
   * 定时拉取用：从数据库读 after 之后的任务事件，形状和推送的一样。
   * 不带 after 时只返回当前的游标，不返回事件（网页第一次拉用）。
   */
  @Get('events')
  async events(@Query('after') after?: string) {
    if (!after || !/^\d+$/.test(after)) {
      const [r] = await this.db.query<{ max: string | number | null }>(
        'SELECT max(id) AS max FROM ab_task_events',
      );
      return { cursor: String(r?.max ?? 0), events: [] };
    }
    const rows = await this.db.query<{
      id: string | number;
      at: Date;
      type: string;
      actor_type: 'human' | 'agent' | 'system';
      actor_id: string | null;
      message: string | null;
      task_id: string;
      seq: string | number;
      parent_seq: string | number | null;
      sub_no: number | null;
      title: string;
      project_id: string;
      agent_name: string | null;
    }>(
      `SELECT e.id, e.at, e.type, e.actor_type, e.actor_id, e.message,
              t.id AS task_id, t.seq, t.parent_seq, t.sub_no, t.title, t.project_id, a.name AS agent_name
         FROM ab_task_events e
         JOIN ab_tasks t ON t.id = e.task_id
         LEFT JOIN ab_agents a ON a.id::text = e.actor_id
        WHERE e.id > $1
        ORDER BY e.id
        LIMIT 200`,
      [after],
    );
    return {
      cursor: rows.length ? String(rows[rows.length - 1].id) : after,
      events: rows.map((r) => ({
        kind: 'task',
        type: r.type,
        taskId: r.task_id,
        taskCode: codeOf(r),
        taskTitle: r.title,
        projectId: r.project_id,
        agentId: r.actor_type === 'agent' ? (r.actor_id ?? undefined) : undefined,
        agentName: r.agent_name ?? undefined,
        actorType: r.actor_type,
        message: r.message ?? undefined,
        at: new Date(r.at).toISOString(),
      })),
    };
  }

  // ---------- 项目 ----------

  @Get('projects')
  async listProjects(@Query('archived') archived?: string) {
    return { projects: (await this.projects.list(archived === '1')).map(projectDto) };
  }

  @Post('projects')
  async createProject(@Body() body: unknown) {
    const p = await this.projects.create(ProjectCreate.parse(body));
    this.bus.emit({ kind: 'project', type: 'created', projectId: p.id });
    return { project: projectDto(p) };
  }

  @Patch('projects/:id')
  async updateProject(@Param('id') id: string, @Body() body: unknown) {
    const p = await this.projects.update(id, ProjectPatch.parse(body));
    this.bus.emit({ kind: 'project', type: 'updated', projectId: p.id });
    return { project: projectDto(p) };
  }

  // ---------- agents ----------

  @Get('agents')
  async listAgents() {
    const [agents, stats] = await Promise.all([
      this.agents.list(),
      this.db.query<{ agent: string; doing: string[]; done: number }>(
        `SELECT a.id AS agent,
                COALESCE(array_agg(t.id) FILTER (WHERE t.status IN ('in_progress','blocked')
                                                 AND t.claimed_by_agent_id = a.id), '{}') AS doing,
                (SELECT count(*)::int FROM ab_task_events e
                  WHERE e.actor_id = a.id::text AND e.type = 'complete') AS done
           FROM ab_agents a LEFT JOIN ab_tasks t ON t.claimed_by_agent_id = a.id
          GROUP BY a.id`,
      ),
    ]);
    return {
      agents: agents.map((a) => {
        const s = stats.find((x) => x.agent === a.id);
        return { ...agentDto(a), currentTaskIds: s?.doing ?? [], completedCount: s?.done ?? 0 };
      }),
    };
  }

  /** 新建 agent：令牌明文只在这次返回。 */
  @Post('agents')
  async createAgent(@Body() body: unknown) {
    const { agent, token } = await this.agents.create(AgentCreate.parse(body));
    this.bus.emit({ kind: 'agent', type: 'created', agentId: agent.id });
    return { agent: agentDto(agent), token };
  }

  @Patch('agents/:id')
  async updateAgent(@Param('id') id: string, @Body() body: unknown) {
    const agent = await this.agents.update(id, AgentPatch.parse(body));
    this.bus.emit({ kind: 'agent', type: 'updated', agentId: id });
    return { agent: agentDto(agent) };
  }

  @Post('agents/:id/reset-token')
  @HttpCode(200)
  async resetToken(@Param('id') id: string) {
    const { agent, token } = await this.agents.resetToken(id);
    return { agent: agentDto(agent), token };
  }

  // ---------- 任务 ----------

  @Get('tasks')
  async listTasks(@Query('project') project?: string, @Query('status') status?: string) {
    const statuses = (status ?? '')
      .split(',')
      .filter((s) => (TASK_STATUSES as readonly string[]).includes(s));
    const rows = await this.db.query<TaskRow>(
      `SELECT t.*, ${SUB_COLUMNS} FROM ab_tasks t
        WHERE ($1::uuid IS NULL OR t.project_id = $1)
          AND (cardinality($2::text[]) = 0 OR t.status = ANY ($2::text[]))
        ORDER BY array_position(ARRAY['P0','P1','P2'], t.priority), t.updated_at DESC
        LIMIT 1000`,
      [project && uuid.safeParse(project).success ? project : null, statuses],
    );
    return { tasks: rows.map(taskDto) };
  }

  /** 审核队列：所有项目的待审核任务，带项目名、提议者、来源任务编号。 */
  @Get('review')
  async review() {
    const rows = await this.db.query<
      TaskRow & {
        project_name: string;
        creator_name: string | null;
        origin_seq: number | null;
        parent_title: string | null;
      }
    >(
      `SELECT t.*, p.name AS project_name, c.name AS creator_name, o.seq AS origin_seq,
              par.title AS parent_title
         FROM ab_tasks t
         JOIN ab_projects p ON p.id = t.project_id AND p.status <> 'archived'
         LEFT JOIN ab_agents c ON c.id = t.created_by_agent_id
         LEFT JOIN ab_tasks o ON o.id = t.origin_task_id
         LEFT JOIN ab_tasks par ON par.id = t.parent_id
        WHERE t.status = 'review'
        ORDER BY p.created_at, COALESCE(t.parent_seq, t.seq), COALESCE(t.sub_no, 0)`,
    );
    return {
      tasks: rows.map((t) => ({
        ...taskDto(t),
        projectName: t.project_name,
        proposedBy: t.creator_name,
        originCode: t.origin_seq ? codeOf({ seq: t.origin_seq }) : null,
        parentTitle: t.parent_title,
      })),
    };
  }

  /** 等你确认：所有项目里开着的问题，带项目名、提问的 agent。 */
  @Get('questions')
  async questions() {
    const rows = await this.db.query<TaskRow & { project_name: string; agent_name: string | null }>(
      `SELECT t.*, p.name AS project_name, a.name AS agent_name
         FROM ab_tasks t
         JOIN ab_projects p ON p.id = t.project_id AND p.status <> 'archived'
         LEFT JOIN ab_agents a ON a.id = t.claimed_by_agent_id
        WHERE t.status = 'in_progress' AND t.question->>'status' = 'open'
        ORDER BY t.question->>'askedAt'`,
    );
    return {
      tasks: rows.map((t) => ({
        ...taskDto(t),
        projectName: t.project_name,
        agentName: t.agent_name,
      })),
    };
  }

  /** 回答 agent 的问题，答案送回给它。 */
  @Post('tasks/:id/answer')
  @HttpCode(200)
  async answer(@Param('id') id: string, @Body() body: unknown) {
    const b = AnswerBody.parse(body);
    await this.mustGet(id);
    return { task: taskDto(await this.store.answer(id, b)) };
  }

  @Get('tasks/:id')
  async getTask(@Param('id') id: string) {
    const t = await this.mustGet(id);
    const [events, subs, mode, attachments] = await Promise.all([
      this.store.events(id),
      t.parent_id ? Promise.resolve([]) : this.store.subtasks(id),
      this.store.mode(t),
      this.attachments.list(id),
    ]);
    return {
      attachments,
      task: taskDto(t),
      subtaskMode: mode,
      subtasks: subs.map(taskDto),
      events: events.map(eventDto),
    };
  }

  // ---------- 附件 ----------

  /** 上传附件：请求体是文件原始内容，?name=文件名。 */
  @Post('tasks/:id/attachments')
  @HttpCode(201)
  async attach(@Param('id') id: string, @Req() req: Request) {
    await this.mustGet(id);
    return { attachment: await this.attachments.add(id, HUMAN, uploaded(req)) };
  }

  /** 看 / 下载附件：?download=1 下载；图片直接显示，别的都当下载。 */
  @Get('attachments/:aid')
  async getAttachment(
    @Param('aid') aid: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ) {
    const row = await this.attachments.get(aid);
    if (!row) throw new TransitionError('附件不存在', 'not_found');
    const [dto] = (await this.attachments.list(row.task_id)).filter((x) => x.id === aid);
    sendAttachment(res, dto, await this.attachments.content(row), download === '1');
  }

  @Delete('attachments/:aid')
  deleteAttachment(@Param('aid') aid: string) {
    return this.attachments.remove(aid, HUMAN);
  }

  @Post('tasks')
  async createTask(@Body() body: unknown) {
    const b = TaskCreate.parse(body);
    const t = await this.store.createByHuman(
      {
        projectId: b.projectId,
        title: b.title,
        descriptionMd: b.description,
        acceptanceMd: b.acceptance,
        priority: b.priority,
        labels: b.labels,
        assigneeAgentId: b.assigneeAgentId,
        subtaskMode: b.subtaskMode,
      },
      b.mode,
    );
    return { task: taskDto(t) };
  }

  /** 你在一个任务下加子任务：直接可领取。 */
  @Post('tasks/:id/subtasks')
  async createSubtask(@Param('id') id: string, @Body() body: unknown) {
    const b = SubtaskBody.extend({ assigneeAgentId: uuid.nullable().optional() }).parse(body);
    await this.mustGet(id);
    let t = await this.store.createSubtask(id, HUMAN, b);
    if (b.assigneeAgentId) t = await this.store.edit(t.id, { assigneeAgentId: b.assigneeAgentId });
    return { task: taskDto(t) };
  }

  @Patch('tasks/:id')
  async editTask(@Param('id') id: string, @Body() body: unknown) {
    const b = TaskPatch.parse(body);
    const t = await this.store.edit(
      id,
      {
        title: b.title,
        descriptionMd: b.description,
        acceptanceMd: b.acceptance,
        priority: b.priority,
        labels: b.labels,
        assigneeAgentId: b.assigneeAgentId,
        subtaskMode: b.subtaskMode,
      },
      b.expectedVersion,
    );
    return { task: taskDto(t) };
  }

  /** 审核、退回、发布、撤回、收回、恢复、重开、取消。 */
  @Post('tasks/:id/actions/:action')
  @HttpCode(200)
  async act(@Param('id') id: string, @Param('action') action: string, @Body() body: unknown) {
    if (!(HUMAN_ACTIONS as readonly string[]).includes(action)) {
      throw new TransitionError(`没有这个操作：${action}`, 'invalid');
    }
    const a = action as (typeof HUMAN_ACTIONS)[number];
    const b = ActionBody.parse(body ?? {});
    if (NEEDS_MESSAGE.includes(a) && !b.message) {
      throw new TransitionError('退回和重开要写意见，agent 会看到', 'invalid');
    }
    await this.mustGet(id);
    const t = await this.store.act(id, HUMAN, a, b);
    return { task: taskDto(t) };
  }

  @Post('tasks/:id/comments')
  async comment(@Param('id') id: string, @Body() body: unknown) {
    const { body: text } = z.object({ body: z.string().trim().min(1).max(5000) }).parse(body);
    await this.mustGet(id);
    await this.store.comment(id, HUMAN, text);
    return { ok: true };
  }

  private async mustGet(id: string) {
    const t = uuid.safeParse(id).success ? await this.store.get(id) : null;
    if (!t) throw new TransitionError('任务不存在', 'not_found');
    return t;
  }
}

const ONLINE_MS = 10 * 60_000;

const agentDto = (a: AgentRow) => ({
  id: a.id,
  name: a.name,
  kind: a.kind,
  projectIds: a.project_ids,
  token: a.token_tail ? maskToken(a.token_tail) : null,
  lastSeenAt: a.last_seen_at,
  online: !a.disabled_at && !!a.last_seen_at && Date.now() - a.last_seen_at.getTime() < ONLINE_MS,
  disabled: !!a.disabled_at,
  createdAt: a.created_at,
});
