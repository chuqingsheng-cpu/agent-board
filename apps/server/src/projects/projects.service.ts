import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { normalizeRepoUrl, type SubtaskMode } from '@ab/shared';
import { DB } from '../db/db.module';
import type { Db } from '../db/db';

export interface ProjectRow {
  id: string;
  name: string;
  summary: string;
  repo_urls: string[];
  status: 'active' | 'paused' | 'archived';
  subtask_mode: SubtaskMode;
  created_at: Date;
  updated_at: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ProjectsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  list(includeArchived = false): Promise<ProjectRow[]> {
    return this.db.query<ProjectRow>(
      `SELECT * FROM ab_projects ${includeArchived ? '' : "WHERE status <> 'archived'"} ORDER BY created_at`,
    );
  }

  byIds(ids: string[]): Promise<ProjectRow[]> {
    if (!ids.length) return Promise.resolve([]);
    return this.db.query<ProjectRow>(
      "SELECT * FROM ab_projects WHERE id = ANY ($1::uuid[]) AND status <> 'archived' ORDER BY created_at",
      [ids],
    );
  }

  async get(id: string): Promise<ProjectRow> {
    const [p] = UUID.test(id)
      ? await this.db.query<ProjectRow>('SELECT * FROM ab_projects WHERE id = $1', [id])
      : [];
    if (!p) throw new NotFoundException('项目不存在');
    return p;
  }

  /** 按 id、名称或仓库地址找项目，只在给定范围（agent 能进的项目）里找。找不到返回 null。 */
  async resolve(
    scope: ProjectRow[],
    ref: { project?: string; repoUrl?: string },
  ): Promise<ProjectRow | null> {
    if (ref.project) {
      const p = ref.project.trim();
      return scope.find((x) => x.id === p || x.name === p) ?? null;
    }
    if (ref.repoUrl) {
      const want = normalizeRepoUrl(ref.repoUrl);
      return scope.find((x) => x.repo_urls.some((u) => normalizeRepoUrl(u) === want)) ?? null;
    }
    return null;
  }

  async create(input: {
    name: string;
    summary?: string;
    repoUrls?: string[];
    subtaskMode?: SubtaskMode;
  }): Promise<ProjectRow> {
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('项目名称不能为空');
    const [dup] = await this.db.query('SELECT 1 FROM ab_projects WHERE name = $1', [name]);
    if (dup) throw new BadRequestException('已经有同名项目');
    const [p] = await this.db.query<ProjectRow>(
      `INSERT INTO ab_projects (name, summary, repo_urls, subtask_mode)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [
        name,
        input.summary?.trim() ?? '',
        cleanRepos(input.repoUrls),
        input.subtaskMode ?? 'review',
      ],
    );
    return p;
  }

  async update(
    id: string,
    patch: {
      name?: string;
      summary?: string;
      repoUrls?: string[];
      status?: ProjectRow['status'];
      subtaskMode?: SubtaskMode;
    },
  ): Promise<ProjectRow> {
    await this.get(id);
    if (patch.status && !['active', 'paused', 'archived'].includes(patch.status)) {
      throw new BadRequestException('状态只能是 active、paused、archived');
    }
    const [p] = await this.db.query<ProjectRow>(
      `UPDATE ab_projects SET name = COALESCE($2, name), summary = COALESCE($3, summary),
              repo_urls = COALESCE($4, repo_urls), status = COALESCE($5, status),
              subtask_mode = COALESCE($6, subtask_mode), updated_at = now()
        WHERE id = $1 RETURNING *`,
      [
        id,
        patch.name?.trim() || null,
        patch.summary ?? null,
        patch.repoUrls ? cleanRepos(patch.repoUrls) : null,
        patch.status ?? null,
        patch.subtaskMode ?? null,
      ],
    );
    return p;
  }
}

const cleanRepos = (list: string[] = []) => [...new Set(list.map((u) => u.trim()).filter(Boolean))];

export const projectDto = (p: ProjectRow) => ({
  id: p.id,
  name: p.name,
  summary: p.summary,
  repoUrls: p.repo_urls,
  status: p.status,
  subtaskMode: p.subtask_mode,
});
