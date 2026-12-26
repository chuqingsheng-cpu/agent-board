import { Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export interface AuthConfig {
  username: string;
  /** scrypt 哈希；本机开发没设时用明文 devPassword */
  passwordHash?: string;
  devPassword?: string;
  sessionSecret: string;
  secureCookie: boolean;
}

export const AUTH_CONFIG = Symbol('AUTH_CONFIG');

/** 线上（NODE_ENV=production）必须设 ADMIN_PASSWORD_HASH 和 SESSION_SECRET，否则不启动。
 *  本机没设时：账号 admin、密码 admin，启动时打一条警告。 */
export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const prod = env.NODE_ENV === 'production';
  if (prod && (!env.ADMIN_PASSWORD_HASH || !env.SESSION_SECRET)) {
    throw new Error('线上必须设置 ADMIN_PASSWORD_HASH 和 SESSION_SECRET');
  }
  if (!env.ADMIN_PASSWORD_HASH) {
    new Logger('Auth').warn('没有设置 ADMIN_PASSWORD_HASH，本机用 admin / admin 登录');
  }
  return {
    username: env.ADMIN_USERNAME ?? 'admin',
    passwordHash: env.ADMIN_PASSWORD_HASH,
    devPassword: env.ADMIN_PASSWORD_HASH ? undefined : 'admin',
    sessionSecret: env.SESSION_SECRET ?? randomBytes(32).toString('hex'),
    secureCookie: prod,
  };
}
