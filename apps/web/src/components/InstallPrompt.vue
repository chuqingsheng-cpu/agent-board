<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, ref } from 'vue';
import { AGENT_TOOLS, baseUrl, installPrompt } from '@/connect';

/** 对话安装：发给 agent 的一句话，按工具切换，带复制按钮（设计稿 chat-install-design 第 2、3 节）。 */
const props = defineProps<{ token?: string; initial?: string }>();
const kind = ref<string>(props.initial ?? 'claude-code');
const text = computed(() => installPrompt(kind.value, baseUrl(), props.token));

async function copy() {
  await navigator.clipboard.writeText(text.value);
  ElMessage.success('已复制，贴进 agent 的对话框发出去');
}
</script>

<template>
  <div>
    <div class="chips">
      <span
        v-for="t in AGENT_TOOLS"
        :key="t.kind"
        :class="['chip', { on: t.kind === kind }]"
        @click="kind = t.kind"
        >{{ t.label }}</span
      >
    </div>
    <div class="say" data-test="install-prompt">{{ text }}</div>
    <el-button size="small" type="primary" @click="copy">复制这句话</el-button>
    <span class="small muted hint">贴进 agent 的对话框发出去，它会自己装好</span>
  </div>
</template>

<style scoped>
.chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  margin: 0 0 8px;
}
.chip {
  font-size: 12px;
  border: 1px solid var(--ab-line);
  border-radius: 14px;
  padding: 2px 10px;
  color: var(--ab-sub);
  cursor: pointer;
}
.chip.on {
  border-color: var(--ab-brand);
  color: var(--ab-brand);
  font-weight: 600;
}
.say {
  background: #edf1ff;
  border: 1px solid #c5d0fa;
  border-radius: 10px;
  padding: 10px 12px;
  margin: 0 0 8px;
  font-size: 13px;
  color: #1d2b6b;
  word-break: break-all;
}
.hint {
  margin-left: 8px;
}
</style>
