import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { CloudbaseRpcDb } from './cloudbase-rpc';
import { PgDb, PgliteDb, type Db } from './db';
import { migrate } from './migrate';

export const DB = Symbol('DB');

/**
 * 选数据库：
 * - DB_DRIVER=cloudbase-rpc：CloudBase 共享版 PostgreSQL（要 CLOUDBASE_ENV_ID、CLOUDBASE_API_KEY）。线上用这个。
 * - DATABASE_URL：普通 PostgreSQL 直连。
 * - 都没有：PGlite（数据放 PGLITE_DIR，默认 .pglite/；设成 memory 就是纯内存），并自动迁移。
 * 线上只有 MIGRATE_ON_START=1 才自动迁移，默认要手动跑 `pnpm migrate`。
 */
export function rpcFromEnv(env: NodeJS.ProcessEnv = process.env): CloudbaseRpcDb {
  if (!env.CLOUDBASE_ENV_ID || !env.CLOUDBASE_API_KEY) {
    throw new Error('DB_DRIVER=cloudbase-rpc 要设置 CLOUDBASE_ENV_ID 和 CLOUDBASE_API_KEY');
  }
  return new CloudbaseRpcDb({
    envId: env.CLOUDBASE_ENV_ID,
    apiKey: env.CLOUDBASE_API_KEY,
    gatewayBaseUrl: env.CLOUDBASE_GATEWAY_URL,
  });
}

export async function openDb(env: NodeJS.ProcessEnv = process.env): Promise<Db> {
  if (env.DB_DRIVER === 'cloudbase-rpc') {
    const db = rpcFromEnv(env);
    if (env.MIGRATE_ON_START === '1') await migrate(db);
    return db;
  }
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
