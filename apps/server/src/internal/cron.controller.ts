import {
  Controller,
  HttpCode,
  Headers,
  NotFoundException,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { LoginLimiter } from '../auth/login.limiter';
import { TaskStore } from '../tasks/task.store';

const same = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * 定时任务入口：云函数上由定时触发器（cloudfunctions/ab-cron，每 5 分钟）调用。
 * 收回租约过期的任务，清理旧的登录失败记录。要带请求头 x-cron-secret = CRON_SECRET；没设 CRON_SECRET 时这个接口不存在。
 */
@Controller('api/internal')
export class CronController {
  constructor(
    private readonly store: TaskStore,
    private readonly limiter: LoginLimiter,
  ) {}

  @Post('cron')
  @HttpCode(200)
  async run(@Headers('x-cron-secret') secret?: string) {
    const want = process.env.CRON_SECRET;
    if (!want) throw new NotFoundException();
    if (!secret || !same(secret, want)) throw new UnauthorizedException('x-cron-secret 不对');
    const expired = await this.store.expireLeases();
    await this.limiter.cleanup();
    return { expired: expired.length };
  }
}
