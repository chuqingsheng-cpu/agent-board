# 开源方案调研：有没有现成的“多项目 AI agent 任务公告板”

日期：2026-12-26
对照的需求（你的原话归纳）：

1. **以项目为中心**，首页一眼看清多个项目的当前状态
2. **任何 agent** 都能在所属项目里领任务、标“进行中”、交“已完成”和完成情况
3. **你建任务、审核后**才给 agent 用
4. **不做编排**（不像 T3、ORCA 那样派活、调度、启动 agent）
5. 部署要国内能稳定访问（你现在用 CloudBase）

结论先说：**没有一个能直接用的。** 能接近的分三类，各差一块关键能力。

---

## A. 专门给 AI agent 用的任务板（最接近，但都是小项目）

| 项目                                            | 是什么                                                                                                | 对上的                                                     | 差的                                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **agent-tasks**（keshrath，MIT，npm 1.9.x）     | 给 agent 用的轻量 Jira：31 个 MCP 工具 + REST，任务带项目字段，有领取、审批关、看板（localhost:3422） | 任何 agent 经 MCP 领取/推进；有审批；能按项目筛            | 只在本机跑（stdio，localhost 看板，无登录），云端 agent 用不了；核心是“流水线阶段 + 依赖”，偏编排；首页不是多项目总览 |
| **DL4P1N/agent-board**（MIT，1 星，黑客松项目） | 多个 agent 分工做**一个**项目，原子领取、文件锁、依赖、规划者审批                                     | 原子领取、提议任务要审批、实时网页                         | 一板一项目；核心是让 agent 互相协调，偏编排；很早期                                                                   |
| **agent-track**（narekgevorgyan）               | 自托管任务板：一个 Cloudflare Worker + D1，8 个 MCP 工具，实时网页                                    | 方向最像                                                   | 绑定 Cloudflare，国内访问不稳；GitHub 页面这次没读到（抓取服务限流），成熟度未核实                                    |
| **saltbo/agent-kanban**（181 星，FSL 许可）     | agent 任务板，Todo/进行中/待审/完成/取消，有审核                                                      | 不启动 agent，只记录；有人工审核                           | 绑定 Cloudflare；依赖作者自家的 Enbor/Realmroot 体系；没有 MCP；许可非开源（两年后转 Apache）                         |
| **Backlog.md**（MrLesk，约 7.3k 星，MIT）       | 仓库里用 Markdown 文件管任务，CLI + MCP，本地看板                                                     | 最成熟；任何 agent 用 CLI/MCP；一个 MCP 能跟着工作区切项目 | 每个仓库一份任务，**没有跨项目总览**；看板只在 127.0.0.1；没有领取/指派/进行中租约                                    |

## B. agent 编排平台（功能多，但正是你说不要的那类）

| 项目                                   | 说明                                                                                                                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Multica**（约 6.2 万星，v0.17）      | 把 coding agent 当团队成员管：本机守护进程**启动** Claude Code、Codex、Cursor 等去干活；有项目、审核关、在线状态，支持飞书、钉钉、企业微信。许可是 Apache 2.0 加附加条款（组织内自托管免费）。它要接管 agent 的运行，和“我自己开 agent、只要看进度”不一致 |
| **Vibe Kanban**（BloopAI）             | 看板 + 给每个 agent 开工作区跑任务。README 已写明**正在停止维护**                                                                                                                                                                                         |
| DanWahlin/ai-agent-board、orchboard 等 | 拖卡片就派给 agent 去跑，同属编排类                                                                                                                                                                                                                       |

## C. 通用项目管理 + MCP（成熟，但不懂 agent）

| 项目                                             | 对上的                                                                                                         | 差的                                                                                                                                                                               |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plane 社区版自托管** + 官方 `plane-mcp-server` | 成熟的开源 Jira 替代；项目、状态、评论齐全；官方 MCP 能改状态、写评论；社区版用 stdio 模式指向自己的服务器即可 | 每台跑 agent 的机器要装 Python/uv；没有“领取租约”，agent 断了任务会一直挂在进行中；“审核后才给 agent”只能靠约定（agent 能看到所有任务）；没有 agent 在线面板；整套 Docker 部署偏重 |

其他通用看板（Kanboard、Vikunja、Planka 等）也有社区 MCP，问题和 Plane 一样，而且更弱。

---

## 建议

**自己做，按方案 v2（约 9.5 人日）。** 理由：

- 你要的组合是“多项目总览 + 任何 agent 自报状态 + 审核闸门 + 不编排 + 国内云上可用”。现成的每个都缺至少一块，而缺的正好是核心（总览、云上、审核闸门、进行中可信）。
- 最接近的 agent-tasks 要改的部分（加登录和令牌、远程 MCP、换成 PostgreSQL 上 CloudBase、做总览首页、去掉流水线和依赖）几乎等于重写，省不下几天，还要接手别人的代码。
- 自己做的 9.5 人日里，大头是网页；接口和 MCP 都不复杂。

**借鉴的地方（直接抄思路，不抄代码）：**

- Backlog.md：给 agent 的使用说明写进 `AGENTS.md`，CLI 输出稳定 JSON；一个 MCP 跟着当前工作区自动切项目（和方案里按 git remote 认项目一致）。
- agent-tasks：MCP 工具命名和粒度；完成时附“产物”（测试结果、规格）。
- DL4P1N/agent-board：15 分钟无更新标“停滞”，和我们的租约思路一致。
- saltbo/agent-kanban：提交的工作要“不是领取者本人”审核，对应我们“只有你能审核”。

**如果想先零开发试一试：** 用 Plane 社区版 + 官方 MCP，部署约 1 天，再写一份 `AGENTS.md` 约定。能先验证“agent 会不会老实报状态”，但上面那几块缺口会一直在。

## 来源

- agent-tasks 介绍：https://dev.to/keshrath/how-i-got-multiple-ai-coding-agents-to-stop-losing-track-of-their-work-19nb
- DL4P1N/agent-board：https://github.com/DL4P1N/agent-board
- agent-track：https://github.com/narekgevorgyan/agent-track（未读到页面）
- saltbo/agent-kanban：https://cdn.jsdelivr.net/gh/saltbo/agent-kanban@main/README.md
- Backlog.md：https://github.com/MrLesk/Backlog.md
- Multica：https://raw.githubusercontent.com/multica-ai/multica/main/README.md
- Vibe Kanban：https://raw.githubusercontent.com/BloopAI/vibe-kanban/main/README.md
- Plane MCP：https://developers.plane.so/dev-tools/mcp-server
