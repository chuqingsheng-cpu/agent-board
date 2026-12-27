import { SKILLS } from './plugin.files';

/**
 * 对话安装：用户把一句话发给 agent，agent 用 curl 读这份说明，自己把连接和规矩装好。
 * 说明是写给 agent 看的，按 tool 只给它自己那一份，免得写错地方。
 * 设计稿：chat-install-design.html（2026-12-27，你定了按建议）。
 */

export const INSTALL_TOOLS = [
  'claude-code',
  'codex',
  'antigravity',
  'cursor',
  'workbuddy',
] as const;
export type InstallTool = (typeof INSTALL_TOOLS)[number];

const NAMES: Record<InstallTool, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  workbuddy: 'WorkBuddy',
};

const fence = (lang: string, body: string) => '```' + lang + '\n' + body + '\n```';
const SKILL_NAMES = Object.keys(SKILLS);

/** 把三个 skill 下载到给定目录的命令（macOS / Linux / Windows 的 Git Bash 都能跑）。 */
function skillCommands(base: string, dirs: string[]) {
  const lines: string[] = [];
  for (const dir of dirs) {
    for (const name of SKILL_NAMES) {
      lines.push(
        `mkdir -p ${dir}/${name} && curl -fsS "${base}/api/plugin/skills/${name}/SKILL.md" -o ${dir}/${name}/SKILL.md`,
      );
    }
  }
  return fence('bash', lines.join('\n'));
}

function jsonServer(base: string, urlKey: 'url' | 'serverUrl', extra: Record<string, string> = {}) {
  return JSON.stringify(
    {
      [urlKey]: `${base}/mcp`,
      ...extra,
      headers: { Authorization: 'Bearer <令牌>' },
    },
    null,
    2,
  );
}

function connection(tool: InstallTool, base: string): string {
  switch (tool) {
    case 'claude-code':
      return [
        '先看本机有没有 `claude` 命令（`claude --version`）。有的话运行（已经有 agent-board 时先删掉旧的）：',
        fence(
          'bash',
          `claude mcp remove agent-board -s user 2>/dev/null
claude mcp add --scope user --transport http agent-board ${base}/mcp --header "Authorization: Bearer <令牌>"`,
        ),
        '没有 `claude` 命令时（比如只装了桌面版），改 `~/.claude.json`：在最外层的 `mcpServers` 里加（没有 `mcpServers` 就新建），其他内容一个字都不要动：',
        fence('json', `"agent-board": ${jsonServer(base, 'url', { type: 'http' })}`),
      ].join('\n\n');
    case 'codex':
      return [
        '改 `~/.codex/config.toml`（Codex 桌面版、命令行、IDE 插件共用；没有就新建）。已经有 `[mcp_servers.agent-board]` 这一段的，整段换掉；没有就加在文件末尾：',
        fence(
          'toml',
          `[mcp_servers.agent-board]
url = "${base}/mcp"
http_headers = { "Authorization" = "Bearer <令牌>" }`,
        ),
      ].join('\n\n');
    case 'antigravity':
      return [
        '改 `~/.gemini/config/mcp_config.json`（没有就新建成 `{"mcpServers": {}}`），在 `mcpServers` 里加或替换 `agent-board`：',
        fence('json', `"agent-board": ${jsonServer(base, 'serverUrl')}`),
      ].join('\n\n');
    case 'cursor':
      return [
        '改 `~/.cursor/mcp.json`（所有项目都能用；没有就新建成 `{"mcpServers": {}}`），在 `mcpServers` 里加或替换 `agent-board`：',
        fence('json', `"agent-board": ${jsonServer(base, 'url')}`),
      ].join('\n\n');
    case 'workbuddy':
      return [
        '改 `~/.workbuddy/mcp.json`（没有就新建成 `{"mcpServers": {}}`），在 `mcpServers` 里加或替换 `agent-board`：',
        fence('json', `"agent-board": ${jsonServer(base, 'url')}`),
        '如果重开后 WorkBuddy 的“插件 → MCP 服务器”里 agent-board 是红点，在 `url` 下面加一行 `"type": "streamable-http"` 再试。',
      ].join('\n\n');
  }
}

function rules(tool: InstallTool, base: string): string {
  switch (tool) {
    case 'claude-code':
      return skillCommands(base, ['~/.claude/skills']);
    case 'codex':
    case 'antigravity':
      return skillCommands(base, ['~/.agents/skills']);
    case 'workbuddy':
      return (
        skillCommands(base, ['~/.agents/skills', '~/.codebuddy/skills']) +
        '\n\n装完如果 WorkBuddy 的“技能”里看不到 agent-board，告诉用户可以在“技能”里从 `~/.agents/skills/agent-board` 导入。'
      );
    case 'cursor':
      return [
        'Cursor 没有统一的全局 skill 目录，连接时公告板会把规矩发给你，一般够用。',
        `想更保险的话，告诉用户：打开 Cursor 的 Settings → Rules → User Rules，把下面这份规矩贴进去（你没法替用户改这个设置）：\n\n${base}/api/plugin/skills/agent-board/SKILL.md`,
      ].join('\n\n');
  }
}

function restart(tool: InstallTool): string {
  switch (tool) {
    case 'claude-code':
      return '新开一个会话（桌面版开新对话；命令行退出后重新运行 claude）。';
    case 'codex':
      return '重开 Codex（桌面版关掉重开；命令行退出后重新运行 codex）。';
    case 'antigravity':
      return '重开 Antigravity，或在 Plugins 页刷新 MCP 服务器。';
    case 'cursor':
      return '在 Cursor 的 Settings → MCP 里看 agent-board 是否是绿点；不是就重开 Cursor。';
    case 'workbuddy':
      return '重开 WorkBuddy，到“插件 → MCP 服务器”看 agent-board 是否是绿点。';
  }
}

export function installGuide(tool: InstallTool, base: string): string {
  const name = NAMES[tool];
  return `# 安装 Agent 公告板（给 ${name} 看的说明）

用户让你把 Agent 公告板接到 ${name} 上。照下面做，做完按第 5 步向用户报告。
公告板地址：${base}

## 要遵守的
- **令牌**：就是用户在消息里给你的那串 \`ab_live_\` 开头的字符，下面写作 \`<令牌>\`，替换成它。
  令牌只写进本机的配置文件；不要写进任何代码仓库、不要发到别的网站；回复里不要完整重复，提到时只说末尾 4 位。
- 改任何文件前，先复制一份备份（原文件名后面加 \`.bak\`）。
- 只增加或替换 \`agent-board\` 这一项，文件里其他内容一律保留。改完 JSON 文件要确认它还能正常解析。
- 运行命令、写文件时照常请用户允许。
- 下面的命令是 macOS / Linux / Git Bash 的写法；在 Windows 的 PowerShell 里，用 PowerShell 的写法做同样的事（\`~\` 就是用户目录）。

## 1. 先验一下令牌
${fence('bash', `curl -s -H "Authorization: Bearer <令牌>" ${base}/api/agent/me`)}

返回里有 agent 的名字就对了。返回 401 说明令牌不对或已停用：停下来，请用户在公告板 Agents 页重置令牌后再发给你。

## 2. 配置连接
${connection(tool, base)}

## 3. 装规矩
${rules(tool, base)}

## 4. 生效
${restart(tool)}

## 5. 向用户报告
用两三句话告诉用户：改了哪些文件（备份在哪）、装了哪些技能、需要怎么重开。
最后请用户重开后对你说“看看公告板上有什么任务”，你调用 agent-board 的 list_tasks，能列出来就说明接好了。

装不上时，说清卡在哪一步、报了什么错，把第 2 步的配置内容（令牌替换好）给用户，请用户自己贴进去。
`;
}

/** 不认识的 tool：列出能装的工具，请 agent 问清楚自己是哪个。 */
export function installIndex(base: string): string {
  const list = INSTALL_TOOLS.map(
    (t) => `- ${NAMES[t]}：curl -s "${base}/api/install?tool=${t}"`,
  ).join('\n');
  return `# 安装 Agent 公告板

按你自己是哪个工具，读对应的安装说明再照做：

${list}

不确定自己是哪个，就问用户。都不是的话，告诉用户：公告板的连接地址是 ${base}/mcp（MCP，Streamable HTTP），
请求头 Authorization: Bearer <令牌>；规矩在 ${base}/api/plugin/skills/agent-board/SKILL.md。
`;
}
