<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { onMounted, onUnmounted } from 'vue';
import AgentChip from '@/components/AgentChip.vue';
import AppLayout from '@/components/AppLayout.vue';
import SnippetTabs from '@/components/SnippetTabs.vue';
import { AGENTS_MD } from '@/connect';
import { relTime } from '@/status';
import { agents, loadAgents, onBoardEvent } from '@/store';

/** 接入说明：配置 → 写规矩 → 试一下（设计稿第 9 节）。第 3 步实时显示哪个 agent 连上过。 */
onMounted(loadAgents);
const off = onBoardEvent(() => void loadAgents());
onUnmounted(off);

async function copyRules() {
  await navigator.clipboard.writeText(AGENTS_MD);
  ElMessage.success('已复制');
}
</script>

<template>
  <AppLayout title="接入说明">
    <div class="steps">
      <section class="ab-card">
        <h4>第 1 步 · 配置 agent</h4>
        <SnippetTabs />
        <p class="small muted">
          令牌在
          <router-link to="/agents">Agents 页</router-link> 生成，生成时弹窗里的配置已经填好令牌。
          Claude Code 和 Cursor 直接连远程地址；Codex 这类只支持 stdio 的用
          <code>npx agent-board-mcp</code>， 它会读当前目录的 git remote 自动认项目。
        </p>
      </section>

      <section class="ab-card">
        <h4>第 2 步 · 放进仓库的 AGENTS.md（Claude Code 用 CLAUDE.md）</h4>
        <pre class="rules" data-test="agents-md">{{ AGENTS_MD }}</pre>
        <el-button size="small" @click="copyRules">复制全文</el-button>
      </section>

      <section class="ab-card">
        <h4>第 3 步 · 试一下</h4>
        <p class="small">
          在 agent 里说：“看看公告板上有什么任务”。它调用 list_tasks 后，这里会显示已连上。
        </p>
        <div v-if="!agents.length" class="small muted">还没有 agent，先到 Agents 页添加。</div>
        <div v-for="a in agents" :key="a.id" class="row" data-test="connect-agent">
          <AgentChip :id="a.id" :name="a.name" />
          <span v-if="a.lastSeenAt" class="ok small">✓ 已连上 · {{ relTime(a.lastSeenAt) }}</span>
          <span v-else class="small muted">还没连过</span>
        </div>
      </section>
    </div>
  </AppLayout>
</template>

<style scoped>
.steps {
  display: grid;
  gap: 12px;
  max-width: 760px;
}
section {
  padding: 14px 16px;
}
h4 {
  margin: 0 0 10px;
}
.rules {
  font:
    12px/1.6 ui-monospace,
    Menlo,
    monospace;
  background: #fafbfc;
  border: 1px solid var(--ab-line2);
  border-radius: 7px;
  padding: 8px 10px;
  white-space: pre-wrap;
  margin: 0 0 8px;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0;
  border-top: 1px solid var(--ab-line2);
}
.ok {
  color: var(--ab-s-done);
}
</style>
