import type { TaskEventRow, TaskRow } from './task.types';
import { codeOf } from './task.types';

/** 接口里返回的任务（驼峰命名，带人看的编号 T-0042）。 */
export const taskDto = (t: TaskRow) => ({
  id: t.id,
  code: codeOf(t),
  projectId: t.project_id,
  parentId: t.parent_id,
  parentCode: t.parent_seq != null ? codeOf({ seq: t.parent_seq }) : null,
  subNo: t.sub_no,
  subAuto: t.sub_auto,
  originId: t.origin_task_id,
  subtaskMode: t.subtask_mode,
  title: t.title,
  description: t.description_md,
  acceptance: t.acceptance_md,
  status: t.status,
  priority: t.priority,
  labels: t.labels,
  assigneeAgentId: t.assignee_agent_id,
  claimedByAgentId: t.claimed_by_agent_id,
  claimedAt: t.claimed_at,
  leaseExpiresAt: t.lease_expires_at,
  progressPct: t.progress_pct,
  lastProgress: t.last_progress_msg,
  report: t.report,
  block: t.block,
  question: t.question ?? null,
  createdBy: { type: t.created_by_type, agentId: t.created_by_agent_id },
  approvedAt: t.approved_at,
  doneAt: t.done_at,
  version: t.version,
  subtasks:
    t.sub_total != null
      ? {
          total: t.sub_total,
          done: t.sub_done ?? 0,
          open: t.sub_open ?? 0,
          review: t.sub_review ?? 0,
          asking: t.sub_asking ?? 0,
        }
      : undefined,
  paused: t.paused ?? undefined,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

export const eventDto = (e: TaskEventRow) => ({
  id: String(e.id),
  at: e.at,
  actor: { type: e.actor_type, agentId: e.actor_id },
  type: e.type,
  from: e.from_status,
  to: e.to_status,
  message: e.message,
  payload: e.payload,
});
