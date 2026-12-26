# AI Agents 任务公告板 · 一期实现计划（v1，待你确认）

日期：2026-12-26
依据：`plan.md`（方案 v2，已确认）、`prototype.html`（原型 v2，首页是多项目总览）
总工作量：**9.5 人日**，12 步。用 Claude Code / Codex 并行，日历上大约 4–5 天。
确认前不建仓库、不写代码。

---

## 1. 仓库和结构

新建独立仓库 `agent-board`（私有）。约定照搬 workflow 的 `engineering.md`：`main` 只收 PR，一步一个分支 `feat/s<步号>-<短名>`，提交信息 `<类型>(<范围>): <说明>`，取舍写进 `docs/decisions.md`。

```
agent-board/
├─ apps/
│  ├─ server/        NestJS：/api/admin、/api/agent、/mcp、/api/stream（SSE）
│  └─ web/           Vue 3 + Element Plus + Vite：总览、看板、审核、agents、项目
├─ packages/
│  ├─ shared/        状态机、类型、zod 校验，前后端和 MCP 共用
│  ├─ sdk/           agent 侧 HTTP 客户端（MCP 包和 CLI 共用）
│  ├─ mcp/           npx agent-board-mcp（stdio，给不支持远程 MCP 的客户端）
│  └─ cli/           board 命令行
├─ docs/             接入文档、AGENTS.md 模板、decisions.md
└─ .github/workflows/ci.yml
```

版本跟 workflow 对齐：Node 22、pnpm 10、TypeScript 5.9、NestJS 11、Vue 3.5、Element Plus 2.14、Vitest。数据库线上 CloudBase PG 模式，本机 PGlite，CI 用 PostgreSQL 16。

## 2. 分步

每步一个 PR，带验收项；验收项都要有自动测试，网页步骤附截图。

### 第一阶段 · 后端能用（3.5 人日）

**S1 仓库骨架（0.5）**

- monorepo、ESLint/Prettier、Vitest、CI（lint + 测试 + 构建）、`pnpm dev` 一条命令起本机服务（PGlite）
- 验收：CI 绿；`pnpm dev` 后 `/healthz` 返回 ok

**S2 数据表、状态机、事件、领取和租约（1.5）**

- 表：`projects`、`agents`、`tasks`、`task_events`（只增不改）、`comments`；迁移脚本带回滚
- `shared/transitions.ts`：一张表写死“谁、从哪个状态、能到哪个状态”，服务端唯一入口 `transition()`，同一事务里改任务 + 写事件 + 版本号 +1
- 领取：`UPDATE tasks SET … WHERE id=$1 AND status='ready' AND (assignee IS NULL OR assignee=$agent) RETURNING`
- 租约 30 分钟；每 60 秒扫一次过期的“进行中”，放回“可领取”并记 `lease_expired` 事件
- 暂停、归档的项目里的任务领不到
- 验收：所有非法迁移被拒（逐条测试）；20 个并发领取同一任务只有 1 个成功；租约过期后任务回到可领取且有事件

**S3 鉴权（0.5）**

- 管理员：账号密码（哈希放环境变量），登录发 httpOnly cookie
- agent：令牌只显示一次，库里只存哈希；令牌绑定可访问的项目；可停用、可重置
- 验收：停用后 401；访问未授权项目 403；令牌明文不进日志

**S4 agent 接口 + 自动认项目（0.5）**

- `GET /api/agent/projects`、`GET /api/agent/tasks`、`claim`、`progress`（续约）、`complete`（报告必填摘要）、`block`（原因和需要什么必填）、`release`、`POST tasks`（进待审核）、`comments`
- 认项目：请求带 `repo_url`（规范化成 `host/owner/repo` 比对项目仓库地址）或 `project`；都没有就返回可选项目列表
- 验收：只有领取者能改；agent 看不到草稿和别人的提议；`complete` 后自动把“建议后续任务”生成为待审核提议

**S5 管理接口 + 实时推送（0.5）**

- 项目、任务、agent 的增改；审核（通过、退回附意见）、恢复、重开、收回、取消
- `GET /api/admin/overview`：一次查询返回每个项目的六个数字、完成率、在做的 agent 和最新进度、最近一条动态
- SSE：任何事件写入后推给网页
- 验收：总览接口在 50 个项目、5000 个任务下 200ms 内返回（本机）；网页另开一个窗口改状态，这边 1 秒内更新

> 第一阶段结束：用 curl 能走通“你建任务 → agent 领取 → 报进度 → 完成”。

### 第二阶段 · 网页（3.5 人日）

**S6 项目总览首页（1）**

- 按原型：一个项目一张卡，状态一句话（🔴 受阻 / 🟠 待审核 / 🟢 推进中 / ⚪ 没人在做 / ⏸ 暂停），五个数字，完成率，在做的 agent 和最新进度，最近动态
- 排序：要你处理的多的在前；暂停的在最后
- 顶部汇总数字；下面全部项目的最新动态
- 验收：和原型一致；实时刷新；手机浏览器能看（只读也行）

**S7 项目看板 + 任务详情 + 新建编辑（1.5）**

- 六列看板，卡片显示优先级、agent、最新进度、租约剩余
- 详情抽屉：受阻说明、进度、完成报告、说明、验收标准、时间线；按状态显示能做的操作
- 新建/编辑：标题、项目、优先级、标签、指派、说明（Markdown）、验收标准；存草稿 / 提交审核 / 直接发布
- 验收：原型里能点的操作都能用；非法操作按钮不出现，绕过前端直接调接口也被拒

**S8 审核队列、agents、项目管理、登录页（1）**

- 审核队列按项目分组，可改了再通过、可指派、退回附意见
- agents 页：在线状态、可访问项目、手上任务、完成数、新建/重置/停用令牌
- 项目页：新建、编辑仓库地址、暂停/归档
- 验收：新建 agent 后令牌只显示一次；暂停项目后 agent 领不到其中任务

### 第三阶段 · agent 接入和上线（2.5 人日）

**S9 MCP（1）**

- 服务端 `/mcp`（Streamable HTTP，令牌放 `Authorization` 头），用官方 `@modelcontextprotocol/sdk`
- 工具：`list_projects`、`list_tasks`、`get_task`、`claim_task`、`report_progress`、`complete_task`、`block_task`、`release_task`、`propose_task`、`add_comment`
- `npx agent-board-mcp`：stdio 版，启动时读当前目录 `git remote` 自动带上 `repo_url`
- 远程版没有本地目录，工具参数里可选 `repo_url`；工具说明里写明“先用 git remote 拿仓库地址”
- 验收：Claude Code（远程）、Codex（stdio）、Cursor（远程）各实际跑通一遍领取到完成，过程录屏或截图

**S10 命令行 board（0.5）**

- `board projects / list / show / claim / progress / done / block / release / propose / comment`，都支持 `--json`
- 验收：在 workflow 仓库目录里 `board list` 自动显示序拍匠的任务

**S11 部署和文档（1）**

- CloudBase：新建云托管服务 `agent-board`（服务端 + MCP）、静态托管放网页、独立子域名，路由 `/api`、`/mcp` 到云托管
- 部署脚本和上线步骤文档，跟 workflow 的 `cloudbase.ps1` 同一套路
- `docs/AGENTS.md` 模板（领取、报进度、必须完成或报受阻、新想法用 propose、只认任务说明）；Claude Code 的 Stop 钩子示例
- 验收：线上地址能登录；本机 Claude Code 和云端 Codex 都能连上

**S12 自用一周（计入 S11，不单独算）**

- 把 workflow（序拍匠）和 agent-board 本身两个项目接上，用它跟踪真实任务一周，问题记进 decisions.md

## 3. 顺序和并行

```
S1 → S2 → S3 → S4 → S5 ─┬─ S6 → S7 → S8 ─┐
                        └─ S9 → S10 ──────┴─ S11
```

第一阶段要按顺序做（后面全依赖状态机和表）。S5 完成后，网页（S6–S8）和接入（S9–S10）可以两个 agent 并行。S9 做完就可以用公告板管理它自己剩下的步骤。

## 4. 开工前要你准备的

1. **GitHub 仓库**：我在你账号下建私有仓库 `agent-board`，开工时你说一声我就建。
2. **CloudBase**：放在现在 workflow 用的那个环境里新开一个云托管服务，还是单独建一个新环境。我建议放同一个环境，省一份数据库费用；表加 `ab_` 前缀和序拍匠的分开。
3. **子域名**：需要一个已备案的子域名，例如 `board.<你的域名>`。
4. **管理员密码**：上线前你在云托管的环境变量里设，我不经手。

## 5. 一期不做

GitHub PR 合并自动完成、企业微信/飞书通知、多人账号、任务模板、统计报表，以及方案 0.1 节列的所有编排类功能。
