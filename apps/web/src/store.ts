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

let source: EventSource | null = null;
export function connectStream() {
  if (source) return;
  source = new EventSource('/api/admin/stream');
  source.onopen = () => (live.value = true);
  source.onerror = () => (live.value = false); // 浏览器会自动重连
  source.addEventListener('change', (msg) => {
    const e = JSON.parse((msg as MessageEvent).data) as BoardEvent;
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
  });
  source.addEventListener('ping', () => (live.value = true));
}

export function disconnectStream() {
  source?.close();
  source = null;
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
