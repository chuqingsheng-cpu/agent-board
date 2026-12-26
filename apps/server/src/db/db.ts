import type { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

/**
 * 数据库：本机和测试用内嵌 PGlite；线上用 CloudBase 共享版 PostgreSQL（经 HTTPS 调用，见 cloudbase-rpc.ts），
 * 也支持普通 PostgreSQL 直连。接口一样。
 */
export interface Db extends Queryable {
  /**
   * 在一个事务里执行；fn 抛错就回滚。CloudBase 驱动做不到交互式事务，这里只保证本进程串行，
   * 所以业务代码不能依赖它的原子性（任务状态变化都用带版本号的条件更新）。
   */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** 一组不需要返回值的语句，原子执行（三种驱动都是真事务）。 */
  batch(statements: { sql: string; params?: unknown[] }[]): Promise<void>;
  close(): Promise<void>;
}

export class PgDb implements Db {
  constructor(private readonly pool: Pool) {}

  static fromUrl(url: string): PgDb {
    return new PgDb(new Pool({ connectionString: url, max: 10 }));
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, params)).rows as T[];
  }

  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    const q: Queryable = {
      query: async <R>(sql: string, params: unknown[] = []) =>
        (await client.query(sql, params)).rows as R[],
    };
    try {
      await client.query('BEGIN');
      const out = await fn(q);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }

  batch(statements: { sql: string; params?: unknown[] }[]) {
    return this.tx(async (q) => {
      for (const x of statements) await q.query(x.sql, x.params);
    });
  }

  close() {
    return this.pool.end();
  }
}

export class PgliteDb implements Db {
  constructor(private readonly pg: PGlite) {}

  /** dataDir 留空 = 纯内存（测试用）。 */
  static async open(dataDir?: string): Promise<PgliteDb> {
    // 线上不装 PGlite，所以按需加载
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = dataDir ? new PGlite(dataDir) : new PGlite();
    await pg.waitReady;
    return new PgliteDb(pg);
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(sql, params)).rows;
  }

  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    return this.pg.transaction(async (t) =>
      fn({
        query: async <R>(sql: string, params: unknown[] = []) =>
          (await t.query<R>(sql, params)).rows,
      }),
    );
  }

  batch(statements: { sql: string; params?: unknown[] }[]) {
    return this.tx(async (q) => {
      for (const x of statements) await q.query(x.sql, x.params);
    });
  }

  close() {
    return this.pg.close();
  }
}
