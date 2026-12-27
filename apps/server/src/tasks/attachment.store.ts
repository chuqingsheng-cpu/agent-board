import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ATTACHMENTS_PER_TASK,
  ATTACHMENT_MAX_BYTES,
  TransitionError,
  cleanAttachmentName,
  isTextAttachment,
  type AttachmentDto,
} from '@ab/shared';
import type { Db } from '../db/db';
import { DB } from '../db/db.module';
import { TaskStore } from './task.store';
import type { Actor } from './task.types';

/** 每块 512 KB：经 CloudBase 网关一次调用发 base64 约 700 KB。 */
const CHUNK = 512 * 1024;

export interface AttRow {
  id: string;
  task_id: string;
  name: string;
  mime: string;
  size: number;
  chunks: number;
  actor_type: 'human' | 'agent';
  actor_agent_id: string | null;
  created_at: Date | string;
}

export const attachmentDto = (r: AttRow): AttachmentDto => ({
  id: r.id,
  taskId: r.task_id,
  name: r.name,
  mime: r.mime,
  size: Number(r.size),
  text: isTextAttachment(r.name, r.mime),
  by: { type: r.actor_type, agentId: r.actor_agent_id },
  createdAt: new Date(r.created_at).toISOString(),
});

export const fmtSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

/** 根据文件名猜类型（上传时没给或给的是 octet-stream）。 */
export function guessMime(name: string, given?: string | null): string {
  const g = (given ?? '').split(';')[0].trim().toLowerCase();
  if (g && g !== 'application/octet-stream') return g;
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
    log: 'text/plain',
    json: 'application/json',
    csv: 'text/csv',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    pdf: 'application/pdf',
    zip: 'application/zip',
  };
  return map[ext] ?? (g || 'application/octet-stream');
}

/** 任务附件：你和 agent 都能加；内容按块存在数据库。 */
@Injectable()
export class AttachmentStore {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly tasks: TaskStore,
  ) {}

  async list(taskId: string): Promise<AttachmentDto[]> {
    const rows = await this.db.query<AttRow>(
      `SELECT id, task_id, name, mime, size, chunks, actor_type, actor_agent_id, created_at
         FROM ab_attachments WHERE task_id = $1 AND complete ORDER BY created_at, id`,
      [taskId],
    );
    return rows.map(attachmentDto);
  }

  async get(id: string): Promise<AttRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [r] = await this.db.query<AttRow>(
      'SELECT * FROM ab_attachments WHERE id = $1 AND complete',
      [id],
    );
    return r ?? null;
  }

  async add(
    taskId: string,
    actor: Actor,
    file: { name: string; mime?: string | null; data: Buffer },
  ) {
    const name = cleanAttachmentName(file.name);
    if (!name) throw new TransitionError('附件要有文件名', 'invalid');
    if (file.data.length > ATTACHMENT_MAX_BYTES)
      throw new TransitionError(`附件最大 ${fmtSize(ATTACHMENT_MAX_BYTES)}`, 'invalid');
    const t = await this.tasks.get(taskId);
    if (!t) throw new TransitionError('任务不存在', 'not_found');
    // 顺手清掉一小时前没传完的
    await this.db.query(
      "DELETE FROM ab_attachments WHERE NOT complete AND created_at < now() - interval '1 hour'",
    );
    const [{ n }] = await this.db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM ab_attachments WHERE task_id = $1 AND complete',
      [taskId],
    );
    if (n >= ATTACHMENTS_PER_TASK)
      throw new TransitionError(`一个任务最多 ${ATTACHMENTS_PER_TASK} 个附件`, 'conflict');

    const id = randomUUID();
    const mime = guessMime(name, file.mime);
    const chunks = Math.ceil(file.data.length / CHUNK);
    await this.db.query(
      `INSERT INTO ab_attachments (id, task_id, name, mime, size, chunks, actor_type, actor_agent_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, taskId, name, mime, file.data.length, chunks, actor.type, actor.agentId ?? null],
    );
    try {
      for (let i = 0; i < chunks; i++) {
        const part = file.data.subarray(i * CHUNK, (i + 1) * CHUNK);
        await this.db.query(
          "INSERT INTO ab_attachment_chunks (attachment_id, seq, data) VALUES ($1, $2, decode($3, 'base64'))",
          [id, i, part.toString('base64')],
        );
      }
      await this.db.query('UPDATE ab_attachments SET complete = true WHERE id = $1', [id]);
    } catch (e) {
      await this.db.query('DELETE FROM ab_attachments WHERE id = $1', [id]).catch(() => {});
      throw e;
    }
    await this.tasks.note(
      taskId,
      actor,
      'attach',
      `加了附件 ${name}（${fmtSize(file.data.length)}）`,
      {
        attachmentId: id,
        name,
        size: file.data.length,
      },
    );
    const [row] = await this.db.query<AttRow>('SELECT * FROM ab_attachments WHERE id = $1', [id]);
    return attachmentDto(row);
  }

  async content(a: AttRow): Promise<Buffer> {
    const parts: Buffer[] = [];
    for (let i = 0; i < a.chunks; i++) {
      const [c] = await this.db.query<{ b: string }>(
        "SELECT encode(data, 'base64') AS b FROM ab_attachment_chunks WHERE attachment_id = $1 AND seq = $2",
        [a.id, i],
      );
      if (!c) throw new TransitionError('附件内容不完整', 'not_found');
      parts.push(Buffer.from(c.b.replace(/\s+/g, ''), 'base64'));
    }
    return Buffer.concat(parts);
  }

  async remove(id: string, actor: Actor) {
    const a = await this.get(id);
    if (!a) throw new TransitionError('附件不存在', 'not_found');
    await this.db.query('DELETE FROM ab_attachments WHERE id = $1', [id]);
    await this.tasks.note(a.task_id, actor, 'detach', `删了附件 ${a.name}`, {
      attachmentId: id,
      name: a.name,
    });
    return { ok: true as const };
  }
}
