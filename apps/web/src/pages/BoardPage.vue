<script setup lang="ts">
import { TASK_STATUSES, type TaskStatus } from '@ab/shared';
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/http';
import type { CardFold, TaskDto } from '@/api/types';
import AppLayout from '@/components/AppLayout.vue';
import TaskCard from '@/components/TaskCard.vue';
import TaskDrawer from '@/components/TaskDrawer.vue';
import { STATUS_LABELS, statusColor } from '@/status';
import {
  agentName,
  agents,
  loadAgents,
  loadProjects,
  onBoardEvent,
  openNewTask,
  projectList,
} from '@/store';

/** 项目看板：六列按状态排，已取消默认隐藏；点卡片从右侧打开详情（设计稿第 3 节）。 */
const route = useRoute();
const router = useRouter();
const projectId = computed(() => route.params.id as string);
const project = computed(() => projectList.value.find((p) => p.id === projectId.value));

const tasks = ref<TaskDto[]>([]);
const loading = ref(true);
const filter = ref({
  agent: '',
  label: '',
  priority: '',
  showCancelled: false,
});
const doneExpanded = ref(false);
const DONE_LIMIT = 10;

async function load() {
  const [r] = await Promise.all([
    api<{ tasks: TaskDto[] }>(`/api/admin/tasks?project=${projectId.value}`),
    agents.value.length ? null : loadAgents(),
    projectList.value.length ? null : loadProjects(),
  ]);
  tasks.value = r.tasks;
  loading.value = false;
}
watch(
  projectId,
  () => {
    loading.value = true;
    doneExpanded.value = false;
    void load();
  },
  { immediate: true },
);

let timer: ReturnType<typeof setTimeout> | undefined;
const off = onBoardEvent((e) => {
  if (e.projectId === projectId.value || e.kind !== 'task') {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), 300);
  }
});
onUnmounted(off);

const columns = computed<TaskStatus[]>(() =>
  TASK_STATUSES.filter((s) => s !== 'cancelled' || filter.value.showCancelled),
);
const labels = computed(() => [...new Set(tasks.value.flatMap((t) => t.labels))].sort());
const agentIds = computed(
  () =>
    [
      ...new Set(
        tasks.value.flatMap((t) => [t.claimedByAgentId, t.assigneeAgentId]).filter(Boolean),
      ),
    ] as string[],
);

const PRI = { P0: 0, P1: 1, P2: 2 };
const filtered = computed(() =>
  tasks.value.filter((t) => {
    const f = filter.value;
    // 只放顶层任务的卡片；agent 的步骤（子任务）在父任务详情里看
    if (t.parentId) return false;
    if (f.agent && t.claimedByAgentId !== f.agent && t.assigneeAgentId !== f.agent) return false;
    if (f.label && !t.labels.includes(f.label)) return false;
    if (f.priority && t.priority !== f.priority) return false;
    return true;
  }),
);
/** 已完成列按层级折叠：步骤折在父任务下，后续任务（originId）折在引出它的任务下。 */
const byId = computed(() => new Map(tasks.value.map((t) => [t.id, t])));
const stepsOf = computed(() => {
  const m = new Map<string, TaskDto[]>();
  for (const t of tasks.value) if (t.parentId) m.set(t.parentId, [...(m.get(t.parentId) ?? []), t]);
  for (const l of m.values()) l.sort((a, b) => (a.subNo ?? 0) - (b.subNo ?? 0));
  return m;
});
const followsOf = computed(() => {
  const m = new Map<string, TaskDto[]>();
  for (const t of tasks.value)
    if (t.originId && !t.parentId && t.status !== 'cancelled')
      m.set(t.originId, [...(m.get(t.originId) ?? []), t]);
  return m;
});
/** 已完成的任务由一个已完成的顶层任务引出 → 折在那张卡片里，不单独占一张。 */
const foldedDone = (t: TaskDto) => {
  const o = t.originId ? byId.value.get(t.originId) : undefined;
  return !!o && o.status === 'done' && !o.parentId;
};
function foldOf(t: TaskDto): CardFold | undefined {
  if (t.status !== 'done') return undefined;
  const follows: CardFold['follows'] = [];
  const walk = (id: string, depth: number, seen: Set<string>) => {
    for (const f of followsOf.value.get(id) ?? []) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      follows.push({ task: f, depth });
      walk(f.id, depth + 1, seen);
    }
  };
  walk(t.id, 0, new Set([t.id]));
  return { steps: stepsOf.value.get(t.id) ?? [], follows };
}

/** 列内排序：优先级高的在前，同优先级按最近更新；已完成按完成时间倒序。 */
function inColumn(s: TaskStatus) {
  const list = filtered.value.filter((t) => t.status === s && !(s === 'done' && foldedDone(t)));
  if (s === 'done') return list.sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  return list.sort(
    (a, b) => PRI[a.priority] - PRI[b.priority] || b.updatedAt.localeCompare(a.updatedAt),
  );
}
function shown(s: TaskStatus) {
  const list = inColumn(s);
  return s === 'done' && !doneExpanded.value ? list.slice(0, DONE_LIMIT) : list;
}

const COLUMN_KEYS: Record<string, TaskStatus> = {
  review: 'review',
  ready: 'ready',
  inProgress: 'in_progress',
  blocked: 'blocked',
  done: 'done',
};
const highlight = computed(() => COLUMN_KEYS[route.query.column as string] ?? null);

const openTaskId = computed(() => (route.query.task as string) || null);
const open = (id: string) => void router.replace({ query: { ...route.query, task: id } });
const close = () => {
  const q = { ...route.query };
  delete q.task;
  void router.replace({ query: q });
};
</script>

<template>
  <AppLayout :title="project?.name ?? '项目看板'">
    <template #top>
      <span v-if="project" class="muted small summary">
        {{ project.summary
        }}<template v-if="project.repoUrls.length"> · {{ project.repoUrls.join('、') }}</template>
        <el-tag v-if="project.status === 'paused'" size="small" type="info">已暂停</el-tag>
      </span>
      <el-button size="small" @click="router.push('/projects')">项目设置</el-button>
    </template>

    <div class="filters">
      <el-select
        v-model="filter.agent"
        size="small"
        clearable
        placeholder="agent：全部"
        style="width: 160px"
      >
        <el-option v-for="id in agentIds" :key="id" :label="agentName(id)" :value="id" />
      </el-select>
      <el-select
        v-model="filter.label"
        size="small"
        clearable
        placeholder="标签：全部"
        style="width: 130px"
      >
        <el-option v-for="l in labels" :key="l" :label="l" :value="l" />
      </el-select>
      <el-select
        v-model="filter.priority"
        size="small"
        clearable
        placeholder="优先级：全部"
        style="width: 130px"
      >
        <el-option label="P0 紧急" value="P0" />
        <el-option label="P1 普通" value="P1" />
        <el-option label="P2 不急" value="P2" />
      </el-select>
      <el-checkbox v-model="filter.showCancelled" size="small">显示已取消</el-checkbox>
      <span class="muted small count">共 {{ filtered.length }} 个任务</span>
    </div>

    <div v-if="loading" v-loading="true" style="height: 300px" />
    <div
      v-else
      class="board"
      :style="{ gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` }"
    >
      <div
        v-for="s in columns"
        :key="s"
        class="col"
        :class="{ hl: highlight === s }"
        :data-test="`col-${s}`"
      >
        <div class="ch">
          <span class="dot" :style="{ background: statusColor(s) }" />{{ STATUS_LABELS[s]
          }}<span class="n">{{ inColumn(s).length }}</span>
        </div>
        <TaskCard
          v-for="t in shown(s)"
          :key="t.id"
          :task="t"
          :selected="t.id === openTaskId"
          :fold="s === 'done' ? foldOf(t) : undefined"
          @open="open(t.id)"
          @open-id="open"
        />
        <div v-if="!inColumn(s).length" class="empty">
          空<template v-if="s === 'ready' || s === 'draft'"
            ><br /><a @click="openNewTask(projectId)">＋ 新建任务</a></template
          >
        </div>
        <a
          v-if="s === 'done' && inColumn(s).length > DONE_LIMIT"
          class="more"
          @click="doneExpanded = !doneExpanded"
        >
          {{ doneExpanded ? '收起' : `还有 ${inColumn(s).length - DONE_LIMIT} 个 · 展开` }}
        </a>
      </div>
    </div>

    <TaskDrawer :task-id="openTaskId" @close="close" @changed="load" @open="open" />
  </AppLayout>
</template>

<style scoped>
.summary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.filters {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.count {
  margin-left: auto;
}
.board {
  display: grid;
  gap: 10px;
  overflow-x: auto;
  padding-bottom: 8px;
}
.col {
  background: #eceff4;
  border-radius: 9px;
  padding: 8px;
  min-height: 420px;
  transition: box-shadow 0.3s;
}
.col.hl {
  box-shadow: 0 0 0 2px var(--ab-brand) inset;
}
.ch {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  padding: 2px 4px 8px;
}
.ch .n {
  font-weight: 400;
  color: var(--ab-muted);
}
.empty {
  color: var(--ab-muted);
  font-size: 12px;
  text-align: center;
  padding: 16px 0;
}
.empty a,
.more {
  cursor: pointer;
}
.more {
  display: block;
  text-align: center;
  font-size: 12px;
  padding: 6px;
}
</style>
