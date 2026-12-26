import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { TaskStore } from './task.store';

/**
 * 常驻进程里每 60 秒把租约过期的任务放回可领取。
 * 云函数上（SERVERLESS=true）进程会被冻结，不用它，改由定时触发器调 POST /api/internal/cron。
 * LEASE_SWEEP=off 时也不启动（测试用）。
 */
@Injectable()
export class LeaseSweeper implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly log = new Logger('LeaseSweeper');

  constructor(private readonly store: TaskStore) {}

  onModuleInit() {
    if (process.env.LEASE_SWEEP === 'off' || process.env.SERVERLESS === 'true') return;
    this.timer = setInterval(() => void this.sweep(), 60_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep() {
    try {
      const ids = await this.store.expireLeases();
      if (ids.length) this.log.log(`收回 ${ids.length} 个租约过期的任务`);
    } catch (e) {
      this.log.error(e);
    }
  }
}
