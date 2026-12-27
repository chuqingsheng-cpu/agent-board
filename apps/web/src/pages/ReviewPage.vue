<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api/http';
import type { TaskDto } from '@/api/types';
import AgentChip from '@/components/AgentChip.vue';
import AppLayout from '@/components/AppLayout.vue';
import TaskForm from '@/components/TaskForm.vue';
import { relTime } from '@/status';
import { agents, loadAgents, onBoardEvent } from '@/store';

/** 审核队列：左边按项目分组的列表，右边当前这条全文和操作，一条一条过（设计稿第 6 节）。 */
type ReviewTask = TaskDto & {
  projectName: string;
  proposedBy: string | null;
  /** 从哪个任务引出的提议 */
  originCode: string | null;
  /** 是子任务时：父任务标题 */
  parentTitle: string | null;
};

const route = useRoute();
const router = useRouter();
const list = ref<ReviewTask[]>([]);
const loading = ref(true);
const editing = ref(false);
const busy = ref(false);
const pick = reactive({ priority: 'P1' as 'P0' | 'P1' | 'P2', assigneeAgentId: '' });

async function load() {
  const [r] = await Promise.all([
    api<{ tasks: ReviewTask[] }>('/api/admin/review'),
    agents.value.length ? null : loadAgents(),
  ]);
  list.value = r.tasks;
  loading.value = false;
  if (!current.value && list.value.length) select(list.value[0].id);
}
onMounted(load);
const off = onBoardEvent((e) => {
  if (e.kind === 'task') void load();
});
onUnmounted(off);

const currentId = computed(() => (route.query.task as string) || null);
const current = computed(() => list.value.find((t) => t.id === currentId.value) ?? null);
watch(
  current,
  (t) => {
    if (!t) return;
    pick.priority = t.priority;
    // 子任务默认交回拆它的 agent
    pick.assigneeAgentId = t.assigneeAgentId ?? (t.parentId ? (t.createdBy.agentId ?? '') : '');
  },
  { immediate: true },
);
const select = (id: string) => void router.replace({ query: { task: id } });

const groups = computed(() => {
  const m = new Map<string, ReviewTask[]>();
  for (const t of list.value) m.set(t.projectName, [...(m.get(t.projectName) ?? []), t]);
  return [...m.entries()];
});
const assignable = computed(() =>
  agents.value.filter(
    (a) => !a.disabled && current.value && a.projectIds.includes(current.value.projectId),
  ),
);

/** 同一个父任务下还在等分配的子任务（含当前这条）。 */
const siblings = computed(() =>
  current.value?.parentId ? list.value.filter((t) => t.parentId === current.value!.parentId) : [],
);

/** 这个父任务的子任务全部批准：各自交回拆它的 agent。 */
async function approveAll() {
  if (busy.value) return;
  busy.value = true;
  try {
    for (const t of siblings.value) {
      await api(`/api/admin/tasks/${t.id}/actions/approve`, {
        body: { expectedVersion: t.version, assigneeAgentId: t.createdBy.agentId ?? null },
      });
    }
    ElMessage.success(`${siblings.value.length} 个子任务已批准，交回拆它的 agent`);
    void router.replace({ query: {} });
    await load();
  } catch (e) {
    ElMessage.error((e as Error).message);
    await load();
  } finally {
    busy.value = false;
  }
}

function next() {
  const i = list.value.findIndex((t) => t.id === currentId.value);
  const n = list.value[i + 1] ?? list.value[i - 1];
  if (n) select(n.id);
  else void router.replace({ query: {} });
}

async function approve() {
  const t = current.value;
  if (!t || busy.value) return;
  busy.value = true;
  try {
    let version = t.version;
    if (pick.priority !== t.priority) {
      version = (
        await api<{ task: TaskDto }>(`/api/admin/tasks/${t.id}`, {
          method: 'PATCH',
          body: { priority: pick.priority, expectedVersion: version },
        })
      ).task.version;
    }
    await api(`/api/admin/tasks/${t.id}/actions/approve`, {
      body: { expectedVersion: version, assigneeAgentId: pick.assigneeAgentId || null },
    });
    ElMessage.success(t.parentId ? `${t.code} 已批准，交出去了` : `${t.code} 已通过，放到可领取`);
    next();
    await load();
  } catch (e) {
    ElMessage.error((e as Error).message);
  } finally {
    busy.value = false;
  }
}

async function reject() {
  const t = current.value;
  if (!t) return;
  try {
    const r = await ElMessageBox.prompt(
      t.parentId
        ? `驳回后这个子任务取消，原因记在父任务的时间线上，${t.proposedBy ?? 'agent'} 能看到`
        : t.proposedBy
          ? `意见会出现在 ${t.proposedBy} 下次查看任务的结果里`
          : '写给自己的意见，任务回到草稿',
      t.parentId ? `驳回 ${t.code}` : `退回 ${t.code}`,
      { inputType: 'textarea', inputValidator: (v) => (v?.trim() ? true : '要写原因') },
    );
    await api(`/api/admin/tasks/${t.id}/actions/reject`, {
      body: { message: r.value.trim(), expectedVersion: t.version },
    });
    ElMessage.success(t.parentId ? `${t.code} 已驳回` : `${t.code} 已退回`);
    next();
    await load();
  } catch (e) {
    if (e instanceof Error) ElMessage.error(e.message);
  }
}

/** 改一改再通过：先打开编辑，保存后直接通过。 */
async function afterEdit() {
  await load();
  await approve();
}

function onKey(e: KeyboardEvent) {
  const tag = (e.target as HTMLElement)?.tagName;
  if (
    editing.value ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    document.querySelector('.el-message-box')
  )
    return;
  const i = list.value.findIndex((t) => t.id === currentId.value);
  if (e.key === 'a' || e.key === 'A') void approve();
  else if (e.key === 'r' || e.key === 'R') void reject();
  else if (e.key === 'j' && list.value[i + 1]) select(list.value[i + 1].id);
  else if (e.key === 'k' && i > 0) select(list.value[i - 1].id);
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <AppLayout title="审核队列">
    <template #top><span class="muted small">只有你通过的任务才会给 agent</span></template>
    <div v-if="loading" v-loading="true" style="height: 300px" />
    <div v-else-if="!list.length" class="ab-card done" data-test="review-empty">都审完了 🎉</div>
    <div v-else class="grid">
      <div class="ab-card side" data-test="review-list">
        <template v-for="[name, items] in groups" :key="name">
          <div class="g muted small">{{ name }} · {{ items.length }}</div>
          <div
            v-for="t in items"
            :key="t.id"
            class="item"
            :class="{ on: t.id === currentId }"
            @click="select(t.id)"
          >
            <div class="it">{{ t.title }}</div>
            <div class="small muted">
              {{ t.code }} ·
              {{
                t.parentId
                  ? `${t.proposedBy ?? '你'} 拆的子任务`
                  : t.proposedBy
                    ? `${t.proposedBy} 提议`
                    : '你的草稿'
              }}
              ·
              {{ relTime(t.createdAt) }}
            </div>
          </div>
        </template>
      </div>

      <div v-if="current" class="ab-card detail" data-test="review-detail">
        <div class="small muted">
          {{ current.projectName }} · {{ current.code }}
          <template v-if="current.parentId">
            · 来自 {{ current.parentCode }} {{ current.parentTitle }} 的子任务
          </template>
          <template v-else-if="current.originCode">
            · 来自 {{ current.originCode }} 的完成报告</template
          >
          <template v-if="current.createdBy.agentId">
            ·
            <AgentChip
              :id="current.createdBy.agentId"
              :name="`${current.proposedBy} ${current.parentId ? '拆的' : '提议'}`"
            />
          </template>
        </div>
        <div class="title">{{ current.title }}</div>
        <h5>{{ current.parentId ? '要求' : '说明' }}</h5>
        <div class="md">{{ current.description || '（没写说明）' }}</div>
        <h5>验收标准</h5>
        <div class="md">{{ current.acceptance || '（没写验收标准）' }}</div>
        <div class="row">
          <el-form-item label="优先级">
            <el-select v-model="pick.priority">
              <el-option label="P0 紧急" value="P0" />
              <el-option label="P1 普通" value="P1" />
              <el-option label="P2 不急" value="P2" />
            </el-select>
          </el-form-item>
          <el-form-item :label="current.parentId ? '交给谁' : '指派'">
            <el-select
              v-model="pick.assigneeAgentId"
              clearable
              :placeholder="current.parentId ? '谁空谁领' : '不指派，谁空谁领'"
              data-test="rv-assignee"
            >
              <el-option
                v-for="a in assignable"
                :key="a.id"
                :label="
                  a.id === current.createdBy.agentId && current.parentId
                    ? `${a.name}（拆它的）`
                    : a.name
                "
                :value="a.id"
              />
            </el-select>
          </el-form-item>
        </div>
        <div class="acts">
          <el-button type="primary" :loading="busy" data-test="rv-approve" @click="approve">{{
            current.parentId ? '批准并交出去' : '通过'
          }}</el-button>
          <el-button @click="editing = true">改一改再通过</el-button>
          <el-button
            v-if="siblings.length > 1"
            :loading="busy"
            data-test="rv-approve-all"
            @click="approveAll"
            >这个父任务的 {{ siblings.length }} 个全部批准</el-button
          >
          <el-button type="danger" plain data-test="rv-reject" @click="reject">{{
            current.parentId ? '驳回（附原因）' : '退回（附意见）'
          }}</el-button>
          <span class="muted small keys">快捷键 A 通过 · R 退回 · J/K 上下</span>
        </div>
      </div>
      <TaskForm v-model="editing" :task="current" @saved="afterEdit" />
    </div>
  </AppLayout>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 12px;
  align-items: start;
}
.side {
  padding: 6px 0;
}
.g {
  padding: 10px 12px 6px;
}
.item {
  padding: 8px 12px;
  cursor: pointer;
  border-left: 3px solid transparent;
}
.item.on {
  background: var(--ab-brand-weak);
  border-color: var(--ab-brand);
}
.it {
  font-weight: 600;
  font-size: 13px;
}
.detail {
  padding: 14px 16px;
}
.title {
  font-size: 16px;
  font-weight: 700;
  margin: 4px 0 10px;
}
h5 {
  margin: 10px 0 6px;
  font-size: 12px;
  color: var(--ab-muted);
}
.md {
  background: #fafbfc;
  border: 1px solid var(--ab-line2);
  border-radius: 7px;
  padding: 8px 10px;
  white-space: pre-wrap;
  font-size: 13px;
}
.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 12px;
}
.row :deep(.el-form-item) {
  flex-direction: column;
  align-items: stretch;
}
.acts {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.acts .el-button + .el-button {
  margin-left: 0;
}
.keys {
  margin-left: auto;
}
.done {
  padding: 40px;
  text-align: center;
  font-size: 15px;
}
@media (max-width: 767px) {
  .grid {
    grid-template-columns: 1fr;
  }
  .keys {
    display: none;
  }
}
</style>
