import { TransitionError } from '@ab/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/db';
import { TaskStore } from '../src/tasks/task.store';
import { HUMAN, agentActor } from '../src/tasks/task.types';
import { seed, testDb } from './helpers';

let db: Db;
let store: TaskStore;
let ids: Awaited<ReturnType<typeof seed>>;

beforeEach(async () => {
  db = await testDb();
  store = new TaskStore(db);
  ids = await seed(db);
});
afterEach(() => db.close());

const publish = (extra: Record<string, unknown> = {}) =>
  store.createByHuman(
    { projectId: ids.p1, title: '加筛选', acceptanceMd: '- 数量正确', ...extra },
    'publish',
  );

async function code(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(TransitionError);
    return (e as TransitionError).code;
  }
  throw new Error('应该报错但没有');
}

describe('完整流程', () => {
  it('发布 → 领取 → 报进度 → 完成，每步都有事件，版本号递增', async () => {
    const t = await publish();
    expect(t.status).toBe('ready');
    expect(t.approved_at).toBeTruthy();

    const c = await store.claim(t.id, ids.a1);
    expect(c.status).toBe('in_progress');
    expect(c.claimed_by_agent_id).toBe(ids.a1);
    expect(c.lease_expires_at!.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);

    const p = await store.progress(t.id, ids.a1, '写完接口', 60);
    expect(p.progress_pct).toBe(60);
    expect(p.last_progress_msg).toBe('写完接口');

    const d = await store.act(t.id, agentActor(ids.a1), 'complete', {
      report: { summary: '做完了', tests: '6 个通过' },
    });
    expect(d.status).toBe('done');
    expect(d.report).toEqual({ summary: '做完了', tests: '6 个通过' });
    expect(d.done_at).toBeTruthy();
    expect(d.version).toBe(c.version + 1);

    const ev = await store.events(t.id);
    expect(ev.map((e) => e.type)).toEqual(['created', 'claim', 'progress', 'complete']);
    expect(ev[3]).toMatchObject({
      actor_type: 'agent',
      actor_id: ids.a1,
      from_status: 'in_progress',
      to_status: 'done',
    });
  });

  it('你建草稿 → 提交 → 退回 → 再提交 → 通过时指派', async () => {
    const t = await store.createByHuman({ projectId: ids.p1, title: '草稿' });
    expect(t.status).toBe('draft');
    await store.act(t.id, HUMAN, 'submit');
    expect((await store.act(t.id, HUMAN, 'reject', { message: '验收标准不清楚' })).status).toBe(
      'draft',
    );
    await store.act(t.id, HUMAN, 'submit');
    const ok = await store.act(t.id, HUMAN, 'approve', { assigneeAgentId: ids.a2 });
    expect(ok).toMatchObject({ status: 'ready', assignee_agent_id: ids.a2 });
    const ev = await store.events(t.id);
    expect(ev.find((e) => e.type === 'reject')?.message).toBe('验收标准不清楚');
  });

  it('agent 提议的任务进待审核，不能自己通过', async () => {
    const t = await store.proposeByAgent(ids.a1, { projectId: ids.p1, title: '补回滚脚本' });
    expect(t).toMatchObject({
      status: 'review',
      created_by_type: 'agent',
      created_by_agent_id: ids.a1,
    });
    expect(await code(store.act(t.id, agentActor(ids.a1), 'approve'))).toBe('not_allowed');
    expect(await code(store.claim(t.id, ids.a1))).toBe('conflict');
  });

  it('受阻 → 你恢复，默认仍指派给原 agent', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    expect(
      await code(
        store.act(t.id, agentActor(ids.a1), 'block', { block: { reason: '缺环境 ID', need: '' } }),
      ),
    ).toBe('invalid');
    const b = await store.act(t.id, agentActor(ids.a1), 'block', {
      block: { reason: '缺环境 ID', need: '请提供线上环境 ID' },
    });
    expect(b).toMatchObject({
      status: 'blocked',
      block: { reason: '缺环境 ID', need: '请提供线上环境 ID' },
    });
    const r = await store.act(t.id, HUMAN, 'resume', { message: '环境 ID 写在留言里了' });
    expect(r).toMatchObject({
      status: 'ready',
      assignee_agent_id: ids.a1,
      claimed_by_agent_id: null,
      block: null,
    });
    expect(await code(store.claim(t.id, ids.a2))).toBe('not_allowed');
    expect((await store.claim(t.id, ids.a1)).status).toBe('in_progress');
  });

  it('重开：清掉报告，旧报告留在事件里', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    await store.act(t.id, agentActor(ids.a1), 'complete', { report: { summary: 'v1' } });
    const r = await store.act(t.id, HUMAN, 'reopen', { message: '漏了分页' });
    expect(r).toMatchObject({
      status: 'ready',
      report: null,
      done_at: null,
      assignee_agent_id: ids.a1,
    });
    const ev = (await store.events(t.id)).at(-1)!;
    expect(ev.payload).toEqual({ previousReport: { summary: 'v1' } });
  });
});

describe('规则', () => {
  it('只有领取者能报进度、完成、放弃', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    expect(await code(store.progress(t.id, ids.a2, '我来'))).toBe('not_owner');
    expect(
      await code(store.act(t.id, agentActor(ids.a2), 'complete', { report: { summary: 'x' } })),
    ).toBe('not_owner');
    expect(await code(store.act(t.id, agentActor(ids.a2), 'release'))).toBe('not_owner');
  });

  it('完成报告必须有摘要', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    expect(
      await code(store.act(t.id, agentActor(ids.a1), 'complete', { report: { summary: ' ' } })),
    ).toBe('invalid');
  });

  it('你不能替 agent 标完成；已取消不能再动', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    expect(await code(store.act(t.id, HUMAN, 'complete', { report: { summary: 'x' } }))).toBe(
      'not_allowed',
    );
    await store.act(t.id, HUMAN, 'cancel');
    expect(await code(store.act(t.id, HUMAN, 'reopen'))).toBe('not_allowed');
  });

  it('草稿和待审核的任务领不到', async () => {
    const d = await store.createByHuman({ projectId: ids.p1, title: '草稿' });
    expect(await code(store.claim(d.id, ids.a1))).toBe('conflict');
  });

  it('指派给别人的领不到；没有项目权限的领不到；暂停项目领不到', async () => {
    const t = await publish({ assigneeAgentId: ids.a2 });
    expect(await code(store.claim(t.id, ids.a1))).toBe('not_allowed');
    const t2 = await publish();
    expect(await code(store.claim(t2.id, ids.outsider))).toBe('not_allowed');
    const t3 = await store.createByHuman({ projectId: ids.paused, title: '暂停项目' }, 'publish');
    expect(await code(store.claim(t3.id, ids.a1))).toBe('not_allowed');
  });

  it('停用的 agent 什么都做不了', async () => {
    const t = await publish();
    await db.query('UPDATE ab_agents SET disabled_at = now() WHERE id = $1', [ids.a1]);
    expect(await code(store.claim(t.id, ids.a1))).toBe('not_allowed');
  });

  it('乐观锁：版本号不对就拒绝', async () => {
    const t = await store.createByHuman({ projectId: ids.p1, title: 'x' });
    expect(await code(store.act(t.id, HUMAN, 'submit', { expectedVersion: t.version + 1 }))).toBe(
      'conflict',
    );
    expect((await store.act(t.id, HUMAN, 'submit', { expectedVersion: t.version })).status).toBe(
      'review',
    );
  });

  it('20 个并发领取同一个任务，只有 1 个成功', async () => {
    const t = await publish();
    const agents = [ids.a1, ids.a2];
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => store.claim(t.id, agents[i % 2])),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const claims = (await store.events(t.id)).filter((e) => e.type === 'claim');
    expect(claims).toHaveLength(1);
  });
});

describe('租约', () => {
  it('过期的任务放回可领取并记事件；没过期的不动', async () => {
    const t1 = await publish();
    const t2 = await publish();
    await store.claim(t1.id, ids.a1);
    await store.claim(t2.id, ids.a2);
    await db.query(
      "UPDATE ab_tasks SET lease_expires_at = now() - interval '1 minute' WHERE id = $1",
      [t1.id],
    );

    expect(await store.expireLeases()).toEqual([t1.id]);
    expect(await store.get(t1.id)).toMatchObject({
      status: 'ready',
      claimed_by_agent_id: null,
      lease_expires_at: null,
    });
    expect((await store.get(t2.id))!.status).toBe('in_progress');
    const ev = (await store.events(t1.id)).at(-1)!;
    expect(ev).toMatchObject({
      actor_type: 'system',
      type: 'lease_expired',
      from_status: 'in_progress',
      to_status: 'ready',
    });
    expect(ev.message).toContain('Claude Code');
  });

  it('报进度会续约', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    await db.query(
      "UPDATE ab_tasks SET lease_expires_at = now() + interval '1 minute' WHERE id = $1",
      [t.id],
    );
    const p = await store.progress(t.id, ids.a1, '还在做');
    expect(p.lease_expires_at!.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
  });

  it('领取和报进度更新 agent 的最近在线时间', async () => {
    const t = await publish();
    await store.claim(t.id, ids.a1);
    const [a] = await db.query<{ last_seen_at: Date | null }>(
      'SELECT last_seen_at FROM ab_agents WHERE id = $1',
      [ids.a1],
    );
    expect(a.last_seen_at).toBeTruthy();
  });
});
