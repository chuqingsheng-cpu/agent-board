import type { TaskStatus } from '@ab/shared';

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
  kind: 'blocked' | 'review' | 'lease';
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
}

export interface Overview {
  totals: {
    inProgress: number;
    blocked: number;
    review: number;
    doneToday: number;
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

export type { TaskStatus };

export interface TaskDto {
  id: string;
  code: string;
  projectId: string;
  parentId: string | null;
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
  } | null;
  block: { reason: string; need: string } | null;
  createdBy: { type: 'human' | 'agent'; agentId: string | null };
  approvedAt: string | null;
  doneAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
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
}
