<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import type { AttentionItem } from '@/api/types';
import AppLayout from '@/components/AppLayout.vue';
import AttentionList from '@/components/AttentionList.vue';
import ProjectCard from '@/components/ProjectCard.vue';
import { board, flashed, loadOverview } from '@/store';

/** 首页：汇总数字 → 需要你处理 → 项目卡片（设计稿第 2 节）。 */
const router = useRouter();
const o = computed(() => board.overview);

const KPI = [
  ['inProgress', '进行中', 'var(--ab-s-in_progress)'],
  ['blocked', '受阻，等你', 'var(--ab-s-blocked)'],
  ['review', '待你审核', 'var(--ab-s-review)'],
  ['doneToday', '今天完成', 'var(--ab-s-done)'],
] as const;

const today = new Date().toLocaleDateString('zh-CN', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

function openAttention(it: AttentionItem) {
  if (it.kind === 'review' || it.kind === 'subtask')
    void router.push({ path: '/review', query: { task: it.taskId } });
  else void router.push({ path: `/p/${it.projectId}`, query: { task: it.taskId } });
}
function openProject(id: string, column?: string) {
  void router.push({ path: `/p/${id}`, query: column ? { column } : {} });
}
</script>

<template>
  <AppLayout title="项目总览">
    <template #top
      ><span class="muted small">{{ today }}</span></template
    >

    <div v-if="board.loading" v-loading="true" class="loading" />
    <el-result v-else-if="board.error && !o" icon="error" title="加载失败" :sub-title="board.error">
      <template #extra><el-button @click="loadOverview">重试</el-button></template>
    </el-result>

    <template v-else-if="o">
      <div v-if="!o.projects.length" class="ab-card welcome" data-test="welcome">
        <div class="wt">欢迎，三步开始</div>
        <ol>
          <li>新建第一个项目，填上仓库地址</li>
          <li class="muted">添加一个 agent，复制配置</li>
          <li class="muted">发布第一个任务</li>
        </ol>
        <el-button type="primary" @click="router.push('/projects')">新建项目</el-button>
      </div>

      <template v-else>
        <div class="kpis">
          <div v-for="[k, label, color] in KPI" :key="k" class="kpi" data-test="kpi">
            <div class="v" :style="{ color }">{{ o.totals[k] }}</div>
            <div class="l">{{ label }}</div>
          </div>
          <div class="kpi">
            <div class="v">
              {{ o.totals.agentsOnline }}<span class="of"> / {{ o.totals.agentsTotal }}</span>
            </div>
            <div class="l">agent 在线</div>
          </div>
        </div>

        <AttentionList :items="o.attention" @open="openAttention" />

        <div class="pgrid">
          <ProjectCard
            v-for="p in o.projects"
            :key="p.id"
            :project="p"
            :flash="flashed.has(p.id)"
            @open="(col) => openProject(p.id, col)"
          />
        </div>
      </template>
    </template>
  </AppLayout>
</template>

<style scoped>
.loading {
  height: 300px;
}
.kpis {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}
.kpi {
  flex: 1;
  background: #fff;
  border: 1px solid var(--ab-line);
  border-radius: 8px;
  padding: 10px 14px;
  min-width: 0;
}
.kpi .v {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
}
.kpi .of {
  font-size: 14px;
  font-weight: 400;
  color: var(--ab-muted);
}
.kpi .l {
  font-size: 12px;
  color: var(--ab-muted);
}
.pgrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
@media (min-width: 1600px) {
  .pgrid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@media (max-width: 1100px) {
  .pgrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 767px) {
  .kpis {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
  }
  .pgrid {
    grid-template-columns: 1fr;
  }
}
.welcome {
  max-width: 420px;
  margin: 60px auto;
  padding: 24px;
  text-align: center;
}
.welcome .wt {
  font-size: 16px;
  font-weight: 700;
}
.welcome ol {
  text-align: left;
  margin: 14px 0 18px;
  line-height: 2.2;
}
</style>
