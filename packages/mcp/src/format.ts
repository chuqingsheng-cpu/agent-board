import type { Attachment, Project, SubtaskMode, Task, TaskEvent, TaskQuestion } from './api.js';

export const MODE_LABEL: Record<SubtaskMode, string> = {
  off: '不允许拆子任务',
  auto: '自动开始（你拆的子任务直接归你做）',
  review: '等人分配（你拆的子任务要人审核、分配后才能做）',
};

/** 给 agent 和命令行看的文本格式。 */
export const STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  review: '待审核',
  ready: '可领取',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
};

export const projectLine = (p: Project) =>
  `- ${p.name}（id ${p.id}）${p.status === 'paused' ? '［已暂停，领不到新任务］' : ''}${
    p.repoUrls.length ? ` 仓库：${p.repoUrls.join('、')}` : ''
  }${p.summary ? ` — ${p.summary}` : ''}`;

export function taskLine(t: Task, me?: string) {
  const bits = [`${t.code}`, `［${STATUS_LABEL[t.status] ?? t.status}］`, t.priority, t.title];
  if (t.status === 'ready' && t.assigneeAgentId)
    bits.push(t.assigneeAgentId === me ? '（指派给你）' : '（指派给别人）');
  if (t.status === 'in_progress' && t.lastProgress) bits.push(`— 最新进度：${t.lastProgress}`);
  if (t.status === 'blocked' && t.block) bits.push(`— 卡在：${t.block.reason}`);
  if (t.reviewNote) bits.push(`— 审核意见：${t.reviewNote}`);
  if (t.question?.status === 'open') bits.push('— 在等人确认，用 wait_for_answer 等回复');
  else if (t.question?.status === 'answered' && !t.question.seenAt)
    bits.push('— 人回答了你的问题，用 wait_for_answer 取回答');
  if (t.parentCode) bits.push(`（${t.parentCode} 的子任务）`);
  const s = t.subtasks;
  if (s && s.total) {
    let line = `— 子任务 ${s.done}/${s.total} 完成`;
    if (t.status === 'in_progress' && !s.open) line += '，都了结了，可以交这个任务的报告';
    else if (t.paused) line += '，在等人分配或别的 agent 做，租约暂停';
    bits.push(line);
  }
  return bits.join(' ');
}

export function taskFull(
  t: Task,
  project?: Project,
  events: TaskEvent[] = [],
  extra: { subtaskMode?: SubtaskMode; subtasks?: Task[]; attachments?: Attachment[] } = {},
) {
  const lines = [
    `${t.code} ${t.title}`,
    `状态：${STATUS_LABEL[t.status] ?? t.status} · 优先级 ${t.priority}${project ? ` · 项目 ${project.name}` : ''}`,
    `id：${t.id}`,
  ];
  if (t.parentCode) lines.push(`这是 ${t.parentCode} 的子任务。交报告时要逐条写验收结果。`);
  if (t.labels.length) lines.push(`标签：${t.labels.join('、')}`);
  if (t.leaseExpiresAt && t.status === 'in_progress')
    lines.push(`租约到：${t.leaseExpiresAt}（报进度会续约）`);
  if (t.lastProgress)
    lines.push(
      `最新进度：${t.lastProgress}${t.progressPct != null ? `（${t.progressPct}%）` : ''}`,
    );
  if (t.block) lines.push(`受阻：${t.block.reason}\n需要人做：${t.block.need}`);
  if (t.question && t.question.status !== 'cancelled') lines.push('', questionText(t.question));
  lines.push(
    '',
    '## 说明',
    t.description || '（没写）',
    '',
    '## 验收标准',
    t.acceptance || '（没写）',
  );
  if (extra.attachments?.length) {
    lines.push(
      '',
      '## 附件',
      ...extra.attachments.map(attachmentLine),
      '用 read_attachment 读附件（文本类直接给内容，别的给下载地址）。',
    );
  }
  if (!t.parentCode && extra.subtaskMode) {
    lines.push('', '## 子任务', `模式：${MODE_LABEL[extra.subtaskMode]}`);
    const subs = extra.subtasks ?? [];
    if (subs.length) lines.push(...subs.map((x) => `- ${taskLine(x)}`));
    else if (extra.subtaskMode !== 'off')
      lines.push('还没有子任务。大任务可以用 create_subtask 先拆开，每个写清要求和验收标准。');
  }
  const notes = events.filter(
    (e) =>
      e.message &&
      (['comment', 'resume', 'reopen', 'reject'].includes(e.type) ||
        (e.type === 'subtask' && e.actor.type === 'human')),
  );
  if (notes.length) {
    lines.push('', '## 人留下的话（最近的在后）');
    for (const e of notes.slice(-10))
      lines.push(`- ${e.at} ${e.actor.type === 'human' ? '人' : 'agent'}：${e.message}`);
  }
  return lines.join('\n');
}

/** 问题和回答写成给 agent 看的文字。 */
export function questionText(q: TaskQuestion): string {
  const lines = [q.status === 'open' ? '## 在等人确认的问题' : '## 人对你问题的回答'];
  if (q.intro) lines.push(q.intro);
  for (const item of q.items) {
    lines.push(`${item.id}. ${item.text}`);
    const a = q.answers?.find((x) => x.id === item.id);
    if (a) {
      if (a.choices.length) lines.push(`   答：${a.choices.join('、')}`);
      if (a.text) lines.push(`   ${a.choices.length ? '补充' : '答'}：${a.text}`);
    } else {
      for (const o of item.options)
        lines.push(
          `   - ${o.label}${o.recommended ? '（你推荐的）' : ''}${o.note ? `：${o.note}` : ''}`,
        );
    }
  }
  return lines.join('\n');
}

export const fmtSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

/** 附件一行：名字、大小、谁加的。 */
export function attachmentLine(a: Attachment) {
  return `- ${a.name}（${fmtSize(a.size)}，${a.by.type === 'human' ? '人' : 'agent'}加的${a.text ? '' : '，非文本'}）id：${a.id}`;
}
