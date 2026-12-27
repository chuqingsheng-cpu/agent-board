import { Inject, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { DB } from '../db/db.module';
import type { Db } from '../db/db';
import { hashToken, newAgentToken } from './token';

export interface AgentRow {
  id: string;
  name: string;
  kind: string;
  token_hash: string | null;
  token_tail: string | null;
  project_ids: string[];
  last_seen_at: Date | null;
  disabled_at: Date | null;
  created_at: Date;
}

const KINDS = ['claude-code', 'codex', 'antigravity', 'cursor', 'workbuddy', 'custom'];

@Injectable()
export class AgentsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  list(): Promise<AgentRow[]> {
    return this.db.query<AgentRow>('SELECT * FROM ab_agents ORDER BY created_at');
  }

  async get(id: string): Promise<AgentRow> {
    const [a] = await this.db.query<AgentRow>('SELECT * FROM ab_agents WHERE id = $1', [id]);
    if (!a) throw new NotFoundException('agent 不存在');
    return a;
  }

  /** 新建 agent，返回令牌明文（只此一次）。 */
  async create(input: { name: string; kind?: string; projectIds?: string[] }) {
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('名字不能为空');
    const kind = KINDS.includes(input.kind ?? '') ? input.kind! : 'custom';
    const token = newAgentToken();
    const [agent] = await this.db.query<AgentRow>(
      `INSERT INTO ab_agents (name, kind, token_hash, token_tail, project_ids)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [name, kind, hashToken(token), token.slice(-4), input.projectIds ?? []],
    );
    return { agent, token };
  }

  async resetToken(id: string) {
    await this.get(id);
    const token = newAgentToken();
    const [agent] = await this.db.query<AgentRow>(
      'UPDATE ab_agents SET token_hash = $2, token_tail = $3 WHERE id = $1 RETURNING *',
      [id, hashToken(token), token.slice(-4)],
    );
    return { agent, token };
  }

  async update(id: string, patch: { name?: string; projectIds?: string[]; disabled?: boolean }) {
    await this.get(id);
    const [agent] = await this.db.query<AgentRow>(
      `UPDATE ab_agents SET
         name = COALESCE($2, name),
         project_ids = COALESCE($3, project_ids),
         disabled_at = CASE WHEN $4::boolean IS NULL THEN disabled_at
                            WHEN $4::boolean THEN COALESCE(disabled_at, now()) ELSE NULL END
       WHERE id = $1 RETURNING *`,
      [id, patch.name?.trim() || null, patch.projectIds ?? null, patch.disabled ?? null],
    );
    return agent;
  }

  /** 按令牌找 agent；令牌不对或已停用返回 null。 */
  async byToken(token: string): Promise<AgentRow | null> {
    if (!token.startsWith('ab_live_')) return null;
    const [a] = await this.db.query<AgentRow>(
      'SELECT * FROM ab_agents WHERE token_hash = $1 AND disabled_at IS NULL',
      [hashToken(token)],
    );
    return a ?? null;
  }
}
