import type { TaskStatus } from './index.js';

/** 谁在操作：你（网页管理员）、agent、系统（租约过期定时任务）。 */
export type ActorType = 'human' | 'agent' | 'system';

/** 会改变任务状态的动作。每个动作对应一种事件类型。 */
export type TaskAction =
  | 'submit' // 草稿 → 待审核
  | 'publish' // 草稿 → 可领取（你直接发布）
  | 'approve' // 待审核 → 可领取
  | 'reject' // 待审核 → 草稿（附意见）
  | 'unpublish' // 可领取 → 草稿
  | 'claim' // 可领取 → 进行中
  | 'complete' // 进行中 → 已完成
  | 'block' // 进行中 → 受阻
  | 'release' // 进行中 → 可领取（agent 主动放弃）
  | 'take_back' // 进行中 → 可领取（你收回）
  | 'lease_expired' // 进行中 → 可领取（系统）
  | 'resume' // 受阻 → 可领取
  | 'reopen' // 已完成 → 可领取
  | 'finish' // 进行中/受阻 → 已完成（你强制完成，没做完的子任务一起取消）
  | 'cancel'; // 草稿/待审核/可领取/进行中/受阻 → 已取消

export interface TransitionRule {
  action: TaskAction;
  actor: ActorType;
  from: readonly TaskStatus[];
  to: TaskStatus;
}

/**
 * 状态流转表（方案 v2 第 1 节）。服务端所有状态变化都只能走这张表，
 * 不在表里的组合一律拒绝。
 */
export const TRANSITIONS: readonly TransitionRule[] = [
  { action: 'submit', actor: 'human', from: ['draft'], to: 'review' },
  { action: 'publish', actor: 'human', from: ['draft'], to: 'ready' },
  { action: 'approve', actor: 'human', from: ['review'], to: 'ready' },
  { action: 'reject', actor: 'human', from: ['review'], to: 'draft' },
  { action: 'unpublish', actor: 'human', from: ['ready'], to: 'draft' },
  { action: 'take_back', actor: 'human', from: ['in_progress'], to: 'ready' },
  { action: 'resume', actor: 'human', from: ['blocked'], to: 'ready' },
  { action: 'reopen', actor: 'human', from: ['done'], to: 'ready' },
  { action: 'finish', actor: 'human', from: ['in_progress', 'blocked'], to: 'done' },
  {
    action: 'cancel',
    actor: 'human',
    from: ['draft', 'review', 'ready', 'in_progress', 'blocked'],
    to: 'cancelled',
  },
  { action: 'claim', actor: 'agent', from: ['ready'], to: 'in_progress' },
  { action: 'complete', actor: 'agent', from: ['in_progress'], to: 'done' },
  { action: 'block', actor: 'agent', from: ['in_progress'], to: 'blocked' },
  { action: 'release', actor: 'agent', from: ['in_progress'], to: 'ready' },
  { action: 'lease_expired', actor: 'system', from: ['in_progress'], to: 'ready' },
];

export class TransitionError extends Error {
  constructor(
    message: string,
    readonly code: 'not_allowed' | 'not_owner' | 'conflict' | 'not_found' | 'invalid',
  ) {
    super(message);
    this.name = 'TransitionError';
  }
}

/** 查表：这个人能不能从 from 做这个动作。能就返回目标状态，不能就抛 TransitionError。 */
export function resolveTransition(
  actor: ActorType,
  action: TaskAction,
  from: TaskStatus,
): TaskStatus {
  const rule = TRANSITIONS.find((r) => r.action === action && r.actor === actor);
  if (!rule) throw new TransitionError(`${actor} 不能执行 ${action}`, 'not_allowed');
  if (!rule.from.includes(from)) {
    throw new TransitionError(`${action} 不能用在状态 ${from} 上`, 'not_allowed');
  }
  return rule.to;
}

/** agent 能看到的状态：只有审核通过后的任务。草稿、待审核（除了它自己提议的）、已取消都看不到。 */
export const AGENT_VISIBLE_STATUSES: readonly TaskStatus[] = [
  'ready',
  'in_progress',
  'blocked',
  'done',
];
