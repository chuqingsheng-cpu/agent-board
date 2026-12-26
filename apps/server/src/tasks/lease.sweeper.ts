import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { TaskStore } from './task.store';

/** 每 60 秒把租约过期的任务放回可领取。LEASE_SWEEP=off 时不启动（测试用）。 */
@Injectable()
export class LeaseSweeper implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly log = new Logger('LeaseSweeper');

  constructor(private readonly store: TaskStore) {}

  onModuleInit() {
    if (process.env.LEASE_SWEEP === 'off') return;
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
