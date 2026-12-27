-- 附件：存数据库。内容按块存（每块 512 KB），因为 CloudBase 数据库只能经 HTTPS 网关一次一句地调。
CREATE TABLE ab_attachments (
  id             uuid PRIMARY KEY,
  task_id        uuid NOT NULL REFERENCES ab_tasks(id) ON DELETE CASCADE,
  name           text NOT NULL,
  mime           text NOT NULL,
  size           int  NOT NULL CHECK (size >= 0),
  chunks         int  NOT NULL CHECK (chunks >= 0),
  actor_type     text NOT NULL CHECK (actor_type IN ('human','agent')),
  actor_agent_id uuid REFERENCES ab_agents(id),
  -- 块都写完了才算数；没写完的不列出来，一小时后清掉
  complete       boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ab_attachments_task ON ab_attachments (task_id, created_at);

CREATE TABLE ab_attachment_chunks (
  attachment_id uuid NOT NULL REFERENCES ab_attachments(id) ON DELETE CASCADE,
  seq           int  NOT NULL,
  data          bytea NOT NULL,
  PRIMARY KEY (attachment_id, seq)
);
