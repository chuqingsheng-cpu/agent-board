import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
  HttpException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AUTH_CONFIG, type AuthConfig } from './auth.config';
import { AdminGuard, SESSION_COOKIE } from './guards';
import { LoginLimiter } from './login.limiter';
import { verifyPassword } from './password';
import { signSession } from './token';

const WEEK = 7 * 24 * 3600;

@Controller('api/admin')
export class AuthController {
  constructor(
    @Inject(AUTH_CONFIG) private readonly cfg: AuthConfig,
    private readonly limiter: LoginLimiter,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: { username?: string; password?: string },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = `${req.ip}|${body.username ?? ''}`;
    const wait = await this.limiter.lockedFor(key);
    if (wait) throw new HttpException(`输错次数太多，请 ${Math.ceil(wait / 60)} 分钟后再试`, 429);
    const ok =
      body.username === this.cfg.username &&
      typeof body.password === 'string' &&
      (this.cfg.passwordHash
        ? await verifyPassword(body.password, this.cfg.passwordHash)
        : body.password === this.cfg.devPassword);
    if (!ok) {
      await this.limiter.fail(key);
      throw new HttpException('账号或密码不对', 401);
    }
    await this.limiter.ok(key);
    const value = signSession(
      { u: this.cfg.username, exp: Math.floor(Date.now() / 1000) + WEEK },
      this.cfg.sessionSecret,
    );
    res.cookie(SESSION_COOKIE, value, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.cfg.secureCookie,
      maxAge: WEEK * 1000,
      path: '/',
    });
    return { ok: true, username: this.cfg.username };
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AdminGuard)
  me(@Req() req: Request & { admin?: string }) {
    return { username: req.admin };
  }
}
