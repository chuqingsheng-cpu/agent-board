-- 完成报告里建议的后续任务不用审了（你 12-27 说的）：还在待审核的，直接放到可领取。
WITH moved AS (
  UPDATE ab_tasks SET status = 'ready', version = version + 1, updated_at = now()
   WHERE status = 'review' AND parent_id IS NULL AND created_by_type = 'agent'
     AND origin_task_id IS NOT NULL AND description_md LIKE '来自 % 的完成报告。'
  RETURNING id
)
INSERT INTO ab_task_events (task_id, actor_type, type, from_status, to_status, message)
SELECT id, 'system', 'publish', 'review', 'ready', '完成报告里的后续任务不用审了，放到可领取' FROM moved;
