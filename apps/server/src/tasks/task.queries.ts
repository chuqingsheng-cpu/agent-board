import { Inject, Injectable } from '@nestjs/common';
import { AGENT_VISIBLE_STATUSES, TASK_STATUSES, type TaskStatus } from '@ab/shared';
import { DB } from '../db/db.module';
import type { Db } from '../db/db';
import { pausedSql } from './task.store';
import type { TaskRow } from './task.types';

/** 列表里每个任务带上子任务计数，以及是否在等子任务（等你分配或别的 agent 在做）。 */
export const SUB_COLUMNS = `
  (SELECT count(*)::int FROM ab_tasks s WHERE s.parent_id = t.id AND s.status <> 'cancelled') AS sub_total,
  (SELECT count(*)::int FROM ab_tasks s WHERE s.parent_id = t.id AND s.status = 'done') AS sub_done,
  (SELECT count(*)::int FROM ab_tasks s WHERE s.parent_id = t.id
     AND s.status IN ('review','ready','in_progress','blocked')) AS sub_open,
  (SELECT count(*)::int FROM ab_tasks s WHERE s.parent_id = t.id AND s.status = 'review') AS sub_review,
  (SELECT count(*)::int FROM ab_tasks s WHERE s.parent_id = t.id AND s.status = 'in_progress'
     AND s.question->>'status' = 'open') AS sub_asking,
  (t.status = 'in_progress' AND ${pausedSql('t')}) AS paused`;

const PRIORITY_ORDER = "array_position(ARRAY['P0','P1','P2'], t.priority)";

@Injectable()
export class TaskQueries {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * agent 视角的任务列表。
   * 不给 statuses：能领的（可领取且没指派或指派给自己）+ 自己手上的（进行中、受阻）+ 自己提议还没通过的。
   * 给了 statuses：这些状态里 agent 能看到的全部任务。
   */
  forAgent(
    agentId: string,
    projectIds: string[],
    statuses?: TaskStatus[],
  ): Promise<(TaskRow & { review_note: string | null })[]> {
    const base = `SELECT t.*, ${SUB_COLUMNS},
        (SELECT e.message FROM ab_task_events e WHERE e.task_id = t.id AND e.type = 'reject' ORDER BY e.id DESC LIMIT 1) AS review_note
       FROM ab_tasks t JOIN ab_projects p ON p.id = t.project_id
      WHERE t.project_id = ANY ($1::uuid[]) AND p.status <> 'archived'`;
    if (statuses?.length) {
      const visible = statuses.filter((s) => AGENT_VISIBLE_STATUSES.includes(s));
      return this.db.query(
        `${base} AND (t.status = ANY ($2::text[])
                 OR (t.created_by_agent_id = $3 AND t.status IN ('review','draft') AND t.status = ANY ($4::text[])))
          ORDER BY ${PRIORITY_ORDER}, t.seq LIMIT 200`,
        [projectIds, visible, agentId, statuses],
      );
    }
    return this.db.query(
      `${base} AND (
           (t.status = 'ready' AND p.status = 'active' AND (t.assignee_agent_id IS NULL OR t.assignee_agent_id = $2)
            AND NOT t.sub_auto)
        OR (t.claimed_by_agent_id = $2 AND t.status IN ('in_progress','blocked'))
        OR (t.created_by_agent_id = $2 AND t.status IN ('review','draft')))
       ORDER BY CASE WHEN t.claimed_by_agent_id = $2 THEN 0 ELSE 1 END, ${PRIORITY_ORDER}, t.seq LIMIT 200`,
      [projectIds, agentId],
    );
  }

  /** 这个任务 agent 能不能看：有项目权限，且状态是审核通过后的，或是它自己提议的。 */
  agentCanSee(t: TaskRow, agentId: string, projectIds: string[]): boolean {
    if (!projectIds.includes(t.project_id)) return false;
    if (AGENT_VISIBLE_STATUSES.includes(t.status)) return true;
    return t.created_by_agent_id === agentId && (t.status === 'review' || t.status === 'draft');
  }
}

export function parseStatuses(s?: string): TaskStatus[] | undefined {
  if (!s) return undefined;
  if (s === 'all') return [...AGENT_VISIBLE_STATUSES];
  return s
    .split(',')
    .map((x) => x.trim())
    .filter((x): x is TaskStatus => (TASK_STATUSES as readonly string[]).includes(x));
}
