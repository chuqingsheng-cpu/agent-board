import {
  createParamDecorator,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { AgentsService, type AgentRow } from './agents.service';
import { AUTH_CONFIG, type AuthConfig } from './auth.config';
import { parseCookies, verifySession } from './token';

export const SESSION_COOKIE = 'ab_session';

type Req = Request & { agent?: AgentRow; admin?: string };

/** 网页管理员：校验会话 cookie。 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(AUTH_CONFIG) private readonly cfg: AuthConfig) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Req>();
    const s = verifySession(
      parseCookies(req.headers.cookie)[SESSION_COOKIE],
      this.cfg.sessionSecret,
    );
    if (!s) throw new UnauthorizedException('请先登录');
    req.admin = s.u;
    return true;
  }
}

/** agent：校验 Authorization: Bearer <令牌>。 */
@Injectable()
export class AgentGuard implements CanActivate {
  constructor(private readonly agents: AgentsService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Req>();
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const agent = m ? await this.agents.byToken(m[1]) : null;
    if (!agent) throw new UnauthorizedException('令牌无效或 agent 已停用');
    req.agent = agent;
    return true;
  }
}

/** 在 agent 接口里拿当前 agent。 */
export const CurrentAgent = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Req>().agent!,
);
