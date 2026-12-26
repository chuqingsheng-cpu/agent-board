import type { INestApplication } from '@nestjs/common';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveWeb } from '../src/web.static';
import { testApp } from './app';

let app: INestApplication;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ab-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>公告板</title>');
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
  ({ app } = await testApp({ beforeInit: (a) => serveWeb(a, dir) }));
});
afterAll(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('服务端顺带提供网页（线上）', () => {
  it('首页和前端路由都回 index.html，不缓存', async () => {
    for (const path of ['/', '/p/123', '/review?task=x']) {
      const r = await request(app.getHttpServer()).get(path).set('Accept', 'text/html').expect(200);
      expect(r.text).toContain('公告板');
      expect(r.headers['cache-control']).toBe('no-cache');
    }
  });

  it('资源文件长缓存；不存在的资源 404，不回 index.html', async () => {
    const r = await request(app.getHttpServer()).get('/assets/index-abc.js').expect(200);
    expect(r.headers['cache-control']).toContain('immutable');
    await request(app.getHttpServer()).get('/assets/nope.js').expect(404);
  });

  it('接口照常：/api、/mcp 不被网页吃掉', async () => {
    await request(app.getHttpServer())
      .get('/api/health')
      .set('Accept', 'text/html')
      .expect(200, /"ok":true/);
    const r = await request(app.getHttpServer()).get('/api/admin/nope').set('Accept', 'text/html');
    expect(r.status).toBe(404);
    expect(r.text).not.toContain('公告板');
    await request(app.getHttpServer()).get('/mcp').expect(405);
  });
});
