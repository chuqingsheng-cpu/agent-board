import { PgDb, PgliteDb } from './db';
import { migrate, rollbackLast } from './migrate';

// 用法：pnpm migrate            执行未跑过的迁移
//       pnpm migrate -- down    回滚最后一个
async function main() {
  const url = process.env.DATABASE_URL;
  const db = url ? PgDb.fromUrl(url) : await PgliteDb.open(process.env.PGLITE_DIR ?? '.pglite');
  try {
    if (process.argv.includes('down')) console.log('rolled back:', await rollbackLast(db));
    else console.log('applied:', await migrate(db));
  } finally {
    await db.close();
  }
}
void main();
