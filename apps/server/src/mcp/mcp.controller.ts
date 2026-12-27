import { Controller, Delete, Get, HttpException, Post, Req, Res, UseGuards } from '@nestjs/common';
import { TransitionError } from '@ab/shared';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { BoardError, createBoardServer, type BoardApi } from 'agent-board-mcp';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { AgentService } from '../agent/agent.service';
import type { AgentRow } from '../auth/agents.service';
import { AgentGuard, CurrentAgent } from '../auth/guards';

const STATUS: Record<TransitionError['code'], number> = {
  not_allowed: 403,
  not_owner: 403,
  conflict: 409,
  not_found: 404,
  invalid: 400,
};

/** 把服务里的报错转成 MCP 工具认得的 BoardError（找不到项目时带上能进的项目）。 */
function toBoardError(e: unknown): never {
  if (e instanceof TransitionError) throw new BoardError(e.message, STATUS[e.code], e.code);
  if (e instanceof ZodError) {
    throw new BoardError(
      e.issues.map((i) => `${i.path.join('.') || '参数'}：${i.message}`).join('；'),
      400,
      'invalid',
    );
  }
  if (e instanceof HttpException) {
    const r = e.getResponse() as { message?: string; error?: string; projects?: never };
    throw new BoardError(
      typeof r === 'string' ? r : (r.message ?? e.message),
      e.getStatus(),
      r.error ?? String(e.getStatus()),
      r.projects,
    );
  }
  throw e;
}

/**
 * 远程 MCP 端点（Streamable HTTP，无会话）。令牌放 Authorization: Bearer 头。
 * 每个请求新建一个 MCP 服务，工具直接调 AgentService，和 HTTP 接口规则完全一样。
 */
@Controller('mcp')
export class McpController {
  constructor(private readonly svc: AgentService) {}

  private api(a: AgentRow, origin: string): BoardApi {
    const s = this.svc;
    const raw: {
      [K in keyof BoardApi]: (...args: Parameters<NonNullable<BoardApi[K]>>) => unknown;
    } = {
      me: () => s.me(a),
      listProjects: () => s.listProjects(a),
      listTasks: (q) => s.listTasks(a, q),
      getTask: (t) => s.getTask(a, t),
      claim: (t) => s.claim(a, t),
      progress: (t, b) => s.progress(a, t, b),
      complete: (t, b) => s.complete(a, t, b),
      block: (t, b) => s.block(a, t, b),
      release: (t, r) => s.release(a, t, r),
      comment: (t, b) => s.comment(a, t, { body: b }),
      propose: (b) => s.propose(a, b),
      createSubtask: (p, b) => s.createSubtask(a, p, b),
      ask: (t, b) => s.ask(a, t, b),
      waitAnswer: (t, w) => s.waitAnswer(a, t, w),
      attach: (t, f) => s.attach(a, t, { name: f.name, mime: f.mime, data: Buffer.from(f.data) }),
      readAttachment: async (t, att) => {
        const r = await s.readAttachment(a, t, att);
        return r.url ? { ...r, url: origin + r.url } : r;
      },
    };
    const wrapped = Object.entries(raw).map(([k, fn]) => [
      k,
      async (...args: unknown[]) => {
        try {
          // 和 HTTP 接口返回的完全一样（时间变成 ISO 字符串）
          return JSON.parse(JSON.stringify(await (fn as (...x: unknown[]) => unknown)(...args)));
        } catch (e) {
          return toBoardError(e);
        }
      },
    ]);
    return Object.fromEntries(wrapped) as BoardApi;
  }

  @Post()
  @UseGuards(AgentGuard)
  async handle(@CurrentAgent() a: AgentRow, @Req() req: Request, @Res() res: Response) {
    const origin = `${req.protocol}://${req.get('host')}`;
    const server = createBoardServer(this.api(a, origin), { remote: true });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  /** 无会话模式不支持服务端推送和结束会话。 */
  @Get()
  @Delete()
  notAllowed(@Res() res: Response) {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: { code: -32000, message: '只支持 POST' },
        id: null,
      });
  }
}
