import type { Project, Task, TaskEvent } from './api.js';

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
  return bits.join(' ');
}

export function taskFull(t: Task, project?: Project, events: TaskEvent[] = []) {
  const lines = [
    `${t.code} ${t.title}`,
    `状态：${STATUS_LABEL[t.status] ?? t.status} · 优先级 ${t.priority}${project ? ` · 项目 ${project.name}` : ''}`,
    `id：${t.id}`,
  ];
  if (t.labels.length) lines.push(`标签：${t.labels.join('、')}`);
  if (t.leaseExpiresAt && t.status === 'in_progress')
    lines.push(`租约到：${t.leaseExpiresAt}（报进度会续约）`);
  if (t.lastProgress)
    lines.push(
      `最新进度：${t.lastProgress}${t.progressPct != null ? `（${t.progressPct}%）` : ''}`,
    );
  if (t.block) lines.push(`受阻：${t.block.reason}\n需要人做：${t.block.need}`);
  lines.push(
    '',
    '## 说明',
    t.description || '（没写）',
    '',
    '## 验收标准',
    t.acceptance || '（没写）',
  );
  const notes = events.filter(
    (e) => e.message && ['comment', 'resume', 'reopen', 'reject'].includes(e.type),
  );
  if (notes.length) {
    lines.push('', '## 人留下的话（最近的在后）');
    for (const e of notes.slice(-10))
      lines.push(`- ${e.at} ${e.actor.type === 'human' ? '人' : 'agent'}：${e.message}`);
  }
  return lines.join('\n');
}
