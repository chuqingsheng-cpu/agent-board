import { PgDb, PgliteDb, type Db } from '../src/db/db';
import { migrate } from '../src/db/migrate';

/** 测试库：设了 TEST_DATABASE_URL 用真 PostgreSQL（CI），否则用内存 PGlite。每次清空重建。 */
export async function testDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? PgDb.fromUrl(url) : await PgliteDb.open();
  if (url) {
    await db.query(
      'DROP TABLE IF EXISTS ab_task_events, ab_tasks, ab_agents, ab_projects, ab_migrations CASCADE',
    );
  }
  await migrate(db);
  return db;
}

export async function seed(db: Db) {
  const [p1] = await db.query<{ id: string }>(
    `INSERT INTO ab_projects (name, repo_urls) VALUES ('序拍匠', '{github.com/x/workflow}') RETURNING id`,
  );
  const [p2] = await db.query<{ id: string }>(
    `INSERT INTO ab_projects (name, status) VALUES ('课件实验室', 'paused') RETURNING id`,
  );
  const mk = async (name: string, projects: string[]) =>
    (
      await db.query<{ id: string }>(
        'INSERT INTO ab_agents (name, project_ids) VALUES ($1, $2) RETURNING id',
        [name, projects],
      )
    )[0].id;
  const a1 = await mk('Claude Code', [p1.id, p2.id]);
  const a2 = await mk('Codex', [p1.id]);
  const outsider = await mk('别的项目的 agent', []);
  return { p1: p1.id, paused: p2.id, a1, a2, outsider };
}
