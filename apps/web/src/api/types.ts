import type { SubtaskMode, TaskStatus } from '@ab/shared';
export type { AttachmentDto } from '@ab/shared';

export type ProjectState = 'blocked' | 'review' | 'active' | 'idle' | 'paused';

export interface WorkingItem {
  taskId: string;
  code: string;
  title: string;
  progress: string | null;
  progressPct: number | null;
  leaseExpiresAt: string;
  agent: { id: string; name: string; kind: string };
}

export interface ProjectCard {
  id: string;
  name: string;
  summary: string;
  status: 'active' | 'paused' | 'archived';
  state: ProjectState;
  counts: Record<
    'draft' | 'review' | 'ready' | 'inProgress' | 'blocked' | 'done' | 'cancelled',
    number
  >;
  doneToday: number;
  completionRate: number;
  working: WorkingItem[];
  lastEvent: { at: string; type: string; message: string; code: string; actor: string } | null;
}

export interface AttentionItem {
  kind: 'ask' | 'blocked' | 'review' | 'subtask' | 'paused' | 'lease';
  /** kind=ask：几个问题 */
  questionCount?: number;
  taskId: string;
  code: string;
  projectId: string;
  projectName: string;
  title: string;
  priority: 'P0' | 'P1' | 'P2';
  need: string | null;
  proposedBy: string | null;
  agentName: string | null;
  leaseExpiresAt: string | null;
  parentTitle?: string | null;
}

export interface Overview {
  totals: {
    inProgress: number;
    blocked: number;
    review: number;
    doneToday: number;
    /** 在等你确认的任务数 */
    asking?: number;
    agentsOnline: number;
    agentsTotal: number;
  };
  attention: AttentionItem[];
  projects: ProjectCard[];
}

export interface BoardEvent {
  kind: 'task' | 'project' | 'agent';
  type: string;
  taskId?: string;
  taskCode?: string;
  taskTitle?: string;
  projectId?: string;
  agentId?: string;
  agentName?: string;
  actorType?: 'human' | 'agent' | 'system';
  message?: string;
  at: string;
}

export type { SubtaskMode, TaskStatus };

export interface TaskDto {
  id: string;
  code: string;
  projectId: string;
  /** 父任务（这是子任务时） */
  parentId: string | null;
  parentCode: string | null;
  subNo: number | null;
  /** 自动开始拆出来的 */
  subAuto: boolean;
  /** 从哪个任务引出的提议 */
  originId: string | null;
  /** 空 = 跟项目走 */
  subtaskMode: SubtaskMode | null;
  title: string;
  description: string;
  acceptance: string;
  status: TaskStatus;
  priority: 'P0' | 'P1' | 'P2';
  labels: string[];
  assigneeAgentId: string | null;
  claimedByAgentId: string | null;
  claimedAt: string | null;
  leaseExpiresAt: string | null;
  progressPct: number | null;
  lastProgress: string | null;
  report: {
    summary: string;
    details?: string;
    links?: string[];
    tests?: string;
    followups?: string[];
    acceptanceResults?: { item: string; pass: boolean; note?: string }[];
  } | null;
  block: { reason: string; need: string } | null;
  /** agent 提的、等你确认的问题（一个任务同时只有一个） */
  question?: TaskQuestion | null;
  createdBy: { type: 'human' | 'agent'; agentId: string | null };
  approvedAt: string | null;
  doneAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** 列表里有：子任务计数 */
  subtasks?: { total: number; done: number; open: number; review: number; asking?: number };
  /** 在等子任务（等你分配或别的 agent 在做），租约暂停 */
  paused?: boolean;
}

export interface TaskQuestion {
  id: string;
  agentId: string;
  intro: string;
  items: {
    id: string;
    text: string;
    options: { label: string; note?: string; recommended?: boolean }[];
    multiple: boolean;
    allowText: boolean;
  }[];
  status: 'open' | 'answered' | 'cancelled';
  askedAt: string;
  answers?: { id: string; choices: string[]; text: string }[];
  answeredAt?: string;
  seenAt?: string;
}

export interface EventDto {
  id: string;
  at: string;
  actor: { type: 'human' | 'agent' | 'system'; agentId: string | null };
  type: string;
  from: TaskStatus | null;
  to: TaskStatus | null;
  message: string;
  payload: unknown;
}

export interface AgentDto {
  id: string;
  name: string;
  kind: string;
  projectIds: string[];
  token: string | null;
  lastSeenAt: string | null;
  online: boolean;
  disabled: boolean;
  createdAt: string;
  currentTaskIds?: string[];
  completedCount?: number;
}

export interface ProjectDto {
  id: string;
  name: string;
  summary: string;
  repoUrls: string[];
  status: 'active' | 'paused' | 'archived';
  subtaskMode: SubtaskMode;
}

/** 看板已完成列里折在卡片下的步骤和后续任务。 */
export interface CardFold {
  steps: TaskDto[];
  follows: { task: TaskDto; depth: number }[];
}
