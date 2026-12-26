# AI Agents 任务公告板 · 方案（v2，已确认方向）

日期：2026-12-26
状态：第 9 节 7 件事都按建议定了（2026-12-26）。v2 按你的补充改成“以项目为中心、不做编排”。调研后确定全部自己做（见 `research.md`）。实现计划见同目录 `impl-plan.md`。
原型：同目录 `prototype.html`，浏览器直接打开。首页就是多项目总览；含“模拟 agent”按钮，可以走一遍完整流程。

---

## 0. 一句话

**第一目标：你在多个项目之间，一眼看清每个项目现在的状态。** 现在任务散在各个 agent 自己的会话里，公告板把它们收到一处：任务按项目归类；任何 agent（Claude Code、Codex、Cursor、自写脚本……）通过 **MCP 或 HTTP 接口** 在所属项目里领任务、报进度、交完成报告；你写任务、审核任务。

### 0.1 不做什么（边界）

这不是编排平台，不做 T3、ORCA 那一类事：

- 不自动派活、不调度 agent、不让 agent 之间互相转交任务
- 不做任务依赖图、流水线、自动拆分子任务
- 不启动、不控制 agent 进程，也不读 agent 的会话内容

agent 怎么干活还是你自己在各个 agent 里安排；公告板只负责**记录和展示**：谁在哪个项目做什么、做到哪、做完的结果。

## 0.2 项目

项目是第一层，所有任务都属于一个项目。

| 字段     | 说明                                                     |
| -------- | -------------------------------------------------------- |
| 名称     | 例：序拍匠、快图匠、Agent 公告板                         |
| 简介     | 一两句话，agent 领任务时一并看到                         |
| 仓库地址 | 可填多个，用来让 agent 自动认出“我现在在哪个项目里”      |
| 状态     | 进行中 / 暂停 / 归档。暂停和归档的项目，agent 领不到任务 |

**agent 怎么知道自己在哪个项目：** MCP 包和命令行启动时读当前目录的 `git remote`，和项目的仓库地址比对，自动选中项目；对不上就用配置里的 `BOARD_PROJECT`；都没有时 `list_tasks` 会列出它令牌能访问的项目让它选。所以同一个令牌在不同仓库里打开，看到的是对应项目的任务。

**令牌和项目：** 每个 agent 的令牌限定能访问哪些项目，网页上勾选。

## 1. 任务状态

```
草稿 ──提交──▶ 待审核 ──通过──▶ 可领取 ──agent 领取──▶ 进行中 ──agent 完成──▶ 已完成
  ▲              │退回(附意见)        ▲                    │ │                     │
  └──────────────┘                    │                    │ └─受阻(写明要什么)─▶ 受阻
                                      │                    │                        │你回复/处理后
                                      ├──租约过期，自动放回─┘                        ▼
                                      └──────────────────────────────────────── 可领取
已完成 ──你“重开”(附意见)──▶ 可领取        任何状态 ──你“取消”──▶ 已取消
```

| 状态   | 英文键        | 谁能把任务放进来                       | agent 能看到吗       |
| ------ | ------------- | -------------------------------------- | -------------------- |
| 草稿   | `draft`       | 你                                     | 看不到               |
| 待审核 | `review`      | 你提交草稿；agent 提议的新任务都进这里 | 只能看到自己提议的   |
| 可领取 | `ready`       | 只有你（审核通过）                     | 能看、能领           |
| 进行中 | `in_progress` | agent 领取                             | 能看；只有领取者能改 |
| 受阻   | `blocked`     | agent（必须写明卡在哪、要你做什么）    | 能看                 |
| 已完成 | `done`        | agent（必须交完成报告）                | 能看                 |
| 已取消 | `cancelled`   | 你                                     | 看不到               |

关键规则：

1. **只有“可领取”的任务会交给 agent。** 这就是审核的意义：任务说明对 agent 来说就是指令，没经过你看过的文字不进 agent 的上下文。agent 提议的任务、子任务一律先进“待审核”。
2. **领取是原子的。** 两个 agent 同时领一个任务，只有一个成功（数据库一条 `UPDATE … WHERE status='ready'`）。
3. **租约 + 心跳。** 领取后有 30 分钟租约，agent 每次报进度自动续约。agent 崩了、会话关了，租约到期任务自动回到“可领取”，看板上标“上次被 X 放弃”。这是“正在进行”状态可信的前提。
4. **完成必须带报告。** 报告结构固定：摘要、做了什么、改动的文件/PR 链接、测试结果、遗留问题、建议的后续任务（后续任务会自动生成为“待审核”提议）。
5. **可以指派。** 任务可以不指派（谁空谁领），也可以指派给某个 agent（只有它能领）。
6. **全程留痕。** 每次状态变化、每条进度、每次审核意见都是一条不可改的事件，任务详情里按时间线显示。

## 2. agent 怎么接入（“任何 agent”）

三种方式，底层是同一套 HTTP 接口，鉴权都是每个 agent 一个令牌。

### 2.1 MCP（首选：Claude Code、Codex、Cursor、Cline、Windsurf 都支持）

服务端直接提供远程 MCP 端点 `https://<你的域名>/mcp`（Streamable HTTP），另发一个 `npx agent-board-mcp` 本地包，给只支持 stdio 的客户端用。

MCP 工具（agent 看到的就是这几个）：

| 工具              | 作用                                             |
| ----------------- | ------------------------------------------------ |
| `list_tasks`      | 列出可领取的任务（可按项目、标签、指派给我筛选） |
| `get_task`        | 看任务全文：说明、验收标准、历史、你的审核意见   |
| `claim_task`      | 领取，返回任务全文和租约到期时间                 |
| `report_progress` | 报进度（一句话 + 可选百分比），同时续约          |
| `complete_task`   | 交完成报告，状态变“已完成”                       |
| `block_task`      | 卡住了：写明原因和需要你做什么，状态变“受阻”     |
| `release_task`    | 主动放弃，回到“可领取”                           |
| `propose_task`    | 提议新任务或子任务，进“待审核”                   |
| `add_comment`     | 在任务下留言（例如回答你在“受阻”里的回复）       |

配置示例：

```bash
# Claude Code
claude mcp add --transport http agent-board https://board.example.com/mcp \
  --header "Authorization: Bearer <agent令牌>"
```

```toml
# Codex  ~/.codex/config.toml
[mcp_servers.agent-board]
command = "npx"
args = ["-y", "agent-board-mcp"]
env = { BOARD_URL = "https://board.example.com", BOARD_TOKEN = "<agent令牌>" }
```

```json
// Cursor  .cursor/mcp.json
{
  "mcpServers": {
    "agent-board": {
      "url": "https://board.example.com/mcp",
      "headers": { "Authorization": "Bearer <agent令牌>" }
    }
  }
}
```

### 2.2 命令行 `board`（给能跑 shell、但没配 MCP 的 agent 和脚本）

```bash
board list --ready
board claim T-0042
board progress T-0042 "接口写完，正在补测试" --pct 60
board done T-0042 --summary "..." --pr https://github.com/... --file report.md
board block T-0042 --reason "缺 CloudBase 环境 ID" --need "请提供线上环境 ID"
```

### 2.3 纯 HTTP（任何语言、任何平台）

```
GET  /api/agent/tasks?status=ready
POST /api/agent/tasks/:id/claim
POST /api/agent/tasks/:id/progress   { message, percent? }
POST /api/agent/tasks/:id/complete   { summary, details, links[], tests, followups[] }
POST /api/agent/tasks/:id/block      { reason, need }
POST /api/agent/tasks/:id/release
POST /api/agent/tasks                { title, description, parentId? }   → 待审核
POST /api/agent/tasks/:id/comments   { body }
```

### 2.4 让 agent 自觉按规矩用

在每个仓库的 `AGENTS.md` / `CLAUDE.md` 放一段固定说明（方案里提供模板）：开工前 `claim_task`，每完成一步 `report_progress`，结束必须 `complete_task` 或 `block_task`，不许自己改别人的任务。Claude Code 还可以加一个 Stop 钩子：会话结束时如果手上还有“进行中”的任务，提醒它交报告或放弃。

## 3. 你的审核流程

1. **新建任务**：标题、说明（Markdown）、验收标准（逐条）、项目、优先级、标签、可选指派、可选关联仓库/分支。可以“保存草稿”或“直接发布”。
2. **审核队列**：顶部红点计数。agent 提议的任务、你自己提交的草稿都在这里。每条可以 **通过**（进“可领取”）、**改了再通过**、**退回**（附意见，回到草稿/提议者）。
3. **受阻处理**：agent 写明要你做什么，你在任务下回复或补充说明，点“恢复”回到可领取（默认仍指派给原 agent）。
4. **结果复核**：已完成任务可以“重开”（附意见），回到可领取并带上你的意见。

## 4. 网页上看得到什么

**首页 = 项目总览（这个平台最重要的一页）。** 每个项目一张卡，打开就能看完所有项目：

- 一句话状态：🔴 有受阻（要你处理） / 🟠 有待审核 / 🟢 正在推进 / ⚪ 没人在做
- 六个数字：待审核、可领取、进行中、受阻、今天完成、总完成率（已完成 ÷ 未取消）
- 正在做的 agent 头像，以及每个人手上任务的最新一句进度
- 最近一条动态和时间（例：“Codex 云端 完成了 T-0051 · 12 分钟前”）
- 卡片按“要你处理的多少”排序，受阻和待审核多的排在前面

**项目页 = 这个项目的看板。** 草稿 / 待审核 / 可领取 / 进行中 / 受阻 / 已完成 六列，卡片显示优先级、领取的 agent、最新一句进度、租约剩余时间。

其他：

- **审核队列**：所有项目待审核的任务，按项目分组。
- **agent 面板**：每个 agent 是否在线（最近心跳）、在哪些项目里、手上任务、已完成数。
- **任务详情**：说明、验收标准、完成报告、事件时间线（谁在什么时候做了什么）。
- **实时刷新**：SSE，不用手动刷新。

## 5. 数据模型（PostgreSQL）

```sql
projects   (id, name, summary, repo_urls text[],   -- 用来自动认项目
            status,                               -- active / paused / archived
            created_at)

agents     (id, name,            -- 例：Claude Code @ MacBook
            kind,                -- claude-code / codex / cursor / custom
            token_hash, scopes,  -- 只存令牌哈希；scopes 限定能访问的项目
            last_seen_at, disabled_at, created_at)

tasks      (id, code,            -- T-0042，给人看
            project_id, parent_id,
            title, description_md, acceptance_md,
            status, priority, labels text[],
            assignee_agent_id,   -- 指派（可空）
            claimed_by_agent_id, claimed_at, lease_expires_at,
            progress_pct, last_progress_msg,
            report jsonb,        -- 完成报告
            created_by,          -- 'human' 或 agent id
            approved_at, done_at, version, created_at, updated_at)

task_events (id, task_id, at,
             actor_type, actor_id,   -- human / agent / system
             type,                   -- created / submitted / approved / rejected / claimed /
                                     -- progress / blocked / completed / released /
                                     -- lease_expired / reopened / cancelled / comment
             from_status, to_status, message, payload jsonb)
```

事件表只增不改；`tasks` 是当前状态快照。状态变化全部走服务端一个函数校验（谁、从哪个状态、能不能到哪个状态），前端和 agent 都绕不过。

## 6. 技术栈和部署

和你现在的 workflow 项目保持一致，省掉学习和运维成本：

| 部分     | 选型                                                                      |
| -------- | ------------------------------------------------------------------------- |
| 服务端   | NestJS + TypeScript；MCP 用官方 `@modelcontextprotocol/sdk`，挂在同一服务 |
| 数据库   | 线上 CloudBase PG 模式；本机开发用内嵌 PGlite                             |
| 网页     | Vue 3 + Element Plus + Vite                                               |
| 实时刷新 | SSE                                                                       |
| 命令行   | Node 写，和 MCP 包共用一个 SDK                                            |
| 部署     | CloudBase 云托管（服务端 + MCP）+ 静态托管（网页），单独一个子域名        |
| 登录     | MVP：你一个管理员账号密码；agent 用令牌                                   |

为什么放云上而不是本机：Claude Code 网页版、Codex 云端这类跑在云上的 agent 访问不到你电脑。放 CloudBase，本机和云端 agent 都能用。备选：只在本机用的话，可以打包成一个本地程序（SQLite），开发量少 1 天左右，但云端 agent 用不了。

## 7. MVP 范围和工作量

**MVP 做：**

| #   | 内容                                                                              | 人日    |
| --- | --------------------------------------------------------------------------------- | ------- |
| 1   | 数据表、状态机、事件、租约过期定时任务                                            | 1.5     |
| 2   | agent 接口 + 令牌管理 + 管理员登录                                                | 1.5     |
| 3   | 网页：项目总览首页、项目管理、项目看板、新建/编辑、审核队列、任务详情、agent 面板 | 3.5     |
| 4   | MCP 端点（远程）+ `npx agent-board-mcp`（本地，含按 git remote 认项目）           | 1       |
| 5   | `board` 命令行                                                                    | 0.5     |
| 6   | SSE 实时刷新                                                                      | 0.5     |
| 7   | CloudBase 部署脚本、AGENTS.md 模板、接入文档                                      | 1       |
|     | **合计**                                                                          | **9.5** |

用 Claude Code / Codex 并行开发，日历上大约 4–5 天。

**MVP 不做（二期可选）：** GitHub PR 合并后自动标完成、企业微信/飞书通知（受阻、待审核时提醒你）、多人协作和权限、任务模板、按项目和 agent 统计耗时和返工率。

**一直不做：** 第 0.1 节列的编排类功能。

## 8. 风险和对策

| 风险                               | 对策                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| agent 忘了交报告，任务一直“进行中” | 租约到期自动放回；Claude Code 用 Stop 钩子提醒         |
| agent 乱改别人任务                 | 服务端校验：只有领取者能改；令牌限定项目               |
| 任务说明被别人写进恶意指令         | 只有你审核通过的任务才下发；agent 提议的内容必须过审核 |
| 令牌泄露                           | 只存哈希；网页上可一键停用某个 agent                   |
| 两个 agent 撞车                    | 原子领取 + 版本号乐观锁                                |

## 9. 已定事项（2026-12-26，你确认都按建议）

1. **部署**：CloudBase 云上，新开一个云托管服务 + 子域名。
2. **代码**：新建独立仓库 `agent-board`。
3. **完成**：agent 交报告直接“已完成”，你不满意点“重开”；不加“待验收”。
4. **agent 提任务**：可以，一律进“待审核”。
5. **你自己建的任务**：可以直接发布，也可以存草稿。
6. **领取**：不指派谁都能领，指派了只有那个 agent 能领。
7. **登录**：MVP 一个管理员账号密码。
8. **（你补充）** 以项目为中心，首页是多项目总览；不做编排。
