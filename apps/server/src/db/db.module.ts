import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PgDb, PgliteDb, type Db } from './db';
import { migrate } from './migrate';

export const DB = Symbol('DB');

/** DATABASE_URL 为空用 PGlite（数据放 PGLITE_DIR，默认 .pglite/；设成 memory 就是纯内存），并自动迁移。
 *  线上用 PostgreSQL，只有 MIGRATE_ON_START=1 才自动迁移，默认要手动跑 `pnpm migrate`。 */
export async function openDb(env: NodeJS.ProcessEnv = process.env): Promise<Db> {
  if (env.DATABASE_URL) {
    const db = PgDb.fromUrl(env.DATABASE_URL);
    if (env.MIGRATE_ON_START === '1') await migrate(db);
    return db;
  }
  const dir = env.PGLITE_DIR ?? '.pglite';
  const db = await PgliteDb.open(dir === 'memory' ? undefined : dir);
  await migrate(db);
  return db;
}

@Global()
@Module({
  providers: [{ provide: DB, useFactory: () => openDb() }],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Db) {}
  onApplicationShutdown() {
    return this.db.close();
  }
}
