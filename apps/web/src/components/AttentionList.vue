<script setup lang="ts">
import type { AttentionItem } from '@/api/types';
import { leaseLeftMin } from '@/status';

/** 首页“需要你处理”：受阻、租约快到期、待审核，跨项目（设计稿第 2 节）。 */
defineProps<{ items: AttentionItem[] }>();
const emit = defineEmits<{ open: [item: AttentionItem] }>();

const META = {
  ask: { label: '等你确认', color: 'var(--ab-s-review)', action: '回答' },
  blocked: { label: '受阻', color: 'var(--ab-s-blocked)', action: '处理' },
  lease: { label: '租约将到期', color: 'var(--ab-s-review)', action: '查看' },
  review: { label: '待审核', color: 'var(--ab-s-review)', action: '审核' },
  subtask: { label: '等你分配', color: 'var(--ab-s-review)', action: '分配' },
  paused: { label: '等步骤', color: 'var(--ab-muted)', action: '查看' },
} as const;
</script>

<template>
  <div class="attn ab-card" data-test="attention">
    <template v-if="items.length">
      <div class="hd">
        需要你处理 <span class="badge">{{ items.length }}</span>
        <span class="muted small hint">按紧急程度排</span>
      </div>
      <div v-for="it in items" :key="it.kind + it.taskId" class="it">
        <span class="st" :style="{ background: META[it.kind].color }">{{
          META[it.kind].label
        }}</span>
        <span class="sub where">{{ it.projectName }} · {{ it.code }}</span>
        <span class="what">
          {{ it.title
          }}<template v-if="it.kind === 'blocked' && it.need"
            >：<b>{{ it.need }}</b></template
          >
          <span v-else-if="it.kind === 'ask'" class="muted">
            · {{ it.agentName }} 问了 {{ it.questionCount }} 个问题
          </span>
          <span v-else-if="it.kind === 'review'" class="muted">
            · {{ it.proposedBy ? `${it.proposedBy} 提议` : '你的草稿' }}
          </span>
          <span v-else-if="it.kind === 'subtask'" class="muted">
            · {{ it.parentTitle }} 的一个步骤，{{ it.proposedBy ?? '你' }} 拆的
          </span>
          <span v-else-if="it.kind === 'paused'" class="muted">
            · 在等步骤超过一天了，{{ it.agentName }} 的租约一直暂停
          </span>
          <span v-else-if="it.kind === 'lease'" class="muted">
            · {{ it.agentName }} 的租约剩 {{ leaseLeftMin(it.leaseExpiresAt) }} 分钟
          </span>
        </span>
        <el-button size="small" @click="emit('open', it)">{{ META[it.kind].action }}</el-button>
      </div>
    </template>
    <div v-else class="hd ok">✓ 没有要你处理的事</div>
  </div>
</template>

<style scoped>
.attn {
  margin-bottom: 14px;
}
.hd {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--ab-line2);
  font-weight: 600;
}
.hd.ok {
  border: 0;
  font-weight: 400;
  color: var(--ab-s-done);
}
.badge {
  font-size: 11px;
  padding: 0 7px;
  border-radius: 4px;
  background: #fff0f0;
  color: var(--ab-s-blocked);
}
.hint {
  margin-left: auto;
  font-weight: 400;
}
.it {
  display: grid;
  grid-template-columns: 88px 140px 1fr auto;
  gap: 10px;
  align-items: center;
  padding: 9px 14px;
  border-bottom: 1px solid var(--ab-line2);
  font-size: 13px;
}
.it:last-child {
  border-bottom: 0;
}
.st {
  display: inline-flex;
  justify-content: center;
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 10px;
  color: #fff;
  white-space: nowrap;
}
.where {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 767px) {
  .it {
    grid-template-columns: auto 1fr;
  }
  .where,
  .it .el-button {
    display: none;
  }
}
</style>
