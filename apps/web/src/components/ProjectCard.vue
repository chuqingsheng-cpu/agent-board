<script setup lang="ts">
import { computed } from 'vue';
import type { ProjectCard } from '@/api/types';
import { PROJECT_STATE, relTime } from '@/status';
import AgentChip from './AgentChip.vue';

/** 首页的一张项目卡片（设计稿第 2 节）。 */
const props = defineProps<{ project: ProjectCard; flash?: boolean }>();
const emit = defineEmits<{ open: [column?: string] }>();

const state = computed(() => PROJECT_STATE[props.project.state]);
const stateText = computed(() => {
  const c = props.project.counts;
  return state.value.label(props.project.state === 'blocked' ? c.blocked : c.review);
});
const NUMS = [
  ['review', '待审核', 'var(--ab-s-review)'],
  ['ready', '可领取', 'var(--ab-s-ready)'],
  ['inProgress', '进行中', 'var(--ab-s-in_progress)'],
  ['blocked', '受阻', 'var(--ab-s-blocked)'],
  ['done', '已完成', 'var(--ab-s-done)'],
] as const;
const MAX_WORKING = 3;
</script>

<template>
  <div
    class="pc"
    :class="{ paused: project.state === 'paused', flash }"
    data-test="project-card"
    @click="emit('open')"
  >
    <div class="h">
      <b>{{ project.name }}</b><span class="muted small sum">{{ project.summary }}</span>
    </div>
    <div
      class="state"
      :style="{
        color:
          project.state === 'idle' || project.state === 'paused' ? 'var(--ab-muted)' : state.color,
      }"
    >
      <span class="dot" :style="{ background: state.color }" />{{ stateText }}
    </div>
    <div class="nums">
      <div v-for="[key, label, color] in NUMS" :key="key" @click.stop="emit('open', key)">
        <b :style="{ color: project.counts[key] ? color : 'var(--ab-muted)' }">{{
          project.counts[key]
        }}</b>
        <span>{{ label }}</span>
      </div>
    </div>
    <div class="rate">
      <div class="ab-bar">
        <b :style="{ width: project.completionRate + '%', background: 'var(--ab-s-done)' }" />
      </div>
      <span class="small muted">完成 {{ project.completionRate }}%</span>
    </div>
    <div v-for="w in project.working.slice(0, MAX_WORKING)" :key="w.taskId" class="w">
      <AgentChip :id="w.agent.id" :name="w.agent.name" :show-name="false" />
      <span class="t"
        >{{ w.code }} · {{ w.progress ?? '刚领取'
        }}<template v-if="w.progressPct"> · {{ w.progressPct }}%</template></span
      >
    </div>
    <div v-if="project.working.length > MAX_WORKING" class="w muted">
      还有 {{ project.working.length - MAX_WORKING }} 个
    </div>
    <div class="foot">
      <template v-if="project.lastEvent">
        {{ project.lastEvent.actor }} {{ project.lastEvent.message }} {{ project.lastEvent.code }} ·
        {{ relTime(project.lastEvent.at) }}
      </template>
      <template v-else>还没有动态</template>
    </div>
  </div>
</template>

<style scoped>
.pc {
  background: #fff;
  border: 1px solid var(--ab-line);
  border-radius: 10px;
  padding: 14px;
  cursor: pointer;
  transition:
    box-shadow 0.15s,
    border-color 0.3s;
  min-width: 0;
}
.pc:hover {
  box-shadow: 0 2px 10px rgba(20, 30, 50, 0.08);
}
.pc.flash {
  border-color: #b9a7f5;
}
.pc.paused {
  opacity: 0.55;
}
.h {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.h b {
  font-size: 15px;
  white-space: nowrap;
}
.sum {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.state {
  margin: 8px 0 10px;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
}
.nums {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  text-align: center;
  border: 1px solid var(--ab-line2);
  border-radius: 7px;
  padding: 6px 0;
}
.nums b {
  display: block;
  font-size: 17px;
  line-height: 1.3;
}
.nums span {
  font-size: 11px;
  color: var(--ab-muted);
}
.rate {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.rate .ab-bar {
  flex: 1;
}
.w {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ab-sub);
  margin-top: 6px;
  min-width: 0;
}
.w .t {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.foot {
  border-top: 1px dashed var(--ab-line);
  margin-top: 10px;
  padding-top: 7px;
  font-size: 12px;
  color: var(--ab-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
