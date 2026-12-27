<script setup lang="ts">
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, onMounted, onUnmounted, reactive } from 'vue';
import { api } from '@/api/http';
import type { AgentDto } from '@/api/types';
import AgentChip from '@/components/AgentChip.vue';
import AppLayout from '@/components/AppLayout.vue';
import InstallPrompt from '@/components/InstallPrompt.vue';
import SnippetTabs from '@/components/SnippetTabs.vue';
import { AGENT_TOOLS, type SnippetTab } from '@/connect';
import { relTime } from '@/status';
import { agents, loadAgents, loadProjects, onBoardEvent, projectList } from '@/store';

/** Agents：每个 agent 一个令牌，限定能进哪些项目；令牌只显示一次（设计稿第 7 节）。 */
onMounted(() => Promise.all([loadAgents(), loadProjects()]));
const off = onBoardEvent(() => void loadAgents());
onUnmounted(off);

const KINDS = AGENT_TOOLS.map((t) => ({ value: t.kind, label: t.label, tab: t.tab }));
const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;
const projectNames = (ids: string[]) =>
  ids
    .map((id) => projectList.value.find((p) => p.id === id)?.name)
    .filter(Boolean)
    .join('、') || '无';

// ---------- 新建 / 编辑 ----------
const dlg = reactive({
  open: false,
  id: '' as string,
  name: '',
  kind: 'claude-code',
  projectIds: [] as string[],
  disabled: false,
});
const isEdit = computed(() => !!dlg.id);
const openCreate = () =>
  Object.assign(dlg, {
    open: true,
    id: '',
    name: '',
    kind: 'claude-code',
    projectIds: projectList.value.filter((p) => p.status === 'active').map((p) => p.id),
    disabled: false,
  });
const openEdit = (a: AgentDto) =>
  Object.assign(dlg, {
    open: true,
    id: a.id,
    name: a.name,
    kind: a.kind,
    projectIds: [...a.projectIds],
    disabled: a.disabled,
  });

// 令牌只显示一次
const issued = reactive({
  open: false,
  name: '',
  token: '',
  kind: 'claude-code',
  tab: 'Claude Code' as SnippetTab,
  manual: false,
});
function showToken(a: AgentDto, token: string) {
  Object.assign(issued, {
    open: true,
    name: a.name,
    token,
    kind: a.kind,
    tab: KINDS.find((k) => k.value === a.kind)?.tab ?? 'Claude Code',
    manual: false,
  });
}

async function save() {
  if (!dlg.name.trim()) return ElMessage.error('名字不能为空');
  try {
    if (isEdit.value) {
      await api(`/api/admin/agents/${dlg.id}`, {
        method: 'PATCH',
        body: { name: dlg.name, projectIds: dlg.projectIds, disabled: dlg.disabled },
      });
      ElMessage.success('已保存');
    } else {
      const r = await api<{ agent: AgentDto; token: string }>('/api/admin/agents', {
        body: { name: dlg.name, kind: dlg.kind, projectIds: dlg.projectIds },
      });
      showToken(r.agent, r.token);
    }
    dlg.open = false;
    await loadAgents();
  } catch (e) {
    ElMessage.error((e as Error).message);
  }
}

async function resetToken() {
  try {
    await ElMessageBox.confirm(
      '重置后旧令牌立刻失效，要把新令牌配到 agent 里才能继续用。确定重置？',
      '重置令牌',
      {
        type: 'warning',
        confirmButtonText: '重置',
      },
    );
  } catch {
    return;
  }
  const r = await api<{ agent: AgentDto; token: string }>(
    `/api/admin/agents/${dlg.id}/reset-token`,
    { body: {} },
  );
  dlg.open = false;
  showToken(r.agent, r.token);
  await loadAgents();
}

async function toggle(a: AgentDto) {
  await api(`/api/admin/agents/${a.id}`, { method: 'PATCH', body: { disabled: !a.disabled } });
  ElMessage.success(a.disabled ? `${a.name} 已启用` : `${a.name} 已停用，它的请求会被拒绝`);
  await loadAgents();
}

async function copyToken() {
  await navigator.clipboard.writeText(issued.token);
  ElMessage.success('已复制');
}
</script>

<template>
  <AppLayout title="Agents">
    <template #top>
      <span class="muted small">每个 agent 一个令牌，限定能进哪些项目</span>
      <el-button size="small" data-test="add-agent" @click="openCreate">＋ 添加 agent</el-button>
    </template>

    <el-table
      :data="agents"
      class="ab-card"
      data-test="agents-table"
      empty-text="还没有 agent，点右上角添加"
    >
      <el-table-column label="agent" min-width="220">
        <template #default="{ row }">
          <AgentChip :id="row.id" :name="row.name" />
          <div class="small muted">{{ kindLabel(row.kind) }} · 令牌 {{ row.token ?? '无' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="170">
        <template #default="{ row }">
          <template v-if="row.disabled"><span class="muted">已停用</span></template>
          <template v-else>
            <span
              class="dot"
              :style="{ background: row.online ? 'var(--ab-s-done)' : '#ced4da' }"
            />
            {{ row.online ? '在线' : '离线' }}
            <span class="small muted">{{
              row.lastSeenAt ? relTime(row.lastSeenAt) : '还没连过'
            }}</span>
          </template>
        </template>
      </el-table-column>
      <el-table-column label="能进的项目" min-width="160">
        <template #default="{ row }"
          ><span class="small">{{ projectNames(row.projectIds) }}</span></template
        >
      </el-table-column>
      <el-table-column label="手上的任务" width="110">
        <template #default="{ row }">
          <span class="small" :class="{ muted: !row.currentTaskIds?.length }">{{
            row.currentTaskIds?.length ? `${row.currentTaskIds.length} 个` : '无'
          }}</span>
        </template>
      </el-table-column>
      <el-table-column label="已完成" width="80" prop="completedCount" />
      <el-table-column width="140" align="right">
        <template #default="{ row }">
          <el-button size="small" @click="openEdit(row)">编辑</el-button>
          <el-button
            size="small"
            link
            :type="row.disabled ? 'primary' : 'danger'"
            @click="toggle(row)"
            >{{ row.disabled ? '启用' : '停用' }}</el-button
          >
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dlg.open"
      :title="isEdit ? `编辑 ${dlg.name}` : '添加 agent'"
      width="min(480px, 96vw)"
      append-to-body
    >
      <el-form label-position="top">
        <el-form-item label="名字（写清楚是哪台机器上的哪个 agent）">
          <el-input
            v-model="dlg.name"
            placeholder="例如：Claude Code @ 笔记本"
            data-test="ag-name"
          />
        </el-form-item>
        <el-form-item v-if="!isEdit" label="类型">
          <el-radio-group v-model="dlg.kind">
            <el-radio v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="能进的项目">
          <el-checkbox-group v-model="dlg.projectIds">
            <el-checkbox v-for="p in projectList" :key="p.id" :value="p.id">{{
              p.name
            }}</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item v-if="isEdit" label="令牌">
          <el-button size="small" @click="resetToken">重置令牌</el-button>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlg.open = false">取消</el-button>
        <el-button type="primary" data-test="ag-save" @click="save">{{
          isEdit ? '保存' : '生成令牌'
        }}</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="issued.open"
      title="令牌已生成"
      width="min(560px, 96vw)"
      :close-on-click-modal="false"
      append-to-body
    >
      <div class="banner">⚠ 令牌只显示这一次，关闭后看不到。丢了可以重置。</div>
      <div class="small sub lbl">{{ issued.name }} 的令牌</div>
      <div class="tok" data-test="issued-token">
        <code>{{ issued.token }}</code><el-button size="small" @click="copyToken">复制</el-button>
      </div>
      <div class="small sub lbl">把这句话发给 agent，它会自己装好（令牌已填好）</div>
      <InstallPrompt :key="issued.token" :token="issued.token" :initial="issued.kind" />
      <div class="manual">
        <a class="small" data-test="manual-toggle" @click="issued.manual = !issued.manual"
          >{{ issued.manual ? '▾' : '▸' }} 手动配置（不想让 agent 自己装时用）</a
        >
        <SnippetTabs v-if="issued.manual" :token="issued.token" :initial="issued.tab" />
      </div>
      <template #footer>
        <el-button type="primary" @click="issued.open = false">我已保存，关闭</el-button>
      </template>
    </el-dialog>
  </AppLayout>
</template>

<style scoped>
.manual {
  border-top: 1px dashed var(--ab-line);
  margin-top: 12px;
  padding-top: 8px;
}
.manual a {
  cursor: pointer;
  color: var(--ab-sub);
  display: inline-block;
  margin-bottom: 8px;
}
.banner {
  background: #fff4e6;
  border: 1px solid #ffd8a8;
  color: #a14b00;
  border-radius: 8px;
  padding: 8px 12px;
  font-size: 13px;
  margin-bottom: 12px;
}
.lbl {
  margin: 10px 0 4px;
}
.tok {
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--ab-line);
  border-radius: 7px;
  padding: 6px 10px;
}
.tok code {
  flex: 1;
  overflow: auto;
  font-size: 12px;
}
</style>
