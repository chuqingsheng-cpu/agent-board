import { describe, expect, it } from 'vitest';
import {
  CloudbaseRpcDb,
  CloudbaseRpcError,
  formatPgLiteral,
  hasResultRows,
  interpolatePgParams,
} from '../src/db/cloudbase-rpc';
import { fakeCloudbaseDb } from './helpers';

describe('CloudBase 驱动', () => {
  it('参数安全地转成字面量：引号、换行、数组、对象、日期、空值', () => {
    expect(formatPgLiteral("it's")).toBe("'it''s'");
    expect(formatPgLiteral('a\nb')).toBe("E'a\\nb'");
    expect(formatPgLiteral(['x', 'y"z'])).toBe(`'{"x","y\\"z"}'`);
    expect(formatPgLiteral({ k: 1 })).toBe(`'{"k":1}'::jsonb`);
    expect(formatPgLiteral(new Date('2026-12-26T00:00:00Z'))).toBe(
      "'2026-12-26T00:00:00.000Z'::timestamptz",
    );
    expect(formatPgLiteral(null)).toBe('NULL');
    expect(() => formatPgLiteral('a\0b')).toThrow();
  });

  it('不替换字符串和注释里的 $1；少给参数报错', () => {
    expect(interpolatePgParams("SELECT '$1', $1 -- $2\n", ["x'"])).toBe(
      "SELECT '$1', 'x''' -- $2\n",
    );
    expect(() => interpolatePgParams('SELECT $2', [1])).toThrow();
    expect(hasResultRows('UPDATE t SET a = 1 RETURNING *')).toBe(true);
    expect(hasResultRows("INSERT INTO t VALUES ('returning')")).toBe(false);
  });

  it('注入的内容只当字符串存进去', async () => {
    const db = await fakeCloudbaseDb();
    await db.query('CREATE TABLE x (v text)');
    const evil = "'); DROP TABLE x; --";
    await db.query('INSERT INTO x VALUES ($1)', [evil]);
    expect(await db.query('SELECT v FROM x')).toEqual([{ v: evil }]);
    await db.close();
  });

  it('batch 是一个事务：中间一条出错，前面的也不生效', async () => {
    const db = await fakeCloudbaseDb();
    await db.query('CREATE TABLE y (v int PRIMARY KEY)');
    await expect(
      db.batch([
        { sql: 'INSERT INTO y VALUES ($1)', params: [1] },
        { sql: 'INSERT INTO y VALUES ($1)', params: [1] },
      ]),
    ).rejects.toBeInstanceOf(CloudbaseRpcError);
    expect(await db.query('SELECT * FROM y')).toEqual([]);
    await db.close();
  });

  it('网关报错时带上状态码和错误码', async () => {
    const db = new CloudbaseRpcDb({
      envId: 'e',
      apiKey: 'k',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ code: 'DATABASE_42P01', message: 'relation does not exist' }),
          {
            status: 400,
          },
        )) as unknown as typeof fetch,
    });
    await expect(db.query('SELECT 1')).rejects.toMatchObject({ status: 400, code: '42P01' });
  });
});
