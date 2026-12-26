import type { ActorType, TaskStatus } from '@ab/shared';

export interface Actor {
  type: ActorType;
  /** agent 的 id；你（管理员）和系统不填。 */
  agentId?: string;
}
export const HUMAN: Actor = { type: 'human' };
export const SYSTEM: Actor = { type: 'system' };
export const agentActor = (agentId: string): Actor => ({ type: 'agent', agentId });

export interface TaskRow {
  id: string;
  seq: string | number;
  project_id: string;
  parent_id: string | null;
  title: string;
  description_md: string;
  acceptance_md: string;
  status: TaskStatus;
  priority: 'P0' | 'P1' | 'P2';
  labels: string[];
  assignee_agent_id: string | null;
  claimed_by_agent_id: string | null;
  claimed_at: Date | null;
  lease_expires_at: Date | null;
  progress_pct: number | null;
  last_progress_msg: string | null;
  report: CompletionReport | null;
  block: BlockInfo | null;
  created_by_type: 'human' | 'agent';
  created_by_agent_id: string | null;
  approved_at: Date | null;
  done_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface TaskEventRow {
  id: string | number;
  task_id: string;
  at: Date;
  actor_type: ActorType;
  actor_id: string | null;
  type: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus | null;
  message: string;
  payload: unknown;
}

/** 完成报告：摘要必填，其余选填。 */
export interface CompletionReport {
  summary: string;
  details?: string;
  links?: string[];
  tests?: string;
  followups?: string[];
}

/** 受阻说明：卡在哪、需要你做什么，都必填。 */
export interface BlockInfo {
  reason: string;
  need: string;
}

export interface NewTask {
  projectId: string;
  title: string;
  descriptionMd?: string;
  acceptanceMd?: string;
  priority?: 'P0' | 'P1' | 'P2';
  labels?: string[];
  assigneeAgentId?: string | null;
  parentId?: string | null;
}

export const taskCode = (seq: string | number) => `T-${String(seq).padStart(4, '0')}`;
