import { STATUS_LABELS, type TaskStatus } from '@ab/shared';
import type { ProjectState } from './api/types';

export { STATUS_LABELS };

export const statusColor = (s: TaskStatus) => `var(--ab-s-${s})`;

/** 项目卡片和侧栏的状态点（设计稿第 1、2 节）。 */
export const PROJECT_STATE: Record<ProjectState, { color: string; label: (n: number) => string }> =
  {
    blocked: { color: 'var(--ab-s-blocked)', label: (n) => `${n} 个受阻，等你处理` },
    review: { color: 'var(--ab-s-review)', label: (n) => `${n} 个待你审核` },
    active: { color: 'var(--ab-s-done)', label: () => '正在推进' },
    idle: { color: '#ced4da', label: () => '没人在做' },
    paused: { color: '#ced4da', label: () => '已暂停，agent 领不到任务' },
  };

/** “12 分钟前”这种相对时间。 */
export function relTime(iso: string | Date, now = Date.now()): string {
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.round(h / 24);
  return d < 7
    ? `${d} 天前`
    : new Date(iso).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
}

/** 租约还剩几分钟。 */
export const leaseLeftMin = (iso: string | null, now = Date.now()) =>
  iso ? Math.max(0, Math.round((new Date(iso).getTime() - now) / 60_000)) : 0;

/** agent 头像颜色：按 id 固定一种。 */
const AVATAR = ['#e8590c', '#0c8599', '#6741d9', '#2b8a3e', '#c2255c', '#1864ab'];
export function avatarColor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}
