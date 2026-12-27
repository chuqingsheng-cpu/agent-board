-- 子任务：agent 在自己领着的任务里拆子任务（只拆一层）。
-- parent_id 以前用来记“从哪个任务引出的提议”，挪到 origin_task_id，parent_id 只表示子任务。
ALTER TABLE ab_tasks ADD COLUMN origin_task_id uuid REFERENCES ab_tasks(id);
UPDATE ab_tasks SET origin_task_id = parent_id, parent_id = NULL WHERE parent_id IS NOT NULL;

-- 拆子任务的模式：off 不允许 / auto 自动开始 / review 等我分配。任务上为空表示跟项目走。
ALTER TABLE ab_projects ADD COLUMN subtask_mode text NOT NULL DEFAULT 'review'
  CHECK (subtask_mode IN ('off', 'auto', 'review'));
ALTER TABLE ab_tasks ADD COLUMN subtask_mode text CHECK (subtask_mode IN ('off', 'auto', 'review'));

-- 子任务编号 T-0051-3：父任务的序号 + 第几个
ALTER TABLE ab_tasks ADD COLUMN parent_seq bigint;
ALTER TABLE ab_tasks ADD COLUMN sub_no int;
-- 自动开始拆出来的：只归领着父任务的 agent，别的 agent 领不到
ALTER TABLE ab_tasks ADD COLUMN sub_auto boolean NOT NULL DEFAULT false;
ALTER TABLE ab_tasks ADD CONSTRAINT ab_tasks_sub_shape
  CHECK ((parent_id IS NULL AND sub_no IS NULL AND parent_seq IS NULL AND NOT sub_auto)
      OR (parent_id IS NOT NULL AND sub_no IS NOT NULL AND parent_seq IS NOT NULL));
CREATE UNIQUE INDEX ab_tasks_parent_sub ON ab_tasks (parent_id, sub_no) WHERE parent_id IS NOT NULL;
CREATE INDEX ab_tasks_origin ON ab_tasks (origin_task_id) WHERE origin_task_id IS NOT NULL;
