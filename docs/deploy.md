# 上线步骤（CloudBase，公告板自己的环境）

公告板放在一个**新建的、只给它用的** CloudBase 环境里，不和序拍匠合用。**只用云函数，不用云托管**（你定的）。架构：

| 部分     | 放哪                                                | 说明                                                                              |
| -------- | --------------------------------------------------- | --------------------------------------------------------------------------------- |
| 服务端   | HTTP 云函数 `ab-server`（Node 24）                  | 网页接口 `/api`、agent 接口 `/api/agent`、远程 MCP `/mcp`。按调用计费，空闲缩到 0 |
| 定时任务 | 事件函数 `ab-cron`，每 5 分钟                       | 把 30 分钟没报进度的任务放回可领取，清理旧的登录失败记录                          |
| 网页     | 由 `ab-server` 顺带提供                             | `apps/web/dist` 打进云函数包                                                      |
| 数据库   | 云数据库 PostgreSQL（共享版）                       | 没有直连，服务端经 HTTPS 调数据库函数 `ab_rpc_query`（`DB_DRIVER=cloudbase-rpc`） |
| 域名     | HTTP 访问服务（先用默认域名，之后绑备案过的子域名） | `/` 全部转到 `ab-server`，透传路径                                                |

云函数上没有常驻进程，所以网页不用推送，改成每 10 秒自动刷新（顶栏显示“自动刷新”）。

## 推荐：用 GitHub 一键部署

部署流程在 [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)：装数据库函数、建表、打包、部署两个云函数、配网关路由、冒烟测试，一次做完。腾讯云的密钥只存在 GitHub 里。

1. 在新环境的控制台开通**云数据库 PostgreSQL**，再在“环境配置 → API Key”建一个服务端用的 API Key。
2. 仓库 Settings → Secrets and variables → Actions → New repository secret，填两个：
   - `CLOUDBASE_API_KEY`：上一步的 API Key
   - `ADMIN_PASSWORD`：网页管理员密码，至少 8 位（部署时自动生成哈希，账号默认 `admin`）
3. 仓库 Actions → deploy → Run workflow（分支选 main）。跑完后页面摘要里会写公告板地址，先用环境默认域名访问。
4. 绑了备案过的自定义域名后，在 Variables 里加 `BOARD_URL`（例如 `https://board.你的域名.com`）再跑一次，定时任务会改用这个地址。

会话密钥和定时任务密钥从 API Key 自动派生，不用另外保管；换 API Key 后要重新登录网页。如果第 3 步在“登录 CloudBase”或“数据库函数”报权限不够，再加两个 Secrets：`TENCENTCLOUD_SECRETID`、`TENCENTCLOUD_SECRETKEY`（建议用只给 CloudBase 权限的子账号），流程会改用它们登录。

网页由 `ab-server` 顺带提供（网关只要一条 `/` 路由），不再用静态托管。

下面是在自己电脑上手动部署的做法，GitHub 部署不需要看。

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

然后在控制台 → 云函数 → `ab-server` → 函数配置里设环境变量（内存 1024 MB、超时 60 秒；这个环境的云函数最少 1024 MB）：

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

## 4. 配网关路由、绑域名

网页已经打进 `ab-server` 的包里，不用单独部署。

```powershell
tcb gateway route add -e <环境ID> --path / --target function:ab-server --path-transmission
```

`/` 全部交给 `ab-server`，透传路径，不开 CloudBase 自带鉴权（公告板自己校验登录和令牌）。先用环境默认域名访问；有了备案过的子域名后，控制台 → HTTP 访问服务绑定域名和证书，再把路由加到这个域名上（`-d board.你的域名.com`）。

## 5. 部署定时任务

```powershell
.\scripts\cloudbase.ps1 -Action deploy-cron
```

在 `ab-cron` 的函数配置里设：`BOARD_URL` = `https://board.你的域名.com`，`CRON_SECRET` = 和 `ab-server` 一样。定时触发器（每 5 分钟）写在 `cloudbaserc.json` 里，部署时一起建好；控制台里可以手动测一次，返回 `{"expired":0}` 就对了。

以后一起更新：`.\scripts\cloudbase.ps1 -Action deploy-all`。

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
