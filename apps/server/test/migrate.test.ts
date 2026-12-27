import { describe, expect, it } from 'vitest';
import { migrate, rollbackLast } from '../src/db/migrate';
import { TaskStore } from '../src/tasks/task.store';
import { seed, testDb } from './helpers';

describe('迁移', () => {
  it('up → 全部 down → up 都能跑，重复执行不报错', async () => {
    const db = await testDb();
    expect(await migrate(db)).toEqual([]); // 已经跑过
    const all: string[] = [];
    for (let n = await rollbackLast(db); n; n = await rollbackLast(db)) all.push(n);
    expect(all).toEqual([
      '008_followups_ready',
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
      '008_followups_ready',
    ]);
    await db.close();
  });
});

describe('008：完成报告里的后续任务不用审', () => {
  it('还在待审核的后续任务放到可领取；agent 别的提议不动', async () => {
    const db = await testDb();
    const ids = await seed(db);
    const store = new TaskStore(db);
    const origin = await store.createByHuman({ projectId: ids.p1, title: '原任务' }, 'publish');
    const follow = await store.proposeByAgent(ids.a1, {
      projectId: ids.p1,
      originId: origin.id,
      title: '后续',
      descriptionMd: '来自 T-0001 的完成报告。',
    });
    const idea = await store.proposeByAgent(ids.a1, {
      projectId: ids.p1,
      originId: origin.id,
      title: '别的想法',
    });
    expect(await rollbackLast(db)).toBe('008_followups_ready');
    expect(await migrate(db)).toEqual(['008_followups_ready']);
    expect((await store.get(follow.id))!.status).toBe('ready');
    expect((await store.get(idea.id))!.status).toBe('review');
    expect((await store.events(follow.id)).map((e) => e.type)).toEqual(['proposed', 'publish']);
    await db.close();
  });
});
