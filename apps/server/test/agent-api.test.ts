import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsService } from '../src/auth/agents.service';
import type { Db } from '../src/db/db';
import { ProjectsService } from '../src/projects/projects.service';
import { TaskStore } from '../src/tasks/task.store';
import { HUMAN } from '../src/tasks/task.types';
import { testApp } from './app';

let app: INestApplication;
let db: Db;
let store: TaskStore;
let p1: string, p2: string, other: string;
let tokA: string, tokB: string, idA: string;

beforeEach(async () => {
  ({ app, db } = await testApp());
  const projects = app.get(ProjectsService);
  p1 = (await projects.create({ name: '序拍匠', repoUrls: ['https://github.com/me/workflow.git'] }))
    .id;
  p2 = (await projects.create({ name: '快图匠', repoUrls: ['github.com/me/kuaitujiang'] })).id;
  other = (await projects.create({ name: '别人的项目' })).id;
  const agents = app.get(AgentsService);
  const a = await agents.create({ name: 'Claude Code', kind: 'claude-code', projectIds: [p1, p2] });
  const b = await agents.create({ name: 'Codex', kind: 'codex', projectIds: [p1] });
  ({ token: tokA } = a);
  idA = a.agent.id;
  ({ token: tokB } = b);
  store = app.get(TaskStore);
});
afterEach(() => app.close());

const as = (tok: string) => ({
  get: (u: string) => request(app.getHttpServer()).get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, body: object = {}) =>
    request(app.getHttpServer()).post(u).set('Authorization', `Bearer ${tok}`).send(body),
});

const publish = (projectId: string, title = '任务', extra = {}) =>
  store.createByHuman({ projectId, title, ...extra }, 'publish');

describe('认项目', () => {
  it('按 git remote 地址认出项目，各种写法都行', async () => {
    await publish(p1, '序拍匠的任务');
    await publish(p2, '快图匠的任务');
    for (const url of ['git@github.com:me/workflow.git', 'https://github.com/ME/workflow']) {
      const res = await as(tokA)
        .get(`/api/agent/tasks?repo_url=${encodeURIComponent(url)}`)
        .expect(200);
      expect(res.body.project.name).toBe('序拍匠');
      expect(res.body.tasks.map((t: { title: string }) => t.title)).toEqual(['序拍匠的任务']);
    }
  });

  it('认不出来时 404，并列出能进的项目', async () => {
    const res = await as(tokA).get('/api/agent/tasks?repo_url=github.com/me/unknown').expect(404);
    expect(res.body.projects.map((p: { name: string }) => p.name).sort()).toEqual(
      ['序拍匠', '快图匠'].sort(),
    );
  });

  it('没权限的项目当作不存在', async () => {
    await as(tokB).get(`/api/agent/tasks?project=${p2}`).expect(404);
    await as(tokA).get('/api/agent/tasks?project=别人的项目').expect(404);
  });

  it('projects 只列出能进的项目', async () => {
    const res = await as(tokB).get('/api/agent/projects').expect(200);
    expect(res.body.projects.map((p: { name: string }) => p.name)).toEqual(['序拍匠']);
  });
});

describe('看得到什么', () => {
  it('草稿、待审核、别人的提议都看不到；自己被退回的提议能看到退回意见', async () => {
    const draft = await store.createByHuman({ projectId: p1, title: '草稿' });
    const review = await store.createByHuman({ projectId: p1, title: '待审' }, 'submit');
    await as(tokA).get(`/api/agent/tasks/${draft.id}`).expect(404);
    await as(tokA).get(`/api/agent/tasks/${review.id}`).expect(404);

    const mine = await as(tokB)
      .post('/api/agent/tasks', { project: '序拍匠', title: '我的提议' })
      .expect(201);
    await as(tokA).get(`/api/agent/tasks/${mine.body.task.id}`).expect(404);
    await store.act(mine.body.task.id, HUMAN, 'reject', { message: '先别做' });
    const list = await as(tokB).get('/api/agent/tasks').expect(200);
    const t = list.body.tasks.find((x: { id: string }) => x.id === mine.body.task.id);
    expect(t).toMatchObject({ status: 'draft', reviewNote: '先别做' });
  });

  it('默认列表：能领的 + 自己手上的；指派给别人的不出现', async () => {
    const free = await publish(p1, '谁都能领');
    await publish(p1, '给 Codex 的', {
      assigneeAgentId: (
        await db.query<{ id: string }>("SELECT id FROM ab_agents WHERE name='Codex'")
      )[0].id,
    });
    const doing = await publish(p1, '我在做的');
    await store.claim(doing.id, idA);
    const res = await as(tokA).get('/api/agent/tasks').expect(200);
    expect(res.body.tasks.map((t: { title: string }) => t.title)).toEqual(['我在做的', '谁都能领']);
    expect(res.body.tasks[1]).toMatchObject({
      id: free.id,
      code: expect.stringMatching(/^T-\d{4}$/),
    });
  });

  it('status=all 能看到别人在做的（避免撞车），但看不到草稿', async () => {
    const t = await publish(p1, 'Codex 在做');
    await as(tokB).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await store.createByHuman({ projectId: p1, title: '草稿' });
    const res = await as(tokA).get('/api/agent/tasks?status=all').expect(200);
    expect(res.body.tasks.map((x: { title: string }) => x.title)).toEqual(['Codex 在做']);
  });
});

describe('干活', () => {
  it('领取 → 进度 → 完成（带后续建议）', async () => {
    const t = await publish(p1, '加筛选');
    await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await as(tokB).post(`/api/agent/tasks/${t.id}/claim`).expect(409);
    const pr = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/progress`, { message: '写完接口', percent: 50 })
      .expect(200);
    expect(pr.body.task).toMatchObject({ progressPct: 50, lastProgress: '写完接口' });

    const done = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/complete`, {
        summary: '做完了',
        links: ['PR #3'],
        tests: '6 个通过',
        followups: ['补端到端测试'],
      })
      .expect(200);
    expect(done.body.task).toMatchObject({
      status: 'done',
      report: { summary: '做完了', links: ['PR #3'] },
    });
    expect(done.body.proposed).toHaveLength(1);
    // 完成报告里的后续任务不用审，直接可领取，别的 agent 也能领
    expect(done.body.proposed[0]).toMatchObject({
      status: 'ready',
      title: '补端到端测试',
      originId: t.id,
    });
    await as(tokB).post(`/api/agent/tasks/${done.body.proposed[0].id}/claim`).expect(200);

    const detail = await as(tokA).get(`/api/agent/tasks/${t.id}`).expect(200);
    expect(detail.body.events.map((e: { type: string }) => e.type)).toEqual([
      'created',
      'claim',
      'progress',
      'complete',
    ]);
    expect(detail.body.project.name).toBe('序拍匠');
  });

  it('参数不对 400；不是领取者 403', async () => {
    const t = await publish(p1);
    await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    const bad = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/progress`, { message: '', percent: 120 })
      .expect(400);
    expect(bad.body.error).toBe('invalid');
    await as(tokA).post(`/api/agent/tasks/${t.id}/block`, { reason: '缺东西' }).expect(400);
    await as(tokB).post(`/api/agent/tasks/${t.id}/progress`, { message: '我也来' }).expect(403);
    await as(tokB).post(`/api/agent/tasks/${t.id}/complete`, { summary: 'x' }).expect(403);
  });

  it('受阻、留言、放弃', async () => {
    const t = await publish(p1);
    await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await as(tokA).post(`/api/agent/tasks/${t.id}/comments`, { body: '先看下旧代码' }).expect(201);
    const b = await as(tokA)
      .post(`/api/agent/tasks/${t.id}/block`, { reason: '缺环境 ID', need: '请给环境 ID' })
      .expect(200);
    expect(b.body.task.status).toBe('blocked');

    const t2 = await publish(p1);
    await as(tokA).post(`/api/agent/tasks/${t2.id}/claim`).expect(200);
    const r = await as(tokA)
      .post(`/api/agent/tasks/${t2.id}/release`, { reason: '不熟这块' })
      .expect(200);
    expect(r.body.task).toMatchObject({ status: 'ready', claimedByAgentId: null });
  });

  it('提议任务：按仓库地址认项目，进待审核；没权限的项目 404', async () => {
    const res = await as(tokA)
      .post('/api/agent/tasks', {
        repoUrl: 'git@github.com:me/kuaitujiang.git',
        title: '清理依赖',
        priority: 'P2',
      })
      .expect(201);
    expect(res.body.task).toMatchObject({ status: 'review', projectId: p2, priority: 'P2' });
    await as(tokB).post('/api/agent/tasks', { project: '快图匠', title: 'x' }).expect(404);
    await as(tokA).post('/api/agent/tasks', { title: '没说项目' }).expect(400);
  });

  it('别的项目的任务一律 404', async () => {
    const t = await publish(other);
    await as(tokA).get(`/api/agent/tasks/${t.id}`).expect(404);
    await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(404);
    await as(tokA).get('/api/agent/tasks/not-a-uuid').expect(404);
  });
});

describe('定时任务入口（云函数的定时触发器调用）', () => {
  it('没设 CRON_SECRET 时不存在；密钥不对 401；对了就收回过期租约', async () => {
    const t = await publish(p1, '会过期的');
    await as(tokA).post(`/api/agent/tasks/${t.id}/claim`).expect(200);
    await db.query(
      `UPDATE ab_tasks SET lease_expires_at = now() - interval '1 minute' WHERE id = $1`,
      [t.id],
    );
    const cron = (secret?: string) => {
      const r = request(app.getHttpServer()).post('/api/internal/cron');
      return secret ? r.set('x-cron-secret', secret) : r;
    };
    await cron('x').expect(404);
    process.env.CRON_SECRET = 'cron-secret-123';
    try {
      await cron().expect(401);
      await cron('wrong-secret-12').expect(401);
      const r = await cron('cron-secret-123').expect(200);
      expect(r.body).toEqual({ expired: 1 });
      expect((await store.get(t.id))!.status).toBe('ready');
    } finally {
      delete process.env.CRON_SECRET;
    }
  });
});
