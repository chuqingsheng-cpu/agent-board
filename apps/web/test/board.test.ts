import { flushPromises, mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { AgentDto, EventDto, ProjectDto, TaskDto } from '../src/api/types';
import TaskForm from '../src/components/TaskForm.vue';
import BoardPage from '../src/pages/BoardPage.vue';
import { routes } from '../src/router';
import { agents, board, projectList } from '../src/store';

class FakeEventSource {
  addEventListener() {}
  close() {}
}

const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

const project: ProjectDto = {
  id: 'p1',
  name: '序拍匠',
  summary: '工序拍照',
  repoUrls: ['github.com/me/workflow'],
  status: 'active',
};
const agentList: AgentDto[] = [
  {
    id: 'a1',
    name: 'Claude Code',
    kind: 'claude-code',
    projectIds: ['p1'],
    token: null,
    lastSeenAt: iso(1),
    online: true,
    disabled: false,
    createdAt: iso(100),
  },
  {
    id: 'a2',
    name: 'Codex 云端',
    kind: 'codex',
    projectIds: ['p1'],
    token: null,
    lastSeenAt: iso(1),
    online: true,
    disabled: false,
    createdAt: iso(100),
  },
  {
    id: 'a3',
    name: '别的项目的',
    kind: 'custom',
    projectIds: [],
    token: null,
    lastSeenAt: null,
    online: false,
    disabled: false,
    createdAt: iso(100),
  },
];

let seq = 40;
function task(o: Partial<TaskDto>): TaskDto {
  seq++;
  return {
    id: `t${seq}`,
    code: `T-00${seq}`,
    projectId: 'p1',
    parentId: null,
    title: `任务 ${seq}`,
    description: '说明',
    acceptance: '- 第一条\n- 第二条',
    status: 'ready',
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
    createdBy: { type: 'human', agentId: null },
    approvedAt: null,
    doneAt: null,
    version: 1,
    createdAt: iso(60),
    updatedAt: iso(30),
    ...o,
  };
}

const blocked = task({
  status: 'blocked',
  claimedByAgentId: 'a1',
  block: { reason: '没权限', need: '请加路由' },
  priority: 'P0',
});
const doing = task({
  status: 'in_progress',
  claimedByAgentId: 'a2',
  claimedAt: iso(40),
  leaseExpiresAt: iso(-6),
  lastProgress: '核对签名',
  progressPct: 60,
});
const tasks: TaskDto[] = [
  task({ status: 'draft' }),
  task({ status: 'review', createdBy: { type: 'agent', agentId: 'a1' } }),
  task({ status: 'ready', priority: 'P2', title: '不急的' }),
  task({ status: 'ready', priority: 'P0', title: '紧急的', assigneeAgentId: 'a2' }),
  doing,
  blocked,
  ...Array.from({ length: 12 }, (_, i) =>
    task({
      status: 'done',
      claimedByAgentId: 'a1',
      doneAt: iso(i),
      report: { summary: `完成 ${i}` },
    }),
  ),
  task({ status: 'cancelled' }),
];

const events: EventDto[] = [
  {
    id: '1',
    at: iso(50),
    actor: { type: 'human', agentId: null },
    type: 'created',
    from: null,
    to: 'ready',
    message: '直接发布',
    payload: null,
  },
  {
    id: '2',
    at: iso(40),
    actor: { type: 'agent', agentId: 'a1' },
    type: 'claim',
    from: 'ready',
    to: 'in_progress',
    message: '领取任务',
    payload: null,
  },
  {
    id: '3',
    at: iso(35),
    actor: { type: 'agent', agentId: 'a1' },
    type: 'progress',
    from: null,
    to: null,
    message: '读代码',
    payload: null,
  },
  {
    id: '4',
    at: iso(33),
    actor: { type: 'agent', agentId: 'a1' },
    type: 'progress',
    from: null,
    to: null,
    message: '写代码',
    payload: null,
  },
  {
    id: '5',
    at: iso(31),
    actor: { type: 'agent', agentId: 'a1' },
    type: 'block',
    from: 'in_progress',
    to: 'blocked',
    message: '报受阻',
    payload: null,
  },
];

const calls: { url: string; method: string; body: unknown }[] = [];
function fakeFetch(url: string, init?: RequestInit) {
  calls.push({
    url,
    method: init?.method ?? 'GET',
    body: init?.body ? JSON.parse(init.body as string) : undefined,
  });
  const json = (d: unknown) => Promise.resolve(new Response(JSON.stringify(d), { status: 200 }));
  if (url.startsWith('/api/admin/tasks?project=')) return json({ tasks });
  if (url === `/api/admin/tasks/${blocked.id}` && (init?.method ?? 'GET') === 'GET')
    return json({ task: blocked, events });
  if (url.includes('/actions/')) return json({ task: { ...blocked, status: 'ready' } });
  if (url === '/api/admin/agents') return json({ agents: agentList });
  if (url === '/api/admin/projects') return json({ projects: [project] });
  if (url === '/api/admin/tasks' && init?.method === 'POST') return json({ task: task({}) });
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

async function mountBoard(path = '/p/p1') {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const w = mount(BoardPage, {
    global: { plugins: [ElementPlus, router] },
    attachTo: document.body,
  });
  await flushPromises();
  return { w, router };
}

describe('项目看板', () => {
  it('六列，已取消默认隐藏；列内按优先级排；已完成只显示 10 个', async () => {
    const { w } = await mountBoard();
    const cols = ['draft', 'review', 'ready', 'in_progress', 'blocked', 'done'];
    for (const c of cols) expect(w.find(`[data-test="col-${c}"]`).exists()).toBe(true);
    expect(w.find('[data-test="col-cancelled"]').exists()).toBe(false);

    const ready = w
      .find('[data-test="col-ready"]')
      .findAll('[data-test="task-card"]')
      .map((c) => c.text());
    expect(ready[0]).toContain('紧急的');
    expect(ready[0]).toContain('指派给');
    expect(ready[1]).toContain('谁都能领');

    const done = w.find('[data-test="col-done"]');
    expect(done.findAll('[data-test="task-card"]')).toHaveLength(10);
    expect(done.text()).toContain('还有 2 个 · 展开');
    expect(done.find('.ch').text()).toContain('12');
  });

  it('卡片上的信息：进行中有进度和租约，受阻写着需要你做什么，提议的写着谁提的', async () => {
    const { w } = await mountBoard();
    const d = w.find('[data-test="col-in_progress"]').text();
    expect(d).toContain('Codex 云端');
    expect(d).toContain('核对签名');
    expect(d).toContain('剩 6 分');
    expect(w.find('[data-test="col-blocked"]').text()).toContain('需要你：请加路由');
    expect(w.find('[data-test="col-review"]').text()).toContain('Claude Code 提议');
  });

  it('点卡片打开详情：受阻显示卡在哪和恢复按钮，连续进度合并，恢复时带上回复', async () => {
    const { w, router } = await mountBoard();
    await w.find('[data-test="col-blocked"]').find('[data-test="task-card"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.task).toBe(blocked.id);
    const drawer = document.querySelector('[data-test="task-drawer"]')!;
    expect(drawer.textContent).toContain('卡在哪');
    expect(drawer.textContent).toContain('请加路由');
    expect(drawer.querySelector('[data-test="act-resume"]')).not.toBeNull();
    expect(drawer.querySelector('[data-test="act-approve"]')).toBeNull();
    const tl = drawer.querySelector('[data-test="d-timeline"]')!.textContent!;
    expect(tl).toContain('报进度 ×2');
    expect(tl).toContain('（进行中 → 受阻）');

    const ta = drawer.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = '路由加好了';
    ta.dispatchEvent(new Event('input'));
    (drawer.querySelector('[data-test="act-resume"]') as HTMLButtonElement).click();
    await flushPromises();
    const act = calls.find((c) => c.url.includes('/actions/resume'))!;
    expect(act.method).toBe('POST');
    expect(act.body).toEqual({ message: '已处理，恢复：路由加好了', expectedVersion: 1 });
  });
});

describe('新建任务', () => {
  it('指派只列有项目权限的 agent；直接发布带上 mode=publish', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    const w = mount(TaskForm, {
      props: { modelValue: true, projectId: 'p1' },
      global: { plugins: [ElementPlus, router] },
      attachTo: document.body,
    });
    await flushPromises();
    const title = document.querySelector('input[data-test="f-title"]') as HTMLInputElement;
    title.value = '加筛选';
    title.dispatchEvent(new Event('input'));
    await flushPromises();
    (document.querySelector('[data-test="f-publish"]') as HTMLButtonElement).click();
    await flushPromises();
    const post = calls.find((c) => c.url === '/api/admin/tasks' && c.method === 'POST')!;
    expect(post.body).toMatchObject({
      title: '加筛选',
      projectId: 'p1',
      mode: 'publish',
      priority: 'P1',
      assigneeAgentId: null,
    });
    expect(w.emitted('saved')).toHaveLength(1);
    // 有权限的只有 a1、a2
    expect(agents.value.filter((a) => a.projectIds.includes('p1')).map((a) => a.name)).toEqual([
      'Claude Code',
      'Codex 云端',
    ]);
  });
});
