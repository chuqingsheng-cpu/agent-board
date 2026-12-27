<script setup lang="ts">
import { computed } from 'vue';
import { renderMd } from '@/markdown';

/** 按 Markdown 显示一段 agent 或人写的文字。compact 用在时间线这类窄的地方。 */
const props = defineProps<{ text?: string | null; compact?: boolean }>();
const html = computed(() => renderMd(props.text));
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- renderMd 关掉了 HTML，只输出 Markdown 生成的标签 -->
  <div class="ab-md" :class="{ compact }" data-test="md" v-html="html" />
</template>

<style>
.ab-md {
  font-size: 13.5px;
  line-height: 1.7;
  word-break: break-word;
}
.ab-md > :first-child {
  margin-top: 0;
}
.ab-md > :last-child {
  margin-bottom: 0;
}
.ab-md p {
  margin: 4px 0;
}
.ab-md h1,
.ab-md h2,
.ab-md h3 {
  font-size: 14.5px;
  margin: 12px 0 4px;
}
.ab-md h4,
.ab-md h5,
.ab-md h6 {
  font-size: 13.5px;
  margin: 10px 0 4px;
}
.ab-md ul,
.ab-md ol {
  margin: 4px 0;
  padding-left: 20px;
}
.ab-md li {
  margin: 2px 0;
}
.ab-md li.task {
  list-style: none;
  margin-left: -18px;
}
.ab-md li.task input {
  margin: 0 4px 0 0;
  vertical-align: -1px;
}
.ab-md code {
  font:
    12px ui-monospace,
    SFMono-Regular,
    Menlo,
    Consolas,
    monospace;
  background: #eef1f5;
  border-radius: 4px;
  padding: 1px 5px;
}
.ab-md pre {
  background: #1e2230;
  color: #e6e9f2;
  border-radius: 8px;
  padding: 10px 12px;
  overflow: auto;
  margin: 6px 0;
}
.ab-md pre code {
  background: none;
  color: inherit;
  padding: 0;
}
.ab-md table {
  border-collapse: collapse;
  margin: 6px 0;
  font-size: 12.5px;
  display: block;
  overflow: auto;
}
.ab-md th,
.ab-md td {
  border: 1px solid var(--ab-line);
  padding: 4px 8px;
  text-align: left;
}
.ab-md th {
  background: #f7f8fb;
}
.ab-md a {
  color: var(--ab-brand);
  text-decoration: none;
}
.ab-md a:hover {
  text-decoration: underline;
}
.ab-md blockquote {
  margin: 6px 0;
  padding: 2px 10px;
  border-left: 3px solid var(--ab-line);
  color: var(--ab-sub);
}
.ab-md hr {
  border: 0;
  border-top: 1px solid var(--ab-line);
  margin: 8px 0;
}
.ab-md img {
  max-width: 100%;
}
.ab-md.compact {
  font-size: 12px;
  line-height: 1.6;
  display: inline;
}
.ab-md.compact p {
  display: inline;
  margin: 0;
}
.ab-md.compact pre {
  display: block;
}
</style>
