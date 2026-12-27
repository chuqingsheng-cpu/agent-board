import { flushPromises, mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { AgentDto, ProjectDto, TaskDto } from '../src/api/types';
import AgentsPage from '../src/pages/AgentsPage.vue';
import ProjectsPage from '../src/pages/ProjectsPage.vue';
import ReviewPage from '../src/pages/ReviewPage.vue';
import { routes } from '../src/router';
import { agents, board, projectList } from '../src/store';

class FakeEventSource {
  addEventListener() {}
  close() {}
}
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

const projects: ProjectDto[] = [
  {
    id: 'p1',
    name: '序拍匠',
    summary: '工序拍照',
    repoUrls: ['github.com/me/workflow'],
    status: 'active',
    subtaskMode: 'review' as const,
  },
  {
    id: 'p2',
    name: '快图匠',
    summary: '',
    repoUrls: [],
    status: 'paused',
    subtaskMode: 'review' as const,
  },
];
const agentList: AgentDto[] = [
  {
    id: 'a1',
    name: 'Claude Code @ 笔记本',
    kind: 'claude-code',
    projectIds: ['p1', 'p2'],
    token: '…x7Kq',
    lastSeenAt: iso(1),
    online: true,
    disabled: false,
    createdAt: iso(100),
    currentTaskIds: ['t1'],
    completedCount: 5,
  },
  {
    id: 'a2',
    name: 'Codex 云端',
    kind: 'codex',
    projectIds: ['p2'],
    token: '…ab12',
    lastSeenAt: null,
    online: false,
    disabled: false,
    createdAt: iso(100),
    currentTaskIds: [],
    completedCount: 0,
  },
];

function rtask(
  id: string,
  o: Partial<TaskDto> & { projectName: string; proposedBy: string | null; originCode?: string },
) {
  return {
    id,
    code: `T-${id}`,
    projectId: 'p1',
    parentId: null,
    title: `审核 ${id}`,
    description: '说明',
    acceptance: '验收',
    status: 'review',
    priority: 'P1',
    labels: [],
    assigneeAgentId: null,
    claimedByAgentId: null,
    claimedAt: null,
    leaseExpiresAt: null,
    progressPct: null,
    lastProgress: null,
    report: null,
    block: null,
    createdBy: { type: o.proposedBy ? 'agent' : 'human', agentId: o.proposedBy ? 'a1' : null },
    approvedAt: null,
    doneAt: null,
    version: 3,
    createdAt: iso(30),
    updatedAt: iso(30),
    parentCode: null,
    ...o,
  };
}
let reviewList = [
  rtask('r1', { projectName: '序拍匠', proposedBy: 'Claude Code @ 笔记本', originCode: 'T-0040' }),
  rtask('r2', { projectName: '序拍匠', proposedBy: null }),
  rtask('r3', { projectName: '快图匠', projectId: 'p2', proposedBy: null }),
];

const calls: { url: string; method: string; body: unknown }[] = [];
function fakeFetch(url: string, init?: RequestInit) {
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(init.body as string) : undefined;
  calls.push({ url, method, body });
  const json = (d: unknown) => Promise.resolve(new Response(JSON.stringify(d), { status: 200 }));
  if (url === '/api/admin/review') return json({ tasks: reviewList });
  if (url.includes('/actions/approve')) {
    reviewList = reviewList.filter((t) => !url.includes(t.id));
    return json({ task: {} });
  }
  if (url.startsWith('/api/admin/tasks/') && method === 'PATCH')
    return json({ task: { version: 4 } });
  if (url === '/api/admin/agents' && method === 'GET') return json({ agents: agentList });
  if (url === '/api/admin/agents' && method === 'POST')
    return json({
      agent: { ...agentList[1], id: 'a9', name: body.name, kind: body.kind },
      token: 'ab_live_SECRET123',
    });
  if (url.startsWith('/api/admin/projects') && method === 'GET') return json({ projects });
  if (url.startsWith('/api/admin/projects/') && method === 'PATCH')
    return json({ project: projects[0] });
  if (url === '/api/admin/overview') return json({ totals: {}, attention: [], projects: [] });
  return json({});
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  calls.length = 0;
  agents.value = [];
  projectList.value = [];
  board.overview = null;
  document.body.innerHTML = '';
});
afterEach(() => vi.unstubAllGlobals());

async function mountPage(page: unknown, path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const w = mount(page as never, {
    global: { plugins: [ElementPlus, router] },
    attachTo: document.body,
  });
  await flushPromises();
  await flushPromises();
  return { w, router };
}

describe('审核队列', () => {
  it('按项目分组，默认选第一条；改优先级和指派后通过，先改再通过，然后跳到下一条', async () => {
    const { w, router } = await mountPage(ReviewPage, '/review');
    const list = w.find('[data-test="review-list"]').text();
    expect(list).toContain('序拍匠 · 2');
    expect(list).toContain('快图匠 · 1');
    expect(list).toContain('Claude Code @ 笔记本 提议');
    expect(router.currentRoute.value.query.task).toBe('r1');
    expect(w.find('[data-test="review-detail"]').text()).toContain('来自 T-0040 的完成报告');

    // 改优先级为 P0，指派给 a1
    const vm = w.vm as unknown as { pick: { priority: string; assigneeAgentId: string } };
    vm.pick.priority = 'P0';
    vm.pick.assigneeAgentId = 'a1';
    await w.find('[data-test="rv-approve"]').trigger('click');
    await flushPromises();
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe('/api/admin/tasks/r1');
    expect(patch.body).toEqual({ priority: 'P0', expectedVersion: 3 });
    const approve = calls.find((c) => c.url.includes('/actions/approve'))!;
    expect(approve.body).toEqual({ expectedVersion: 4, assigneeAgentId: 'a1' });
    expect(router.currentRoute.value.query.task).toBe('r2');
  });

  it('全部审完显示空状态', async () => {
    reviewList = [];
    const { w } = await mountPage(ReviewPage, '/review');
    expect(w.find('[data-test="review-empty"]').exists()).toBe(true);
  });
});

describe('Agents', () => {
  it('列出在线状态、能进的项目、手上任务和完成数', async () => {
    const { w } = await mountPage(AgentsPage, '/agents');
    const t = w.find('[data-test="agents-table"]').text();
    expect(t).toContain('Claude Code @ 笔记本');
    expect(t).toContain('令牌 …x7Kq');
    expect(t).toContain('在线');
    expect(t).toContain('还没连过');
    expect(t).toContain('序拍匠、快图匠');
    expect(t).toContain('1 个');
  });

  it('新建 agent 后令牌只显示一次，发给 agent 的一句话和手动配置都填好令牌', async () => {
    const { w } = await mountPage(AgentsPage, '/agents');
    await w.find('[data-test="add-agent"]').trigger('click');
    await flushPromises();
    const name = document.querySelector('input[data-test="ag-name"]') as HTMLInputElement;
    name.value = 'Cursor @ 台式机';
    name.dispatchEvent(new Event('input'));
    await flushPromises();
    (document.querySelector('[data-test="ag-save"]') as HTMLButtonElement).click();
    await flushPromises();
    const post = calls.find((c) => c.url === '/api/admin/agents' && c.method === 'POST')!;
    // 默认勾上进行中的项目
    expect(post.body).toEqual({ name: 'Cursor @ 台式机', kind: 'claude-code', projectIds: ['p1'] });
    expect(document.querySelector('[data-test="issued-token"]')!.textContent).toContain(
      'ab_live_SECRET123',
    );
    const say = document.querySelector('[data-test="install-prompt"]')!.textContent!;
    expect(say).toContain('令牌是 ab_live_SECRET123');
    expect(say).toContain('/api/install?tool=claude-code"');
    // 手动配置默认收起，点开后才有配置片段
    expect(document.querySelector('[data-test="snippet"]')).toBeNull();
    (document.querySelector('[data-test="manual-toggle"]') as HTMLElement).click();
    await flushPromises();
    expect(document.querySelector('[data-test="snippet"]')!.textContent).toContain(
      'Bearer ab_live_SECRET123',
    );
    expect(document.body.textContent).toContain('只显示这一次');
  });
});

describe('项目管理', () => {
  it('列出仓库地址和状态，暂停项目发 PATCH', async () => {
    const { w } = await mountPage(ProjectsPage, '/projects');
    const t = w.find('[data-test="projects-table"]').text();
    expect(t).toContain('github.com/me/workflow');
    expect(t).toContain('没填，agent 要手动指定项目');
    expect(t).toContain('已暂停');

    const edit = w.findAll('button').find((b) => b.text() === '编辑')!;
    await edit.trigger('click');
    await flushPromises();
    const paused = [...document.querySelectorAll('.el-radio')].find((r) =>
      r.textContent?.startsWith('暂停'),
    ) as HTMLElement;
    paused.click();
    await flushPromises();
    (document.querySelector('[data-test="pj-save"]') as HTMLButtonElement).click();
    await flushPromises();
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toBe('/api/admin/projects/p1');
    expect(patch.body).toMatchObject({ status: 'paused', repoUrls: ['github.com/me/workflow'] });
  });
});
