-- agent 提问等你确认（设计稿 confirm-attach-design 第 2–4 节）：一个任务同时只有一个问题，存在任务上，
-- 历史记在事件里（ask / answer）。问题开着时租约暂停。
ALTER TABLE ab_tasks ADD COLUMN question jsonb;
CREATE INDEX ab_tasks_question_open ON ab_tasks ((question->>'status')) WHERE question IS NOT NULL;
