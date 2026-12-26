import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './db';

/** 线上打成单个文件后，由 MIGRATIONS_DIR 指定（scf_bootstrap 里设）。 */
export const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ?? join(__dirname, '..', '..', 'migrations');

/** 按文件名顺序执行还没跑过的 *.up.sql，记在 ab_migrations。每个文件一个事务（CloudBase 驱动也是，整个文件一次发过去）。 */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query(
    'CREATE TABLE IF NOT EXISTS ab_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const done = new Set(
    (await db.query<{ name: string }>('SELECT name FROM ab_migrations')).map((r) => r.name),
  );
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.up.sql'))
    .sort();
  const applied: string[] = [];
  for (const f of files) {
    const name = f.replace(/\.up\.sql$/, '');
    if (done.has(name)) continue;
    const sql = readFileSync(join(dir, f), 'utf8');
    await db.batch([
      ...splitSql(sql).map((s) => ({ sql: s })),
      { sql: 'INSERT INTO ab_migrations (name) VALUES ($1)', params: [name] },
    ]);
    applied.push(name);
  }
  return applied;
}

/** 回滚最后一个迁移（执行对应的 *.down.sql）。 */
export async function rollbackLast(db: Db, dir = MIGRATIONS_DIR): Promise<string | null> {
  const [last] = await db.query<{ name: string }>(
    'SELECT name FROM ab_migrations ORDER BY name DESC LIMIT 1',
  );
  if (!last) return null;
  const sql = readFileSync(join(dir, `${last.name}.down.sql`), 'utf8');
  await db.batch([
    ...splitSql(sql).map((s) => ({ sql: s })),
    { sql: 'DELETE FROM ab_migrations WHERE name = $1', params: [last.name] },
  ]);
  return last.name;
}

/** 按分号拆语句；迁移文件里不写函数体，所以够用。 */
function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}
