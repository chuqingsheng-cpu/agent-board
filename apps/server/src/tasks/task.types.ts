import type { ActorType, SubtaskMode, TaskQuestion, TaskStatus } from '@ab/shared';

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
  /** 父任务（这是子任务时） */
  parent_id: string | null;
  parent_seq: string | number | null;
  sub_no: number | null;
  /** 自动开始拆出来的：只归领着父任务的 agent */
  sub_auto: boolean;
  /** 从哪个任务引出的提议（完成报告里的后续任务、propose_task 的来源） */
  origin_task_id: string | null;
  /** 拆子任务的模式；空 = 跟项目走 */
  subtask_mode: SubtaskMode | null;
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
  question: TaskQuestion | null;
  created_by_type: 'human' | 'agent';
  created_by_agent_id: string | null;
  approved_at: Date | null;
  done_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  /** 列表查询带上的：子任务计数、是否在等子任务（见 SUB_COLUMNS） */
  sub_total?: number;
  sub_done?: number;
  sub_open?: number;
  sub_review?: number;
  sub_asking?: number;
  paused?: boolean;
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
  acceptanceResults?: { item: string; pass: boolean; note?: string }[];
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
  /** 从哪个任务引出的 */
  originId?: string | null;
  subtaskMode?: SubtaskMode | null;
}

export const taskCode = (seq: string | number) => `T-${String(seq).padStart(4, '0')}`;

/** 任务编号：普通任务 T-0051，子任务 T-0051-3。 */
export const codeOf = (t: {
  seq: string | number;
  parent_seq?: string | number | null;
  sub_no?: number | null;
}) =>
  t.parent_seq != null && t.sub_no != null
    ? `${taskCode(t.parent_seq)}-${t.sub_no}`
    : taskCode(t.seq);
