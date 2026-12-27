<script setup lang="ts">
import { SUBTASK_MODE_LABELS, SUBTASK_MODES, type SubtaskMode, type TaskStatus } from '@ab/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api, ApiError } from '@/api/http';
import type { EventDto, TaskDto, AttachmentDto } from '@/api/types';
import { leaseLeftMin, relTime, STATUS_LABELS, statusColor } from '@/status';
import { agentName, agents, loadAgents, onBoardEvent, projectList } from '@/store';
import AgentChip from './AgentChip.vue';
import AskBox from './AskBox.vue';
import AttachmentList from './AttachmentList.vue';
import MdView from './MdView.vue';
import TaskForm from './TaskForm.vue';

/**
 * 任务详情抽屉（设计稿第 4 节）。最上面放这个状态下最要紧的信息，
 * 底部按钮只显示你现在能做的操作，危险操作要二次确认。
 */
const props = defineProps<{ taskId: string | null }>();
const emit = defineEmits<{ close: []; changed: [t: TaskDto]; open: [id: string] }>();

const task = ref<TaskDto | null>(null);
const events = ref<EventDto[]>([]);
const subtasks = ref<TaskDto[]>([]);
const attachments = ref<AttachmentDto[]>([]);

/**
 * 报告里的“PR / 文件”：网址照常是链接；文件名对上了附件就链到附件下载；
 * 对不上的文件名不做成链接，写明只在 agent 电脑上。
 */
const reportLinks = computed(() =>
  (task.value?.report?.links ?? []).map((l) => {
    const text = l.trim();
    if (/https?:\/\/|\]\(/i.test(text)) return { kind: 'md' as const, text };
    const base = (text.split(/[\\/]/).pop() ?? '').toLowerCase();
    const att = attachments.value.find((a) => a.name.toLowerCase() === base);
    if (att) return { kind: 'att' as const, text, att };
    const isFile = /[\\/]/.test(text) || /\.[a-z0-9]{1,6}$/i.test(text);
    return { kind: isFile ? ('local' as const) : ('text' as const), text };
  }),
);
const subtaskMode = ref<SubtaskMode>('review');
const loading = ref(false);
const editing = ref(false);
const reply = ref('');
const expandedProgress = ref(false);

/**
 * 详情是居中弹窗，可以放全屏（设计稿 detail-dialog-design）。全屏记在这个浏览器里；
 * 手机上弹窗本来就占满屏幕，不给全屏按钮。全屏时按 Esc 先退出全屏，再按一次才关。
 */
const FULL_KEY = 'ab.detailFullscreen';
const full = ref(localStorage.getItem(FULL_KEY) === '1');
const narrow = ref(window.innerWidth < 700);
function toggleFull() {
  full.value = !full.value;
  localStorage.setItem(FULL_KEY, full.value ? '1' : '0');
}
const onResize = () => (narrow.value = window.innerWidth < 700);
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.taskId && full.value && !narrow.value && !editing.value) {
    e.stopPropagation();
    toggleFull();
  }
}
onMounted(() => {
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKey, true);
});
onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener('keydown', onKey, true);
});

/** 已完成 / 已取消的任务，步骤清单默认收起（设计稿 confirm-attach 第 5 节）。 */
const stepsOpen = ref(false);

async function load() {
  if (!props.taskId) return;
  loading.value = !task.value || task.value.id !== props.taskId;
  try {
    if (!agents.value.length) await loadAgents();
    const r = await api<{
      task: TaskDto;
      events: EventDto[];
      subtasks: TaskDto[];
      subtaskMode: SubtaskMode;
      attachments?: AttachmentDto[];
    }>(`/api/admin/tasks/${props.taskId}`);
    attachments.value = r.attachments ?? [];
    task.value = r.task;
    events.value = r.events;
    subtasks.value = r.subtasks ?? [];
    subtaskMode.value = r.subtaskMode;
  } catch (e) {
    ElMessage.error((e as Error).message);
    emit('close');
  } finally {
    loading.value = false;
  }
}
watch(
  () => props.taskId,
  (id) => {
    if (id) {
      reply.value = '';
      expandedProgress.value = false;
      stepsOpen.value = false;
      void load();
    } else task.value = null;
  },
  { immediate: true },
);
// 这个任务或它的子任务有变化（比如 agent 报了进度）就刷新
const off = onBoardEvent((e) => {
  if (!e.taskId) return;
  if (e.taskId === props.taskId || subtasks.value.some((x) => x.id === e.taskId)) void load();
});
onUnmounted(off);

const projectName = computed(
  () => projectList.value.find((p) => p.id === task.value?.projectId)?.name ?? '',
);

type Act = {
  action: string;
  label: string;
  kind?: 'primary' | 'danger';
  ask?: string;
  confirm?: string;
  useReply?: boolean;
};
const ACTIONS: Record<TaskStatus, Act[]> = {
  draft: [
    { action: 'submit', label: '提交审核', kind: 'primary' },
    { action: 'publish', label: '直接发布' },
  ],
  review: [
    { action: 'approve', label: '通过', kind: 'primary' },
    {
      action: 'reject',
      label: '退回（附意见）',
      kind: 'danger',
      ask: '退回意见（agent 或你自己下次会看到）',
    },
  ],
  ready: [{ action: 'unpublish', label: '撤回为草稿' }],
  in_progress: [
    {
      action: 'take_back',
      label: '收回任务',
      confirm: '收回后 agent 不能再改这个任务，任务回到可领取。确定收回？',
    },
  ],
  blocked: [{ action: 'resume', label: '已处理，恢复', kind: 'primary', useReply: true }],
  done: [
    { action: 'reopen', label: '重开（附意见）', ask: '哪里不满意？会写进任务，agent 领取时看到' },
  ],
  cancelled: [],
};
// ---------- 子任务 ----------

const openSubs = computed(() =>
  subtasks.value.filter((x) => ['review', 'ready', 'in_progress', 'blocked'].includes(x.status)),
);
const liveSubs = computed(() => subtasks.value.filter((x) => x.status !== 'cancelled'));
const stepsFolded = computed(
  () =>
    !!task.value &&
    ['done', 'cancelled'].includes(task.value.status) &&
    subtasks.value.length > 0 &&
    !stepsOpen.value,
);
const doneSubs = computed(() => subtasks.value.filter((x) => x.status === 'done').length);
/** 父任务（不是子任务）、没完结的，才显示子任务块。 */
const showSubs = computed(
  () =>
    !!task.value &&
    !task.value.parentId &&
    (subtasks.value.length > 0 || !['draft', 'done', 'cancelled'].includes(task.value.status)),
);
const projectMode = computed(
  () => projectList.value.find((p) => p.id === task.value?.projectId)?.subtaskMode ?? 'review',
);

async function setMode(m: SubtaskMode) {
  const t = task.value!;
  try {
    // 选回和项目一样的就清掉，跟项目走
    await api(`/api/admin/tasks/${t.id}`, {
      method: 'PATCH',
      body: { subtaskMode: m === projectMode.value ? null : m, expectedVersion: t.version },
    });
    ElMessage.success(`agent 拆步骤：${SUBTASK_MODE_LABELS[m]}`);
    await load();
  } catch (e) {
    ElMessage.error((e as Error).message);
    await load();
  }
}

/** 一行子任务下面的一句话：完成的显示验收通过几条，进行中的显示最新进度。 */
function subLine(x: TaskDto) {
  if (x.status === 'done') {
    const r = x.report?.acceptanceResults;
    return r?.length ? `验收 ${r.filter((i) => i.pass).length}/${r.length} 通过` : '已完成';
  }
  if (x.status === 'in_progress') return `${x.lastProgress ?? '还没开始'} · ${x.progressPct ?? 0}%`;
  if (x.status === 'blocked') return `需要你：${x.block?.need ?? ''}`;
  if (x.status === 'review') return '等你分配';
  if (x.status === 'ready')
    return x.assigneeAgentId ? `交给 ${agentName(x.assigneeAgentId)}` : '谁空谁领';
  return STATUS_LABELS[x.status];
}
const subAuthors = computed(() => {
  const names = [
    ...new Set(
      liveSubs.value.map((x) =>
        x.createdBy.type === 'agent' ? agentName(x.createdBy.agentId) : '你',
      ),
    ),
  ];
  return names.length ? `${names.join('、')} 拆的` : '';
});

const adding = ref(false);
const newSub = ref({ title: '', requirements: '', acceptance: '', assigneeAgentId: '' });
const assignable = computed(() =>
  agents.value.filter((a) => !a.disabled && a.projectIds.includes(task.value?.projectId ?? '')),
);
async function addSub() {
  const f = newSub.value;
  const acceptance = f.acceptance
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!f.title.trim() || !f.requirements.trim() || !acceptance.length) {
    ElMessage.error('标题、要求、验收标准都要写');
    return;
  }
  try {
    await api(`/api/admin/tasks/${task.value!.id}/subtasks`, {
      body: {
        title: f.title.trim(),
        requirements: f.requirements.trim(),
        acceptance,
        assigneeAgentId: f.assigneeAgentId || null,
      },
    });
    adding.value = false;
    newSub.value = { title: '', requirements: '', acceptance: '', assigneeAgentId: '' };
    await load();
  } catch (e) {
    ElMessage.error((e as Error).message);
  }
}

async function finish() {
  try {
    const r = await ElMessageBox.prompt(
      `还有 ${openSubs.value.length} 个步骤没完成，会一起取消。写一句说明，会作为完成报告的摘要。`,
      '强制完成',
      {
        inputType: 'textarea',
        inputValidator: (v) => (v?.trim() ? true : '要写一句说明'),
        confirmButtonText: '强制完成',
      },
    );
    await act('finish', { message: r.value.trim(), expectedVersion: task.value!.version });
  } catch {
    // 取消了
  }
}

const CANCELLABLE: TaskStatus[] = ['draft', 'review', 'ready', 'in_progress', 'blocked'];
const EDITABLE: TaskStatus[] = ['draft', 'review', 'ready', 'in_progress', 'blocked'];

async function run(a: Act) {
  const t = task.value!;
  let message: string | undefined;
  try {
    if (a.confirm)
      await ElMessageBox.confirm(a.confirm, a.label, {
        type: 'warning',
        confirmButtonText: a.label,
      });
    if (a.ask) {
      const r = await ElMessageBox.prompt(a.ask, a.label, {
        inputType: 'textarea',
        inputValidator: (v) => (v?.trim() ? true : '要写意见'),
        confirmButtonText: '确定',
      });
      message = r.value.trim();
    }
    if (a.useReply && reply.value.trim()) message = `已处理，恢复：${reply.value.trim()}`;
  } catch {
    return; // 取消了
  }
  await act(a.action, { message, expectedVersion: t.version });
}

async function cancelTask() {
  try {
    await ElMessageBox.confirm('取消后任务不能再恢复，只能新建。确定取消？', '取消任务', {
      type: 'warning',
      confirmButtonText: '取消任务',
      cancelButtonText: '再想想',
    });
  } catch {
    return;
  }
  await act('cancel', { expectedVersion: task.value!.version });
}

async function act(action: string, body: object) {
  try {
    const r = await api<{ task: TaskDto }>(`/api/admin/tasks/${task.value!.id}/actions/${action}`, {
      body,
    });
    ElMessage.success(`${r.task.code} 现在是“${STATUS_LABELS[r.task.status]}”`);
    emit('changed', r.task);
    await load();
  } catch (e) {
    ElMessage.error(
      e instanceof ApiError && e.status === 409
        ? '这个任务刚被改过（版本变了），已刷新，请再操作一次'
        : (e as Error).message,
    );
    await load();
  }
}

async function comment() {
  try {
    const r = await ElMessageBox.prompt('agent 下次查看这个任务或报进度时会看到', '留言给 agent', {
      inputType: 'textarea',
      inputValidator: (v) => (v?.trim() ? true : '写点什么'),
    });
    await api(`/api/admin/tasks/${task.value!.id}/comments`, { body: { body: r.value.trim() } });
    await load();
  } catch (e) {
    if (e instanceof Error) ElMessage.error(e.message);
  }
}

/** 时间线：新的在上；连续的进度合并成一条“报进度 ×N”。 */
const timeline = computed(() => {
  const out: (EventDto & { count?: number; span?: [string, string] })[] = [];
  for (const e of [...events.value].reverse()) {
    const prev = out[out.length - 1];
    if (
      !expandedProgress.value &&
      e.type === 'progress' &&
      prev?.type === 'progress' &&
      prev.actor.agentId === e.actor.agentId
    ) {
      prev.count = (prev.count ?? 1) + 1;
      prev.span = [e.at, prev.span?.[1] ?? prev.at];
      continue;
    }
    out.push({ ...e });
  }
  return out;
});
const actorLabel = (e: EventDto) =>
  e.actor.type === 'human' ? '你' : e.actor.type === 'system' ? '系统' : agentName(e.actor.agentId);
const fmt = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const duration = computed(() => {
  const t = task.value;
  if (!t?.claimedAt || !t.doneAt) return '';
  const m = Math.round((new Date(t.doneAt).getTime() - new Date(t.claimedAt).getTime()) / 60_000);
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
});
/** 逐条验收结果（完成报告里有就用它）。 */
const results = computed(() => task.value?.report?.acceptanceResults ?? []);
const acceptanceLines = computed(() =>
  (task.value?.acceptance ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*[-*]\s*(\[.\]\s*)?/, '').trim())
    .filter(Boolean),
);
</script>

<template>
  <el-dialog
    :model-value="!!taskId"
    :fullscreen="full || narrow"
    :show-close="false"
    :close-on-press-escape="!(full && !narrow)"
    width="min(820px, 96vw)"
    top="4vh"
    class="ab-detail"
    :class="{ 'is-full': full || narrow }"
    append-to-body
    @close="emit('close')"
  >
    <div v-if="loading || !task" v-loading="true" style="height: 200px" />
    <div v-else class="d" data-test="task-drawer">
      <div class="dh">
        <div class="small muted">
          {{ projectName }} · {{ task.code }} ·
          <span class="pri" :class="task.priority">{{ task.priority }}</span>
          <el-tag v-for="l in task.labels" :key="l" size="small" type="info" class="lab">{{
            l
          }}</el-tag>
          <span class="hb">
            <el-button
              v-if="!narrow"
              text
              size="small"
              data-test="d-full"
              :title="full ? '退出全屏（Esc）' : '全屏'"
              @click="toggleFull"
              >{{ full ? '⤡ 退出全屏' : '⤢ 全屏' }}</el-button
            >
            <el-button text size="small" data-test="d-close" @click="emit('close')">✕</el-button>
          </span>
        </div>
        <div v-if="task.parentId" class="small muted">
          <a class="link" data-test="d-parent" @click="emit('open', task.parentId)"
            >{{ task.parentCode }} 的一个步骤</a
          ><template v-if="task.subAuto"> · 自动开始</template>
        </div>
        <div class="title">{{ task.title }}</div>
        <span class="st" :style="{ background: statusColor(task.status) }" data-test="d-status">{{
          STATUS_LABELS[task.status]
        }}</span>
        <AgentChip
          v-if="task.claimedByAgentId"
          :id="task.claimedByAgentId"
          :name="agentName(task.claimedByAgentId)"
          class="who"
        />
        <span v-else-if="task.assigneeAgentId" class="small muted who">
          指派给 <AgentChip :id="task.assigneeAgentId" :name="agentName(task.assigneeAgentId)" />
        </span>
        <span v-if="duration" class="small muted"> · 用时 {{ duration }}</span>
      </div>

      <div class="db" :class="{ two: full && !narrow }">
        <div class="colL">
          <!-- agent 在等你确认 -->
          <AskBox
            v-if="task.question?.status === 'open'"
            :task="task"
            class="blk o0"
            @answered="
              (t) => {
                emit('changed', t);
                load();
              }
            "
          />
          <!-- 进行中：进度和租约 -->
          <div v-if="task.status === 'in_progress'" class="blk o1">
            <h5>进度</h5>
            <MdView :text="task.lastProgress ?? '刚领取，还没报进度'" />
            <div class="ab-bar" style="margin: 6px 0 4px">
              <b
                :style="{
                  width: (task.progressPct ?? 0) + '%',
                  background: 'var(--ab-s-in_progress)',
                }"
              />
            </div>
            <div v-if="task.paused" class="small muted" data-test="d-paused">
              {{ task.progressPct ?? 0 }}% · 领取于 {{ relTime(task.claimedAt!) }} ·
              在等步骤（等你分配或别的 agent 在做），租约暂停，不会被收回
            </div>
            <div
              v-else
              class="small"
              :class="leaseLeftMin(task.leaseExpiresAt) < 10 ? 'warn' : 'muted'"
            >
              {{ task.progressPct ?? 0 }}% · 领取于 {{ relTime(task.claimedAt!) }} · 租约剩
              {{ leaseLeftMin(task.leaseExpiresAt) }} 分钟（{{ fmt(task.leaseExpiresAt!) }} 到期）
            </div>
          </div>

          <!-- 受阻：卡在哪、需要你做 + 回复框 -->
          <template v-if="task.status === 'blocked' && task.block">
            <div class="blk box-b o3">
              <div class="bh">卡在哪</div>
              <MdView :text="task.block.reason" />
              <div class="bh" style="margin-top: 8px">需要你做</div>
              <MdView :text="task.block.need" />
            </div>
            <div class="blk o3">
              <h5>回复 agent（可选，恢复时一起带给它）</h5>
              <el-input
                v-model="reply"
                type="textarea"
                :rows="2"
                placeholder="例如：路由已加好，域名是 s.xxx.com"
              />
            </div>
          </template>

          <!-- 已完成：完成报告 -->
          <dl v-if="task.report" class="blk box-d o4" data-test="d-report">
            <dt>摘要</dt>
            <dd><MdView :text="task.report.summary" /></dd>
            <template v-if="task.report.details"
              ><dt>做了什么</dt>
              <dd><MdView :text="task.report.details" fold /></dd
            ></template>
            <template v-if="task.report.links?.length"
              ><dt>PR / 文件</dt>
              <dd>
                <div v-for="(x, i) in reportLinks" :key="i" class="rl" data-test="d-link">
                  <MdView v-if="x.kind === 'md'" :text="x.text" compact />
                  <template v-else-if="x.kind === 'att'"
                    ><a :href="`/api/admin/attachments/${x.att!.id}?download=1`">{{ x.text }}</a>
                    <span class="small muted"> · 附件，可下载</span></template
                  >
                  <template v-else
                    >{{ x.text
                    }}<span v-if="x.kind === 'local'" class="small warn">
                      · 只在 agent 电脑上，没传上来</span
                    ></template
                  >
                </div>
              </dd></template
            >
            <template v-if="task.report.tests"
              ><dt>测试</dt>
              <dd><MdView :text="task.report.tests" /></dd
            ></template>
            <template v-if="results.length">
              <dt>验收结果</dt>
              <dd>
                <div v-for="(r, i) in results" :key="i" :class="r.pass ? '' : 'fail'">
                  {{ r.pass ? '☑' : '☒' }} {{ r.item }}
                  <MdView v-if="r.note" :text="r.note" compact class="note" />
                </div>
              </dd>
            </template>
            <template v-if="task.report.followups?.length">
              <dt>遗留 / 建议后续</dt>
              <dd>{{ task.report.followups.join('；') }}（已建成新任务，可领取）</dd>
            </template>
          </dl>

          <div class="blk o5">
            <h5>说明</h5>
            <div class="md"><MdView :text="task.description || '（没写说明）'" fold /></div>
          </div>
          <div v-if="acceptanceLines.length && !results.length" class="blk o6">
            <h5>验收标准</h5>
            <div class="md">
              <div v-for="(l, i) in acceptanceLines" :key="i">
                {{ task.status === 'done' ? '☑' : '☐' }} {{ l }}
              </div>
            </div>
          </div>
          <div class="blk o6" data-test="d-attachments">
            <h5>
              附件<span v-if="attachments.length" class="muted"> · {{ attachments.length }}</span>
            </h5>
            <AttachmentList
              :task-id="task.id"
              :items="attachments"
              :readonly="task.status === 'cancelled'"
              @changed="load"
            />
          </div>
        </div>
        <div class="colR">
          <!-- 子任务清单（设计稿第 2 节） -->
          <div v-if="showSubs" class="blk o2" data-test="d-subtasks">
            <h5 class="subh">
              agent 的步骤
              <span v-if="liveSubs.length" class="cnt"
                ><span class="mini"
                  ><b :style="{ width: (doneSubs / liveSubs.length) * 100 + '%' }" /></span
                >{{ doneSubs }} / {{ liveSubs.length }} 完成</span
              >
              <a
                v-if="['done', 'cancelled'].includes(task.status) && subtasks.length"
                class="fold small"
                data-test="d-steps-fold"
                @click="stepsOpen = !stepsOpen"
                >{{ stepsOpen ? '收起' : '展开' }}</a
              >
              <el-radio-group
                v-if="!stepsFolded"
                :model-value="subtaskMode"
                size="small"
                class="mode"
                data-test="d-mode"
                @change="(m: string | number | boolean | undefined) => setMode(m as SubtaskMode)"
              >
                <el-radio-button v-for="m in SUBTASK_MODES" :key="m" :value="m">{{
                  SUBTASK_MODE_LABELS[m]
                }}</el-radio-button>
              </el-radio-group>
            </h5>
            <div v-if="stepsFolded" class="small muted" data-test="d-steps-folded">
              {{ liveSubs.length }} 个步骤，{{
                doneSubs === liveSubs.length ? '全部完成' : `完成 ${doneSubs} 个`
              }}
            </div>
            <div v-else-if="subtasks.length" class="sub">
              <div
                v-for="x in subtasks"
                :key="x.id"
                class="sr"
                :class="{ off: x.status === 'cancelled' }"
                data-test="d-sub"
                @click="emit('open', x.id)"
              >
                <span class="code">{{ x.code }}</span>
                <span class="tt"
                  >{{ x.title }}<span class="small muted line">{{ subLine(x) }}</span></span
                >
                <span class="st" :style="{ background: statusColor(x.status) }">{{
                  x.status === 'review' ? '等你分配' : STATUS_LABELS[x.status]
                }}</span>
              </div>
            </div>
            <div v-else class="small muted">
              {{
                subtaskMode === 'off'
                  ? '这个任务不允许 agent 拆步骤。'
                  : '还没有步骤。agent 领了以后可以自己拆。'
              }}
            </div>
            <div v-if="!['done', 'cancelled'].includes(task.status)" class="subf">
              <el-button size="small" data-test="d-add-sub" @click="adding = !adding"
                >＋ 我也加一步</el-button
              >
              <span class="small muted">{{ subAuthors }}</span>
            </div>
            <div v-if="adding" class="addf">
              <el-input v-model="newSub.title" size="small" placeholder="标题" maxlength="200" />
              <el-input
                v-model="newSub.requirements"
                type="textarea"
                :rows="2"
                placeholder="要求：要做什么、做到什么程度"
              />
              <el-input
                v-model="newSub.acceptance"
                type="textarea"
                :rows="2"
                placeholder="验收标准，每行一条"
              />
              <el-select
                v-model="newSub.assigneeAgentId"
                size="small"
                clearable
                placeholder="谁空谁领"
              >
                <el-option v-for="a in assignable" :key="a.id" :label="a.name" :value="a.id" />
              </el-select>
              <div><el-button size="small" type="primary" @click="addSub">加上</el-button></div>
            </div>
          </div>

          <div class="blk o7">
            <h5>
              时间线
              <a
                v-if="events.some((e) => e.type === 'progress')"
                class="small"
                @click="expandedProgress = !expandedProgress"
              >
                {{ expandedProgress ? '合并进度' : '展开全部进度' }}
              </a>
            </h5>
            <ul class="tl" data-test="d-timeline">
              <li v-for="e in timeline" :key="e.id" :class="e.actor.type">
                <b>{{ actorLabel(e) }}</b>
                <template v-if="e.type === 'progress' && e.count">报进度 ×{{ e.count }}</template>
                <MdView v-else :text="e.message" compact />
                <span v-if="e.from && e.to && e.from !== e.to" class="muted"
                  >（{{ STATUS_LABELS[e.from] }} → {{ STATUS_LABELS[e.to] }}）</span
                >
                <div class="tm">
                  {{
                    e.span
                      ? `${fmt(e.span[0])} – ${fmt(e.span[1])}`
                      : `${fmt(e.at)} · ${relTime(e.at)}`
                  }}
                </div>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div class="df">
        <el-button
          v-for="a in ACTIONS[task.status]"
          :key="a.action"
          :type="a.kind === 'primary' ? 'primary' : a.kind === 'danger' ? 'danger' : undefined"
          :plain="a.kind === 'danger'"
          :data-test="`act-${a.action}`"
          @click="run(a)"
          >{{ a.label }}</el-button
        >
        <el-button
          v-if="openSubs.length && ['in_progress', 'blocked'].includes(task.status)"
          data-test="act-finish"
          @click="finish"
          >强制完成</el-button
        >
        <el-button
          v-if="EDITABLE.includes(task.status)"
          data-test="act-edit"
          @click="editing = true"
          >编辑</el-button
        >
        <el-button v-if="task.status !== 'cancelled'" @click="comment">留言</el-button>
        <el-button
          v-if="CANCELLABLE.includes(task.status)"
          type="danger"
          link
          class="cancel"
          data-test="act-cancel"
          @click="cancelTask"
          >取消任务</el-button
        >
      </div>
    </div>
    <TaskForm
      v-model="editing"
      :task="task"
      @saved="
        (t) => {
          emit('changed', t);
          load();
        }
      "
    />
  </el-dialog>
</template>

<style>
/* el-dialog 挂在 body 上，scoped 管不到，只去掉它自带的内边距 */
.ab-detail .el-dialog__header {
  display: none;
}
.ab-detail .el-dialog__body {
  padding: 0;
}
.ab-detail.el-dialog {
  padding: 0;
  overflow: hidden;
}
</style>

<style scoped>
.rl {
  font-size: 13px;
  line-height: 1.8;
}
.rl a {
  color: var(--ab-brand);
}
.rl .warn {
  color: #c27c0e;
}
.subh .fold {
  font-weight: 400;
  color: var(--ab-brand);
  cursor: pointer;
  margin-left: 4px;
}
.d {
  display: flex;
  flex-direction: column;
  max-height: 88vh;
}
.is-full .d {
  height: 100%;
  max-height: none;
}
.hb {
  float: right;
  margin-top: -4px;
}
.hb .el-button + .el-button {
  margin-left: 2px;
}
.dh {
  padding: 14px 18px 10px;
  border-bottom: 1px solid var(--ab-line2);
}
.lab {
  margin-left: 4px;
}
.title {
  font-size: 16px;
  font-weight: 700;
  margin: 4px 0 6px;
  word-break: break-word;
}
.st {
  display: inline-flex;
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 10px;
  color: #fff;
}
.who {
  margin-left: 6px;
}
.db {
  padding: 14px 18px;
  overflow: auto;
  flex: 1;
  display: flex;
  flex-direction: column;
}
/* 一栏时两组拆开，按原来的先后排；全屏两栏：左边报告和说明，右边子任务和时间线 */
.db .colL,
.db .colR {
  display: contents;
}
.o0 {
  order: 0;
}
.o1 {
  order: 1;
}
.o2 {
  order: 2;
}
.o3 {
  order: 3;
}
.o4 {
  order: 4;
}
.o5 {
  order: 5;
}
.o6 {
  order: 6;
}
.o7 {
  order: 7;
}
.db.two {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  gap: 22px;
  align-items: start;
}
.db.two .colL,
.db.two .colR {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.db.two .colR {
  border-left: 1px solid var(--ab-line2);
  padding-left: 20px;
}
@media (max-width: 900px) {
  .db.two {
    display: flex;
  }
  .db.two .colL,
  .db.two .colR {
    display: contents;
  }
}
.note {
  color: var(--ab-sub);
}
.df {
  padding: 10px 18px;
  border-top: 1px solid var(--ab-line2);
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.df .el-button + .el-button {
  margin-left: 0;
}
.cancel {
  margin-left: auto !important;
}
.blk {
  margin-bottom: 14px;
}
h5 {
  margin: 0 0 6px;
  font-size: 12px;
  color: var(--ab-muted);
  font-weight: 600;
  display: flex;
  gap: 8px;
}
h5 a {
  font-weight: 400;
  cursor: pointer;
}
.md {
  background: #fafbfc;
  border: 1px solid var(--ab-line2);
  border-radius: 7px;
  padding: 8px 10px;
  font-size: 13px;
  word-break: break-word;
}
.box-b {
  background: #fff5f5;
  border: 1px solid #ffc9c9;
  border-radius: 8px;
  padding: 10px 12px;
}
.bh {
  font-weight: 700;
  color: var(--ab-s-blocked);
  margin-bottom: 4px;
}
.box-d {
  background: #ebfbee;
  border: 1px solid #b2f2bb;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 0;
}
.box-d dt {
  font-size: 12px;
  color: var(--ab-s-done);
  font-weight: 700;
  margin-top: 6px;
}
.box-d dt:first-child {
  margin-top: 0;
}
.box-d dd {
  margin: 1px 0 0;
  font-size: 13px;
}
.pre {
  white-space: pre-wrap;
}
.warn {
  color: var(--ab-s-review);
}
.link {
  cursor: pointer;
}
.subh {
  align-items: center;
}
.subh .cnt {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 400;
  color: var(--ab-sub);
}
.subh .mode {
  margin-left: auto;
}
.mini {
  display: inline-block;
  width: 46px;
  height: 5px;
  background: var(--ab-line2);
  border-radius: 3px;
  overflow: hidden;
}
.mini b {
  display: block;
  height: 100%;
  background: var(--ab-s-done);
}
.sub {
  border: 1px solid var(--ab-line);
  border-radius: 8px;
  overflow: hidden;
}
.sr {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-top: 1px solid var(--ab-line2);
  font-size: 13px;
  cursor: pointer;
}
.sr:first-child {
  border-top: 0;
}
.sr:hover {
  background: #fafbfc;
}
.sr.off {
  opacity: 0.5;
}
.sr .code {
  color: var(--ab-muted);
  font-size: 12px;
  min-width: 64px;
}
.sr .tt {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.sr .line {
  display: block;
}
.subf {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.subf .muted {
  margin-left: auto;
}
.addf {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}
.fail {
  color: var(--ab-s-blocked);
}
.tl {
  list-style: none;
  margin: 0;
  padding: 0 0 0 12px;
  border-left: 2px solid var(--ab-line2);
}
.tl li {
  position: relative;
  padding: 0 0 9px 10px;
  font-size: 12px;
}
.tl li::before {
  content: '';
  position: absolute;
  left: -18px;
  top: 5px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #fff;
  border: 2px solid var(--ab-muted);
}
.tl li.agent::before {
  border-color: var(--ab-s-in_progress);
}
.tl li.human::before {
  border-color: var(--ab-brand);
}
.tl li.system::before {
  border-color: var(--ab-s-review);
}
.tl :deep(.ab-md.compact) {
  margin-left: 4px;
}
.tm {
  color: var(--ab-muted);
  font-size: 11px;
}
.pri {
  font-size: 10px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid;
}
.pri.P0 {
  color: #e03131;
  border-color: #ffc9c9;
}
.pri.P1 {
  color: #f08c00;
  border-color: #ffe8cc;
}
.pri.P2 {
  color: #868e96;
  border-color: #e9ecef;
}
</style>
