#!/usr/bin/env node
// Claude Code 的 Stop 钩子示例：agent 想结束时，如果它在公告板上还有“进行中”的任务没交代，
// 就拦下来，提醒它先 complete_task 或 block_task。不依赖任何包，Node 20 以上直接跑。
//
// 配置（.claude/settings.json）：
// {
//   "hooks": {
//     "Stop": [{ "hooks": [{ "type": "command", "command": "node docs/hooks/board-stop-check.mjs" }] }]
//   }
// }
// 需要环境变量 BOARD_URL、BOARD_TOKEN（和 MCP 配置里的一样）。没设时什么都不做。
import { execFileSync } from 'node:child_process';

const base = (process.env.BOARD_URL || '').replace(/\/+$/, '');
const token = process.env.BOARD_TOKEN;
if (!base || !token) process.exit(0);

// Claude Code 从 stdin 传入钩子信息；stop_hook_active 表示上一次已经因为这个钩子继续过，避免死循环
let input = {};
try {
  input = JSON.parse(
    await new Promise((r) => {
      let s = '';
      process.stdin.on('data', (d) => (s += d)).on('end', () => r(s || '{}'));
    }),
  );
} catch {}
if (input.stop_hook_active) process.exit(0);

const get = async (path) => {
  const res = await fetch(`${base}/api/agent${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

try {
  let repo = '';
  try {
    repo = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  } catch {}
  const [me, list] = await Promise.all([
    get('/me'),
    get(`/tasks${repo ? `?repo_url=${encodeURIComponent(repo)}` : ''}`),
  ]);
  const open = list.tasks.filter((t) => t.status === 'in_progress' && t.claimedByAgentId === me.id);
  if (!open.length) process.exit(0);
  const codes = open.map((t) => `${t.code} ${t.title}`).join('；');
  console.log(
    JSON.stringify({
      decision: 'block',
      reason: `公告板上你还有进行中的任务：${codes}。结束前请用 complete_task 写完成报告，或用 block_task 写清卡在哪、需要人做什么。`,
    }),
  );
} catch {
  // 公告板连不上时不拦，免得卡住 agent
  process.exit(0);
}
