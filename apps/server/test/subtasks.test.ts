import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsService } from '../src/auth/agents.service';
import type { Db } from '../src/db/db';
import { ProjectsService } from '../src/projects/projects.service';
import { TaskStore } from '../src/tasks/task.store';
import { HUMAN } from '../src/tasks/task.types';
import { ADMIN_PASSWORD, testApp } from './app';

let app: INestApplication;
let db: Db;
let store: TaskStore;
let p1: string;
let tokA: string, tokB: string, idA: string, idB: string;
let cookie: string;

beforeEach(async () => {
  ({ app, db } = await testApp());
  p1 = (await app.get(ProjectsService).create({ name: '序拍匠' })).id;
  const agents = app.get(AgentsService);
  const a = await agents.create({ name: 'Claude Code', projectIds: [p1] });
  const b = await agents.create({ name: 'Codex', projectIds: [p1] });
  ({ token: tokA } = a);
  ({ token: tokB } = b);
  idA = a.agent.id;
  idB = b.agent.id;
  store = app.get(TaskStore);
  const res = await request(app.getHttpServer())
    .post('/api/admin/login')
    .send({ username: 'admin', password: ADMIN_PASSWORD });
  cookie = res.headers['set-cookie'][0];
});
afterEach(() => app.close());

const as = (tok: string) => ({
  get: (u: string) => request(app.getHttpServer()).get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, body: object = {}) =>
    request(app.getHttpServer()).post(u).set('Authorization', `Bearer ${tok}`).send(body),
});
const admin = {
  get: (u: string) => request(app.getHttpServer()).get(u).set('Cookie', cookie),
  post: (u: string, b: object = {}) =>
    request(app.getHttpServer()).post(u).set('Cookie', cookie).send(b),
  patch: (u: string, b: object = {}) =>
    request(app.getHttpServer()).patch(u).set('Cookie', cookie).send(b),
};

const sub = (title: string) => ({
  title,
  requirements: `${title}的要求`,
  acceptance: [`${title}能用`, '测试通过'],
});
const passAll = (title: string) => ({
  summary: `${title}做完了`,
  acceptanceResults: [
    { item: `${title}能用`, pass: true },
    { item: '测试通过', pass: true },
  ],
});

/** 你发布一个任务，A 领了。 */
async function parentClaimedByA(mode?: 'off' | 'auto' | 'review') {
  const t = await store.createByHuman(
    { projectId: p1, title: '批次分享 L11', subtaskMode: mode ?? null },
    'publish',
  );
  await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
  return t;
}

const later = (min: number) => new Date(Date.now() + min * 60_000);

describe('自动开始', () => {
  it('子任务直接归拆它的 agent，编号跟在父任务后面，别的 agent 领不到', async () => {
    const t = await parentClaimedByA('auto');
    const code = `T-${String(t.seq).padStart(4, '0')}`;
    const r1 = await as(tokA).post(`/api/agent/tasks/${code}/subtasks`, sub('起服务')).expect(201);
    const r2 = await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('二维码')).expect(201);
    expect(r1.body).toMatchObject({
      mode: 'auto',
      task: { code: `${code}-1`, status: 'in_progress', claimedByAgentId: idA, parentCode: code },
    });
    expect(r1.body.task.acceptance).toBe('起服务能用\n测试通过');
    expect(r2.body.task.code).toBe(`${code}-2`);

    // 编号能找到
    await as(tokA).get(`/api/agent/tasks/${code}-2`).expect(200);
    // B 看得到但领不到（不是可领取）
    await as(tokB).post(`/api/agent/tasks/${code}-2/claim`).expect(409);

    // 父任务详情带子任务
    const d = await as(tokA).get(`/api/agent/tasks/${t.id}`).expect(200);
    expect(d.body.subtaskMode).toBe('auto');
    expect(d.body.subtasks.map((x: { code: string }) => x.code)).toEqual([
      `${code}-1`,
      `${code}-2`,
    ]);
  });

  it('父任务要等子任务都完成才能交报告；子任务交报告要逐条写验收结果', async () => {
    const t = await parentClaimedByA('auto');
    const s1 = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('一')).expect(201))
      .body.task;
    const s2 = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('二')).expect(201))
      .body.task;

    const early = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/complete`, { summary: '做完了' })
      .expect(403);
    expect(early.body.message).toMatch(/还有 2 个子任务没完成/);
    expect(early.body.message).toContain(s1.code);

    await as(tokA).post(`/api/agent/tasks/${s1.id}/complete`, { summary: '没写验收' }).expect(400);
    await as(tokA).post(`/api/agent/tasks/${s1.id}/complete`, passAll('一')).expect(200);
    await as(tokA).post(`/api/agent/tasks/${s2.id}/complete`, passAll('二')).expect(200);
    const done = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/complete`, { summary: '全部做完' })
      .expect(200);
    expect(done.body.task.status).toBe('done');

    const ev = (await as(tokA).get(`/api/agent/tasks/${t.id}`)).body.events.map(
      (e: { type: string; message: string }) => `${e.type}:${e.message}`,
    );
    expect(ev).toContain(`subtask:完成子任务 ${s1.code}`);
  });

  it('做子任务时报进度，父任务和其他子任务一起续约', async () => {
    const t = await parentClaimedByA('auto');
    const s1 = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('一'))).body.task;
    await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('二'));
    await db.query("UPDATE ab_tasks SET lease_expires_at = now() + interval '1 minute'");
    await as(tokA).post(`/api/agent/tasks/${s1.id}/progress`, { message: '写到一半' }).expect(200);
    expect(await store.expireLeases(later(10))).toEqual([]);
  });

  it('agent 断线：父任务和自动开始的子任务一起收回，下一个领父任务的 agent 接手', async () => {
    const t = await parentClaimedByA('auto');
    const s1 = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('一'))).body.task;
    const expired = await store.expireLeases(later(40));
    expect(expired.sort()).toEqual([t.id, s1.id].sort());

    // 父任务没人领时，自动开始的子任务谁都领不到
    const res = await as(tokB).post(`/api/agent/tasks/${s1.id}/claim`).expect(403);
    expect(res.body.message).toMatch(/只归领着父任务的 agent/);
    const list = (await as(tokB).get('/api/agent/tasks?project=序拍匠')).body.tasks;
    expect(list.map((x: { id: string }) => x.id)).toEqual([t.id]);

    await as(tokB).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    const s = (await as(tokB).get(`/api/agent/tasks/${s1.id}`)).body.task;
    expect(s).toMatchObject({ status: 'in_progress', claimedByAgentId: idB });
  });
});

describe('项目默认是自动开始', () => {
  it('没设模式时，agent 拆的子任务直接归它，不进审核队列', async () => {
    const t = await parentClaimedByA();
    const r = await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('推送')).expect(201);
    expect(r.body).toMatchObject({ mode: 'auto', task: { status: 'in_progress' } });
    expect((await admin.get('/api/admin/review').expect(200)).body.tasks).toEqual([]);
  });
});

describe('等我分配', () => {
  it('子任务进待审核；你批准并指派给别的 agent；父任务等子任务时不会被收回', async () => {
    const t = await parentClaimedByA('review');
    const r = await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('推送')).expect(201);
    expect(r.body).toMatchObject({ mode: 'review', task: { status: 'review' } });
    const s = r.body.task;

    // 审核队列里有，带父任务标题
    const q = (await admin.get('/api/admin/review').expect(200)).body.tasks;
    expect(q[0]).toMatchObject({
      id: s.id,
      parentTitle: '批次分享 L11',
      proposedBy: 'Claude Code',
    });
    // 首页“需要你处理”里是子任务
    const ov = (await admin.get('/api/admin/overview').expect(200)).body;
    expect(ov.attention.find((x: { taskId: string }) => x.taskId === s.id).kind).toBe('subtask');

    // 等分配期间父任务不收回
    expect(await store.expireLeases(later(40))).toEqual([]);
    const list = (await admin.get(`/api/admin/tasks?project=${p1}`)).body.tasks;
    const pt = list.find((x: { id: string }) => x.id === t.id);
    expect(pt).toMatchObject({ paused: true, subtasks: { total: 1, done: 0, open: 1, review: 1 } });

    // 批准，交给 B
    await admin
      .post(`/api/admin/tasks/${s.id}/actions/approve`, { assigneeAgentId: idB })
      .expect(200);
    await as(tokA).post(`/api/agent/tasks/${s.id}/claim`).expect(403);
    await as(tokB).post(`/api/agent/tasks/${s.id}/claim`).expect(200);
    // B 在做：父任务还是不收回；B 自己的租约照常
    expect(await store.expireLeases(later(40))).toEqual([s.id]);
    await as(tokB).post(`/api/agent/tasks/${s.id}/claim`).expect(200);
    await as(tokB).post(`/api/agent/tasks/${s.id}/complete`, passAll('推送')).expect(200);

    // 子任务都完成：父任务重新开始算 30 分钟
    const [p] = await db.query<{ lease_expires_at: Date }>(
      'SELECT lease_expires_at FROM ab_tasks WHERE id = $1',
      [t.id],
    );
    expect(p.lease_expires_at.getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    expect(await store.expireLeases(later(40))).toEqual([t.id]);
  });

  it('驳回子任务就是取消它，父任务时间线记下原因', async () => {
    const t = await parentClaimedByA('review');
    const s = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('多余的'))).body.task;
    await admin
      .post(`/api/admin/tasks/${s.id}/actions/reject`, { message: '不用做这个' })
      .expect(200);
    const d = (await admin.get(`/api/admin/tasks/${t.id}`)).body;
    expect(d.subtasks[0].status).toBe('cancelled');
    expect(d.events.map((e: { message: string }) => e.message)).toContain(
      `驳回子任务 ${s.code}：不用做这个`,
    );
    // 父任务可以交报告了
    await as(tokA).post(`/api/agent/tasks/${t.id}/complete`, { summary: '好了' }).expect(200);
  });
});

describe('限制', () => {
  it('不允许模式、别人的任务、子任务再拆、超过 20 个都会被拒', async () => {
    const off = await parentClaimedByA('off');
    const r = await as(tokA).post(`/api/agent/tasks/${off.id}/subtasks`, sub('x')).expect(403);
    expect(r.body.message).toMatch(/不允许拆子任务/);

    const t = await parentClaimedByA('auto');
    await as(tokB).post(`/api/agent/tasks/${t.id}/subtasks`, sub('x')).expect(403);
    const s = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('x'))).body.task;
    const nested = await as(tokA).post(`/api/agent/tasks/${s.id}/subtasks`, sub('y')).expect(403);
    expect(nested.body.message).toMatch(/子任务不能再拆/);

    await as(tokA)
      .post(`/api/agent/tasks/${t.id}/subtasks`, { title: '没写验收', requirements: 'x' })
      .expect(400);

    for (let i = 2; i <= 20; i++) {
      await as(tokA)
        .post(`/api/agent/tasks/${t.id}/subtasks`, sub(`第${i}个`))
        .expect(201);
    }
    const over = await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('21')).expect(403);
    expect(over.body.message).toMatch(/最多 20 个/);
  });

  it('项目默认模式可以改，任务上的设置优先', async () => {
    await admin.patch(`/api/admin/projects/${p1}`, { subtaskMode: 'off' }).expect(200);
    const t = await parentClaimedByA();
    await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('x')).expect(403);
    await admin.patch(`/api/admin/tasks/${t.id}`, { subtaskMode: 'auto' }).expect(200);
    const r = await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('x')).expect(201);
    expect(r.body.mode).toBe('auto');
  });
});

describe('你在网页上', () => {
  it('加子任务直接可领取；取消父任务时没完成的子任务一起取消', async () => {
    const t = await parentClaimedByA('auto');
    const mine = (await admin.post(`/api/admin/tasks/${t.id}/subtasks`, sub('我加的')).expect(201))
      .body.task;
    expect(mine).toMatchObject({ status: 'ready', subAuto: false });
    const s = (await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('它拆的'))).body.task;
    expect(s.code.endsWith('-2')).toBe(true);
    await admin.post(`/api/admin/tasks/${t.id}/actions/cancel`, {}).expect(200);
    const d = (await admin.get(`/api/admin/tasks/${t.id}`)).body;
    expect(d.subtasks.map((x: { status: string }) => x.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('强制完成要写说明，没做完的子任务一起取消', async () => {
    const t = await parentClaimedByA('auto');
    await as(tokA).post(`/api/agent/tasks/${t.id}/subtasks`, sub('一'));
    await admin.post(`/api/admin/tasks/${t.id}/actions/finish`, {}).expect(400);
    const r = await admin
      .post(`/api/admin/tasks/${t.id}/actions/finish`, { message: '剩下的不做了' })
      .expect(200);
    expect(r.body.task).toMatchObject({ status: 'done', report: { summary: '剩下的不做了' } });
    const d = (await admin.get(`/api/admin/tasks/${t.id}`)).body;
    expect(d.subtasks[0].status).toBe('cancelled');
  });

  it('只有父任务的 agent 能拆，用 store 直接调也一样', async () => {
    const t = await parentClaimedByA('auto');
    await expect(
      store.createSubtask(t.id, { type: 'agent', agentId: idB }, sub('x')),
    ).rejects.toThrow(/正领着/);
    const s = await store.createSubtask(t.id, HUMAN, sub('你加的'));
    expect(s.status).toBe('ready');
  });
});
