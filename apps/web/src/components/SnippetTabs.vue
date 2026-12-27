<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { computed, ref } from 'vue';
import { baseUrl, snippet, SNIPPET_TABS, type SnippetTab } from '@/connect';

/**
 * 一组配置片段的标签页，带复制按钮。默认是连接配置；传 tabs 和 render 可以换成别的片段（比如插件安装命令）。
 */
const props = defineProps<{
  token?: string;
  initial?: string;
  tabs?: readonly string[];
  render?: (tab: string) => string;
}>();
const tabs = computed(() => props.tabs ?? SNIPPET_TABS);
const tab = ref<string>(props.initial ?? tabs.value[0]);
const code = computed(() =>
  props.render ? props.render(tab.value) : snippet(tab.value as SnippetTab, baseUrl(), props.token),
);

async function copy() {
  await navigator.clipboard.writeText(code.value);
  ElMessage.success('已复制');
}
</script>

<template>
  <div>
    <div class="tabs">
      <span v-for="t in tabs" :key="t" :class="{ on: t === tab }" @click="tab = t">{{ t }}</span>
    </div>
    <div class="wrap">
      <pre class="code" data-test="snippet">{{ code }}</pre>
      <el-button size="small" class="cp" @click="copy">复制</el-button>
    </div>
  </div>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: 2px;
  border-bottom: 1px solid var(--ab-line);
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.tabs span {
  padding: 6px 12px;
  font-size: 13px;
  color: var(--ab-sub);
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  cursor: pointer;
}
.tabs span.on {
  color: var(--ab-brand);
  border-color: var(--ab-brand);
  font-weight: 600;
}
.wrap {
  position: relative;
}
.code {
  font:
    12px/1.6 ui-monospace,
    SFMono-Regular,
    Menlo,
    Consolas,
    monospace;
  background: #1e2230;
  color: #e6e9f2;
  border-radius: 8px;
  padding: 10px 12px;
  margin: 0;
  white-space: pre;
  overflow: auto;
}
.cp {
  position: absolute;
  top: 6px;
  right: 6px;
}
</style>
