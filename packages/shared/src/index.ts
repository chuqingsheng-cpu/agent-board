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

/** 拆子任务的模式：不允许 / 自动开始（agent 自己做）/ 等我分配。 */
export const SUBTASK_MODES = ['off', 'auto', 'review'] as const;
export type SubtaskMode = (typeof SUBTASK_MODES)[number];
export const SUBTASK_MODE_LABELS: Record<SubtaskMode, string> = {
  off: '不允许',
  auto: '自动开始',
  review: '等我分配',
};
/** 每个父任务最多拆这么多子任务。 */
export const MAX_SUBTASKS = 20;
/** 父任务因为等子任务暂停计时超过这么多小时，提醒你看一眼。 */
export const PAUSE_WARN_HOURS = 24;

/** 领取后的租约时长（分钟），每次报进度续约。 */
export const LEASE_MINUTES = 30;

export * from './transitions.js';
export * from './repo.js';
export * from './schemas.js';
