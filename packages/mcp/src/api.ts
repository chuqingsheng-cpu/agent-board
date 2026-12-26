/**
 * agent 接口（/api/agent/*）的形状。MCP 工具只依赖这个接口：
 * 本地 stdio 版用 HTTP 实现（client.ts），服务端远程 /mcp 直接调服务（不走网络）。
 */

export type TaskStatus =
  'draft' | 'review' | 'ready' | 'in_progress' | 'blocked' | 'done' | 'cancelled';

export interface Project {
  id: string;
  name: string;
  summary: string;
  repoUrls: string[];
  status: 'active' | 'paused' | 'archived';
}

export interface Task {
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
  leaseExpiresAt: string | null;
  progressPct: number | null;
  lastProgress: string | null;
  report: unknown;
  block: { reason: string; need: string } | null;
  createdBy: { type: 'human' | 'agent'; agentId: string | null };
  updatedAt: string;
  /** 只在 list 里有：你提议的任务被退回时的意见 */
  reviewNote?: string | null;
}

export interface TaskEvent {
  at: string;
  actor: { type: 'human' | 'agent' | 'system'; agentId: string | null };
  type: string;
  from: string | null;
  to: string | null;
  message: string | null;
}

export interface CompleteInput {
  summary: string;
  details?: string;
  links?: string[];
  tests?: string;
  followups?: string[];
}

export interface ProposeInput {
  project?: string;
  repoUrl?: string;
  title: string;
  description?: string;
  acceptance?: string;
  priority?: 'P0' | 'P1' | 'P2';
  labels?: string[];
  /** 来源任务：id 或编号 T-0042 */
  parent?: string;
}

/** 任务参数都可以是 id，也可以是编号 T-0042。 */
export interface BoardApi {
  me(): Promise<{ id: string; name: string; kind: string; projectIds: string[] }>;
  listProjects(): Promise<{ projects: Project[] }>;
  listTasks(q: { project?: string; repoUrl?: string; status?: string }): Promise<{
    project: Project | null;
    tasks: Task[];
  }>;
  getTask(task: string): Promise<{ task: Task; project: Project; events: TaskEvent[] }>;
  claim(task: string): Promise<{ task: Task }>;
  progress(task: string, body: { message: string; percent?: number }): Promise<{ task: Task }>;
  complete(task: string, body: CompleteInput): Promise<{ task: Task; proposed: Task[] }>;
  block(task: string, body: { reason: string; need: string }): Promise<{ task: Task }>;
  release(task: string, reason?: string): Promise<{ task: Task }>;
  comment(task: string, body: string): Promise<{ ok: true }>;
  propose(body: ProposeInput): Promise<{ task: Task }>;
}

/** 接口报错：带状态码、错误码；找不到项目时带上你能进的项目列表。 */
export class BoardError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly projects?: Project[],
  ) {
    super(message);
    this.name = 'BoardError';
  }
}
