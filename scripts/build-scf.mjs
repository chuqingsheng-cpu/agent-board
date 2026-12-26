// 把服务端打包成 CloudBase HTTP 云函数 ab-server（cloudfunctions/ab-server/）。
// 用法（仓库根目录）：node scripts/build-scf.mjs [--skip-install]
// 思路和序拍匠（workflow 仓库）的 build-scf.mjs 一样：预编译成 JS，装 Linux x64 生产依赖，生成 scf_bootstrap。
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skipInstall = process.argv.includes('--skip-install');
const isWin = process.platform === 'win32';
const pnpm = isWin ? 'pnpm.cmd' : 'pnpm';
const npm = isWin ? 'npm.cmd' : 'npm';
const out = join(root, 'cloudfunctions', 'ab-server');

function run(cmd, args, cwd = root) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin });
}

// 1. 编译：共享包、MCP 工具包、服务端、网页（网页由服务端顺带提供，见 apps/server/src/web.static.ts）
run(pnpm, ['--filter', '@ab/shared', '--filter', 'agent-board-mcp', 'build']);
rmSync(join(root, 'apps/server/dist'), { recursive: true, force: true });
run(pnpm, ['--filter', '@ab/server', '--filter', '@ab/web', 'build']);

// 2. 组装函数目录（保留已装好的 node_modules，--skip-install 时复用）
mkdirSync(out, { recursive: true });
for (const d of ['dist', 'migrations', 'web'])
  rmSync(join(out, d), { recursive: true, force: true });
cpSync(join(root, 'apps/server/dist'), join(out, 'dist'), { recursive: true });
cpSync(join(root, 'apps/server/migrations'), join(out, 'migrations'), { recursive: true });
cpSync(join(root, 'apps/web/dist'), join(out, 'web'), { recursive: true });

// 生产依赖：去掉工作区包（下面直接拷进去）和 PGlite（线上用 CloudBase 数据库，不装）
const serverPkg = JSON.parse(readFileSync(join(root, 'apps/server/package.json'), 'utf8'));
const deps = { ...serverPkg.dependencies };
for (const k of ['@ab/shared', 'agent-board-mcp', '@electric-sql/pglite']) delete deps[k];
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify({ name: 'ab-server', version: '1.0.0', private: true, main: 'dist/main.js', dependencies: deps }, null, 2)}\n`,
);

// 3. 装 Linux x64 生产依赖
if (!skipInstall) {
  rmSync(join(out, 'node_modules'), { recursive: true, force: true });
  rmSync(join(out, 'package-lock.json'), { force: true });
  run(npm, ['install', '--omit=dev', '--os=linux', '--cpu=x64', '--no-audit', '--no-fund'], out);
}

// 4. 工作区包：拷编译好的 dist（ESM，Node 24 可以直接 require）
for (const [name, dir] of [
  ['@ab/shared', 'packages/shared'],
  ['agent-board-mcp', 'packages/mcp'],
]) {
  const target = join(out, 'node_modules', ...name.split('/'));
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  cpSync(join(root, dir, 'dist'), join(target, 'dist'), { recursive: true });
  const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  delete pkg.bin;
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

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
    'export DB_DRIVER="${DB_DRIVER:-cloudbase-rpc}"',
    'export CLOUDBASE_ENV_ID="${CLOUDBASE_ENV_ID:-${TCB_ENV:-}}"',
    'NODE_BIN="$(command -v node || echo /var/lang/node24/bin/node)"',
    'exec "${NODE_BIN}" "${SCRIPT_DIR}/dist/main.js"',
    '',
  ].join('\n'),
);
try {
  chmodSync(bootstrap, 0o755);
} catch {
  /* Windows 忽略 */
}
console.log(`\n打包好了：${out}\n下一步：tcb fn deploy ab-server -e <环境ID> --httpFn --force`);
