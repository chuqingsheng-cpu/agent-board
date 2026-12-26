# 实现取舍记录

- 2026-12-26 · NestJS 用 11 而不是最新的 12：和 workflow（序拍匠）保持同一版本，已知的坑和配置能直接复用。
- 2026-12-26 · `@ab/shared` 用 ESM，服务端用 CommonJS：网页（Vite）要 ESM；服务端靠 Node 22 的 `require(esm)` 加载，不用双格式打包。
- 2026-12-26 · 网页工程放到 S6 再建：S1 只做后端骨架，避免空工程跟着改依赖。
- 2026-12-26 · UI 设计稿 v1（`docs/design/ui-design.html`）已确认，7 个设计点都按建议：侧栏列出所有项目带状态点；首页顶部“需要你处理”清单；看板不支持拖拽改状态；看板不放动态流；手机做网页自适应，一期不做微信/企业微信 H5；agent 动作默认弹轻提示可关；浅色 + Element Plus，一期不做深色模式。
- 2026-12-26 · 表名统一 `ab_` 前缀：可以和序拍匠放在同一个 CloudBase PG 库里，互不干扰。
- 2026-12-26 · 留言不单独建表，记成 `ab_task_events` 里 `type = 'comment'` 的事件：时间线本来就要按时间合并显示，一张表更简单。方案里的 `comments` 表因此去掉。
- 2026-12-26 · 线上默认不自动迁移：和序拍匠一样先手动跑 `pnpm --filter @ab/server migrate`，确认后再发服务。本机 PGlite 启动时自动迁移。`MIGRATE_ON_START=1` 可以让线上也自动跑。
- 2026-12-26 · 领取用一条带条件的 `UPDATE … RETURNING`，其余状态变化用 `SELECT … FOR UPDATE` 加查表：领取是并发热点，单条语句最稳；其余操作并发低，先读后改更容易写清楚报错原因。
- 2026-12-26 · 状态变化的报错统一成 `TransitionError`，带 code（not_allowed / not_owner / conflict / not_found / invalid），S4 再映射成 HTTP 403 / 403 / 409 / 404 / 400。
