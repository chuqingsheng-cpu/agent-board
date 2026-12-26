import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/db';
import { EventBus, type BoardEvent } from '../src/events/event-bus';
import { ADMIN_PASSWORD, testApp } from './app';

let app: INestApplication;
let db: Db;
let cookie: string;

beforeEach(async () => {
  ({ app, db } = await testApp());
  const res = await request(app.getHttpServer())
    .post('/api/admin/login')
    .send({ username: 'admin', password: ADMIN_PASSWORD });
  cookie = res.headers['set-cookie'][0];
});
afterEach(() => app.close());

const admin = {
  get: (u: string) => request(app.getHttpServer()).get(u).set('Cookie', cookie),
  post: (u: string, b: object = {}) =>
    request(app.getHttpServer()).post(u).set('Cookie', cookie).send(b),
  patch: (u: string, b: object = {}) =>
    request(app.getHttpServer()).patch(u).set('Cookie', cookie).send(b),
};
const agentCall = (tok: string) => ({
  post: (u: string, b: object = {}) =>
    request(app.getHttpServer()).post(u).set('Authorization', `Bearer ${tok}`).send(b),
});

async function setup() {
  const p1 = (
    await admin
      .post('/api/admin/projects', {
        name: '序拍匠',
        summary: '工序拍照',
        repoUrls: ['github.com/me/workflow'],
      })
      .expect(201)
  ).body.project;
  const p2 = (await admin.post('/api/admin/projects', { name: '快图匠' }).expect(201)).body.project;
  const p3 = (await admin.post('/api/admin/projects', { name: '课件实验室' }).expect(201)).body
    .project;
  await admin.patch(`/api/admin/projects/${p3.id}`, { status: 'paused' }).expect(200);
  const a = (
    await admin
      .post('/api/admin/agents', {
        name: 'Claude Code',
        kind: 'claude-code',
        projectIds: [p1.id, p2.id],
      })
      .expect(201)
  ).body;
  return { p1, p2, p3, agent: a.agent, token: a.token as string };
}

describe('需要登录', () => {
  it('没登录 401，agent 令牌也不行', async () => {
    await request(app.getHttpServer()).get('/api/admin/overview').expect(401);
    const { token } = await setup();
    await request(app.getHttpServer())
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });
});

describe('项目和 agent', () => {
  it('建项目、改状态、同名拒绝；归档后默认列表看不到', async () => {
    const { p1 } = await setup();
    await admin.post('/api/admin/projects', { name: '序拍匠' }).expect(400);
    await admin.patch(`/api/admin/projects/${p1.id}`, { status: 'archived' }).expect(200);
    const list = (await admin.get('/api/admin/projects').expect(200)).body.projects.map(
      (p: { name: string }) => p.name,
    );
    expect(list).not.toContain('序拍匠');
    const all = (await admin.get('/api/admin/projects?archived=1').expect(200)).body.projects;
    expect(all).toHaveLength(3);
  });

  it('agent 列表只显示令牌末 4 位；重置后返回新令牌', async () => {
    const { agent, token } = await setup();
    const list = (await admin.get('/api/admin/agents').expect(200)).body.agents;
    expect(list[0]).toMatchObject({
      name: 'Claude Code',
      token: `ab_live_…${token.slice(-4)}`,
      online: false,
      disabled: false,
    });
    expect(JSON.stringify(list)).not.toContain(token);
    const r = (await admin.post(`/api/admin/agents/${agent.id}/reset-token`).expect(200)).body;
    expect(r.token).not.toBe(token);
    await admin.patch(`/api/admin/agents/${agent.id}`, { disabled: true }).expect(200);
    expect((await admin.get('/api/admin/agents')).body.agents[0].disabled).toBe(true);
  });
});

describe('任务', () => {
  it('新建三种去向；编辑记事件；退回必须写意见；审核时可指派', async () => {
    const { p1, agent } = await setup();
    const d = (
      await admin
        .post('/api/admin/tasks', { projectId: p1.id, title: '草稿', mode: 'draft' })
        .expect(201)
    ).body.task;
    expect(d.status).toBe('draft');
    const r = (
      await admin
        .post('/api/admin/tasks', { projectId: p1.id, title: '待审', mode: 'submit' })
        .expect(201)
    ).body.task;
    expect(r.status).toBe('review');
    const pub = (
      await admin.post('/api/admin/tasks', {
        projectId: p1.id,
        title: '直接发',
        mode: 'publish',
        priority: 'P0',
      })
    ).body.task;
    expect(pub).toMatchObject({ status: 'ready', priority: 'P0' });

    const e = (
      await admin
        .patch(`/api/admin/tasks/${d.id}`, { description: '新说明', expectedVersion: d.version })
        .expect(200)
    ).body.task;
    expect(e).toMatchObject({ description: '新说明', version: d.version + 1 });
    await admin
      .patch(`/api/admin/tasks/${d.id}`, { title: 'x', expectedVersion: d.version })
      .expect(409);

    await admin.post(`/api/admin/tasks/${r.id}/actions/reject`, {}).expect(400);
    await admin.post(`/api/admin/tasks/${r.id}/actions/reject`, { message: '再想想' }).expect(200);
    await admin.post(`/api/admin/tasks/${r.id}/actions/submit`).expect(200);
    const ok = (
      await admin
        .post(`/api/admin/tasks/${r.id}/actions/approve`, { assigneeAgentId: agent.id })
        .expect(200)
    ).body.task;
    expect(ok).toMatchObject({ status: 'ready', assigneeAgentId: agent.id });

    await admin.post(`/api/admin/tasks/${r.id}/actions/complete`, {}).expect(400);
    const detail = (await admin.get(`/api/admin/tasks/${d.id}`).expect(200)).body;
    expect(detail.events.map((x: { type: string }) => x.type)).toEqual(['created', 'edited']);
    expect(detail.events[1].message).toBe('编辑了说明');
  });

  it('审核队列带项目名、提议者和来源任务', async () => {
    const { p1, token } = await setup();
    const t = (
      await admin.post('/api/admin/tasks', { projectId: p1.id, title: '原任务', mode: 'publish' })
    ).body.task;
    await agentCall(token).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await agentCall(token)
      .post(`/api/agent/tasks/${t.id}/complete`, { summary: '好了', followups: ['补测试'] })
      .expect(200);
    const q = (await admin.get('/api/admin/review').expect(200)).body.tasks;
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({
      title: '补测试',
      projectName: '序拍匠',
      proposedBy: 'Claude Code',
      parentCode: t.code,
    });
  });
});

describe('总览', () => {
  it('数字、项目状态、排序、在做的 agent、需要你处理', async () => {
    const { p1, p2, token } = await setup();
    const mk = (projectId: string, title: string, mode = 'publish') =>
      admin.post('/api/admin/tasks', { projectId, title, mode }).then((r) => r.body.task);
    const a = await mk(p1.id, '在做');
    const b = await mk(p1.id, '会受阻');
    await mk(p1.id, '可领');
    await mk(p2.id, '待审', 'submit');
    const done = await mk(p2.id, '做完');
    const ag = agentCall(token);
    await ag.post(`/api/agent/tasks/${a.id}/claim`).expect(200);
    await ag
      .post(`/api/agent/tasks/${a.id}/progress`, { message: '写接口', percent: 40 })
      .expect(200);
    await ag.post(`/api/agent/tasks/${b.id}/claim`).expect(200);
    await ag
      .post(`/api/agent/tasks/${b.id}/block`, { reason: '缺权限', need: '请加路由' })
      .expect(200);
    await ag.post(`/api/agent/tasks/${done.id}/claim`).expect(200);
    await ag.post(`/api/agent/tasks/${done.id}/complete`, { summary: 'ok' }).expect(200);
    // a 的租约快到期
    await db.query(
      "UPDATE ab_tasks SET lease_expires_at = now() + interval '3 minutes' WHERE id = $1",
      [a.id],
    );

    const o = (await admin.get('/api/admin/overview').expect(200)).body;
    expect(o.totals).toMatchObject({
      inProgress: 1,
      blocked: 1,
      review: 1,
      doneToday: 1,
      agentsOnline: 1,
      agentsTotal: 1,
    });
    expect(o.projects.map((p: { name: string; state: string }) => [p.name, p.state])).toEqual([
      ['序拍匠', 'blocked'],
      ['快图匠', 'review'],
      ['课件实验室', 'paused'],
    ]);
    const xp = o.projects[0];
    expect(xp.counts).toMatchObject({ ready: 1, inProgress: 1, blocked: 1, done: 0 });
    expect(xp.working).toEqual([
      expect.objectContaining({
        title: '在做',
        progress: '写接口',
        progressPct: 40,
        agent: expect.objectContaining({ name: 'Claude Code' }),
      }),
    ]);
    expect(o.projects[1]).toMatchObject({ completionRate: 50, doneToday: 1 });
    expect(xp.lastEvent).toMatchObject({ actor: 'Claude Code', type: 'block' });
    expect(o.attention.map((x: { kind: string; title: string }) => [x.kind, x.title])).toEqual([
      ['blocked', '会受阻'],
      ['lease', '在做'],
      ['review', '待审'],
    ]);
    expect(o.attention[0].need).toBe('请加路由');
  });
});

describe('实时推送', () => {
  it('事务提交后才推送；失败的操作不推送', async () => {
    const { p1, token } = await setup();
    const got: BoardEvent[] = [];
    const sub = app.get(EventBus).events$.subscribe((e) => got.push(e));
    const t = (
      await admin.post('/api/admin/tasks', { projectId: p1.id, title: 'x', mode: 'publish' })
    ).body.task;
    await agentCall(token).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await agentCall(token).post(`/api/agent/tasks/${t.id}/claim`).expect(409);
    sub.unsubscribe();
    const taskEvents = got.filter((e) => e.kind === 'task');
    expect(taskEvents.map((e) => e.type)).toEqual(['created', 'claim']);
    expect(taskEvents[1]).toMatchObject({ taskId: t.id, projectId: p1.id, actorType: 'agent' });
  });
});

describe('定时拉取（云函数上代替推送）', () => {
  it('第一次只给游标；之后返回游标后面的任务事件，带编号、标题和 agent 名字', async () => {
    const { p1, token } = await setup();
    const first = (await admin.get('/api/admin/events').expect(200)).body;
    expect(first.events).toEqual([]);
    const t = (
      await admin.post('/api/admin/tasks', { projectId: p1.id, title: '加筛选', mode: 'publish' })
    ).body.task;
    await agentCall(token).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    const r = (await admin.get(`/api/admin/events?after=${first.cursor}`).expect(200)).body;
    expect(r.events.map((e: BoardEvent) => e.type)).toEqual(['created', 'claim']);
    expect(r.events[1]).toMatchObject({
      kind: 'task',
      taskId: t.id,
      taskCode: t.code,
      taskTitle: '加筛选',
      projectId: p1.id,
      actorType: 'agent',
      agentName: 'Claude Code',
    });
    const again = (await admin.get(`/api/admin/events?after=${r.cursor}`).expect(200)).body;
    expect(again).toEqual({ cursor: r.cursor, events: [] });
  });

  it('REALTIME=poll 时推送接口回 204，网页据此改成定时拉取', async () => {
    process.env.REALTIME = 'poll';
    try {
      await admin.get('/api/admin/stream').expect(204);
    } finally {
      delete process.env.REALTIME;
    }
  });
});
