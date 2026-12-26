# agent-board · 给开发这个仓库的 agent

先读：

- `docs/design/plan.md`：方案 v2（已确认）。状态、规则、数据模型以这里为准。
- `docs/design/impl-plan.md`：一期 12 步实现计划，每步的验收项。
- `docs/design/ui-design.html`：UI 设计稿（已确认），网页按它做。
- `docs/design/prototype.html`：早期交互原型，看流程用；样子以设计稿为准。

## 规矩

- `main` 只收 PR。一步一个分支：`feat/s<步号>-<短名>`；修 bug `fix/<短名>`；文档 `docs/<短名>`。
- 提交信息：`<类型>(<范围>): <说明>`，类型用 feat、fix、test、refactor、docs、chore，说明可以写中文。
- 提交前本地跑通：`pnpm format:check && pnpm lint && pnpm build && pnpm typecheck && pnpm test`。
- 实现里做的取舍写进 `docs/decisions.md`，每条写理由。方案和计划冲突时先停下来问，不要自己挑。
- 不做编排：不加派活、调度、依赖图、启动 agent 之类的功能（方案 0.1 节）。

## 已知的坑

- NestJS 依赖注入靠装饰器元数据：测试用 `unplugin-swc`，本地启动用 `node -r @swc-node/register`，不要用 `tsx`。
- 服务端测试默认用内存 PGlite；`TEST_DATABASE_URL=...` 用真 PostgreSQL；`TEST_DB_DRIVER=cloudbase-rpc` 用模拟的 CloudBase 网关（线上的驱动）。CI 三种都跑（PGlite 只在本机）。
- 线上的 CloudBase 驱动不支持交互式事务：改任务状态的 UPDATE 必须带版本号或状态条件，不能靠 `tx()` 防并发；要原子执行一组语句用 `db.batch()`。
- `@ab/shared` 是 ESM，服务端是 CommonJS，靠 Node 22 的 `require(esm)` 加载。服务端测试通过 vitest alias 直接读 shared 源码；`pnpm dev` 会先构建 shared。
