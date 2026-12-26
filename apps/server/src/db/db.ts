import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

/** 数据库：线上 PostgreSQL（CloudBase PG 模式），本机和测试用内嵌 PGlite。接口一样。 */
export interface Db extends Queryable {
  /** 在一个事务里执行；fn 抛错就回滚。 */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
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

  close() {
    return this.pool.end();
  }
}

export class PgliteDb implements Db {
  constructor(private readonly pg: PGlite) {}

  /** dataDir 留空 = 纯内存（测试用）。 */
  static async open(dataDir?: string): Promise<PgliteDb> {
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

  close() {
    return this.pg.close();
  }
}
