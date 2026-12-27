import { BoardError, type BoardApi, type Task } from 'agent-board-mcp';
import { describe, expect, it, vi } from 'vitest';
import { main } from '../src/cli.js';

const project = { id: 'p1', name: '序拍匠', summary: '', repoUrls: [], status: 'active' as const };
const task = (o: Partial<Task> = {}): Task => ({
  id: 'id-1',
  code: 'T-0042',
  projectId: 'p1',
  parentId: null,
  title: '加筛选',
  description: '按状态筛',
  acceptance: '能筛',
  status: 'ready',
  priority: 'P1',
  labels: [],
  assigneeAgentId: null,
  claimedByAgentId: null,
  leaseExpiresAt: null,
  progressPct: null,
  lastProgress: null,
  report: null,
  block: null,
  createdBy: { type: 'human', agentId: null },
  updatedAt: '2026-12-26T00:00:00Z',
  ...o,
});

function fakeApi(over: Partial<BoardApi> = {}) {
  return {
    me: vi.fn(async () => ({ id: 'a1', name: 'Claude', kind: 'claude-code', projectIds: ['p1'] })),
    listProjects: vi.fn(async () => ({ projects: [project] })),
    listTasks: vi.fn(async () => ({ project, tasks: [task()] })),
    getTask: vi.fn(async () => ({ task: task(), project, events: [] })),
    claim: vi.fn(async () => ({ task: task({ status: 'in_progress' }) })),
    progress: vi.fn(async () => ({ task: task({ leaseExpiresAt: '2026-12-26T10:30:00Z' }) })),
    complete: vi.fn(async () => ({
      task: task({ status: 'done' }),
      proposed: [task({ code: 'T-0043' })],
    })),
    block: vi.fn(async () => ({ task: task({ status: 'blocked' }) })),
    release: vi.fn(async () => ({ task: task() })),
    comment: vi.fn(async () => ({ ok: true as const })),
    propose: vi.fn(async () => ({ task: task({ code: 'T-0050', status: 'review' }) })),
    createSubtask: vi.fn(async () => ({
      task: task({ code: 'T-0042-1', status: 'in_progress' }),
      mode: 'auto' as const,
    })),
    ask: vi.fn(async () => ({ task: task({ status: 'in_progress' }) })),
    waitAnswer: vi.fn(async () => ({ status: 'open' as const })),
    attach: vi.fn(async (_t: string, f: { name: string; data: Uint8Array }) => ({
      attachment: {
        id: 'att1',
        taskId: 'id-1',
        name: f.name,
        mime: 'text/plain',
        size: f.data.length,
        text: true,
        by: { type: 'agent' as const, agentId: 'a1' },
        createdAt: '',
      },
    })),
    readAttachment: vi.fn(async () => ({
      attachment: {
        id: 'att1',
        taskId: 'id-1',
        name: '设计.md',
        mime: 'text/markdown',
        size: 9,
        text: true,
        by: { type: 'human' as const, agentId: null },
        createdAt: '',
      },
      text: '# 设计\n正文',
    })),
    ...over,
  } satisfies BoardApi;
}

async function run(
  argv: string[],
  api = fakeApi(),
  repoUrl: string | null = 'git@github.com:me/workflow.git',
  env = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    api,
    repoUrl,
    env,
    out: (s) => out.push(s),
    err: (s) => err.push(s),
  });
  return { code, out: out.join('\n'), err: err.join('\n'), api };
}

describe('board', () => {
  it('list 在仓库目录里按 git remote 认项目', async () => {
    const r = await run(['list']);
    expect(r.code).toBe(0);
    expect(r.api.listTasks).toHaveBeenCalledWith({
      repoUrl: 'git@github.com:me/workflow.git',
      status: undefined,
    });
    expect(r.out).toContain('项目：序拍匠');
    expect(r.out).toContain('T-0042 ［可领取］ P1 加筛选');
  });

  it('--project 优先；--json 输出原始数据', async () => {
    const r = await run(['list', '--project', '快图匠', '--status', 'all', '--json']);
    expect(r.api.listTasks).toHaveBeenCalledWith({
      project: '快图匠',
      repoUrl: undefined,
      status: 'all',
    });
    expect(JSON.parse(r.out).tasks[0].code).toBe('T-0042');
  });

  it('progress 把后面的词拼成一句，--pct 转成数字', async () => {
    const r = await run(['progress', 'T-0042', '接口写完，', '正在补测试', '--pct', '60']);
    expect(r.api.progress).toHaveBeenCalledWith('T-0042', {
      message: '接口写完， 正在补测试',
      percent: 60,
    });
    expect(r.out).toContain('租约续到');
  });

  it('done 收集 --pr、--followup', async () => {
    const r = await run([
      'done',
      'T-0042',
      '--summary',
      '做完了',
      '--pr',
      'https://github.com/me/workflow/pull/9',
      '--tests',
      '12 个通过',
      '--followup',
      '补文档',
    ]);
    expect(r.api.complete).toHaveBeenCalledWith('T-0042', {
      summary: '做完了',
      details: undefined,
      links: ['https://github.com/me/workflow/pull/9'],
      tests: '12 个通过',
      followups: ['补文档'],
      acceptanceResults: undefined,
    });
    expect(r.out).toContain('后续任务已建成，可领取：T-0043');
  });

  it('sub 拆子任务；done 用 --pass / --fail 写逐条验收结果', async () => {
    const s = await run([
      'sub',
      'T-0042',
      '起',
      '服务',
      '--req',
      '起一个 HTTP 服务',
      '--acc',
      '能访问',
      '--acc',
      '测试通过',
    ]);
    expect(s.api.createSubtask).toHaveBeenCalledWith('T-0042', {
      title: '起 服务',
      requirements: '起一个 HTTP 服务',
      acceptance: ['能访问', '测试通过'],
      priority: undefined,
    });
    expect(s.out).toBe('T-0042-1 已创建，已归你，状态进行中');
    expect((await run(['sub', 'T-0042', '起服务', '--req', 'x'])).code).toBe(2);

    const d = await run([
      'done',
      'T-0042-1',
      '--summary',
      '好了',
      '--pass',
      '能访问',
      '--fail',
      '测试通过|CI 还没跑完',
    ]);
    expect(d.api.complete).toHaveBeenCalledWith(
      'T-0042-1',
      expect.objectContaining({
        acceptanceResults: [
          { item: '能访问', pass: true },
          { item: '测试通过', pass: false, note: 'CI 还没跑完' },
        ],
      }),
    );
  });

  it('ask 提问，wait 等回复：没回复退出码 3，有回复打印回答', async () => {
    const a = await run(['ask', 'T-0042', '照片存哪？', '--option', 'SD 卡', '--option', '手机']);
    expect(a.api.ask).toHaveBeenCalledWith('T-0042', {
      intro: undefined,
      questions: [
        {
          question: '照片存哪？',
          options: [{ label: 'SD 卡' }, { label: '手机' }],
          multiple: undefined,
          allowText: true,
        },
      ],
    });
    expect(a.out).toContain('board wait T-0042');

    const w0 = await run(['wait', 'T-0042', '--wait', '0']);
    expect(w0.code).toBe(3);
    expect(w0.api.waitAnswer).toHaveBeenCalledWith('T-0042', 0);

    const api = fakeApi({
      waitAnswer: vi.fn(async () => ({
        status: 'answered' as const,
        question: {
          id: 'q',
          intro: '',
          items: [{ id: '1', text: '照片存哪？', options: [], multiple: false, allowText: true }],
          status: 'answered' as const,
          askedAt: '',
          answers: [{ id: '1', choices: ['SD 卡'], text: '' }],
        },
      })),
    });
    const w1 = await run(['wait', 'T-0042'], api);
    expect(w1.code).toBe(0);
    expect(w1.out).toContain('答：SD 卡');
  });

  it('attach 上传本地文件，attachment 读附件', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = await mkdtemp(join(tmpdir(), 'ab-cli-'));
    const f = join(dir, '日志.txt');
    await writeFile(f, 'hello');
    const a = await run(['attach', 'T-0042', f]);
    expect(a.code).toBe(0);
    expect(a.api.attach).toHaveBeenCalledWith('T-0042', {
      name: '日志.txt',
      data: new Uint8Array(Buffer.from('hello')),
    });
    expect(a.out).toBe('已挂上 日志.txt');
    const r = await run(['attachment', 'T-0042', '设计.md']);
    expect(r.out).toContain('正文');
    const d = await run(['done', 'T-0042', '--summary', '好了', '--file', f]);
    expect(d.api.attach).toHaveBeenCalled();
    expect(d.api.complete).toHaveBeenCalledWith(
      'T-0042',
      expect.objectContaining({ links: ['日志.txt'] }),
    );
  });

  it('缺参数时提示用法，退出码 2', async () => {
    const r = await run(['block', 'T-0042', '--reason', '没权限']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('缺少 --need');
    expect((await run(['nope'])).err).toContain('没有这个命令');
  });

  it('接口报错时退出码 1，认不出项目会列出能进的项目', async () => {
    const api = fakeApi({
      listTasks: vi.fn(async () => {
        throw new BoardError('没有项目登记了仓库', 404, 'not_found', [project]);
      }),
    });
    const r = await run(['list'], api);
    expect(r.code).toBe(1);
    expect(r.err).toContain('没有项目登记了仓库');
    expect(r.err).toContain('序拍匠（id p1）');
  });

  it('没设 BOARD_URL / BOARD_TOKEN 时提示', async () => {
    const err: string[] = [];
    const code = await main(['list'], { env: {}, err: (s) => err.push(s) });
    expect(code).toBe(2);
    expect(err[0]).toContain('BOARD_URL');
  });
});
