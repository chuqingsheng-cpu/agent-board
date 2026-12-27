import type { INestApplication } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentsService } from '../src/auth/agents.service';
import type { Db } from '../src/db/db';
import { DB } from '../src/db/db.module';
import { ProjectsService } from '../src/projects/projects.service';
import { TaskStore } from '../src/tasks/task.store';
import { testApp } from './app';

const execFileAsync = promisify(execFile);

let app: INestApplication;
let base: string;
let store: TaskStore;
let p1: string;
let tok: string, tokOther: string;

beforeEach(async () => {
  ({ app } = await testApp());
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const projects = app.get(ProjectsService);
  p1 = (await projects.create({ name: '序拍匠', repoUrls: ['https://github.com/me/workflow.git'] }))
    .id;
  await projects.create({ name: '快图匠', repoUrls: ['github.com/me/kuaitujiang'] });
  const agents = app.get(AgentsService);
  tok = (await agents.create({ name: 'Claude Code', kind: 'claude-code', projectIds: [p1] })).token;
  tokOther = (await agents.create({ name: '外人', projectIds: [] })).token;
  store = app.get(TaskStore);
});
afterEach(() => app.close());

const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;

async function remote(token = tok) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return c;
}

describe('远程 MCP（/mcp）', () => {
  it('没有令牌 401；GET 405', async () => {
    await request(app.getHttpServer())
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(401);
    await request(app.getHttpServer()).get('/mcp').expect(405);
  });

  it('握手带使用规矩，有 15 个工具', async () => {
    const c = await remote();
    expect(c.getInstructions()).toContain('claim_task');
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'add_comment',
        'ask_user',
        'attach_file',
        'block_task',
        'claim_task',
        'complete_task',
        'create_subtask',
        'get_task',
        'list_projects',
        'list_tasks',
        'propose_task',
        'read_attachment',
        'release_task',
        'report_progress',
        'wait_for_answer',
      ].sort(),
    );
    expect(tools.find((t) => t.name === 'list_tasks')!.description).toContain(
      'git remote get-url origin',
    );
    await c.close();
  });

  it('从找任务到完成走一遍：按仓库认项目、用编号领取、报进度、完成并提议后续', async () => {
    const t = await store.createByHuman(
      { projectId: p1, title: '加筛选', descriptionMd: '按状态筛' },
      'publish',
    );
    const code = `T-${String(t.seq).padStart(4, '0')}`;
    const c = await remote();

    const list = text(
      await c.callTool({
        name: 'list_tasks',
        arguments: { repo_url: 'git@github.com:me/workflow.git' },
      }),
    );
    expect(list).toContain('项目：序拍匠');
    expect(list).toContain(`${code} ［可领取］ P1 加筛选`);

    const claim = text(await c.callTool({ name: 'claim_task', arguments: { task: code } }));
    expect(claim).toContain(`已领取 ${code}`);
    expect(claim).toContain('按状态筛');

    const prog = text(
      await c.callTool({
        name: 'report_progress',
        arguments: { task: code, message: '接口写完', percent: 50 },
      }),
    );
    expect(prog).toContain('租约续到');

    const done = text(
      await c.callTool({
        name: 'complete_task',
        arguments: { task: code, summary: '做完了', tests: '12 个通过', followups: ['补文档'] },
      }),
    );
    expect(done).toContain(`${code} 已标成已完成`);
    expect(done).toContain('补文档');
    const row = await store.get(t.id);
    expect(row!.status).toBe('done');
    expect(row!.report).toMatchObject({ summary: '做完了', tests: '12 个通过' });
    await c.close();
  });

  it('出错时返回 isError：认不出仓库会列出能进的项目；看不到的任务当作不存在', async () => {
    const c = await remote();
    const r = await c.callTool({
      name: 'list_tasks',
      arguments: { repo_url: 'github.com/me/unknown' },
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('没有项目登记了仓库');
    expect(text(r)).toContain('序拍匠（id');
    expect(text(r)).not.toContain('快图匠');

    const draft = await store.createByHuman({ projectId: p1, title: '草稿' }, 'draft');
    const g = await c.callTool({ name: 'get_task', arguments: { task: `T-${draft.seq}` } });
    expect(g.isError).toBe(true);
    expect(text(g)).toContain('不存在');
    await c.close();

    const o = await remote(tokOther);
    expect(text(await o.callTool({ name: 'list_projects', arguments: {} }))).toContain(
      '还没有任何项目权限',
    );
    await o.close();
  });

  it('提议任务可以用编号写来源任务', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '原任务' }, 'publish');
    const c = await remote();
    const r = text(
      await c.callTool({
        name: 'propose_task',
        arguments: { title: '新想法', project: '序拍匠', parent_task: `T-${t.seq}` },
      }),
    );
    expect(r).toContain('等人审核');
    const [row] = await app
      .get<Db>(DB)
      .query<{ status: string; origin_task_id: string }>(
        `SELECT status, origin_task_id FROM ab_tasks WHERE title = '新想法'`,
      );
    expect(row).toEqual({ status: 'review', origin_task_id: t.id });
    await c.close();
  });
});

const stdioBin = join(__dirname, '../../../packages/mcp/dist/stdio.js');

describe.skipIf(!existsSync(stdioBin))('本地 stdio 版（npx agent-board-mcp）', () => {
  it('在仓库目录里启动，不传项目也能按 git remote 认出来', async () => {
    await store.createByHuman({ projectId: p1, title: '序拍匠的任务' }, 'publish');
    const dir = mkdtempSync(join(tmpdir(), 'ab-repo-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:me/workflow.git'], {
        cwd: dir,
      });
      const c = new Client({ name: 'test', version: '1' });
      await c.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [stdioBin],
          cwd: dir,
          env: { PATH: process.env.PATH ?? '', BOARD_URL: base, BOARD_TOKEN: tok },
          stderr: 'ignore',
        }),
      );
      const list = text(await c.callTool({ name: 'list_tasks', arguments: {} }));
      expect(list).toContain('项目：序拍匠');
      expect(list).toContain('序拍匠的任务');

      // 本地版能直接传本机文件、把附件存到本机
      const t = (await store.createByHuman({ projectId: p1, title: '挂附件' }, 'publish')).id;
      await c.callTool({ name: 'claim_task', arguments: { task: t } });
      writeFileSync(join(dir, 'log.bin'), Buffer.from([0, 1, 2, 250]));
      expect(
        text(await c.callTool({ name: 'attach_file', arguments: { task: t, path: 'log.bin' } })),
      ).toContain('已挂到任务上：- log.bin');
      const saved = text(
        await c.callTool({
          name: 'read_attachment',
          arguments: { task: t, attachment: 'log.bin', save_to: 'out/copy.bin' },
        }),
      );
      expect(saved).toContain('已存到');
      expect([...readFileSync(join(dir, 'out/copy.bin'))]).toEqual([0, 1, 2, 250]);

      // 交报告时带上生成的文件：先传成附件，文件名进 links
      writeFileSync(join(dir, 'report.md'), '# 报告');
      const done = text(
        await c.callTool({
          name: 'complete_task',
          arguments: { task: t, summary: '好了', files: ['report.md'] },
        }),
      );
      expect(done).toContain('已传成附件：report.md');
      expect((await store.get(t))!.report).toMatchObject({ links: ['report.md'] });
      await c.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const boardBin = join(__dirname, '../../../packages/cli/dist/bin.js');

describe.skipIf(!existsSync(boardBin))('命令行 board', () => {
  it('在序拍匠仓库目录里 board list 自动显示序拍匠的任务，领取、报进度、完成都能用', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '序拍匠的任务' }, 'publish');
    const code = `T-${String(t.seq).padStart(4, '0')}`;
    const dir = mkdtempSync(join(tmpdir(), 'ab-repo-'));
    // 服务端跑在测试进程里，所以子进程必须异步跑，不能用 execFileSync
    const board = async (...args: string[]) =>
      (
        await execFileAsync(process.execPath, [boardBin, ...args], {
          cwd: dir,
          env: { PATH: process.env.PATH ?? '', BOARD_URL: base, BOARD_TOKEN: tok },
        })
      ).stdout;
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/me/workflow'], {
        cwd: dir,
      });
      const list = await board('list');
      expect(list).toContain('项目：序拍匠');
      expect(list).toContain(`${code} ［可领取］ P1 序拍匠的任务`);
      expect(await board('claim', code)).toContain(`已领取 ${code}`);
      expect(await board('progress', code, '写完了一半', '--pct', '50')).toContain('租约续到');
      expect(await board('done', code, '--summary', '做完了')).toContain(`${code} 已完成`);
      expect((await store.get(t.id))!.status).toBe('done');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('拆子任务：自动开始归自己，父任务详情列出子任务，子任务交报告要写验收结果', async () => {
    const t = await store.createByHuman(
      { projectId: p1, title: '大任务', subtaskMode: 'auto' },
      'publish',
    );
    const c = await remote();
    const code = `T-${String(t.seq).padStart(4, '0')}`;
    text(await c.callTool({ name: 'claim_task', arguments: { task: code } }));
    const r = text(
      await c.callTool({
        name: 'create_subtask',
        arguments: {
          parent_task: code,
          title: '第一步',
          requirements: '先做第一步',
          acceptance: ['能跑'],
        },
      }),
    );
    expect(r).toContain(`${code}-1 已创建，已归你`);
    const g = text(await c.callTool({ name: 'get_task', arguments: { task: code } }));
    expect(g).toContain('模式：自动开始');
    expect(g).toContain(`${code}-1`);
    const bad = await c.callTool({
      name: 'complete_task',
      arguments: { task: `${code}-1`, summary: '好了' },
    });
    expect(bad.isError).toBe(true);
    const good = text(
      await c.callTool({
        name: 'complete_task',
        arguments: {
          task: `${code}-1`,
          summary: '好了',
          acceptance_results: [{ item: '能跑', pass: true }],
        },
      }),
    );
    expect(good).toContain('已标成已完成');
    const list = text(await c.callTool({ name: 'list_tasks', arguments: { project: '序拍匠' } }));
    expect(list).toContain('子任务 1/1 完成，都了结了');
    await c.close();
  });
});

describe('远程 MCP：等你确认', () => {
  it('ask_user 提问，wait_for_answer 取回答', async () => {
    const t = await store.createByHuman({ projectId: p1, title: '离线模式' }, 'publish');
    const c = await remote();
    await c.callTool({ name: 'claim_task', arguments: { task: t.id } });
    const r = await c.callTool({
      name: 'ask_user',
      arguments: {
        task: t.id,
        intro: '两处要你定',
        questions: [
          {
            question: '照片存哪',
            options: [{ label: 'SD 卡', recommended: true }, { label: '手机' }],
          },
          { question: '离线多久提醒' },
        ],
      },
    });
    expect(text(r)).toContain('等你确认');
    expect(
      text(
        await c.callTool({ name: 'wait_for_answer', arguments: { task: t.id, wait_seconds: 0 } }),
      ),
    ).toContain('还没回复');
    const cur = (await store.get(t.id))!;
    await store.answer(t.id, {
      questionId: cur.question!.id,
      answers: [
        { id: '1', choices: ['SD 卡'] },
        { id: '2', text: '30 分钟' },
      ],
    });
    const got = text(
      await c.callTool({ name: 'wait_for_answer', arguments: { task: t.id, wait_seconds: 0 } }),
    );
    expect(got).toContain('答：SD 卡');
    expect(got).toContain('答：30 分钟');
    await c.close();
  });
});
