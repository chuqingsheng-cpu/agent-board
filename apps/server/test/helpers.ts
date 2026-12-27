import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CloudbaseRpcDb } from '../src/db/cloudbase-rpc';
import { PgDb, PgliteDb, type Db } from '../src/db/db';
import { migrate } from '../src/db/migrate';

/**
 * 模拟 CloudBase 网关：内存 PGlite 里装上 ab_rpc_query，fetch 直接调它。
 * 用来让整套测试在 CloudBase 驱动下也跑一遍（TEST_DB_DRIVER=cloudbase-rpc）。
 */
export async function fakeCloudbaseDb(): Promise<CloudbaseRpcDb> {
  const pg = await PgliteDb.open();
  const script = readFileSync(join(__dirname, '../scripts/cloudbase-rpc.sql'), 'utf8');
  await pg.query(script.slice(0, script.indexOf('revoke all')));
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const b = JSON.parse(init.body as string) as { p_sql: string; p_has_rows: boolean };
    try {
      const [r] = await pg.query<{ r: unknown }>('SELECT public.ab_rpc_query($1, $2) AS r', [
        b.p_sql,
        b.p_has_rows,
      ]);
      return new Response(JSON.stringify(r.r), { status: 200 });
    } catch (e) {
      const err = e as { code?: string; message: string };
      return new Response(JSON.stringify({ code: `DATABASE_${err.code}`, message: err.message }), {
        status: 400,
      });
    }
  }) as unknown as typeof fetch;
  const db = new CloudbaseRpcDb({ envId: 'test', apiKey: 'k', fetchImpl });
  const close = db.close.bind(db);
  db.close = async () => {
    await close();
    await pg.close();
  };
  return db;
}

/**
 * 测试库：设了 TEST_DATABASE_URL 用真 PostgreSQL（CI）；TEST_DB_DRIVER=cloudbase-rpc 用模拟的 CloudBase 网关；
 * 否则用内存 PGlite。每次清空重建。
 */
export async function testDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  const db =
    process.env.TEST_DB_DRIVER === 'cloudbase-rpc'
      ? await fakeCloudbaseDb()
      : url
        ? PgDb.fromUrl(url)
        : await PgliteDb.open();
  if (url) {
    await db.query(
      'DROP TABLE IF EXISTS ab_attachment_chunks, ab_attachments, ab_login_attempts, ab_task_events, ab_tasks, ab_agents, ab_projects, ab_migrations CASCADE',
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
