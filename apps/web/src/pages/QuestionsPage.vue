<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/api/http';
import type { TaskDto } from '@/api/types';
import AppLayout from '@/components/AppLayout.vue';
import AskBox from '@/components/AskBox.vue';
import { loadOverview, onBoardEvent } from '@/store';

/** 等你确认：所有项目里 agent 在等你拍板的问题，直接在这里回答（设计稿 confirm-attach-design 第 2 节）。 */
type Item = TaskDto & { projectName: string; agentName: string | null };
const router = useRouter();
const list = ref<Item[]>([]);
const loading = ref(true);

async function load() {
  try {
    list.value = (await api<{ tasks: Item[] }>('/api/admin/questions')).tasks;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
const off = onBoardEvent(() => void load());
onUnmounted(off);

function answered() {
  void load();
  void loadOverview();
}
const openTask = (t: Item) =>
  void router.push({ path: `/p/${t.projectId}`, query: { task: t.id } });
</script>

<template>
  <AppLayout title="等你确认">
    <template #top>
      <span class="muted small">agent 遇到要你拍板的事会在这里问；答完它接着做</span>
    </template>
    <div v-if="loading" v-loading="true" style="height: 200px" />
    <div v-else-if="!list.length" class="ab-card empty" data-test="no-questions">
      没有在等你确认的问题。
    </div>
    <div v-for="t in list" :key="t.id" class="ab-card item" data-test="question">
      <div class="hd">
        <span class="small muted">{{ t.projectName }} · {{ t.code }}</span>
        <a class="tt" @click="openTask(t)">{{ t.title }}</a>
        <span v-if="t.parentCode" class="small muted">（{{ t.parentCode }} 的一个步骤）</span>
      </div>
      <AskBox :task="t" @answered="answered" />
    </div>
  </AppLayout>
</template>

<style scoped>
.item {
  padding: 14px 16px;
  margin-bottom: 12px;
  max-width: 820px;
}
.hd {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin-bottom: 8px;
  flex-wrap: wrap;
}
.tt {
  font-weight: 700;
  cursor: pointer;
}
.empty {
  padding: 30px;
  text-align: center;
  color: var(--ab-muted);
  max-width: 820px;
}
</style>
