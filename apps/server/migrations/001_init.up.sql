-- agent-board 初始表。表名统一 ab_ 前缀，可以和其他项目放在同一个 PostgreSQL 库里。

CREATE TABLE ab_projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  summary     text NOT NULL DEFAULT '',
  repo_urls   text[] NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ab_agents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  kind          text NOT NULL DEFAULT 'custom',
  token_hash    text UNIQUE,
  project_ids   uuid[] NOT NULL DEFAULT '{}',
  last_seen_at  timestamptz,
  disabled_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ab_tasks (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                  bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  project_id           uuid NOT NULL REFERENCES ab_projects(id),
  parent_id            uuid REFERENCES ab_tasks(id),
  title                text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description_md       text NOT NULL DEFAULT '',
  acceptance_md        text NOT NULL DEFAULT '',
  status               text NOT NULL CHECK (status IN ('draft','review','ready','in_progress','blocked','done','cancelled')),
  priority             text NOT NULL DEFAULT 'P1' CHECK (priority IN ('P0','P1','P2')),
  labels               text[] NOT NULL DEFAULT '{}',
  assignee_agent_id    uuid REFERENCES ab_agents(id),
  claimed_by_agent_id  uuid REFERENCES ab_agents(id),
  claimed_at           timestamptz,
  lease_expires_at     timestamptz,
  progress_pct         int CHECK (progress_pct BETWEEN 0 AND 100),
  last_progress_msg    text,
  report               jsonb,
  block                jsonb,
  created_by_type      text NOT NULL CHECK (created_by_type IN ('human','agent')),
  created_by_agent_id  uuid REFERENCES ab_agents(id),
  approved_at          timestamptz,
  done_at              timestamptz,
  version              int NOT NULL DEFAULT 1,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ab_tasks_project_status ON ab_tasks (project_id, status);
CREATE INDEX ab_tasks_lease ON ab_tasks (lease_expires_at) WHERE status = 'in_progress';

-- 事件只增不改：状态变化、进度、留言、审核意见都在这里。
CREATE TABLE ab_task_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id      uuid NOT NULL REFERENCES ab_tasks(id),
  at           timestamptz NOT NULL DEFAULT now(),
  actor_type   text NOT NULL CHECK (actor_type IN ('human','agent','system')),
  actor_id     text,
  type         text NOT NULL,
  from_status  text,
  to_status    text,
  message      text NOT NULL DEFAULT '',
  payload      jsonb
);
CREATE INDEX ab_task_events_task ON ab_task_events (task_id, id);
CREATE INDEX ab_task_events_at ON ab_task_events (at DESC);
