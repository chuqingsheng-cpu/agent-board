import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectStream,
  disconnectStream,
  live,
  onBoardEvent,
  POLL_MS,
  realtimeMode,
} from '../src/store';

class FakeEventSource {
  static CLOSED = 2;
  static last: FakeEventSource;
  readyState = 0;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener() {}
  close() {}
}

afterEach(() => {
  disconnectStream();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('实时刷新', () => {
  it('服务端不支持推送（云函数）时改成每 10 秒拉一次事件', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    const urls: string[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        const body =
          url === '/api/admin/events'
            ? { cursor: '7', events: [] }
            : url.startsWith('/api/admin/events?after=')
              ? {
                  cursor: String(8 + n++),
                  events: [{ kind: 'task', type: 'claim', taskId: 't1', projectId: 'p1', at: '' }],
                }
              : { totals: {}, attention: [], projects: [] };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    const seen: string[] = [];
    const off = onBoardEvent((e) => seen.push(e.type));

    connectStream();
    // 服务端回 204：浏览器把连接关掉
    FakeEventSource.last.readyState = FakeEventSource.CLOSED;
    FakeEventSource.last.onerror!();
    await vi.advanceTimersByTimeAsync(0);
    expect(realtimeMode.value).toBe('poll');
    expect(urls).toContain('/api/admin/events');
    expect(seen).toEqual([]);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(urls).toContain('/api/admin/events?after=7');
    expect(seen).toEqual(['claim']);
    expect(live.value).toBe(true);
    off();
  });

  it('网络抖动（浏览器还在重连）时不切换', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    realtimeMode.value = 'sse';
    connectStream();
    FakeEventSource.last.readyState = 0;
    FakeEventSource.last.onerror!();
    expect(realtimeMode.value).toBe('sse');
    expect(live.value).toBe(false);
  });
});
