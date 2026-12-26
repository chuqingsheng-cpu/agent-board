import { describe, expect, it } from 'vitest';
import { migrate, rollbackLast } from '../src/db/migrate';
import { testDb } from './helpers';

describe('迁移', () => {
  it('up → down → up 都能跑，重复执行不报错', async () => {
    const db = await testDb();
    expect(await migrate(db)).toEqual([]); // 已经跑过
    expect(await rollbackLast(db)).toBe('001_init');
    const [t] = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'ab_tasks'",
    );
    expect(t.n).toBe(0);
    expect(await migrate(db)).toEqual(['001_init']);
    await db.close();
  });
});
