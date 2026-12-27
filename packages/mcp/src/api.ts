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
  /** 父任务（这是子任务时） */
  parentId: string | null;
  parentCode?: string | null;
  subAuto?: boolean;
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
  /** 子任务计数（列表里有） */
  subtasks?: { total: number; done: number; open: number; review: number };
  /** 在等子任务（等人分配或别的 agent 在做），租约暂停 */
  paused?: boolean;
  /** 等人确认的问题（一个任务同时只有一个） */
  question?: TaskQuestion | null;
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
  /** 逐条验收结果，子任务必填 */
  acceptanceResults?: { item: string; pass: boolean; note?: string }[];
}

export type SubtaskMode = 'off' | 'auto' | 'review';

export interface TaskQuestion {
  id: string;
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

export interface AskInput {
  intro?: string;
  questions: {
    question: string;
    options?: { label: string; note?: string; recommended?: boolean }[];
    multiple?: boolean;
    allowText?: boolean;
  }[];
}

export interface AnswerResult {
  status: 'answered' | 'open' | 'cancelled' | 'none';
  question?: TaskQuestion;
  /** 回答写成的一段话（answered 时有） */
  text?: string;
}

export interface SubtaskInput {
  title: string;
  requirements: string;
  acceptance: string[];
  priority?: 'P0' | 'P1' | 'P2';
  labels?: string[];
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
/** 任务附件。 */
export interface Attachment {
  id: string;
  taskId: string;
  name: string;
  mime: string;
  size: number;
  /** 能当文本读 */
  text: boolean;
  by: { type: 'human' | 'agent'; agentId: string | null };
  createdAt: string;
}

export interface BoardApi {
  me(): Promise<{ id: string; name: string; kind: string; projectIds: string[] }>;
  listProjects(): Promise<{ projects: Project[] }>;
  listTasks(q: { project?: string; repoUrl?: string; status?: string }): Promise<{
    project: Project | null;
    tasks: Task[];
  }>;
  getTask(task: string): Promise<{
    task: Task;
    project: Project;
    events: TaskEvent[];
    subtaskMode?: SubtaskMode;
    subtasks?: Task[];
    attachments?: Attachment[];
  }>;
  claim(task: string): Promise<{ task: Task }>;
  progress(task: string, body: { message: string; percent?: number }): Promise<{ task: Task }>;
  complete(task: string, body: CompleteInput): Promise<{ task: Task; proposed: Task[] }>;
  block(task: string, body: { reason: string; need: string }): Promise<{ task: Task }>;
  release(task: string, reason?: string): Promise<{ task: Task }>;
  comment(task: string, body: string): Promise<{ ok: true }>;
  propose(body: ProposeInput): Promise<{ task: Task }>;
  createSubtask(
    parent: string,
    body: SubtaskInput,
  ): Promise<{ task: Task; mode: 'auto' | 'review' }>;
  ask(task: string, body: AskInput): Promise<{ task: Task }>;
  waitAnswer(task: string, waitSec?: number): Promise<AnswerResult>;
  /** 加附件（最大 4 MB）。 */
  attach(
    task: string,
    file: { name: string; mime?: string; data: Uint8Array },
  ): Promise<{ attachment: Attachment }>;
  /** 读附件（id 或文件名）：文本类给 text，别的给下载地址 url。 */
  readAttachment(
    task: string,
    attachment: string,
  ): Promise<{ attachment: Attachment; text?: string; url?: string }>;
  /** 取附件原始内容（只有本地版有，用来存到本地文件）。 */
  downloadAttachment?(task: string, attachment: string): Promise<Uint8Array>;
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
