import { flushPromises, mount } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { Overview } from '../src/api/types';
import OverviewPage from '../src/pages/OverviewPage.vue';
import { routes } from '../src/router';
import { board, describeAgentEvent } from '../src/store';
import { leaseLeftMin, relTime } from '../src/status';

class FakeEventSource {
  static last: FakeEventSource | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  handlers: Record<string, ((m: { data: string }) => void)[]> = {};
  constructor(public url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(t: string, fn: (m: { data: string }) => void) {
    (this.handlers[t] ??= []).push(fn);
  }
  close() {}
}

const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

const sample: Overview = {
  totals: { inProgress: 2, blocked: 1, review: 1, doneToday: 3, agentsOnline: 2, agentsTotal: 3 },
  attention: [
    {
      kind: 'blocked',
      taskId: 't1',
      code: 'T-0047',
      projectId: 'p1',
      projectName: '序拍匠',
      title: '分享域名路由',
      priority: 'P0',
      need: '请加两条路由',
      proposedBy: null,
      agentName: 'Claude Code',
      leaseExpiresAt: null,
    },
    {
      kind: 'review',
      taskId: 't2',
      code: 'T-0049',
      projectId: 'p1',
      projectName: '序拍匠',
      title: '补回滚脚本',
      priority: 'P1',
      need: null,
      proposedBy: 'Claude Code',
      agentName: null,
      leaseExpiresAt: null,
    },
  ],
  projects: [
    {
      id: 'p1',
      name: '序拍匠',
      summary: '工序拍照溯源',
      status: 'active',
      state: 'blocked',
      counts: { draft: 0, review: 1, ready: 2, inProgress: 2, blocked: 1, done: 14, cancelled: 0 },
      doneToday: 3,
      completionRate: 70,
      working: [
        {
          taskId: 't3',
          code: 'T-0046',
          title: '打包',
          progress: '正在核对签名',
          progressPct: 60,
          leaseExpiresAt: iso(-20),
          agent: { id: 'a2', name: 'Codex 云端', kind: 'codex' },
        },
      ],
      lastEvent: {
        at: iso(12),
        type: 'complete',
        message: '交完成报告',
        code: 'T-0045',
        actor: 'Claude Code',
      },
    },
    {
      id: 'p2',
      name: '课件实验室',
      summary: '',
      status: 'paused',
      state: 'paused',
      counts: { draft: 0, review: 0, ready: 2, inProgress: 0, blocked: 0, done: 9, cancelled: 0 },
      doneToday: 0,
      completionRate: 82,
      working: [],
      lastEvent: null,
    },
  ],
};

async function mountPage(data: Overview) {
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })),
  );
  board.overview = null;
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/');
  const w = mount(OverviewPage, { global: { plugins: [ElementPlus, router] } });
  await flushPromises();
  return { w, router };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('项目总览', () => {
  it('汇总数字、需要你处理、项目卡片按服务端顺序', async () => {
    const { w } = await mountPage(sample);
    const kpis = w.findAll('[data-test="kpi"]').map((k) => k.text());
    expect(kpis).toEqual(['2进行中', '1受阻，等你', '1待你审核', '3今天完成']);

    const attn = w.find('[data-test="attention"]').text();
    expect(attn).toContain('需要你处理 2');
    expect(attn).toContain('分享域名路由：请加两条路由');
    expect(attn).toContain('Claude Code 提议');

    const cards = w.findAll('[data-test="project-card"]');
    expect(cards.map((c) => c.find('b').text())).toEqual(['序拍匠', '课件实验室']);
    expect(cards[0].text()).toContain('1 个受阻，等你处理');
    expect(cards[0].text()).toContain('T-0046 · 正在核对签名 · 60%');
    expect(cards[0].text()).toContain('Claude Code 交完成报告 T-0045 · 12 分钟前');
    expect(cards[1].text()).toContain('已暂停');
    expect(cards[1].classes()).toContain('paused');
  });

  it('侧栏列出项目和状态提示', async () => {
    const { w } = await mountPage(sample);
    const side = w.findAll('[data-test="side-project"]').map((x) => x.text());
    expect(side).toEqual(['序拍匠1 受阻', '课件实验室暂停']);
  });

  it('点受阻的事项进项目看板并打开那个任务；点待审核进审核队列', async () => {
    const { w, router } = await mountPage(sample);
    const buttons = w.find('[data-test="attention"]').findAll('button');
    await buttons[0].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/p/p1?task=t1');
    await router.push('/');
    await flushPromises();
    await w.find('[data-test="attention"]').findAll('button')[1].trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/review?task=t2');
  });

  it('没有项目时显示首次使用引导；没有要处理的事时收成一行', async () => {
    const { w } = await mountPage({ ...sample, projects: [], attention: [] });
    expect(w.find('[data-test="welcome"]').text()).toContain('欢迎，三步开始');
    const { w: w2 } = await mountPage({ ...sample, attention: [] });
    expect(w2.find('[data-test="attention"]').text()).toBe('✓ 没有要你处理的事');
  });

  it('收到推送后重新拉总览', async () => {
    const { w } = await mountPage(sample);
    const fetchMock = vi.mocked(fetch);
    const before = fetchMock.mock.calls.length;
    vi.useFakeTimers();
    FakeEventSource.last!.handlers.change[0]({
      data: JSON.stringify({
        kind: 'task',
        type: 'claim',
        projectId: 'p1',
        actorType: 'agent',
        at: iso(0),
      }),
    });
    vi.advanceTimersByTime(400);
    vi.useRealTimers();
    await flushPromises();
    expect(fetchMock.mock.calls.length).toBe(before + 1);
    w.unmount();
  });
});

describe('工具函数', () => {
  it('相对时间和租约剩余', () => {
    expect(relTime(iso(0), now)).toBe('刚刚');
    expect(relTime(iso(12), now)).toBe('12 分钟前');
    expect(relTime(iso(180), now)).toBe('3 小时前');
    expect(leaseLeftMin(iso(-6), now)).toBe(6);
    expect(leaseLeftMin(iso(5), now)).toBe(0);
  });

  it('agent 动作提示文案；人和系统的动作不弹', () => {
    const base = {
      kind: 'task' as const,
      at: iso(0),
      agentName: 'Codex 云端',
      taskCode: 'T-0053',
      taskTitle: '加筛选',
    };
    expect(describeAgentEvent({ ...base, type: 'claim', actorType: 'agent' })).toBe(
      'Codex 云端 领取了 T-0053 加筛选',
    );
    expect(describeAgentEvent({ ...base, type: 'complete', actorType: 'agent' })).toBe(
      'Codex 云端 完成了 T-0053 加筛选',
    );
    expect(describeAgentEvent({ ...base, type: 'progress', actorType: 'agent' })).toBeNull();
    expect(describeAgentEvent({ ...base, type: 'approve', actorType: 'human' })).toBeNull();
  });
});
