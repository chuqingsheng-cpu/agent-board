<script setup lang="ts">
import { ref } from 'vue';
import { mdPlain } from '@/markdown';
import type { CardFold, TaskDto } from '@/api/types';
import { STATUS_LABELS, leaseLeftMin, relTime } from '@/status';
import { agentName } from '@/store';
import AgentChip from './AgentChip.vue';

/** 看板上的一张任务卡片（设计稿第 3 节）。 */
/** fold：已完成列里折在卡片下的步骤和后续任务（设计稿 confirm-attach 第 5 节）。 */
defineProps<{ task: TaskDto; selected?: boolean; fold?: CardFold }>();
const emit = defineEmits<{ open: []; openId: [id: string] }>();
const unfolded = ref(false);
const mark = (t: TaskDto) =>
  t.status === 'done'
    ? '✓'
    : t.status === 'review' && t.parentId
      ? '等你分配'
      : STATUS_LABELS[t.status];

/** 这个任务或它的某个步骤在等你确认。 */
const asking = (t: TaskDto) =>
  t.status === 'in_progress' && (t.question?.status === 'open' || !!t.subtasks?.asking);
</script>

<template>
  <div
    class="tk"
    :class="{ sel: selected, blocked: task.status === 'blocked', ask: asking(task) }"
    data-test="task-card"
    @click="emit('open')"
  >
    <div class="m">
      {{ task.code }} <span class="pri" :class="task.priority">{{ task.priority }}</span>
      <span v-if="task.parentCode" class="parent">↳ {{ task.parentCode }}</span>
      <span v-if="task.paused" class="lease" title="有步骤在等你分配或别的 agent 在做，租约暂停"
        >等步骤</span
      >
      <span
        v-else-if="task.status === 'in_progress'"
        class="lease"
        :class="{ warn: leaseLeftMin(task.leaseExpiresAt) < 10 }"
        >剩 {{ leaseLeftMin(task.leaseExpiresAt) }} 分</span
      >
    </div>
    <div class="t">{{ task.title }}</div>
    <div v-if="asking(task)" class="askt" data-test="card-ask">
      等你确认<template v-if="task.question?.status === 'open'">
        · {{ task.question.items.length }} 个问题</template
      ><template v-else> · 在某个步骤上</template>
    </div>
    <div class="m">
      <template v-if="task.claimedByAgentId">
        <AgentChip :id="task.claimedByAgentId" :name="agentName(task.claimedByAgentId)" />
        <template v-if="task.status === 'done' && task.doneAt">
          · {{ relTime(task.doneAt) }}</template
        >
      </template>
      <template
        v-else-if="
          task.status === 'review' && task.createdBy.type === 'agent' && task.createdBy.agentId
        "
      >
        <AgentChip
          :id="task.createdBy.agentId"
          :name="agentName(task.createdBy.agentId) + ' 提议'"
        />
      </template>
      <template v-else-if="task.assigneeAgentId">
        指派给 <AgentChip :id="task.assigneeAgentId" :name="agentName(task.assigneeAgentId)" />
      </template>
      <template v-else-if="task.status === 'ready'">谁都能领</template>
      <template v-else>你 · {{ relTime(task.updatedAt) }}</template>
    </div>
    <div v-if="task.status === 'in_progress'">
      <div class="p">{{ mdPlain(task.lastProgress) || '刚领取' }}</div>
      <div class="ab-bar" style="margin-top: 5px">
        <b
          :style="{ width: (task.progressPct ?? 0) + '%', background: 'var(--ab-s-in_progress)' }"
        />
      </div>
    </div>
    <div v-else-if="task.status === 'blocked' && task.block" class="p need">
      需要你：{{ task.block.need }}
    </div>
    <div v-else-if="task.status === 'done' && task.report" class="p">
      {{ mdPlain(task.report.summary) }}
    </div>
    <div v-if="task.subtasks?.total" class="m subs" data-test="subtask-count">
      <span class="mini"
        ><b :style="{ width: (task.subtasks.done / task.subtasks.total) * 100 + '%' }"
      /></span>
      步骤 {{ task.subtasks.done }}/{{ task.subtasks.total }}
      <span v-if="task.subtasks.review" class="wait">{{ task.subtasks.review }} 个等你分配</span>
    </div>
    <template v-if="fold && (fold.steps.length || fold.follows.length)">
      <div class="fold" data-test="card-fold" @click.stop="unfolded = !unfolded">
        {{ unfolded ? '▾' : '▸' }}
        <template v-if="fold.steps.length">{{ fold.steps.length }} 个步骤</template>
        <template v-if="fold.steps.length && fold.follows.length"> · </template>
        <template v-if="fold.follows.length">{{ fold.follows.length }} 个后续任务</template>
      </div>
      <div v-if="unfolded" class="fl" data-test="card-fold-list">
        <div
          v-for="x in fold.steps"
          :key="x.id"
          class="fr"
          :class="{ off: x.status === 'cancelled' }"
          @click.stop="emit('openId', x.id)"
        >
          <span class="c">{{ x.code }}</span>
          <span class="tt">{{ x.title }}</span>
          <span class="ok" :class="{ ns: x.status !== 'done' }">{{ mark(x) }}</span>
        </div>
        <div
          v-for="f in fold.follows"
          :key="f.task.id"
          class="fr"
          :style="{ paddingLeft: 4 + f.depth * 12 + 'px' }"
          data-test="card-follow"
          @click.stop="emit('openId', f.task.id)"
        >
          <span class="c">↳ {{ f.task.code }}</span>
          <span class="tt">{{ f.task.title }}</span>
          <span class="ok" :class="{ ns: f.task.status !== 'done' }">{{ mark(f.task) }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.fold {
  margin-top: 6px;
  padding-top: 5px;
  border-top: 1px dashed var(--ab-line);
  color: var(--ab-brand);
  font-size: 11.5px;
  user-select: none;
}
.fold:hover {
  text-decoration: underline;
}
.fl {
  margin-top: 4px;
  background: #f7f8fa;
  border-radius: 5px;
  padding: 3px 0;
}
.fr {
  display: flex;
  gap: 6px;
  align-items: baseline;
  padding: 3px 4px;
  font-size: 11.5px;
  line-height: 1.4;
}
.fr:hover {
  background: #eef1f6;
}
.fr.off {
  opacity: 0.5;
  text-decoration: line-through;
}
.fr .c {
  color: var(--ab-muted, #8a93a3);
  white-space: nowrap;
}
.fr .tt {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fr .ok {
  color: var(--ab-s-done);
  white-space: nowrap;
}
.fr .ok.ns {
  color: var(--ab-s-review);
}
.tk.ask {
  border: 1.5px solid var(--ab-s-review);
  box-shadow: 0 0 0 3px #ffe8cc;
}
.askt {
  display: inline-block;
  font-size: 11px;
  color: #fff;
  background: var(--ab-s-review);
  border-radius: 4px;
  padding: 0 6px;
  line-height: 18px;
  margin: 2px 0 4px;
}
.tk {
  background: #fff;
  border: 1px solid var(--ab-line);
  border-radius: 7px;
  padding: 8px 9px;
  margin-bottom: 7px;
  font-size: 12px;
  cursor: pointer;
}
.tk:hover {
  box-shadow: 0 2px 8px rgba(20, 30, 50, 0.08);
}
.tk.sel {
  outline: 2px solid var(--ab-brand);
}
.tk.blocked {
  border-color: #ffc9c9;
}
.t {
  font-weight: 600;
  font-size: 13px;
  margin: 3px 0 4px;
  line-height: 1.35;
  word-break: break-word;
}
.m {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ab-muted);
  font-size: 11px;
  min-width: 0;
}
.p {
  color: var(--ab-sub);
  margin-top: 4px;
  line-height: 1.4;
}
.need {
  color: var(--ab-s-blocked);
}
.pri {
  font-size: 10px;
  font-weight: 700;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid;
}
.pri.P0 {
  color: #e03131;
  border-color: #ffc9c9;
  background: #fff5f5;
}
.pri.P1 {
  color: #f08c00;
  border-color: #ffe8cc;
  background: #fff9db;
}
.pri.P2 {
  color: #868e96;
  border-color: #e9ecef;
  background: #f8f9fa;
}
.lease {
  margin-left: auto;
}
.parent {
  color: var(--ab-muted);
}
.subs {
  margin-top: 5px;
}
.mini {
  display: inline-block;
  width: 46px;
  height: 5px;
  background: var(--ab-line);
  border-radius: 3px;
  overflow: hidden;
}
.mini b {
  display: block;
  height: 100%;
  background: var(--ab-s-done);
}
.wait {
  color: var(--ab-s-review);
}
.lease.warn {
  color: var(--ab-s-review);
}
</style>
