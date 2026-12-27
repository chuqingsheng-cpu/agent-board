#!/usr/bin/env node
/**
 * 本地 stdio 版：给只支持 stdio 的客户端（如 Codex）用。
 * 环境变量：BOARD_URL、BOARD_TOKEN，可选 BOARD_PROJECT。
 * 启动时读当前目录的 git remote，list_tasks / propose_task 不传项目时自动用它。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BoardClient } from './client.js';
import { detectRepoUrl } from './git.js';
import { createBoardServer } from './index.js';

const url = process.env.BOARD_URL;
const token = process.env.BOARD_TOKEN;
if (!url || !token) {
  console.error(
    'agent-board-mcp：要先设置环境变量 BOARD_URL（公告板地址）和 BOARD_TOKEN（网页 Agents 页生成的令牌）',
  );
  process.exit(1);
}

const repoUrl = await detectRepoUrl();
const server = createBoardServer(new BoardClient(url, token), {
  defaultRepoUrl: repoUrl,
  defaultProject: process.env.BOARD_PROJECT || null,
  files: {
    read: async (p) => ({ name: basename(p), data: new Uint8Array(await readFile(resolve(p))) }),
    write: async (p, data) => {
      const abs = resolve(p);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, data);
      return abs;
    },
  },
});
await server.connect(new StdioServerTransport());
// stdout 归 MCP 协议用，日志只能写 stderr
console.error(
  `agent-board-mcp 已启动：${url}${repoUrl ? `，当前仓库 ${repoUrl}` : '，当前目录不是 git 仓库'}`,
);
