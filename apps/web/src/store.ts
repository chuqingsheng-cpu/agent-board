import { ElMessage } from 'element-plus';
import { reactive, ref } from 'vue';
import { api } from './api/http';
import type { AgentDto, BoardEvent, Overview, ProjectDto } from './api/types';

/** 全站共用的总览数据：侧栏的项目列表和首页都读它，收到实时推送后重新拉。 */
export const board = reactive<{
  overview: Overview | null;
  loading: boolean;
  error: string | null;
}>({
  overview: null,
  loading: false,
  error: null,
});

/** 实时连接是否正常（顶栏“实时”指示）。 */
export const live = ref(false);

/** 有变化的项目 id，卡片闪一下用。 */
export const flashed = ref<Set<string>>(new Set());

/** agent 动作弹轻提示，默认开（设计稿第 13 节第 6 条）。 */
export const toastsOn = ref(localStorage.getItem('ab.toasts') !== 'off');
export function setToasts(on: boolean) {
  toastsOn.value = on;
  localStorage.setItem('ab.toasts', on ? 'on' : 'off');
}

export async function loadOverview() {
  board.loading = !board.overview;
  try {
    board.overview = await api<Overview>('/api/admin/overview');
    board.error = null;
  } catch (e) {
    board.error = (e as Error).message;
  } finally {
    board.loading = false;
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** 一串变化合并成一次刷新。 */
function refreshSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => void loadOverview(), 300);
}

const AGENT_TOAST: Record<string, string> = {
  claim: '领取了',
  complete: '完成了',
  block: '报受阻：',
  proposed: '提议了新任务',
};

export function describeAgentEvent(e: BoardEvent): string | null {
  if (e.actorType !== 'agent' || !AGENT_TOAST[e.type]) return null;
  const who = e.agentName ?? 'agent';
  if (e.type === 'proposed') return `${who} 提议了新任务 ${e.taskCode ?? ''}`.trim();
  return `${who} ${AGENT_TOAST[e.type]} ${e.taskCode ?? ''} ${e.taskTitle ?? ''}`.trim();
}

const listeners = new Set<(e: BoardEvent) => void>();
/** 页面想自己处理推送（比如看板刷新某个任务）时订阅。 */
export function onBoardEvent(fn: (e: BoardEvent) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 收到一条变化：闪一下项目卡片、弹提示、通知页面、合并刷新总览。推送和定时拉取都走这里。 */
function handle(e: BoardEvent) {
  live.value = true;
  if (e.projectId) {
    flashed.value = new Set([...flashed.value, e.projectId]);
    setTimeout(() => {
      flashed.value.delete(e.projectId!);
      flashed.value = new Set(flashed.value);
    }, 1500);
  }
  const text = toastsOn.value ? describeAgentEvent(e) : null;
  if (text)
    ElMessage({ message: text, type: e.type === 'block' ? 'warning' : 'info', duration: 3000 });
  listeners.forEach((fn) => fn(e));
  refreshSoon();
}

/** 定时拉取的间隔。云函数上没有常驻连接，用它代替推送。 */
export const POLL_MS = 10_000;
/** 现在是推送还是定时拉取（顶栏显示不同的字）。 */
export const realtimeMode = ref<'sse' | 'poll'>('sse');

let source: EventSource | null = null;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let cursor: string | null = null;

async function pollOnce() {
  try {
    const r = await api<{ cursor: string; events: BoardEvent[] }>(
      `/api/admin/events${cursor ? `?after=${cursor}` : ''}`,
    );
    cursor = r.cursor;
    live.value = true;
    r.events.forEach(handle);
  } catch {
    live.value = false;
  }
}

function startPolling() {
  if (realtimeMode.value === 'poll' && pollTimer) return;
  realtimeMode.value = 'poll';
  const loop = async () => {
    // 标签页在后台时不拉，切回来马上拉一次
    if (document.visibilityState === 'visible') await pollOnce();
    pollTimer = setTimeout(loop, POLL_MS);
  };
  void loop();
  document.addEventListener('visibilitychange', onVisible);
}
function onVisible() {
  if (document.visibilityState === 'visible' && realtimeMode.value === 'poll') void pollOnce();
}

export function connectStream() {
  if (source || pollTimer) return;
  source = new EventSource('/api/admin/stream');
  source.onopen = () => (live.value = true);
  source.onerror = () => {
    live.value = false;
    // 网络抖动时浏览器会自动重连（CONNECTING）；服务端回了非 200（云函数上回 204）时会彻底关掉（CLOSED），
    // 这时改成定时拉取
    if (source?.readyState === EventSource.CLOSED) {
      source = null;
      startPolling();
    }
  };
  source.addEventListener('change', (msg) => handle(JSON.parse((msg as MessageEvent).data)));
  source.addEventListener('ping', () => (live.value = true));
}

export function disconnectStream() {
  source?.close();
  source = null;
  clearTimeout(pollTimer);
  pollTimer = undefined;
  cursor = null;
  document.removeEventListener('visibilitychange', onVisible);
  live.value = false;
}

// ---------- agents 和项目列表（看板、表单要用名字） ----------

export const agents = ref<AgentDto[]>([]);
export const projectList = ref<ProjectDto[]>([]);

export async function loadAgents() {
  agents.value = (await api<{ agents: AgentDto[] }>('/api/admin/agents')).agents;
}
export async function loadProjects() {
  projectList.value = (await api<{ projects: ProjectDto[] }>('/api/admin/projects')).projects;
}
export const agentName = (id: string | null) =>
  id ? (agents.value.find((a) => a.id === id)?.name ?? 'agent') : '';

/** 新建任务弹窗：全站任何地方都能打开，在项目看板里打开时默认选中该项目。 */
export const newTask = reactive<{ open: boolean; projectId: string | null }>({
  open: false,
  projectId: null,
});
export const openNewTask = (projectId: string | null = null) => {
  newTask.projectId = projectId;
  newTask.open = true;
};
