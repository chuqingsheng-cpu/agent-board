<script setup lang="ts">
import { SUBTASK_MODE_LABELS, SUBTASK_MODES, type SubtaskMode } from '@ab/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/http';
import type { ProjectDto } from '@/api/types';
import AppLayout from '@/components/AppLayout.vue';
import { agents, board, loadAgents, loadOverview } from '@/store';

/** 项目管理：新建、编辑仓库地址、暂停 / 归档。项目不能删，只能归档（设计稿第 8 节）。 */
const showArchived = ref(false);
const list = ref<ProjectDto[]>([]);

async function load() {
  const [r] = await Promise.all([
    api<{ projects: ProjectDto[] }>(
      `/api/admin/projects${showArchived.value ? '?archived=1' : ''}`,
    ),
    agents.value.length ? null : loadAgents(),
  ]);
  list.value = r.projects;
}
onMounted(load);

const STATUS = {
  active: { label: '进行中', type: 'success' },
  paused: { label: '已暂停', type: 'info' },
  archived: { label: '已归档', type: 'info' },
} as const;
const agentCount = (id: string) => agents.value.filter((a) => a.projectIds.includes(id)).length;
const taskCount = (id: string) => {
  const c = board.overview?.projects.find((p) => p.id === id)?.counts;
  return c ? Object.values(c).reduce((a, b) => a + b, 0) : '—';
};
const archivedCount = computed(() => list.value.filter((p) => p.status === 'archived').length);

const dlg = reactive({
  open: false,
  id: '',
  name: '',
  summary: '',
  repos: '',
  status: 'active' as ProjectDto['status'],
  subtaskMode: 'review' as SubtaskMode,
});
const openCreate = () =>
  Object.assign(dlg, {
    open: true,
    id: '',
    name: '',
    summary: '',
    repos: '',
    status: 'active',
    subtaskMode: 'review',
  });
const openEdit = (p: ProjectDto) =>
  Object.assign(dlg, {
    open: true,
    id: p.id,
    name: p.name,
    summary: p.summary,
    repos: p.repoUrls.join('\n'),
    status: p.status,
    subtaskMode: p.subtaskMode ?? 'review',
  });

async function save() {
  if (!dlg.name.trim()) return ElMessage.error('项目名称不能为空');
  const old = list.value.find((p) => p.id === dlg.id);
  if (dlg.status === 'archived' && old?.status !== 'archived') {
    try {
      await ElMessageBox.confirm(
        '归档后项目从总览和侧栏消失，agent 也领不到它的任务。数据保留，可以再改回来。',
        '归档项目',
        {
          type: 'warning',
          confirmButtonText: '归档',
        },
      );
    } catch {
      return;
    }
  }
  const body = {
    name: dlg.name.trim(),
    summary: dlg.summary.trim(),
    repoUrls: dlg.repos
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    subtaskMode: dlg.subtaskMode,
  };
  try {
    if (dlg.id)
      await api(`/api/admin/projects/${dlg.id}`, {
        method: 'PATCH',
        body: { ...body, status: dlg.status },
      });
    else await api('/api/admin/projects', { body });
    ElMessage.success(dlg.id ? '已保存' : '项目已创建，记得到 Agents 页给 agent 勾上这个项目');
    dlg.open = false;
    await Promise.all([load(), loadOverview()]);
  } catch (e) {
    ElMessage.error((e as Error).message);
  }
}
</script>

<template>
  <AppLayout title="项目管理">
    <template #top>
      <el-button size="small" type="primary" plain data-test="add-project" @click="openCreate"
        >＋ 新建项目</el-button
      >
    </template>
    <el-table :data="list" class="ab-card" data-test="projects-table" empty-text="还没有项目">
      <el-table-column label="项目" min-width="180">
        <template #default="{ row }"
          ><b>{{ row.name }}</b>
          <div class="small muted">{{ row.summary }}</div></template
        >
      </el-table-column>
      <el-table-column label="仓库地址（用来自动认项目）" min-width="220">
        <template #default="{ row }">
          <div v-for="u in row.repoUrls" :key="u" class="small">{{ u }}</div>
          <span v-if="!row.repoUrls.length" class="small muted">没填，agent 要手动指定项目</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="STATUS[row.status as ProjectDto['status']].type">{{
            STATUS[row.status as ProjectDto['status']].label
          }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="agent" width="70">
        <template #default="{ row }">{{ agentCount(row.id) }}</template>
      </el-table-column>
      <el-table-column label="任务" width="70">
        <template #default="{ row }">{{ taskCount(row.id) }}</template>
      </el-table-column>
      <el-table-column width="80" align="right">
        <template #default="{ row }"
          ><el-button size="small" @click="openEdit(row)">编辑</el-button></template
        >
      </el-table-column>
    </el-table>
    <div class="small muted foot">
      已归档的项目不在列表和总览里出现，
      <a
        @click="
          showArchived = !showArchived;
          load();
        "
        >{{ showArchived ? `隐藏已归档（${archivedCount}）` : '查看已归档' }}</a
      >
    </div>

    <el-dialog
      v-model="dlg.open"
      :title="dlg.id ? `编辑 ${dlg.name}` : '新建项目'"
      width="min(480px, 96vw)"
      append-to-body
    >
      <el-form label-position="top">
        <el-form-item label="名称" required
          ><el-input v-model="dlg.name" placeholder="例如：序拍匠" data-test="pj-name"
        /></el-form-item>
        <el-form-item label="简介（agent 领任务时一并看到）"
          ><el-input v-model="dlg.summary"
        /></el-form-item>
        <el-form-item label="仓库地址（每行一个，agent 按当前目录的 git remote 自动认出项目）">
          <el-input
            v-model="dlg.repos"
            type="textarea"
            :rows="3"
            placeholder="github.com/你的账号/仓库名"
          />
        </el-form-item>
        <el-form-item label="agent 拆子任务（新任务默认用这个，每个任务还能单独改）">
          <el-radio-group v-model="dlg.subtaskMode" data-test="pj-subtask-mode">
            <el-radio-button v-for="m in SUBTASK_MODES" :key="m" :value="m">{{
              SUBTASK_MODE_LABELS[m]
            }}</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="dlg.id" label="状态">
          <el-radio-group v-model="dlg.status">
            <el-radio value="active">进行中</el-radio>
            <el-radio value="paused">暂停（agent 领不到新任务，在做的不受影响）</el-radio>
            <el-radio value="archived">归档</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlg.open = false">取消</el-button>
        <el-button type="primary" data-test="pj-save" @click="save">{{
          dlg.id ? '保存' : '创建'
        }}</el-button>
      </template>
    </el-dialog>
  </AppLayout>
</template>

<style scoped>
.foot {
  margin-top: 8px;
}
.foot a {
  cursor: pointer;
}
:deep(.el-radio) {
  display: flex;
  margin-right: 0;
}
</style>
