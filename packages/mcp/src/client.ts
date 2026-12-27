import { BoardError, type BoardApi, type Project } from './api.js';

/** 用 HTTP 调公告板的 agent 接口。stdio MCP 和命令行 board 共用。 */
export class BoardClient implements BoardApi {
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private async req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/api/agent${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new BoardError(`连不上公告板 ${this.base}：${(e as Error).message}`, 0, 'network');
    }
    return (await this.json(res)) as T;
  }

  /** 读 JSON 响应；不是 2xx 就按接口的报错抛 BoardError。 */
  private async json(res: Response): Promise<unknown> {
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      /* 不是 JSON，下面按状态码报错 */
    }
    if (!res.ok) {
      const msg = typeof data.message === 'string' ? data.message : `HTTP ${res.status}`;
      const code = typeof data.error === 'string' ? data.error : String(res.status);
      throw new BoardError(
        res.status === 401 ? `${msg}（检查 BOARD_TOKEN）` : msg,
        res.status,
        code,
        Array.isArray(data.projects) ? (data.projects as Project[]) : undefined,
      );
    }
    return data;
  }

  private t = (task: string) => `/tasks/${encodeURIComponent(task)}`;

  me() {
    return this.req<Awaited<ReturnType<BoardApi['me']>>>('GET', '/me');
  }
  listProjects() {
    return this.req<Awaited<ReturnType<BoardApi['listProjects']>>>('GET', '/projects');
  }
  listTasks(q: { project?: string; repoUrl?: string; status?: string }) {
    const p = new URLSearchParams();
    if (q.project) p.set('project', q.project);
    if (q.repoUrl) p.set('repo_url', q.repoUrl);
    if (q.status) p.set('status', q.status);
    const qs = p.toString();
    return this.req<Awaited<ReturnType<BoardApi['listTasks']>>>(
      'GET',
      `/tasks${qs ? `?${qs}` : ''}`,
    );
  }
  getTask(task: string) {
    return this.req<Awaited<ReturnType<BoardApi['getTask']>>>('GET', this.t(task));
  }
  claim(task: string) {
    return this.req<Awaited<ReturnType<BoardApi['claim']>>>('POST', `${this.t(task)}/claim`, {});
  }
  progress(task: string, body: { message: string; percent?: number }) {
    return this.req<Awaited<ReturnType<BoardApi['progress']>>>(
      'POST',
      `${this.t(task)}/progress`,
      body,
    );
  }
  complete(task: string, body: Parameters<BoardApi['complete']>[1]) {
    return this.req<Awaited<ReturnType<BoardApi['complete']>>>(
      'POST',
      `${this.t(task)}/complete`,
      body,
    );
  }
  block(task: string, body: { reason: string; need: string }) {
    return this.req<Awaited<ReturnType<BoardApi['block']>>>('POST', `${this.t(task)}/block`, body);
  }
  release(task: string, reason?: string) {
    return this.req<Awaited<ReturnType<BoardApi['release']>>>('POST', `${this.t(task)}/release`, {
      reason,
    });
  }
  comment(task: string, body: string) {
    return this.req<Awaited<ReturnType<BoardApi['comment']>>>('POST', `${this.t(task)}/comments`, {
      body,
    });
  }
  createSubtask(parent: string, body: Parameters<BoardApi['createSubtask']>[1]) {
    return this.req<Awaited<ReturnType<BoardApi['createSubtask']>>>(
      'POST',
      `${this.t(parent)}/subtasks`,
      body,
    );
  }
  ask(task: string, body: Parameters<BoardApi['ask']>[1]) {
    return this.req<Awaited<ReturnType<BoardApi['ask']>>>('POST', `${this.t(task)}/ask`, body);
  }
  waitAnswer(task: string, waitSec = 25) {
    return this.req<Awaited<ReturnType<BoardApi['waitAnswer']>>>(
      'GET',
      `${this.t(task)}/answer?wait=${waitSec}`,
    );
  }
  propose(body: Parameters<BoardApi['propose']>[0]) {
    return this.req<Awaited<ReturnType<BoardApi['propose']>>>('POST', '/tasks', body);
  }
  async attach(task: string, file: { name: string; mime?: string; data: Uint8Array }) {
    const res = await this.raw(
      'POST',
      `${this.t(task)}/attachments?name=${encodeURIComponent(file.name)}`,
      file.data,
      file.mime || 'application/octet-stream',
    );
    return (await this.json(res)) as Awaited<ReturnType<BoardApi['attach']>>;
  }
  async readAttachment(task: string, attachment: string) {
    const r = await this.req<Awaited<ReturnType<BoardApi['readAttachment']>>>(
      'GET',
      `${this.t(task)}/attachments/${encodeURIComponent(attachment)}`,
    );
    return r.url ? { ...r, url: this.base + r.url } : r;
  }
  async downloadAttachment(task: string, attachment: string) {
    const res = await this.raw(
      'GET',
      `${this.t(task)}/attachments/${encodeURIComponent(attachment)}/raw`,
    );
    if (!res.ok) await this.json(res);
    return new Uint8Array(await res.arrayBuffer());
  }

  private async raw(method: 'GET' | 'POST', path: string, body?: Uint8Array, type?: string) {
    try {
      return await this.fetchImpl(`${this.base}/api/agent${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(type ? { 'content-type': type } : {}),
        },
        body: body as BodyInit | undefined,
      });
    } catch (e) {
      throw new BoardError(`连不上公告板 ${this.base}：${(e as Error).message}`, 0, 'network');
    }
  }
}
