DROP INDEX IF EXISTS ab_tasks_origin;
DROP INDEX IF EXISTS ab_tasks_parent_sub;
ALTER TABLE ab_tasks DROP CONSTRAINT IF EXISTS ab_tasks_sub_shape;
-- 子任务回滚后变成普通任务
UPDATE ab_tasks SET parent_id = NULL WHERE parent_id IS NOT NULL;
UPDATE ab_tasks SET parent_id = origin_task_id WHERE origin_task_id IS NOT NULL;
ALTER TABLE ab_tasks DROP COLUMN sub_auto;
ALTER TABLE ab_tasks DROP COLUMN sub_no;
ALTER TABLE ab_tasks DROP COLUMN parent_seq;
ALTER TABLE ab_tasks DROP COLUMN subtask_mode;
ALTER TABLE ab_projects DROP COLUMN subtask_mode;
ALTER TABLE ab_tasks DROP COLUMN origin_task_id;
