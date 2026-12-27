import { describe, expect, it } from 'vitest';
import { migrate, rollbackLast } from '../src/db/migrate';
import { testDb } from './helpers';

describe('迁移', () => {
  it('up → 全部 down → up 都能跑，重复执行不报错', async () => {
    const db = await testDb();
    expect(await migrate(db)).toEqual([]); // 已经跑过
    const all: string[] = [];
    for (let n = await rollbackLast(db); n; n = await rollbackLast(db)) all.push(n);
    expect(all).toEqual([
      '007_attachments',
      '006_questions',
      '005_steps_default',
      '004_subtasks',
      '003_login_attempts',
      '002_agent_token_tail',
      '001_init',
    ]);
    const [t] = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'ab_tasks'",
    );
    expect(t.n).toBe(0);
    expect(await migrate(db)).toEqual([
      '001_init',
      '002_agent_token_tail',
      '003_login_attempts',
      '004_subtasks',
      '005_steps_default',
      '006_questions',
      '007_attachments',
    ]);
    await db.close();
  });
});
