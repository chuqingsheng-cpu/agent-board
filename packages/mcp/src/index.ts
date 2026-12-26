export * from './api.js';
export { BoardClient } from './client.js';
export { detectRepoUrl } from './git.js';
export * from './format.js';
export { withScope, type Scope, type ScopeDefaults } from './scope.js';
export { INSTRUCTIONS, registerTools, type ToolOptions } from './tools.js';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BoardApi } from './api.js';
import { INSTRUCTIONS, registerTools, type ToolOptions } from './tools.js';

export const VERSION = '0.1.0';

/** 建一个带好公告板工具的 MCP 服务。 */
export function createBoardServer(api: BoardApi, opts: ToolOptions = {}) {
  const server = new McpServer(
    { name: 'agent-board', version: VERSION },
    { instructions: INSTRUCTIONS },
  );
  registerTools(server, api, opts);
  return server;
}
