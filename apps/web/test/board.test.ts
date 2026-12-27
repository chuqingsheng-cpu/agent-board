import { flushPromises, mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { AgentDto, AttachmentDto, EventDto, ProjectDto, TaskDto } from '../src/api/types';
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
  subtaskMode: 'review' as const,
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
    parentCode: null,
    subNo: null,
    subAuto: false,
    originId: null,
    subtaskMode: null,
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
const big = task({
  status: 'in_progress',
  title: '大任务',
  claimedByAgentId: 'a1',
  claimedAt: iso(40),
  leaseExpiresAt: iso(30),
  subtasks: { total: 3, done: 1, open: 2, review: 1 },
  paused: true,
});
const subs: TaskDto[] = [
  task({
    parentId: big.id,
    parentCode: big.code,
    subNo: 1,
    code: `${big.code}-1`,
    title: '第一步',
    status: 'done',
    report: { summary: '好', acceptanceResults: [{ item: 'a', pass: true }] },
  }),
  task({
    parentId: big.id,
    parentCode: big.code,
    subNo: 2,
    code: `${big.code}-2`,
    title: '第二步',
    status: 'review',
    createdBy: { type: 'agent', agentId: 'a1' },
  }),
  task({
    parentId: big.id,
    parentCode: big.code,
    subNo: 3,
    code: `${big.code}-3`,
    title: '第三步',
    status: 'in_progress',
    claimedByAgentId: 'a2',
    lastProgress: '在写',
    progressPct: 30,
  }),
];
const reported = task({
  status: 'done',
  claimedByAgentId: 'a1',
  doneAt: iso(0),
  title: '加水印',
  description: Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行`).join('\n'),
  report: {
    summary: '加了**水印**',
    details:
      '#### 服务端\n- 新增 `watermark.ts`\n- <script>alert(1)</script>\n\n```\nGET /s/1\n```',
    links: ['https://github.com/me/workflow/pull/52', '需求.md', 'D:\\out\\报告.docx', 'PR #49'],
  },
});
const atts: AttachmentDto[] = [
  {
    id: 'att-md',
    taskId: 'x',
    name: '需求.md',
    mime: 'text/markdown',
    size: 12_000,
    text: true,
    by: { type: 'human', agentId: null },
    createdAt: iso(5),
  },
  {
    id: 'att-png',
    taskId: 'x',
    name: '截图.png',
    mime: 'image/png',
    size: 340_000,
    text: false,
    by: { type: 'agent', agentId: 'a1' },
    createdAt: iso(4),
  },
];
const reportedSteps = [1, 2].map((n) =>
  task({
    parentId: reported.id,
    parentCode: reported.code,
    subNo: n,
    code: `${reported.code}-${n}`,
    title: `水印第 ${n} 步`,
    status: 'done',
    doneAt: iso(1),
  }),
);
const followDone = task({
  originId: reported.id,
  status: 'done',
  doneAt: iso(0),
  title: '水印加透明度',
});
const followReview = task({
  originId: followDone.id,
  status: 'review',
  createdBy: { type: 'agent', agentId: 'a1' },
  title: '水印可配置',
});
const asking = task({
  status: 'in_progress',
  claimedByAgentId: 'a1',
  title: '离线模式',
  question: {
    id: 'q1',
    agentId: 'a1',
    intro: '两处要你**定**',
    items: [
      {
        id: '1',
        text: '照片存哪？',
        options: [{ label: 'SD 卡', recommended: true }, { label: '手机' }],
        multiple: false,
        allowText: true,
      },
      { id: '2', text: '离线多久提醒？', options: [], multiple: false, allowText: true },
    ],
    status: 'open',
    askedAt: iso(3),
  },
});
const tasks: TaskDto[] = [
  big,
  reported,
  ...reportedSteps,
  followDone,
  followReview,
  asking,
  ...subs,
  task({ status: 'draft' }),
  task({ status: 'review', createdBy: { type: 'agent', agentId: 'a1' } }),
  task({ status: 'ready', priority: 'P2', title: '不急的' }),
  task({ status: 'ready', priority: 'P0', title: '紧急的', assigneeAgentId: 'a2' }),
  doing,
  blocked,
  ...Array.from({ length: 11 }, (_, i) =>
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
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
  });
  if (url.startsWith('/api/admin/attachments/') && (init?.method ?? 'GET') === 'GET')
    return Promise.resolve(new Response('# 需求原文\n\n正文', { status: 200 }));
  if (/\/api\/admin\/tasks\/[^/]+\/attachments\?name=/.test(url))
    return Promise.resolve(
      new Response(JSON.stringify({ attachment: { ...atts[0], id: 'new' } }), { status: 201 }),
    );
  const json = (d: unknown) => Promise.resolve(new Response(JSON.stringify(d), { status: 200 }));
  if (url.startsWith('/api/admin/tasks?project=')) return json({ tasks });
  if (url === `/api/admin/tasks/${blocked.id}` && (init?.method ?? 'GET') === 'GET')
    return json({ task: blocked, events });
  if (url === `/api/admin/tasks/${asking.id}` && (init?.method ?? 'GET') === 'GET')
    return json({ task: asking, events: [], subtasks: [], subtaskMode: 'auto' });
  if (url === `/api/admin/tasks/${asking.id}/answer`)
    return json({ task: { ...asking, question: { ...asking.question, status: 'answered' } } });
  if (url === `/api/admin/tasks/${reported.id}` && (init?.method ?? 'GET') === 'GET')
    return json({
      task: reported,
      events: [],
      subtasks: reportedSteps,
      subtaskMode: 'auto',
      attachments: atts,
    });
  if (url === `/api/admin/tasks/${big.id}` && (init?.method ?? 'GET') === 'GET')
    return json({ task: big, events: [], subtasks: subs, subtaskMode: 'review' });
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

describe('子任务', () => {
  it('看板只放顶层任务，卡片写步骤完成数和等你分配；步骤不单独上板', async () => {
    const { w } = await mountBoard();
    const col = w.find('[data-test="col-in_progress"]');
    const card = col.findAll('[data-test="task-card"]').find((c) => c.text().includes('大任务'))!;
    expect(card.text()).toContain('步骤 1/3');
    expect(card.text()).toContain('1 个等你分配');
    expect(card.text()).toContain('等步骤');
    expect(w.text()).not.toContain('第二步');
    expect(w.find('[data-test="show-subtasks"]').exists()).toBe(false);
  });

  it('父任务详情列出子任务，能改模式，点一行打开子任务', async () => {
    const { w, router } = await mountBoard(`/p/p1?task=${big.id}`);
    const drawer = document.querySelector('[data-test="task-drawer"]')!;
    const block = drawer.querySelector('[data-test="d-subtasks"]')!;
    expect(block.textContent).toContain('1 / 3 完成');
    const rows = [...block.querySelectorAll('[data-test="d-sub"]')].map((r) => r.textContent);
    expect(rows[0]).toContain('验收 1/1 通过');
    expect(rows[1]).toContain('等你分配');
    expect(rows[2]).toContain('在写 · 30%');
    expect(drawer.querySelector('[data-test="d-paused"]')!.textContent).toContain('租约暂停');
    expect(drawer.querySelector('[data-test="act-finish"]')).not.toBeNull();

    const auto = [...block.querySelectorAll('[data-test="d-mode"] label')].find((l) =>
      l.textContent?.includes('自动开始'),
    ) as HTMLElement;
    auto.click();
    await flushPromises();
    const patch = calls.find((c) => c.url === `/api/admin/tasks/${big.id}` && c.method === 'PATCH');
    expect(patch?.body).toMatchObject({ subtaskMode: 'auto' });

    (block.querySelectorAll('[data-test="d-sub"]')[2] as HTMLElement).click();
    await flushPromises();
    expect(router.currentRoute.value.query.task).toBe(subs[2].id);
    w.unmount();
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

describe('附件和长文字', () => {
  it('详情里列出附件，查看 Markdown，粘贴大段文字存成附件', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    const rows = document.querySelectorAll('[data-test="att-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('需求.md');
    expect(rows[0].textContent).toContain('你 · 12 KB');
    expect(rows[1].textContent).toContain('Claude Code');
    expect(
      (rows[1].querySelector('[data-test="att-download"]') as HTMLAnchorElement).getAttribute(
        'href',
      ),
    ).toBe('/api/admin/attachments/att-png?download=1');

    (rows[0].querySelector('[data-test="att-view"]') as HTMLElement).click();
    await flushPromises();
    expect(document.querySelector('.att-view h1')!.textContent).toBe('需求原文');

    (document.querySelector('[data-test="att-paste"]') as HTMLElement).click();
    await flushPromises();
    const ta = [...document.querySelectorAll('textarea')].pop()!;
    ta.value = '客户的 12 条意见……';
    ta.dispatchEvent(new Event('input'));
    (document.querySelector('[data-test="paste-save"]') as HTMLElement).click();
    await flushPromises();
    const up = calls.find((c) => c.url.includes('/attachments?name='))!;
    expect(up.url).toBe(
      `/api/admin/tasks/${reported.id}/attachments?name=${encodeURIComponent('说明.md')}`,
    );
    expect(up.body).toBeInstanceOf(Blob);
    expect((up.body as Blob).size).toBe(new TextEncoder().encode('客户的 12 条意见……').length);
    expect((up.body as Blob).type).toBe('text/markdown');
  });

  it('报告里的文件：对上附件的能下载；只在 agent 电脑上的写明，不做成链接', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    const rows = [...document.querySelectorAll('[data-test="d-link"]')];
    expect(rows).toHaveLength(4);
    expect(rows[0].querySelector('a')!.getAttribute('href')).toBe(
      'https://github.com/me/workflow/pull/52',
    );
    expect(rows[1].querySelector('a')!.getAttribute('href')).toBe(
      '/api/admin/attachments/att-md?download=1',
    );
    expect(rows[2].querySelector('a')).toBeNull();
    expect(rows[2].textContent).toContain('只在 agent 电脑上，没传上来');
    expect(rows[3].querySelector('a')).toBeNull();
    expect(rows[3].textContent).not.toContain('没传上来');
  });

  it('说明超过 30 行默认折起', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    const fold = document.querySelector('[data-test="md-fold"]')!;
    expect(fold.textContent).toContain('展开全文（40 行）');
    expect(fold.closest('.ab-mdfold')!.classList.contains('clip')).toBe(true);
    (fold.querySelector('a') as HTMLElement).click();
    await flushPromises();
    expect(fold.closest('.ab-mdfold')!.classList.contains('clip')).toBe(false);
  });

  it('新建任务时带的附件，任务建好后传上去', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    mount(TaskForm, {
      props: { modelValue: true, projectId: 'p1' },
      global: { plugins: [ElementPlus, router] },
      attachTo: document.body,
    });
    await flushPromises();
    const title = document.querySelector('input[data-test="f-title"]') as HTMLInputElement;
    title.value = '按客户需求改';
    title.dispatchEvent(new Event('input'));
    (document.querySelector('[data-test="form-paste"]') as HTMLElement).click();
    await flushPromises();
    const ta = [...document.querySelectorAll('textarea')].pop()!;
    ta.value = '原文';
    ta.dispatchEvent(new Event('input'));
    (document.querySelector('[data-test="form-paste-add"]') as HTMLElement).click();
    await flushPromises();
    expect(document.querySelector('[data-test="pending-att"]')!.textContent).toContain('说明.md');
    (document.querySelector('[data-test="f-publish"]') as HTMLButtonElement).click();
    await flushPromises();
    const i = calls.findIndex((c) => c.url === '/api/admin/tasks' && c.method === 'POST');
    const up = calls.findIndex((c) => c.url.includes('/attachments?name='));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(up).toBeGreaterThan(i);
  });
});

describe('已完成按层级折叠', () => {
  it('步骤和后续任务折在已完成卡片里，点开能看，点一行打开它', async () => {
    const { w, router } = await mountBoard();
    const done = w.find('[data-test="col-done"]');
    expect(done.text()).not.toContain('水印加透明度');
    const card = done.findAll('[data-test="task-card"]').find((c) => c.text().includes('加水印'))!;
    const fold = card.find('[data-test="card-fold"]');
    expect(fold.text()).toContain('2 个步骤 · 2 个后续任务');
    expect(card.find('[data-test="card-fold-list"]').exists()).toBe(false);
    await fold.trigger('click');
    const list = card.find('[data-test="card-fold-list"]');
    expect(list.text()).toContain('水印第 1 步');
    const follows = card.findAll('[data-test="card-follow"]');
    expect(follows.map((f) => f.text())).toEqual([
      expect.stringContaining('水印加透明度'),
      expect.stringContaining('水印可配置'),
    ]);
    expect(follows[1].text()).toContain('待审核');
    expect(router.currentRoute.value.query.task).toBeUndefined();
    await follows[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.task).toBe(followDone.id);
    // 还没完成的后续任务照样在自己那一列
    expect(w.find('[data-test="col-review"]').text()).toContain('水印可配置');
  });

  it('详情里已完成任务的步骤默认收起', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    expect(document.querySelector('[data-test="d-steps-folded"]')!.textContent).toContain(
      '2 个步骤，全部完成',
    );
    expect(document.querySelector('[data-test="d-sub"]')).toBeNull();
    (document.querySelector('[data-test="d-steps-fold"]') as HTMLElement).click();
    await flushPromises();
    expect(document.querySelectorAll('[data-test="d-sub"]')).toHaveLength(2);
  });
});

describe('任务详情弹窗', () => {
  afterEach(() => localStorage.removeItem('ab.detailFullscreen'));

  it('完成报告按 Markdown 显示，HTML 不执行，链接新标签页打开', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    const rep = document.querySelector('[data-test="d-report"]')!;
    expect(rep.querySelector('strong')!.textContent).toBe('水印');
    expect(rep.querySelector('h4')!.textContent).toBe('服务端');
    expect(rep.querySelector('li code')!.textContent).toBe('watermark.ts');
    expect(rep.querySelector('pre code')!.textContent).toContain('GET /s/1');
    expect(rep.querySelector('script')).toBeNull();
    expect(rep.textContent).toContain('<script>alert(1)</script>');
    const a = rep.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://github.com/me/workflow/pull/52');
    expect(a.getAttribute('target')).toBe('_blank');
  });

  it('能放全屏，并记住', async () => {
    await mountBoard(`/p/p1?task=${reported.id}`);
    const btn = document.querySelector('[data-test="d-full"]') as HTMLButtonElement;
    expect(btn.textContent).toContain('全屏');
    btn.click();
    await flushPromises();
    expect(localStorage.getItem('ab.detailFullscreen')).toBe('1');
    expect(document.querySelector('.ab-detail.is-full')).not.toBeNull();
    expect(document.querySelector('[data-test="d-full"]')!.textContent).toContain('退出全屏');
  });
});

describe('等你确认', () => {
  it('卡片标着等你确认；详情里选一个、填一个，发给 agent', async () => {
    const { w } = await mountBoard(`/p/p1?task=${asking.id}`);
    const card = w.findAll('[data-test="task-card"]').find((c) => c.text().includes('离线模式'))!;
    expect(card.find('[data-test="card-ask"]').text()).toContain('2 个问题');

    const box = document.querySelector('[data-test="ask-box"]')!;
    expect(box.querySelector('strong')!.textContent).toBe('定');
    expect(box.textContent).toContain('agent 推荐');
    // 推荐项默认选上；第二题填空
    const texts = box.querySelectorAll('textarea');
    const t2 = texts[1] as HTMLTextAreaElement;
    t2.value = '30 分钟';
    t2.dispatchEvent(new Event('input'));
    await flushPromises();
    (box.querySelector('[data-test="ask-send"]') as HTMLButtonElement).click();
    await flushPromises();
    const post = calls.find((c) => c.url === `/api/admin/tasks/${asking.id}/answer`)!;
    expect(post.body).toEqual({
      questionId: 'q1',
      answers: [
        { id: '1', choices: ['SD 卡'], text: '' },
        { id: '2', choices: [], text: '30 分钟' },
      ],
    });
  });

  it('没答完不发', async () => {
    await mountBoard(`/p/p1?task=${asking.id}`);
    (document.querySelector('[data-test="ask-send"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(calls.find((c) => c.url.endsWith('/answer'))).toBeUndefined();
  });
});
