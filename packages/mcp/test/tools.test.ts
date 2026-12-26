import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import {
  BoardClient,
  BoardError,
  createBoardServer,
  type BoardApi,
  type ToolOptions,
} from '../src/index.js';

const project = {
  id: 'p1',
  name: '序拍匠',
  summary: '',
  repoUrls: ['github.com/me/workflow'],
  status: 'active' as const,
};

function fakeApi(over: Partial<BoardApi> = {}): BoardApi {
  return {
    me: async () => ({ id: 'a1', name: 'Claude', kind: 'claude-code', projectIds: ['p1'] }),
    listProjects: async () => ({ projects: [project] }),
    listTasks: vi.fn(async () => ({ project, tasks: [] })),
    getTask: vi.fn(),
    claim: vi.fn(),
    progress: vi.fn(),
    complete: vi.fn(),
    block: vi.fn(),
    release: vi.fn(),
    comment: vi.fn(),
    propose: vi.fn(),
    ...over,
  } as BoardApi;
}

async function connect(api: BoardApi, opts: ToolOptions = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createBoardServer(api, opts).connect(a);
  const c = new Client({ name: 't', version: '1' });
  await c.connect(b);
  return c;
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;

describe('认项目', () => {
  it('不传参数时用当前目录的仓库地址', async () => {
    const api = fakeApi();
    const c = await connect(api, {
      defaultRepoUrl: 'git@github.com:me/workflow.git',
      defaultProject: '快图匠',
    });
    await c.callTool({ name: 'list_tasks', arguments: {} });
    expect(api.listTasks).toHaveBeenCalledWith({
      repoUrl: 'git@github.com:me/workflow.git',
      status: undefined,
    });
  });

  it('仓库地址对不上时退回 BOARD_PROJECT', async () => {
    const listTasks = vi
      .fn()
      .mockRejectedValueOnce(new BoardError('没有项目登记了仓库', 404, 'not_found', [project]))
      .mockResolvedValueOnce({ project, tasks: [] });
    const c = await connect(fakeApi({ listTasks }), {
      defaultRepoUrl: 'github.com/x/y',
      defaultProject: '序拍匠',
    });
    const r = await c.callTool({ name: 'list_tasks', arguments: {} });
    expect(r.isError).toBeFalsy();
    expect(text(r)).toContain('项目：序拍匠');
    expect(listTasks).toHaveBeenLastCalledWith({ project: '序拍匠', status: undefined });
  });

  it('参数里给了项目就只用参数', async () => {
    const api = fakeApi();
    const c = await connect(api, { defaultRepoUrl: 'github.com/x/y' });
    await c.callTool({ name: 'list_tasks', arguments: { project: '序拍匠', status: 'all' } });
    expect(api.listTasks).toHaveBeenCalledWith({
      project: '序拍匠',
      repoUrl: undefined,
      status: 'all',
    });
  });

  it('远程版的说明里叫 agent 先拿 git remote', async () => {
    const c = await connect(fakeApi(), { remote: true });
    const { tools } = await c.listTools();
    expect(tools.find((t) => t.name === 'propose_task')!.description).toContain(
      'git remote get-url origin',
    );
  });
});

describe('BoardClient', () => {
  it('带令牌，任务编号放进路径；报错时带上状态码和能进的项目', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: 'not_found', message: '找不到项目', projects: [project] }),
          { status: 404 },
        ),
    );
    const c = new BoardClient(
      'https://board.example.com/',
      'ab_live_x',
      fetchImpl as unknown as typeof fetch,
    );
    const e = await c.listTasks({ repoUrl: 'github.com/a/b' }).catch((x) => x);
    expect(e).toBeInstanceOf(BoardError);
    expect(e).toMatchObject({ status: 404, code: 'not_found', projects: [project] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://board.example.com/api/agent/tasks?repo_url=github.com%2Fa%2Fb');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer ab_live_x');
  });

  it('令牌错时提示检查 BOARD_TOKEN', async () => {
    const c = new BoardClient(
      'http://x',
      't',
      (async () =>
        new Response(JSON.stringify({ message: '令牌无效' }), {
          status: 401,
        })) as unknown as typeof fetch,
    );
    await expect(c.claim('T-0001')).rejects.toThrow('检查 BOARD_TOKEN');
  });
});
