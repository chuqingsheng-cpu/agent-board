import { Inject, Injectable } from '@nestjs/common';
import type { Db } from '../db/db';
import { DB } from '../db/db.module';

/**
 * 同一个来源（IP + 账号）连续输错 5 次，锁 15 分钟。
 * 计数放数据库：云函数有多个实例、空闲时缩到 0，放内存锁不住。
 */
@Injectable()
export class LoginLimiter {
  readonly max = 5;
  readonly lockMinutes = 15;
  constructor(@Inject(DB) private readonly db: Db) {}

  /** 还要锁多少秒，0 = 没锁。 */
  async lockedFor(key: string): Promise<number> {
    const [r] = await this.db.query<{ s: number }>(
      `SELECT CEIL(EXTRACT(EPOCH FROM (locked_until - now())))::int AS s
         FROM ab_login_attempts WHERE key = $1 AND locked_until > now()`,
      [key],
    );
    return r?.s ?? 0;
  }

  /** 记一次失败；到第 5 次就锁住并清零计数。一条语句完成，多实例同时失败也不会少算。 */
  async fail(key: string) {
    await this.db.query(
      `INSERT INTO ab_login_attempts AS a (key, failures) VALUES ($1, 1)
       ON CONFLICT (key) DO UPDATE SET
         failures     = CASE WHEN a.failures + 1 >= $2 THEN 0 ELSE a.failures + 1 END,
         locked_until = CASE WHEN a.failures + 1 >= $2 THEN now() + make_interval(mins => $3::int)
                             ELSE a.locked_until END,
         updated_at   = now()`,
      [key, this.max, this.lockMinutes],
    );
  }

  async ok(key: string) {
    await this.db.query('DELETE FROM ab_login_attempts WHERE key = $1', [key]);
  }

  /** 定时任务顺手清掉一天没动过的记录。 */
  async cleanup() {
    await this.db.query(
      `DELETE FROM ab_login_attempts
        WHERE updated_at < now() - interval '1 day' AND (locked_until IS NULL OR locked_until < now())`,
    );
  }
}
