import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AgentRow } from '../auth/agents.service';
import { AgentGuard, CurrentAgent } from '../auth/guards';
import { sendAttachment, uploaded } from '../tasks/attachment.http';
import { AgentService } from './agent.service';

/**
 * agent 用的 HTTP 接口。命令行 board 和本地 MCP 包调这里；远程 MCP 直接调 AgentService。
 * 任务参数 :id 可以是 id，也可以是编号 T-0042。
 */
@Controller('api/agent')
@UseGuards(AgentGuard)
export class AgentController {
  constructor(private readonly svc: AgentService) {}

  @Get('projects')
  listProjects(@CurrentAgent() a: AgentRow) {
    return this.svc.listProjects(a);
  }

  @Get('tasks')
  listTasks(
    @CurrentAgent() a: AgentRow,
    @Query('project') project?: string,
    @Query('repo_url') repoUrl?: string,
    @Query('status') status?: string,
  ) {
    return this.svc.listTasks(a, { project, repoUrl, status });
  }

  @Get('tasks/:id')
  getTask(@CurrentAgent() a: AgentRow, @Param('id') id: string) {
    return this.svc.getTask(a, id);
  }

  @Post('tasks/:id/claim')
  @HttpCode(200)
  claim(@CurrentAgent() a: AgentRow, @Param('id') id: string) {
    return this.svc.claim(a, id);
  }

  @Post('tasks/:id/progress')
  @HttpCode(200)
  progress(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.progress(a, id, body);
  }

  @Post('tasks/:id/complete')
  @HttpCode(200)
  complete(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.complete(a, id, body);
  }

  @Post('tasks/:id/block')
  @HttpCode(200)
  block(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.block(a, id, body);
  }

  @Post('tasks/:id/release')
  @HttpCode(200)
  release(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.svc.release(a, id, body?.reason);
  }

  @Post('tasks/:id/subtasks')
  @HttpCode(201)
  createSubtask(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.createSubtask(a, id, body);
  }

  @Post('tasks/:id/ask')
  @HttpCode(200)
  ask(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.ask(a, id, body);
  }

  /** 等回复：?wait=秒（最多 25）。 */
  @Get('tasks/:id/answer')
  waitAnswer(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Query('wait') wait?: string) {
    return this.svc.waitAnswer(a, id, wait === undefined ? 25 : Number(wait) || 0);
  }

  @Post('tasks/:id/comments')
  @HttpCode(201)
  comment(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Body() body: unknown) {
    return this.svc.comment(a, id, body);
  }

  @Post('tasks')
  @HttpCode(201)
  propose(@CurrentAgent() a: AgentRow, @Body() body: unknown) {
    return this.svc.propose(a, body);
  }

  /** 加附件：请求体是文件原始内容，?name=文件名，Content-Type 是文件类型。 */
  @Post('tasks/:id/attachments')
  @HttpCode(201)
  attach(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Req() req: Request) {
    return this.svc.attach(a, id, uploaded(req));
  }

  /** 读附件（按 id 或文件名）：文本类给内容，别的给下载地址。 */
  @Get('tasks/:id/attachments/:att')
  readAttachment(@CurrentAgent() a: AgentRow, @Param('id') id: string, @Param('att') att: string) {
    return this.svc.readAttachment(a, id, att);
  }

  @Get('tasks/:id/attachments/:att/raw')
  async rawAttachment(
    @CurrentAgent() a: AgentRow,
    @Param('id') id: string,
    @Param('att') att: string,
    @Res() res: Response,
  ) {
    const r = await this.svc.attachmentContent(a, id, att);
    sendAttachment(res, r.attachment, r.data, true);
  }
}
