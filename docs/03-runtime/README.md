# 03-runtime

Agent 执行运行时:接口、Claude Code 适配、Session 生命周期、Composer、Skill Executor。

| 文档 | 内容 |
|---|---|
| [01-agent-runtime-interface.md](01-agent-runtime-interface.md) | `AgentRuntime` 接口、`RuntimeEvent` union、Capability 协商 |
| [02-claude-code-adapter.md](02-claude-code-adapter.md) | SDK / CLI 接入、事件映射表、版本锁定 |
| [03-session-lifecycle.md](03-session-lifecycle.md) | 状态机、启停链路、SSE 流式、终止条件实现 |
| [04-composer.md](04-composer.md) | 物化 `.claude/` 目录,主管/Subagent/MCP/Settings 渲染 |
| [05-skill-executor.md](05-skill-executor.md) | Skill 注册表、HTTP MCP server、ExecutionContext 实现 |
