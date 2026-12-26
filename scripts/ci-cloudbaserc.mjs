// GitHub 部署流程用：生成带函数环境变量的 cloudbaserc.json（只在部署机上，不提交）。
// 用法：node scripts/ci-cloudbaserc.mjs
// 读环境变量：CLOUDBASE_ENV_ID、CLOUDBASE_API_KEY、ADMIN_PASSWORD（或 ADMIN_PASSWORD_HASH），可选 BOARD_URL、ADMIN_USERNAME、BOARD_TZ。
// SESSION_SECRET、CRON_SECRET 没单独给时，从 API Key 用 HMAC 派生：每次部署都一样，不用另外保管。
import { createHmac } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const need = (k) => {
  if (!env[k]) throw new Error(`缺少 ${k}`);
  return env[k];
};
/** 在 GitHub 日志里遮住派生出来的值（Secrets 本身 GitHub 会自动遮） */
const mask = (v) => {
  if (env.GITHUB_ACTIONS) console.log(`::add-mask::${v}`);
  return v;
};

const envId = need('CLOUDBASE_ENV_ID');
const apiKey = need('CLOUDBASE_API_KEY');
const derive = (label) =>
  mask(createHmac('sha256', apiKey).update(`agent-board:${label}`).digest('hex'));

let passwordHash = env.ADMIN_PASSWORD_HASH;
if (!passwordHash) {
  const pw = need('ADMIN_PASSWORD');
  if (pw.length < 8) throw new Error('ADMIN_PASSWORD 至少 8 位');
  const require = createRequire(import.meta.url);
  const { hashPassword } = require(join(root, 'cloudfunctions/ab-server/dist/auth/password.js'));
  passwordHash = mask(await hashPassword(pw));
}

const sessionSecret = env.SESSION_SECRET ? mask(env.SESSION_SECRET) : derive('session');
const cronSecret = env.CRON_SECRET ? mask(env.CRON_SECRET) : derive('cron');

const rc = JSON.parse(readFileSync(join(root, 'cloudbaserc.json'), 'utf8'));
rc.envId = envId;
for (const f of rc.functions) {
  if (f.name === 'ab-server') {
    f.envVariables = {
      CLOUDBASE_ENV_ID: envId,
      CLOUDBASE_API_KEY: apiKey,
      ADMIN_PASSWORD_HASH: passwordHash,
      SESSION_SECRET: sessionSecret,
      CRON_SECRET: cronSecret,
      ...(env.ADMIN_USERNAME ? { ADMIN_USERNAME: env.ADMIN_USERNAME } : {}),
      ...(env.BOARD_TZ ? { BOARD_TZ: env.BOARD_TZ } : {}),
    };
  }
  if (f.name === 'ab-cron') {
    f.envVariables = {
      CRON_SECRET: cronSecret,
      ...(env.BOARD_URL ? { BOARD_URL: env.BOARD_URL } : {}),
    };
  }
}
writeFileSync(join(root, 'cloudbaserc.json'), `${JSON.stringify(rc, null, 2)}\n`);
// 给后面的步骤用（冒烟测试要 CRON_SECRET）
if (env.GITHUB_ENV) appendFileSync(env.GITHUB_ENV, `CRON_SECRET=${cronSecret}\n`);
console.log(
  `cloudbaserc.json 已生成：环境 ${envId}${env.BOARD_URL ? `，公告板地址 ${env.BOARD_URL}` : ''}`,
);
