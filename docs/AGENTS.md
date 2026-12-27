# 放进仓库的 AGENTS.md（Claude Code 用 CLAUDE.md）

把下面这段贴进规则文件。放全局文件就不用每个仓库写一遍；网页“接入说明”页也能一键复制。

| 工具        | 全局（所有仓库）              | 只给一个仓库                             |
| ----------- | ----------------------------- | ---------------------------------------- |
| Claude Code | `~/.claude/CLAUDE.md`         | `CLAUDE.md`（可以只写一行 `@AGENTS.md`） |
| Codex       | `~/.codex/AGENTS.md`          | `AGENTS.md`                              |
| Antigravity | `~/.gemini/AGENTS.md`         | `AGENTS.md`                              |
| Cursor      | Settings → Rules → User Rules | `AGENTS.md`                              |

agent 连上公告板时也会自动收到这些规矩（MCP 握手说明），规则文件是多一层保险。

```markdown
## 任务公告板（必须遵守）

- 开工前：用 agent-board 的 list_tasks 找任务，claim_task 领取；没领到不要开工。
- 每完成一步：report_progress 写一句进度（同时续约，30 分钟不报会被收回）。
- 结束时必须二选一：
  - complete_task：摘要、做了什么、PR / 文件、测试结果、遗留问题、建议的后续任务
  - block_task：卡在哪、需要人做什么
- 大任务先用 create_subtask 拆成子任务，每个写清要求和验收标准；子任务交报告时逐条写验收结果（acceptance_results）；父任务要等子任务都完成或取消再交。
- 想到不属于手上任务的新任务：propose_task，等人审核，不要自己直接做。
```

## 可选：结束前检查有没有没交代的任务（Claude Code）

[hooks/board-stop-check.mjs](hooks/board-stop-check.mjs) 是一个 Stop 钩子：agent 想结束时，如果它在公告板上还有进行中的任务，就拦下来，提醒它先 `complete_task` 或 `block_task`。把文件拷进仓库，在 `.claude/settings.json` 里加：

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node docs/hooks/board-stop-check.mjs" }] }
    ]
  }
}
```

需要环境变量 `BOARD_URL`、`BOARD_TOKEN`；没设或公告板连不上时不拦。
