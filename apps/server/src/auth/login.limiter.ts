/** 同一个来源连续输错 5 次，锁 15 分钟。只放内存：服务重启清零，单实例够用。 */
export class LoginLimiter {
  private fails = new Map<string, { n: number; until: number }>();
  constructor(
    private readonly max = 5,
    private readonly lockMs = 15 * 60_000,
  ) {}

  lockedFor(key: string, now = Date.now()): number {
    const f = this.fails.get(key);
    return f && f.until > now ? Math.ceil((f.until - now) / 1000) : 0;
  }

  fail(key: string, now = Date.now()) {
    const f = this.fails.get(key) ?? { n: 0, until: 0 };
    f.n += 1;
    if (f.n >= this.max) {
      f.until = now + this.lockMs;
      f.n = 0;
    }
    this.fails.set(key, f);
  }

  ok(key: string) {
    this.fails.delete(key);
  }
}
