import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { setupHttp } from '../src/http.setup';
import { AUTH_CONFIG, type AuthConfig } from '../src/auth/auth.config';
import { hashPassword } from '../src/auth/password';
import type { Db } from '../src/db/db';
import { DB } from '../src/db/db.module';
import { testDb } from './helpers';

export const ADMIN_PASSWORD = 'correct-horse-9';

/** 起一个完整的 Nest 应用，数据库换成测试库，管理员密码固定。 */
export async function testApp(
  opts: { beforeInit?: (app: INestApplication) => void } = {},
): Promise<{ app: INestApplication; db: Db }> {
  const db = await testDb();
  const cfg: AuthConfig = {
    username: 'admin',
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    sessionSecret: 'test-secret',
    secureCookie: false,
  };
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DB)
    .useValue(db)
    .overrideProvider(AUTH_CONFIG)
    .useValue(cfg)
    .compile();
  const app = mod.createNestApplication({ logger: false });
  setupHttp(app);
  opts.beforeInit?.(app);
  await app.init();
  return { app, db };
}
