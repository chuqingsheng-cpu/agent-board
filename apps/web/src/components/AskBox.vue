<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { reactive, ref, watch } from 'vue';
import { api } from '@/api/http';
import type { TaskDto } from '@/api/types';
import { relTime } from '@/status';
import { agentName } from '@/store';
import MdView from './MdView.vue';

/**
 * agent 在等你确认的问题：单选、多选、填空，答完点“发给 agent”（设计稿 confirm-attach-design 第 3 节）。
 * 详情弹窗和“等你确认”页共用。
 */
const props = defineProps<{ task: TaskDto }>();
const emit = defineEmits<{ answered: [t: TaskDto] }>();

type Ans = { choice: string; choices: string[]; text: string };
const ans = reactive<Record<string, Ans>>({});
const sending = ref(false);

watch(
  () => props.task.question?.id,
  () => {
    for (const k of Object.keys(ans)) delete ans[k];
    for (const item of props.task.question?.items ?? []) {
      // 单选默认选上 agent 推荐的
      const rec = item.options.find((o) => o.recommended)?.label ?? '';
      ans[item.id] = { choice: item.multiple ? '' : rec, choices: [], text: '' };
    }
  },
  { immediate: true },
);

async function send() {
  const q = props.task.question!;
  const answers = q.items.map((item) => {
    const a = ans[item.id];
    const choices = item.multiple ? a.choices : a.choice ? [a.choice] : [];
    return { id: item.id, choices, text: a.text.trim() };
  });
  const miss = answers.find((a) => !a.choices.length && !a.text);
  if (miss) return ElMessage.error(`第 ${miss.id} 个问题还没回答`);
  sending.value = true;
  try {
    const r = await api<{ task: TaskDto }>(`/api/admin/tasks/${props.task.id}/answer`, {
      body: { questionId: q.id, answers },
    });
    ElMessage.success('已发给 agent');
    emit('answered', r.task);
  } catch (e) {
    ElMessage.error((e as Error).message);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <div v-if="task.question?.status === 'open'" class="askbox" data-test="ask-box">
    <div class="h">
      ❓ {{ agentName(task.claimedByAgentId) }} 在等你确认
      <span class="small muted">· {{ relTime(task.question.askedAt) }}</span>
    </div>
    <MdView v-if="task.question.intro" :text="task.question.intro" />
    <div v-for="item in task.question.items" :key="item.id" class="q" data-test="ask-item">
      <div class="qt">
        <span v-if="task.question.items.length > 1">{{ item.id }}. </span>
        <MdView :text="item.text" compact />
        <span v-if="item.multiple" class="small muted">（可多选）</span>
      </div>
      <el-radio-group
        v-if="item.options.length && !item.multiple"
        v-model="ans[item.id].choice"
        class="opts"
      >
        <el-radio v-for="o in item.options" :key="o.label" :value="o.label" border class="opt">
          {{ o.label }}<span v-if="o.recommended" class="rec">agent 推荐</span>
          <div v-if="o.note" class="note">{{ o.note }}</div>
        </el-radio>
      </el-radio-group>
      <el-checkbox-group
        v-else-if="item.options.length"
        v-model="ans[item.id].choices"
        class="opts"
      >
        <el-checkbox v-for="o in item.options" :key="o.label" :value="o.label" border class="opt">
          {{ o.label }}<span v-if="o.recommended" class="rec">agent 推荐</span>
          <div v-if="o.note" class="note">{{ o.note }}</div>
        </el-checkbox>
      </el-checkbox-group>
      <el-input
        v-if="item.allowText || !item.options.length"
        v-model="ans[item.id].text"
        type="textarea"
        :autosize="{ minRows: 1, maxRows: 6 }"
        :placeholder="item.options.length ? '补充说明（可选）' : '写你的回答'"
        data-test="ask-text"
      />
    </div>
    <div class="ft">
      <el-button type="warning" :loading="sending" data-test="ask-send" @click="send"
        >发给 agent</el-button
      >
      <span class="small muted">发出后 agent 拿到答案接着做</span>
    </div>
  </div>
</template>

<style scoped>
.askbox {
  border: 1.5px solid var(--ab-s-review);
  background: #fff4e6;
  border-radius: 10px;
  padding: 12px 14px;
}
.h {
  font-weight: 700;
  color: var(--ab-s-review);
  margin-bottom: 6px;
}
.q {
  background: #fff;
  border: 1px solid #ffd8a8;
  border-radius: 8px;
  padding: 10px 12px;
  margin-top: 8px;
}
.qt {
  font-weight: 600;
  margin-bottom: 6px;
}
.opts {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  margin-bottom: 6px;
}
.opt {
  margin: 0 !important;
  height: auto !important;
  padding: 6px 10px !important;
  white-space: normal;
  width: 100%;
}
.rec {
  font-size: 11px;
  color: var(--ab-s-done);
  margin-left: 6px;
}
.note {
  font-size: 12px;
  color: var(--ab-muted);
  font-weight: 400;
}
.ft {
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 10px;
}
</style>
