<script setup lang="ts">
import {
  ATTACHMENTS_PER_TASK,
  ATTACHMENT_MAX_BYTES,
  SUBTASK_MODE_LABELS,
  SUBTASK_MODES,
  type SubtaskMode,
} from '@ab/shared';
import { ElMessage } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import { api, ApiError, uploadAttachment } from '@/api/http';
import type { TaskDto } from '@/api/types';
import { agents, loadAgents, loadProjects, projectList } from '@/store';

/**
 * 新建 / 编辑任务（设计稿第 5 节）。
 * 新建有三个去向：存草稿、提交审核、直接发布。编辑带版本号，被别人改过会提示刷新。
 */
const props = defineProps<{
  modelValue: boolean;
  task?: TaskDto | null;
  projectId?: string | null;
}>();
const emit = defineEmits<{ 'update:modelValue': [v: boolean]; saved: [t: TaskDto] }>();

const form = reactive({
  title: '',
  projectId: '',
  priority: 'P1' as 'P0' | 'P1' | 'P2',
  assigneeAgentId: '' as string,
  description: '',
  acceptance: '',
  labels: [] as string[],
  /** 空 = 跟项目走 */
  subtaskMode: '' as SubtaskMode | '',
});
const busy = ref(false);
const error = ref('');
const isEdit = computed(() => !!props.task);

/** 新建时带的附件：先攒着，任务建好后再传。 */
const pending = ref<{ blob: Blob; name: string }[]>([]);

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return;
    error.value = '';
    pending.value = [];
    await Promise.all([loadProjects(), loadAgents()]);
    const t = props.task;
    Object.assign(form, {
      title: t?.title ?? '',
      projectId:
        t?.projectId ??
        props.projectId ??
        projectList.value.find((p) => p.status === 'active')?.id ??
        '',
      priority: t?.priority ?? 'P1',
      assigneeAgentId: t?.assigneeAgentId ?? '',
      description: t?.description ?? '',
      acceptance: t?.acceptance ?? '',
      labels: [...(t?.labels ?? [])],
      subtaskMode: t?.subtaskMode ?? '',
    });
  },
  { immediate: true },
);

const projectMode = computed(
  () => projectList.value.find((p) => p.id === form.projectId)?.subtaskMode ?? 'auto',
);

/** 指派只列有这个项目权限、没停用的 agent。 */
const assignable = computed(() =>
  agents.value.filter((a) => !a.disabled && a.projectIds.includes(form.projectId)),
);

const picker = ref<HTMLInputElement>();
function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  for (const f of input.files ?? []) {
    if (f.size > ATTACHMENT_MAX_BYTES) ElMessage.error(`${f.name} 超过 4 MB`);
    else pending.value.push({ blob: f, name: f.name });
  }
  pending.value = pending.value.slice(0, ATTACHMENTS_PER_TASK);
  input.value = '';
}
const pasting = ref(false);
const paste = reactive({ name: '', text: '' });
function addPaste() {
  if (!paste.text.trim()) return ElMessage.warning('先粘贴内容');
  let name = paste.name.trim() || '说明.md';
  if (!/\.[a-z0-9]+$/i.test(name)) name += '.md';
  pending.value.push({ blob: new Blob([paste.text], { type: 'text/markdown' }), name });
  pasting.value = false;
}
const fmtSize = (n: number) =>
  n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;

async function save(mode?: 'draft' | 'submit' | 'publish') {
  if (!form.title.trim()) {
    error.value = '标题不能为空';
    return;
  }
  busy.value = true;
  error.value = '';
  const body = {
    title: form.title.trim(),
    priority: form.priority,
    assigneeAgentId: form.assigneeAgentId || null,
    description: form.description,
    acceptance: form.acceptance,
    labels: form.labels,
    ...(props.task?.parentId ? {} : { subtaskMode: form.subtaskMode || null }),
  };
  try {
    const res = isEdit.value
      ? await api<{ task: TaskDto }>(`/api/admin/tasks/${props.task!.id}`, {
          method: 'PATCH',
          body: { ...body, expectedVersion: props.task!.version },
        })
      : await api<{ task: TaskDto }>('/api/admin/tasks', {
          body: { ...body, projectId: form.projectId, mode },
        });
    let failed = 0;
    if (!isEdit.value)
      for (const f of pending.value) {
        try {
          await uploadAttachment(res.task.id, f.blob, f.name);
        } catch {
          failed++;
        }
      }
    if (failed) ElMessage.error(`${failed} 个附件没传上，可以在任务详情里再传`);
    ElMessage.success(
      isEdit.value
        ? '已保存'
        : { draft: '已存为草稿', submit: '已提交审核', publish: '已发布，agent 现在能领' }[mode!],
    );
    emit('saved', res.task);
    emit('update:modelValue', false);
  } catch (e) {
    error.value =
      e instanceof ApiError && e.status === 409
        ? '这个任务刚被别人改过，请关掉重新打开再改'
        : (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="isEdit ? `编辑 ${task!.code}` : '新建任务'"
    width="min(600px, 96vw)"
    class="ab-form"
    append-to-body
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-form label-position="top" @submit.prevent>
      <el-form-item label="标题" required>
        <el-input
          v-model="form.title"
          maxlength="200"
          placeholder="一句话说清楚要做什么"
          data-test="f-title"
        />
      </el-form-item>
      <div class="g3">
        <el-form-item label="项目" required>
          <el-select v-model="form.projectId" :disabled="isEdit" data-test="f-project">
            <el-option
              v-for="p in projectList"
              :key="p.id"
              :label="p.status === 'paused' ? `${p.name}（已暂停）` : p.name"
              :value="p.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="优先级">
          <el-select v-model="form.priority">
            <el-option label="P0 紧急" value="P0" />
            <el-option label="P1 普通" value="P1" />
            <el-option label="P2 不急" value="P2" />
          </el-select>
        </el-form-item>
        <el-form-item label="指派（可选）">
          <el-select v-model="form.assigneeAgentId" clearable placeholder="不指派，谁空谁领">
            <el-option v-for="a in assignable" :key="a.id" :label="a.name" :value="a.id" />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item label="说明（Markdown）">
        <el-input
          v-model="form.description"
          type="textarea"
          :autosize="{ minRows: 4, maxRows: 12 }"
        />
        <div class="hint">这段文字会原样交给 agent，当作它的工作指令。</div>
      </el-form-item>
      <el-form-item label="验收标准（每行一条，agent 完成时要逐条勾）">
        <el-input
          v-model="form.acceptance"
          type="textarea"
          :autosize="{ minRows: 2, maxRows: 8 }"
        />
      </el-form-item>
      <el-form-item v-if="!task?.parentId" label="agent 拆步骤">
        <el-radio-group v-model="form.subtaskMode" size="small" data-test="f-subtask-mode">
          <el-radio-button value=""
            >跟项目（{{ SUBTASK_MODE_LABELS[projectMode] }}）</el-radio-button
          >
          <el-radio-button v-for="m in SUBTASK_MODES" :key="m" :value="m">{{
            SUBTASK_MODE_LABELS[m]
          }}</el-radio-button>
        </el-radio-group>
        <div class="hint">
          自动开始：agent
          拆的步骤直接归它做，不上看板。等我分配：步骤进审核队列，你批准时决定交给谁。
        </div>
      </el-form-item>
      <el-form-item v-if="!isEdit" label="附件（可选）">
        <div class="pend">
          <el-tag
            v-for="(f, i) in pending"
            :key="i"
            closable
            data-test="pending-att"
            @close="pending.splice(i, 1)"
            >{{ f.name }} · {{ fmtSize(f.blob.size) }}</el-tag
          >
          <el-button size="small" @click="picker?.click()">＋ 上传文件</el-button>
          <el-button
            size="small"
            data-test="form-paste"
            @click="(Object.assign(paste, { name: '说明.md', text: '' }), (pasting = true))"
            >＋ 粘贴大段文字</el-button
          >
          <input ref="picker" type="file" multiple hidden @change="onPick" />
        </div>
        <div class="hint">
          说明写不下的（客户原文、截图、规范 PDF）放这里，agent 也能读。每个最大 4 MB。
        </div>
      </el-form-item>
      <el-form-item label="标签">
        <el-select
          v-model="form.labels"
          multiple
          filterable
          allow-create
          default-first-option
          :reserve-keyword="false"
          placeholder="输入后回车添加"
        />
      </el-form-item>
    </el-form>
    <div v-if="error" class="err">{{ error }}</div>
    <el-dialog v-model="pasting" title="粘贴大段文字" width="600px" append-to-body>
      <el-input v-model="paste.name" placeholder="文件名" style="margin-bottom: 8px" />
      <el-input
        v-model="paste.text"
        type="textarea"
        :rows="12"
        placeholder="粘贴进来，存成一个 Markdown 附件"
        data-test="form-paste-text"
      />
      <template #footer>
        <el-button @click="pasting = false">取消</el-button>
        <el-button type="primary" data-test="form-paste-add" @click="addPaste">加上</el-button>
      </template>
    </el-dialog>
    <template #footer>
      <el-button style="margin-right: auto" @click="emit('update:modelValue', false)"
        >取消</el-button
      >
      <template v-if="isEdit">
        <el-button type="primary" :loading="busy" @click="save()">保存</el-button>
      </template>
      <template v-else>
        <el-button :loading="busy" data-test="f-draft" @click="save('draft')">存草稿</el-button>
        <el-button :loading="busy" data-test="f-submit" @click="save('submit')">提交审核</el-button>
        <el-button type="primary" :loading="busy" data-test="f-publish" @click="save('publish')"
          >直接发布</el-button
        >
      </template>
    </template>
  </el-dialog>
</template>

<style scoped>
.pend {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.g3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.hint {
  font-size: 11px;
  color: var(--ab-muted);
  margin-top: 3px;
}
.err {
  color: var(--ab-s-blocked);
  font-size: 13px;
}
:deep(.el-dialog__footer) {
  display: flex;
}
@media (max-width: 767px) {
  .g3 {
    grid-template-columns: 1fr;
  }
}
</style>
