-- agent 自己拆的子任务当作它的工作步骤，默认自动开始，不进审核队列（设计稿 confirm-attach-design 第 1 节，2026-12-27 你定了按建议）。
-- 已有项目里还是“等我分配”的也一起改成自动开始；想审拆分的项目可以在项目设置里改回去。
ALTER TABLE ab_projects ALTER COLUMN subtask_mode SET DEFAULT 'auto';
UPDATE ab_projects SET subtask_mode = 'auto' WHERE subtask_mode = 'review';
