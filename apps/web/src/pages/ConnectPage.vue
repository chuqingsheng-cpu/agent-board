<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { onMounted, onUnmounted, ref } from 'vue';
import AgentChip from '@/components/AgentChip.vue';
import AppLayout from '@/components/AppLayout.vue';
import InstallPrompt from '@/components/InstallPrompt.vue';
import SnippetTabs from '@/components/SnippetTabs.vue';
import {
  AGENTS_MD,
  baseUrl,
  PLUGIN_TABS,
  pluginSnippet,
  pluginZipUrl,
  RULE_FILES,
  type PluginTab,
} from '@/connect';
import { relTime } from '@/status';
import { agents, loadAgents, onBoardEvent } from '@/store';

/**
 * 接入说明：在对话里装（推荐）→ 验证连上了没有 → 其他装法（插件包、手动配置、规则文件）。
 * 设计稿 chat-install-design 第 3 节；验证一块实时显示哪个 agent 连上过。
 */
const other = ref(false);
const zipUrl = pluginZipUrl(baseUrl());
const renderPlugin = (t: string) => pluginSnippet(t as PluginTab);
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
      <section class="ab-card" data-test="chat-install">
        <h4>推荐 · 在对话里装，不用开终端</h4>
        <ol class="small how">
          <li>
            到 <router-link to="/agents">Agents 页</router-link>
            添加 agent，弹窗里会给你一句话，令牌已经填好。
          </li>
          <li>把那句话贴进 agent 的对话框发出去，它会自己装好，装完重开一次对话。</li>
        </ol>
        <div class="small sub lbl">那句话长这样（这里的令牌是占位）：</div>
        <InstallPrompt />
      </section>

      <section class="ab-card">
        <h4>验证 · 连上了没有</h4>
        <p class="small">
          重开对话后，在 agent 里说：“看看公告板上有什么任务”。它调用 list_tasks
          后，这里会显示已连上。
        </p>
        <div v-if="!agents.length" class="small muted">还没有 agent，先到 Agents 页添加。</div>
        <div v-for="a in agents" :key="a.id" class="row" data-test="connect-agent">
          <AgentChip :id="a.id" :name="a.name" />
          <span v-if="a.lastSeenAt" class="ok small">✓ 已连上 · {{ relTime(a.lastSeenAt) }}</span>
          <span v-else class="small muted">还没连过</span>
        </div>
      </section>

      <a class="other small" data-test="other-toggle" @click="other = !other"
        >{{ other ? '▾' : '▸' }} 其他装法：插件包、手动配置连接、把规矩写进规则文件</a
      >

      <template v-if="other">
        <section class="ab-card" data-test="plugin">
          <h4>装插件（命令行）</h4>
          <p class="small">
            <a :href="zipUrl" download class="dl">
              <el-button size="small">下载插件包</el-button>
            </a>
            <span class="muted"
              >解压到用户目录下的 agent-board-plugin 文件夹，再按你用的工具运行：</span
            >
          </p>
          <SnippetTabs :tabs="PLUGIN_TABS" :render="renderPlugin" />
          <p class="small muted">
            装好后多了三个
            skill：agent-board（使用规矩）、board（看看公告板）、next-task（领下一个任务开工）。
            Codex 还要手动配置连接。Windows 上把 ~ 换成 %USERPROFILE%。
          </p>
        </section>

        <section class="ab-card">
          <h4>手动配置连接</h4>
          <SnippetTabs />
          <p class="small muted">
            令牌在
            <router-link to="/agents">Agents 页</router-link>
            生成，生成时弹窗里的配置已经填好令牌。每个工具在本机配一次，所有仓库都能用；桌面版和命令行版共用同一份配置。
            几个 agent 可以同时接同一个项目，各用各的令牌。
          </p>
        </section>

        <section class="ab-card">
          <h4>把使用规矩写进规则文件</h4>
          <p class="small muted">
            agent
            连上时会自动收到这些规矩；写进规则文件更保险，它每次都能看到。放全局文件就不用每个仓库写一遍。
          </p>
          <table class="files" data-test="rule-files">
            <tr>
              <th>工具</th>
              <th>全局（所有仓库）</th>
              <th>只给一个仓库</th>
            </tr>
            <tr v-for="f in RULE_FILES" :key="f.tool">
              <td>{{ f.tool }}</td>
              <td>
                <code>{{ f.global }}</code>
              </td>
              <td>
                <code>{{ f.repo }}</code>
              </td>
            </tr>
          </table>
          <pre class="rules" data-test="agents-md">{{ AGENTS_MD }}</pre>
          <el-button size="small" @click="copyRules">复制全文</el-button>
        </section>
      </template>
    </div>
  </AppLayout>
</template>

<style scoped>
.how {
  margin: 0 0 10px;
  padding-left: 18px;
}
.how li {
  margin: 2px 0;
}
.lbl {
  margin-bottom: 6px;
}
.other {
  cursor: pointer;
  color: var(--ab-sub);
  padding: 4px 2px;
}
.dl {
  margin-right: 8px;
}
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
.files {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin: 0 0 10px;
}
.files th,
.files td {
  text-align: left;
  padding: 5px 6px;
  border-bottom: 1px solid var(--ab-line2);
}
.files th {
  color: var(--ab-muted);
  font-weight: 600;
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
