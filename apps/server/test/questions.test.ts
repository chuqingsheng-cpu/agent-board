import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsService } from '../src/auth/agents.service';
import { ProjectsService } from '../src/projects/projects.service';
import { TaskStore } from '../src/tasks/task.store';
import { ADMIN_PASSWORD, testApp } from './app';

let app: INestApplication;
let store: TaskStore;
let p1: string;
let tokA: string, tokB: string;
let cookie: string;

beforeEach(async () => {
  ({ app } = await testApp());
  p1 = (await app.get(ProjectsService).create({ name: '序拍匠' })).id;
  const agents = app.get(AgentsService);
  tokA = (await agents.create({ name: 'Claude Code', projectIds: [p1] })).token;
  tokB = (await agents.create({ name: 'Codex', projectIds: [p1] })).token;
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
};

const ASK = {
  intro: '离线模式有两处要你定',
  questions: [
    {
      question: '断网时照片存在哪里？',
      options: [
        { label: '一体机 SD 卡', note: '容量大', recommended: true },
        { label: '手机本地' },
      ],
    },
    { question: '离线超过多久要提醒？' },
  ],
};

async function claimed() {
  const t = await store.createByHuman({ projectId: p1, title: '离线模式' }, 'publish');
  await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
  return t;
}

describe('等你确认', () => {
  it('agent 提问 → 首页和等你确认页列出 → 你回答 → agent 取到回答，租约续上', async () => {
    const t = await claimed();
    const r = await as(tokA).post(`/api/agent/tasks/${t.id}/ask`, ASK).expect(200);
    const q = r.body.task.question;
    expect(q).toMatchObject({ status: 'open', intro: ASK.intro });
    expect(q.items[0]).toMatchObject({ id: '1', multiple: false, allowText: false });
    expect(q.items[1]).toMatchObject({ id: '2', options: [], allowText: true });

    // 同一个任务不能再问
    await as(tokA).post(`/api/agent/tasks/${t.id}/ask`, ASK).expect(409);
    // 别的 agent 不能在这个任务上问
    await as(tokB).post(`/api/agent/tasks/${t.id}/ask`, ASK).expect(403);

    const list = (await admin.get('/api/admin/questions').expect(200)).body.tasks;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: t.id, projectName: '序拍匠', agentName: 'Claude Code' });
    const ov = (await admin.get('/api/admin/overview').expect(200)).body;
    expect(ov.totals.asking).toBe(1);
    expect(ov.attention[0]).toMatchObject({ kind: 'ask', taskId: t.id, questionCount: 2 });

    // 还没回复
    const w0 = await as(tokA).get(`/api/agent/tasks/${t.id}/answer?wait=0`).expect(200);
    expect(w0.body.status).toBe('open');

    // 没答全不行；单选不能选两个
    await admin
      .post(`/api/admin/tasks/${t.id}/answer`, {
        questionId: q.id,
        answers: [{ id: '1', choices: ['一体机 SD 卡'] }],
      })
      .expect(400);
    await admin
      .post(`/api/admin/tasks/${t.id}/answer`, {
        questionId: q.id,
        answers: [
          { id: '1', choices: ['一体机 SD 卡', '手机本地'] },
          { id: '2', text: '30 分钟' },
        ],
      })
      .expect(400);

    const before = (await store.get(t.id))!.lease_expires_at!;
    await new Promise((r) => setTimeout(r, 20));
    const a = await admin
      .post(`/api/admin/tasks/${t.id}/answer`, {
        questionId: q.id,
        answers: [
          { id: '1', choices: ['一体机 SD 卡'] },
          { id: '2', text: '30 分钟，提醒放拍照页顶部' },
        ],
      })
      .expect(200);
    expect(a.body.task.question.status).toBe('answered');
    expect(new Date(a.body.task.leaseExpiresAt).getTime()).toBeGreaterThan(
      new Date(before).getTime(),
    );
    // 再答一次：已经答过了
    await admin
      .post(`/api/admin/tasks/${t.id}/answer`, {
        questionId: q.id,
        answers: [
          { id: '1', choices: ['手机本地'] },
          { id: '2', text: 'x' },
        ],
      })
      .expect(409);

    const w1 = await as(tokA).get(`/api/agent/tasks/${t.id}/answer?wait=0`).expect(200);
    expect(w1.body.status).toBe('answered');
    expect(w1.body.text).toContain('① 一体机 SD 卡');
    expect(w1.body.text).toContain('② 30 分钟，提醒放拍照页顶部');
    expect((await store.get(t.id))!.question!.seenAt).toBeTruthy();

    // 时间线：提问和回答都记下了
    const ev = (await admin.get(`/api/admin/tasks/${t.id}`).expect(200)).body.events;
    expect(ev.map((e: { type: string }) => e.type)).toEqual(
      expect.arrayContaining(['ask', 'answer']),
    );
    expect((await admin.get('/api/admin/questions').expect(200)).body.tasks).toEqual([]);
  });

  it('等你确认时租约不会过期收回；任务交了报告，问题作废', async () => {
    const t = await claimed();
    await as(tokA).post(`/api/agent/tasks/${t.id}/ask`, ASK).expect(200);
    const expired = await store.expireLeases(new Date(Date.now() + 2 * 60 * 60_000));
    expect(expired).not.toContain(t.id);
    expect((await store.get(t.id))!.status).toBe('in_progress');

    await as(tokA)
      .post(`/api/agent/tasks/${t.id}/block`, { reason: '等不及', need: '回复问题' })
      .expect(200);
    expect((await store.get(t.id))!.question!.status).toBe('cancelled');
    const w = await as(tokA).get(`/api/agent/tasks/${t.id}/answer?wait=0`).expect(200);
    expect(w.body.status).toBe('cancelled');
  });

  it('只能在进行中的任务上问；没问过就是 none', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '没人领' }, 'publish');
    await as(tokA).post(`/api/agent/tasks/${t.id}/ask`, ASK).expect(403);
    const w = await as(tokA).get(`/api/agent/tasks/${t.id}/answer?wait=0`).expect(200);
    expect(w.body.status).toBe('none');
  });
});
