import { Inject, Injectable } from '@nestjs/common';
import { DB } from '../db/db.module';
import type { Db } from '../db/db';
import { PAUSE_WARN_HOURS } from '@ab/shared';
import { pausedSql } from '../tasks/task.store';
import { codeOf } from '../tasks/task.types';

/** “今天完成”按这个时区的 0 点算。 */
const TZ = process.env.BOARD_TZ ?? 'Asia/Shanghai';
/** 租约剩这么多分钟以内，进“需要你处理”。 */
const LEASE_WARN_MIN = 10;
/** 最近这么多分钟内有过请求，算在线。 */
const ONLINE_MIN = 10;

export type ProjectState = 'blocked' | 'review' | 'active' | 'idle' | 'paused';

interface CountRow {
  project_id: string;
  status: string;
  n: number;
}

/**
 * 首页数据：一次返回所有项目的数字、正在做的 agent、最近动态，以及跨项目的“需要你处理”清单。
 * 排序和项目状态在这里算好，网页只负责画。
 */
@Injectable()
export class OverviewService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async get() {
    const [projects, counts, today, working, lastEvents, attention, agents] = await Promise.all([
      this.db.query<{ id: string; name: string; summary: string; status: string }>(
        "SELECT id, name, summary, status FROM ab_projects WHERE status <> 'archived' ORDER BY created_at",
      ),
      this.db.query<CountRow>(
        // 数字按父任务算；等你分配的子任务算进待审核
        `SELECT project_id, status, count(*)::int AS n FROM ab_tasks
          WHERE parent_id IS NULL OR status = 'review' GROUP BY project_id, status`,
      ),
      this.db.query<{ project_id: string; n: number }>(
        `SELECT project_id, count(*)::int AS n FROM ab_tasks
          WHERE status = 'done' AND done_at >= (date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)
          GROUP BY project_id`,
        [TZ],
      ),
      this.db.query<{
        id: string;
        seq: number;
        parent_seq: number | null;
        sub_no: number | null;
        project_id: string;
        title: string;
        last_progress_msg: string | null;
        progress_pct: number | null;
        lease_expires_at: Date;
        agent_id: string;
        agent_name: string;
        agent_kind: string;
      }>(
        `SELECT t.id, t.seq, t.parent_seq, t.sub_no, t.project_id, t.title, t.last_progress_msg, t.progress_pct, t.lease_expires_at,
                a.id AS agent_id, a.name AS agent_name, a.kind AS agent_kind
           FROM ab_tasks t JOIN ab_agents a ON a.id = t.claimed_by_agent_id
          -- agent 的步骤（子任务）不单独列，看父任务就行
          WHERE t.status = 'in_progress' AND t.parent_id IS NULL ORDER BY t.claimed_at`,
      ),
      this.db.query<{
        project_id: string;
        at: Date;
        type: string;
        message: string;
        actor_type: string;
        agent_name: string | null;
        seq: number;
        parent_seq: number | null;
        sub_no: number | null;
      }>(
        `SELECT DISTINCT ON (t.project_id) t.project_id, e.at, e.type, e.message, e.actor_type,
                a.name AS agent_name, t.seq, t.parent_seq, t.sub_no
           FROM ab_task_events e JOIN ab_tasks t ON t.id = e.task_id
           LEFT JOIN ab_agents a ON a.id::text = e.actor_id
          ORDER BY t.project_id, e.id DESC`,
      ),
      this.db.query<{
        id: string;
        seq: number;
        parent_seq: number | null;
        sub_no: number | null;
        project_id: string;
        project_name: string;
        title: string;
        status: string;
        priority: string;
        block: { reason: string; need: string } | null;
        created_by_type: string;
        creator_name: string | null;
        agent_name: string | null;
        lease_expires_at: Date | null;
        updated_at: Date;
        paused: boolean;
        parent_title: string | null;
        asking: boolean;
        question_count: number | null;
      }>(
        `SELECT t.id, t.seq, t.parent_seq, t.sub_no, t.project_id, p.name AS project_name, t.title, t.status, t.priority, t.block,
                t.created_by_type, c.name AS creator_name, a.name AS agent_name, t.lease_expires_at, t.updated_at,
                (t.status = 'in_progress' AND ${pausedSql('t')}) AS paused, par.title AS parent_title,
                (t.status = 'in_progress' AND t.question->>'status' = 'open') AS asking,
                jsonb_array_length(t.question->'items') AS question_count
           FROM ab_tasks t
           JOIN ab_projects p ON p.id = t.project_id AND p.status <> 'archived'
           LEFT JOIN ab_agents c ON c.id = t.created_by_agent_id
           LEFT JOIN ab_agents a ON a.id = t.claimed_by_agent_id
           LEFT JOIN ab_tasks par ON par.id = t.parent_id
          WHERE t.status IN ('blocked', 'review')
             -- agent 在等你确认：排最前
             OR (t.status = 'in_progress' AND t.question->>'status' = 'open')
             -- 租约快到期；等子任务暂停计时的不算，暂停超过 PAUSE_WARN_HOURS 小时才提醒
             OR (t.status = 'in_progress' AND NOT ${pausedSql('t')}
                 AND t.lease_expires_at < now() + make_interval(mins => $1::int))
             OR (t.status = 'in_progress' AND ${pausedSql('t')}
                 AND t.lease_expires_at < now() - make_interval(hours => $2::int))
          ORDER BY CASE WHEN t.status = 'in_progress' AND t.question->>'status' = 'open' THEN 0
                        WHEN t.status = 'blocked' THEN 1 WHEN t.status = 'in_progress' THEN 2 ELSE 3 END,
                   array_position(ARRAY['P0','P1','P2'], t.priority), t.updated_at`,
        [LEASE_WARN_MIN, PAUSE_WARN_HOURS],
      ),
      this.db.query<{ total: number; online: number }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE last_seen_at > now() - make_interval(mins => $1::int))::int AS online
           FROM ab_agents WHERE disabled_at IS NULL`,
        [ONLINE_MIN],
      ),
    ]);

    const n = (pid: string, s: string) =>
      counts.find((c) => c.project_id === pid && c.status === s)?.n ?? 0;

    const cards = projects.map((p) => {
      const c = {
        draft: n(p.id, 'draft'),
        review: n(p.id, 'review'),
        ready: n(p.id, 'ready'),
        inProgress: n(p.id, 'in_progress'),
        blocked: n(p.id, 'blocked'),
        done: n(p.id, 'done'),
        cancelled: n(p.id, 'cancelled'),
      };
      const live = Object.values(c).reduce((a, b) => a + b, 0) - c.cancelled;
      const state: ProjectState =
        p.status === 'paused'
          ? 'paused'
          : c.blocked
            ? 'blocked'
            : c.review
              ? 'review'
              : c.inProgress
                ? 'active'
                : 'idle';
      const last = lastEvents.find((e) => e.project_id === p.id);
      return {
        id: p.id,
        name: p.name,
        summary: p.summary,
        status: p.status,
        state,
        counts: c,
        doneToday: today.find((t) => t.project_id === p.id)?.n ?? 0,
        completionRate: live ? Math.round((c.done / live) * 100) : 0,
        working: working
          .filter((w) => w.project_id === p.id)
          .map((w) => ({
            taskId: w.id,
            code: codeOf(w),
            title: w.title,
            progress: w.last_progress_msg,
            progressPct: w.progress_pct,
            leaseExpiresAt: w.lease_expires_at,
            agent: { id: w.agent_id, name: w.agent_name, kind: w.agent_kind },
          })),
        lastEvent: last
          ? {
              at: last.at,
              type: last.type,
              message: last.message,
              code: codeOf(last),
              actor:
                last.actor_type === 'agent'
                  ? (last.agent_name ?? 'agent')
                  : last.actor_type === 'human'
                    ? '你'
                    : '系统',
            }
          : null,
      };
    });

    // 要你处理的多的排前面；暂停的放最后
    const weight = (x: (typeof cards)[number]) =>
      x.state === 'paused' ? -1 : x.counts.blocked * 2 + x.counts.review;
    cards.sort((a, b) => weight(b) - weight(a) || b.counts.inProgress - a.counts.inProgress);

    return {
      totals: {
        inProgress: sum(cards, (c) => c.counts.inProgress),
        blocked: sum(cards, (c) => c.counts.blocked),
        review: sum(cards, (c) => c.counts.review),
        doneToday: sum(cards, (c) => c.doneToday),
        asking: attention.filter((t) => t.asking).length,
        agentsOnline: agents[0]?.online ?? 0,
        agentsTotal: agents[0]?.total ?? 0,
      },
      attention: attention.map((t) => ({
        kind: t.asking
          ? 'ask'
          : t.status === 'blocked'
            ? 'blocked'
            : t.status === 'review'
              ? t.parent_seq != null
                ? 'subtask'
                : 'review'
              : t.paused
                ? 'paused'
                : 'lease',
        taskId: t.id,
        code: codeOf(t),
        parentTitle: t.parent_title,
        projectId: t.project_id,
        projectName: t.project_name,
        title: t.title,
        priority: t.priority,
        need: t.block?.need ?? null,
        proposedBy: t.created_by_type === 'agent' ? t.creator_name : null,
        agentName: t.agent_name,
        leaseExpiresAt: t.lease_expires_at,
        questionCount: t.asking ? (t.question_count ?? 0) : undefined,
      })),
      projects: cards,
    };
  }
}

const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
