import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AddressInfo } from 'node:net';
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

const http = () => request(app.getHttpServer());
const upload = (u: string, data: Buffer | string, type = 'application/octet-stream') =>
  http().post(u).set('Cookie', cookie).set('Content-Type', type).send(data);
const agentUpload = (tok: string, u: string, data: Buffer | string, type = 'text/plain') =>
  http().post(u).set('Authorization', `Bearer ${tok}`).set('Content-Type', type).send(data);

describe('附件：你', () => {
  it('上传、列在详情里、看、下载、删除；时间线有记录', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '改分享页' }, 'publish');
    const md = '# 客户需求\n\n1. 加 logo\n';
    const up = await upload(
      `/api/admin/tasks/${t.id}/attachments?name=${encodeURIComponent('需求.md')}`,
      md,
      'text/markdown',
    ).expect(201);
    expect(up.body.attachment).toMatchObject({
      name: '需求.md',
      mime: 'text/markdown',
      text: true,
    });
    expect(up.body.attachment.size).toBe(Buffer.byteLength(md));
    const id = up.body.attachment.id;

    const d = await http().get(`/api/admin/tasks/${t.id}`).set('Cookie', cookie).expect(200);
    expect(d.body.attachments.map((a: { name: string }) => a.name)).toEqual(['需求.md']);
    expect(d.body.events.map((e: { type: string }) => e.type)).toContain('attach');

    // 文本按纯文本给，当下载（同源页面里不跑附件里的东西）
    const v = await http().get(`/api/admin/attachments/${id}`).set('Cookie', cookie).expect(200);
    expect(v.text).toBe(md);
    expect(v.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(v.headers['content-disposition']).toContain('attachment');
    expect(v.headers['content-disposition']).toContain(encodeURIComponent('需求.md'));
    expect(v.headers['content-security-policy']).toContain('sandbox');

    await http().get(`/api/admin/attachments/${id}`).expect(401);
    await http().delete(`/api/admin/attachments/${id}`).set('Cookie', cookie).expect(200);
    await http().get(`/api/admin/attachments/${id}`).set('Cookie', cookie).expect(404);
  });

  it('图片直接显示；大文件分块存，取回来一字节不差', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '截图' }, 'publish');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const a = await upload(`/api/admin/tasks/${t.id}/attachments?name=shot.png`, png, 'image/png');
    const img = await http()
      .get(`/api/admin/attachments/${a.body.attachment.id}`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(img.headers['content-disposition']).toMatch(/^inline/);
    expect(Buffer.compare(img.body as Buffer, png)).toBe(0);

    const big = Buffer.alloc(1_300_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) % 256;
    const b = await upload(`/api/admin/tasks/${t.id}/attachments?name=dump.bin`, big).expect(201);
    expect(b.body.attachment.size).toBe(big.length);
    const got = await http()
      .get(`/api/admin/attachments/${b.body.attachment.id}?download=1`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(Buffer.compare(got.body as Buffer, big)).toBe(0);
  });

  it('超过 4 MB 拒绝；一个任务最多 20 个；没文件名拒绝', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '限制' }, 'publish');
    const tooBig = await upload(
      `/api/admin/tasks/${t.id}/attachments?name=x.bin`,
      Buffer.alloc(4 * 1024 * 1024 + 2048),
    ).expect(413);
    expect(tooBig.body.message).toContain('4 MB');
    await upload(`/api/admin/tasks/${t.id}/attachments`, 'x').expect(400);
    for (let i = 0; i < 20; i++)
      await upload(`/api/admin/tasks/${t.id}/attachments?name=${i}.txt`, 'x').expect(201);
    const r = await upload(`/api/admin/tasks/${t.id}/attachments?name=21.txt`, 'x').expect(409);
    expect(r.body.message).toContain('20');
  });
});

describe('附件：agent', () => {
  it('只能挂到自己领着的任务；get_task 看得到清单；按文件名读文本，非文本给下载地址', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '离线模式' }, 'publish');
    await upload(
      `/api/admin/tasks/${t.id}/attachments?name=${encodeURIComponent('需求.md')}`,
      '要离线',
      'text/markdown',
    );
    await http()
      .post(`/api/agent/tasks/${t.id}/claim`)
      .set('Authorization', `Bearer ${tokA}`)
      .expect(200);

    await agentUpload(tokB, `/api/agent/tasks/${t.id}/attachments?name=x.log`, 'x').expect(403);
    const a = await agentUpload(
      tokA,
      `/api/agent/tasks/${t.id}/attachments?name=run.log`,
      'ok\n',
    ).expect(201);
    expect(a.body.attachment.by).toEqual({ type: 'agent', agentId: expect.any(String) });
    await agentUpload(
      tokA,
      `/api/agent/tasks/${t.id}/attachments?name=a.pdf`,
      Buffer.from('%PDF'),
      'application/pdf',
    );

    const g = await http()
      .get(`/api/agent/tasks/${t.id}`)
      .set('Authorization', `Bearer ${tokA}`)
      .expect(200);
    expect(g.body.attachments.map((x: { name: string }) => x.name)).toEqual([
      '需求.md',
      'run.log',
      'a.pdf',
    ]);

    const r = await http()
      .get(`/api/agent/tasks/${t.id}/attachments/${encodeURIComponent('需求.md')}`)
      .set('Authorization', `Bearer ${tokB}`)
      .expect(200);
    expect(r.body.text).toBe('要离线');
    const pdf = await http()
      .get(`/api/agent/tasks/${t.id}/attachments/a.pdf`)
      .set('Authorization', `Bearer ${tokA}`)
      .expect(200);
    expect(pdf.body.text).toBeUndefined();
    expect(pdf.body.url).toMatch(/\/raw$/);
    const raw = await http().get(pdf.body.url).set('Authorization', `Bearer ${tokA}`).expect(200);
    expect(raw.headers['content-type']).toBe('application/pdf');
    await http()
      .get(`/api/agent/tasks/${t.id}/attachments/nope.md`)
      .set('Authorization', `Bearer ${tokA}`)
      .expect(404);
  });

  it('远程 MCP：attach_file 传文字，read_attachment 读回来', async () => {
    await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    const t = await store.createByHuman({ projectId: p1, title: '写设计' }, 'publish');
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${tokA}` } },
      }),
    );
    const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;
    await c.callTool({ name: 'claim_task', arguments: { task: t.id } });
    const { tools } = await c.listTools();
    expect(tools.find((x) => x.name === 'attach_file')!.inputSchema.properties).not.toHaveProperty(
      'path',
    );
    expect(
      text(
        await c.callTool({
          name: 'attach_file',
          arguments: { task: t.id, name: '设计.md', content: '# 设计\n要点' },
        }),
      ),
    ).toContain('已挂到任务上');
    expect(text(await c.callTool({ name: 'get_task', arguments: { task: t.id } }))).toContain(
      '## 附件',
    );
    expect(
      text(
        await c.callTool({
          name: 'read_attachment',
          arguments: { task: t.id, attachment: '设计.md' },
        }),
      ),
    ).toContain('要点');
    await c.callTool({
      name: 'attach_file',
      arguments: {
        task: t.id,
        name: 'p.png',
        content_base64: Buffer.from([1, 2]).toString('base64'),
      },
    });
    expect(
      text(
        await c.callTool({
          name: 'read_attachment',
          arguments: { task: t.id, attachment: 'p.png' },
        }),
      ),
    ).toContain(`${base}/api/agent/tasks/`);
    await c.close();
  });
});
