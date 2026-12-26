import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsService } from '../src/auth/agents.service';
import { verifyPassword, hashPassword } from '../src/auth/password';
import { signSession, verifySession } from '../src/auth/token';
import type { Db } from '../src/db/db';
import { ADMIN_PASSWORD, testApp } from './app';

let app: INestApplication;
let db: Db;
beforeEach(async () => ({ app, db } = await testApp()));
afterEach(() => app.close());

const login = (password: string) =>
  request(app.getHttpServer()).post('/api/admin/login').send({ username: 'admin', password });

describe('管理员登录', () => {
  it('密码对：发 httpOnly cookie，带着它能访问 /me', async () => {
    const res = await login(ADMIN_PASSWORD).expect(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/^ab_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    await request(app.getHttpServer())
      .get('/api/admin/me')
      .set('Cookie', cookie)
      .expect(200, { username: 'admin' });
  });

  it('密码错 401；没 cookie 或 cookie 被改过 401', async () => {
    await login('wrong').expect(401);
    await request(app.getHttpServer()).get('/api/admin/me').expect(401);
    await request(app.getHttpServer())
      .get('/api/admin/me')
      .set('Cookie', 'ab_session=abc.def')
      .expect(401);
  });

  it('连续输错 5 次后锁住，密码对也进不去', async () => {
    for (let i = 0; i < 5; i++) await login('wrong').expect(401);
    await login(ADMIN_PASSWORD).expect(429);
  });
});

describe('agent 令牌', () => {
  it('有效令牌能用；令牌只存哈希；停用后 401；重置后旧令牌失效', async () => {
    const svc = app.get(AgentsService);
    const { agent, token } = await svc.create({
      name: 'Claude Code',
      kind: 'claude-code',
      projectIds: [],
    });
    expect(token).toMatch(/^ab_live_[A-Za-z0-9]{32}$/);
    const [row] = await db.query<Record<string, unknown>>('SELECT * FROM ab_agents WHERE id = $1', [
      agent.id,
    ]);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.token_tail).toBe(token.slice(-4));

    const me = () =>
      request(app.getHttpServer()).get('/api/agent/me').set('Authorization', `Bearer ${token}`);
    await me().expect(200);

    await svc.update(agent.id, { disabled: true });
    await me().expect(401);
    await svc.update(agent.id, { disabled: false });
    await me().expect(200);

    const { token: t2 } = await svc.resetToken(agent.id);
    await me().expect(401);
    await request(app.getHttpServer())
      .get('/api/agent/me')
      .set('Authorization', `Bearer ${t2}`)
      .expect(200);
  });

  it('没带令牌或乱写令牌 401', async () => {
    await request(app.getHttpServer()).get('/api/agent/me').expect(401);
    await request(app.getHttpServer())
      .get('/api/agent/me')
      .set('Authorization', 'Bearer ab_live_xxx')
      .expect(401);
  });
});

describe('工具函数', () => {
  it('密码哈希能验证，错的不行', async () => {
    const h = await hashPassword('abc12345');
    expect(await verifyPassword('abc12345', h)).toBe(true);
    expect(await verifyPassword('abc12346', h)).toBe(false);
    expect(await verifyPassword('abc12345', 'garbage')).toBe(false);
  });

  it('会话过期就无效', () => {
    const v = signSession({ u: 'admin', exp: 100 }, 's');
    expect(verifySession(v, 's', 99_000)).toMatchObject({ u: 'admin' });
    expect(verifySession(v, 's', 101_000)).toBeNull();
    expect(verifySession(v, 'other', 99_000)).toBeNull();
  });
});
