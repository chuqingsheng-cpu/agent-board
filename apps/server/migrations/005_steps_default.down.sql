-- 只恢复默认值；已改成自动开始的项目不改回去（分不清哪些原来是“等我分配”）。
ALTER TABLE ab_projects ALTER COLUMN subtask_mode SET DEFAULT 'review';
