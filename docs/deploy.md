# 上线步骤（CloudBase，公告板自己的环境）

公告板放在一个**新建的、只给它用的** CloudBase 环境里，不和序拍匠合用。架构：

| 部分     | 放哪                                     | 说明                                                                              |
| -------- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| 服务端   | HTTP 云函数 `ab-server`（Node 24）       | 网页接口 `/api`、agent 接口 `/api/agent`、远程 MCP `/mcp`。按调用计费，空闲缩到 0 |
| 定时任务 | 事件函数 `ab-cron`，每 5 分钟            | 把 30 分钟没报进度的任务放回可领取，清理旧的登录失败记录                          |
| 网页     | 静态托管                                 | `apps/web/dist`                                                                   |
| 数据库   | 云数据库 PostgreSQL（共享版）            | 没有直连，服务端经 HTTPS 调数据库函数 `ab_rpc_query`（`DB_DRIVER=cloudbase-rpc`） |
| 域名     | HTTP 访问服务绑一个子域名（要 ICP 备案） | `/api`、`/mcp` 转到 `ab-server`，其他走静态托管                                   |

云函数上没有常驻进程，所以网页不用推送，改成每 10 秒自动刷新（顶栏显示“自动刷新”）。

## 0. 本机准备（一次）

```powershell
npm i -g @cloudbase/cli
tcb login
copy .env.cloudbase.example .env.cloudbase.local   # 下面几步拿到值后填进去，不要提交
```

## 1. 新建环境、开数据库

1. CloudBase 控制台新建环境（按量计费），记下**环境 ID**，填进 `.env.cloudbase.local` 的 `CLOUDBASE_ENV_ID`。
2. 在这个环境里开通**云数据库 PostgreSQL**。
3. 打开数据库的 SQL 编辑器，执行 [`apps/server/scripts/cloudbase-rpc.sql`](../apps/server/scripts/cloudbase-rpc.sql)（建 `ab_rpc_query`，只授权给服务端密钥）。
4. 控制台 → 环境配置 → API Key，建一个服务端用的 API Key（service_role），填进 `CLOUDBASE_API_KEY`。

## 2. 建表

```powershell
.\scripts\cloudbase.ps1 -Action migrate
```

会建 `ab_` 开头的表，重复跑不会出错。以后加了新的迁移文件也是跑这一句（上线新版本前先跑）。

## 3. 部署服务端

```powershell
pnpm --filter @ab/server hash-password       # 输入管理员密码，得到 ADMIN_PASSWORD_HASH
.\scripts\cloudbase.ps1 -Action deploy-server
```

然后在控制台 → 云函数 → `ab-server` → 函数配置里设环境变量（内存 512 MB、超时 60 秒）：

| 变量                  | 值                                                 |
| --------------------- | -------------------------------------------------- |
| `ADMIN_PASSWORD_HASH` | 上面生成的哈希                                     |
| `SESSION_SECRET`      | 随机 32 位以上字符串（改了它所有人都要重新登录）   |
| `CLOUDBASE_ENV_ID`    | 环境 ID                                            |
| `CLOUDBASE_API_KEY`   | 第 1 步的 API Key                                  |
| `CRON_SECRET`         | 随机 32 位字符串，定时任务用                       |
| `ADMIN_USERNAME`      | 可选，默认 `admin`                                 |
| `BOARD_TZ`            | 可选，“今天完成”按哪个时区算，默认 `Asia/Shanghai` |

`PORT=9000`、`NODE_ENV=production`、`SERVERLESS=true`、`REALTIME=poll`、`DB_DRIVER=cloudbase-rpc` 由 `scf_bootstrap` 自动设好，不用填。

## 4. 部署网页、绑域名

```powershell
.\scripts\cloudbase.ps1 -Action deploy-web
```

控制台 → HTTP 访问服务：

1. 绑定自定义子域名（例如 `board.你的域名.com`，要 ICP 备案）并配好证书。
2. 加路由：`/api` → 云函数 `ab-server`，`/mcp` → 云函数 `ab-server`，都**透传路径**、**关掉 CloudBase 自带鉴权**（公告板自己校验登录和令牌）。
3. `/` 走静态托管。网页是单页应用，静态托管的 404 页面设成 `index.html`，刷新 `/p/...` 这类地址才不会 404。

## 5. 部署定时任务

```powershell
.\scripts\cloudbase.ps1 -Action deploy-cron
```

在 `ab-cron` 的函数配置里设：`BOARD_URL` = `https://board.你的域名.com`，`CRON_SECRET` = 和 `ab-server` 一样。定时触发器（每 5 分钟）写在 `cloudbaserc.json` 里，部署时一起建好；控制台里可以手动测一次，返回 `{"expired":0}` 就对了。

以后三样一起更新：`.\scripts\cloudbase.ps1 -Action deploy-all`。

## 6. 验证

1. 打开 `https://board.你的域名.com/api/health`，返回 `{"ok":true,...}`。
2. 打开网站，用管理员账号登录；新建一个项目，填上仓库地址。
3. Agents 页添加一个 agent，复制弹窗里的 Claude Code 配置，在本机跑；在 agent 里说“看看公告板上有什么任务”，接入说明页会显示“已连上”。
4. 在网页上发布一个小任务，让 agent 领取、报进度、完成，看板上能看到它从可领取走到已完成。

## 7. 给 Codex 和命令行用（可选）

Codex 这类只支持 stdio 的客户端要用 `agent-board-mcp`，脚本和人用命令行 `board`。两种装法：

- **发布到 npm**（配置里写 `npx -y agent-board-mcp`）：`npm login` 后在仓库根目录跑
  `pnpm --filter agent-board-mcp publish --access public` 和 `pnpm --filter agent-board-cli publish --access public`。
  注意发布到 npm 后，这两个包的代码谁都能看到（服务端和网页不受影响）。
- **不发布**：在本机把仓库 build 一次，Codex 配置里把 `command = "npx"`、`args = ["-y", "agent-board-mcp"]` 换成
  `command = "node"`、`args = ["<仓库路径>/packages/mcp/dist/stdio.js"]`；命令行用 `node <仓库路径>/packages/cli/dist/bin.js`。

## 本机开发

```bash
pnpm install
pnpm dev        # 服务端 :3000 + 网页 :5173，数据库用本机 PGlite（.pglite/），admin / admin 登录
```
