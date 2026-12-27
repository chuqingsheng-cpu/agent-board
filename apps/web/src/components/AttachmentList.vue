<script setup lang="ts">
import { ATTACHMENTS_PER_TASK, ATTACHMENT_MAX_BYTES } from '@ab/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, ref } from 'vue';
import { api, uploadAttachment } from '@/api/http';
import type { AttachmentDto } from '@/api/types';
import { relTime } from '@/status';
import { agentName } from '@/store';
import MdView from './MdView.vue';

/** 任务附件：列表、上传、粘贴大段文字、查看、下载、删除（设计稿 confirm-attach 第 6 节）。 */
const props = defineProps<{ taskId: string; items: AttachmentDto[]; readonly?: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const fmtSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
const ext = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? 'FILE').toUpperCase();
const isImage = (a: AttachmentDto) => /^image\/(png|jpeg|gif|webp)$/.test(a.mime);
const isMd = (a: AttachmentDto) => /\.(md|markdown)$/i.test(a.name) || a.mime === 'text/markdown';
const url = (a: AttachmentDto, download = false) =>
  `/api/admin/attachments/${a.id}${download ? '?download=1' : ''}`;
const full = computed(() => props.items.length >= ATTACHMENTS_PER_TASK);

const busy = ref(false);
const picker = ref<HTMLInputElement>();
async function upload(files: { blob: Blob; name: string }[]) {
  busy.value = true;
  try {
    for (const f of files) {
      if (f.blob.size > ATTACHMENT_MAX_BYTES) {
        ElMessage.error(`${f.name} 超过 4 MB，没有上传`);
        continue;
      }
      await uploadAttachment(props.taskId, f.blob, f.name);
    }
  } catch (e) {
    ElMessage.error((e as Error).message);
  } finally {
    busy.value = false;
    emit('changed');
  }
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])].map((f) => ({ blob: f as Blob, name: f.name }));
  input.value = '';
  if (files.length) void upload(files);
}

const pasting = ref(false);
const paste = ref({ name: '', text: '' });
function openPaste() {
  paste.value = { name: '说明.md', text: '' };
  pasting.value = true;
}
async function savePaste() {
  let name = paste.value.name.trim() || '说明.md';
  if (!/\.[a-z0-9]+$/i.test(name)) name += '.md';
  if (!paste.value.text.trim()) return ElMessage.warning('先粘贴内容');
  pasting.value = false;
  await upload([{ blob: new Blob([paste.value.text], { type: 'text/markdown' }), name }]);
}

const viewing = ref<AttachmentDto | null>(null);
const viewText = ref('');
async function view(a: AttachmentDto) {
  viewing.value = a;
  viewText.value = '';
  if (a.text) {
    const res = await fetch(url(a), { credentials: 'same-origin' });
    viewText.value = res.ok ? await res.text() : '读不出来';
  }
}

async function remove(a: AttachmentDto) {
  try {
    await ElMessageBox.confirm(`删掉附件 ${a.name}？删了就找不回来了。`, '删除附件', {
      confirmButtonText: '删除',
      cancelButtonText: '不删',
      type: 'warning',
    });
  } catch {
    return;
  }
  try {
    await api(`/api/admin/attachments/${a.id}`, { method: 'DELETE' });
    emit('changed');
  } catch (e) {
    ElMessage.error((e as Error).message);
  }
}
</script>

<template>
  <div class="att" data-test="attachments">
    <div v-for="a in items" :key="a.id" class="ar" data-test="att-row">
      <span class="badge" :class="{ img: isImage(a), md: isMd(a) }">{{ ext(a.name) }}</span>
      <span class="nm">
        <span class="n">{{ a.name }}</span>
        <span class="small muted"
          >{{ a.by.type === 'agent' && a.by.agentId ? agentName(a.by.agentId) : '你' }} ·
          {{ fmtSize(a.size) }} · {{ relTime(a.createdAt) }}</span
        >
      </span>
      <a v-if="a.text || isImage(a)" data-test="att-view" @click="view(a)">查看</a>
      <a :href="url(a, true)" data-test="att-download">下载</a>
      <a v-if="!readonly" class="del" data-test="att-delete" @click="remove(a)">删除</a>
    </div>
    <div v-if="!items.length" class="small muted">还没有附件。</div>
    <div v-if="!readonly" class="acts">
      <el-button
        size="small"
        :loading="busy"
        :disabled="full"
        data-test="att-upload"
        @click="picker?.click()"
        >＋ 上传文件</el-button
      >
      <el-button size="small" :disabled="full || busy" data-test="att-paste" @click="openPaste"
        >＋ 粘贴大段文字</el-button
      >
      <span class="small muted">{{
        full ? `最多 ${ATTACHMENTS_PER_TASK} 个` : '每个最大 4 MB'
      }}</span>
      <input ref="picker" type="file" multiple hidden data-test="att-input" @change="onPick" />
    </div>

    <el-dialog v-model="pasting" title="粘贴大段文字" width="640px" append-to-body>
      <el-input
        v-model="paste.name"
        placeholder="文件名"
        data-test="paste-name"
        style="margin-bottom: 8px"
      />
      <el-input
        v-model="paste.text"
        type="textarea"
        :rows="14"
        placeholder="粘贴进来，存成一个 Markdown 附件"
        data-test="paste-text"
      />
      <template #footer>
        <el-button @click="pasting = false">取消</el-button>
        <el-button type="primary" data-test="paste-save" @click="savePaste">存成附件</el-button>
      </template>
    </el-dialog>

    <el-dialog
      :model-value="!!viewing"
      :title="viewing?.name"
      width="860px"
      append-to-body
      class="att-view"
      @close="viewing = null"
    >
      <template v-if="viewing">
        <img v-if="isImage(viewing)" :src="url(viewing)" :alt="viewing.name" class="pic" />
        <div v-else-if="isMd(viewing)" class="mdbox"><MdView :text="viewText" /></div>
        <pre v-else class="txt" data-test="att-text">{{ viewText }}</pre>
      </template>
      <template #footer>
        <a v-if="viewing" :href="url(viewing, true)" class="dl">下载</a>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.ar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid var(--ab-line);
  font-size: 13px;
}
.ar a {
  color: var(--ab-brand);
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
}
.ar a.del {
  color: var(--ab-sub);
}
.ar a.del:hover {
  color: #d03050;
}
.badge {
  flex: none;
  width: 38px;
  text-align: center;
  font-size: 10.5px;
  font-weight: 600;
  border-radius: 4px;
  padding: 3px 0;
  background: #eef1f5;
  color: #5b6475;
}
.badge.md {
  background: #e8efff;
  color: var(--ab-brand);
}
.badge.img {
  background: #e7f6ec;
  color: #2a8a4a;
}
.nm {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.nm .n {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.acts {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.pic {
  max-width: 100%;
  display: block;
  margin: 0 auto;
}
.txt {
  white-space: pre-wrap;
  word-break: break-word;
  font:
    12.5px ui-monospace,
    SFMono-Regular,
    Menlo,
    Consolas,
    monospace;
  max-height: 70vh;
  overflow: auto;
  margin: 0;
}
.mdbox {
  max-height: 70vh;
  overflow: auto;
}
.dl {
  color: var(--ab-brand);
}
</style>
