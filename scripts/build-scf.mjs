// 把服务端打包成 CloudBase HTTP 云函数 ab-server（cloudfunctions/ab-server/）。
// 用法（仓库根目录）：node scripts/build-scf.mjs
// 预编译成 JS，再用 esbuild 打成一个文件（不带 node_modules），加上网页和 scf_bootstrap。
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const pnpm = isWin ? 'pnpm.cmd' : 'pnpm';
const out = join(root, 'cloudfunctions', 'ab-server');

function run(cmd, args, cwd = root) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin });
}

// 1. 编译：共享包、MCP 工具包、服务端、网页（网页由服务端顺带提供，见 apps/server/src/web.static.ts）
run(pnpm, ['--filter', '@ab/shared', '--filter', 'agent-board-mcp', 'build']);
rmSync(join(root, 'apps/server/dist'), { recursive: true, force: true });
run(pnpm, ['--filter', '@ab/server', '--filter', '@ab/web', 'build']);

// 2. 打成单个文件并压缩：不带 node_modules，zip 后约 1.1MB。
//    GitHub 的机器连不上上海的 COS，只能走 1.5MB 以内的直接上传（tcb --deployMode zip）。
//    Nest 按需加载的可选模块、pg 的原生驱动和 PGlite 线上用不到，不打进去。
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const { build } = await import('esbuild');
await build({
  entryPoints: [join(root, 'apps/server/dist/main.js')],
  outfile: join(out, 'main.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  // 压缩，但保留类名（Nest 的依赖注入和日志要用）
  minify: true,
  keepNames: true,
  legalComments: 'none',
  logLevel: 'warning',
  external: [
    '@nestjs/microservices',
    '@nestjs/microservices/microservices-module',
    '@nestjs/websockets',
    '@nestjs/websockets/socket-module',
    'class-transformer',
    'class-validator',
    '@fastify/static',
    'pg-native',
    '@electric-sql/pglite',
  ],
});
cpSync(join(root, 'apps/server/migrations'), join(out, 'migrations'), { recursive: true });
cpSync(join(root, 'apps/web/dist'), join(out, 'web'), { recursive: true });
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify({ name: 'ab-server', version: '1.0.0', private: true, main: 'main.js' }, null, 2)}\n`,
);

// 5. scf_bootstrap：必须 LF 换行、监听 9000
const bootstrap = join(out, 'scf_bootstrap');
writeFileSync(
  bootstrap,
  [
    '#!/bin/bash',
    'set -e',
    'SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"',
    'export NODE_ENV=production',
    'export PORT=9000',
    'export SERVERLESS=true',
    'export REALTIME=poll',
    'export WEB_DIR="${SCRIPT_DIR}/web"',
    'export MIGRATIONS_DIR="${SCRIPT_DIR}/migrations"',
    'export DB_DRIVER="${DB_DRIVER:-cloudbase-rpc}"',
    'export CLOUDBASE_ENV_ID="${CLOUDBASE_ENV_ID:-${TCB_ENV:-}}"',
    'NODE_BIN="$(command -v node || echo /var/lang/node24/bin/node)"',
    'exec "${NODE_BIN}" "${SCRIPT_DIR}/main.js"',
    '',
  ].join('\n'),
);
try {
  chmodSync(bootstrap, 0o755);
} catch {
  /* Windows 忽略 */
}
// zip 后要在 1.5MB 以内（tcb 直接上传的上限），超了就提前报错
try {
  const zip = join(root, 'cloudfunctions', 'ab-server.zip');
  rmSync(zip, { force: true });
  execFileSync('zip', ['-qr9', zip, '.'], { cwd: out });
  const size = statSync(zip).size;
  rmSync(zip, { force: true });
  console.log(`zip 后 ${(size / 1024).toFixed(0)} KB`);
  if (size > 1.45 * 1024 * 1024)
    throw new Error(`云函数包 zip 后 ${(size / 1048576).toFixed(2)}MB，超过 1.5MB 直接上传上限`);
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  console.log('本机没有 zip 命令，跳过大小检查');
}
console.log(
  `\n打包好了：${out}\n下一步：tcb fn deploy ab-server -e <环境ID> --httpFn --force --deployMode zip`,
);
