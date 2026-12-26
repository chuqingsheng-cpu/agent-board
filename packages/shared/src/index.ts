/** 任务状态。流转规则在 S2 的 transitions.ts 里实现。 */
export const TASK_STATUSES = [
  'draft',
  'review',
  'ready',
  'in_progress',
  'blocked',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  draft: '草稿',
  review: '待审核',
  ready: '可领取',
  in_progress: '进行中',
  blocked: '受阻',
  done: '已完成',
  cancelled: '已取消',
};

/** 领取后的租约时长（分钟），每次报进度续约。 */
export const LEASE_MINUTES = 30;

export * from './transitions.js';
export * from './repo.js';
export * from './schemas.js';
