# ADR-0001 — 编排引擎用 Claude Code 原生 Subagent

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

App / Team 编排层需要支持:任务分发、子 Agent 协作、并发派发、汇总结果、终止条件。

可选方案:
1. **Temporal / 其他工作流引擎**:跨进程长流程,Saga 补偿,适合小时级任务
2. **自研 BPMN-like DAG 引擎**:配置即可定义节点和边
3. **Claude Code 原生 Subagent**:主 session 通过 Agent tool 调度子 Agent

参考 [ADR-0000](0000-agent-runtime-strategy.md):v1 Runtime 已锁 Claude Code。

## Decision

**v1 MVP 编排完全用 Claude Code 原生 Subagent**:
- 一个 App 实例 = 一个主 Claude Code 进程 + 一组 `.claude/agents/<alias>.md` 文件
- 主管(orchestrator)通过 Agent tool 调度 subagent
- `App` 表里设 `orchestration_kind` 字段,MVP 值固定 `subagent`,为 v2 加 `temporal` 留位

App 编排不引入 Temporal、不自研 DAG 引擎。

## Consequences

正面:
- 零编排引擎运维成本
- Subagent 派发、并发、上下文隔离全部由 Claude Code 提供
- 用户配置 → `.claude/agents/<alias>.md` 物化,概念直接落地
- App 实例的失败 = Claude Code 进程的退出,语义简单

负面:
- 不支持跨小时 / 跨进程的长流程(单 session 走完即结束)
- Human-in-the-loop 中断与恢复要 v2 引入 Temporal 或类似机制
- 跨 Runtime 的 Agent 协作不可能(需要 v2 编排层)
- App 重启 = 新 session,丢失主管上下文(可通过把上次产出存为文件 + 新 session 读取来缓解)

引入工作流引擎的触发条件(任一):
- 出现"小时级长流程"需求(如 7×24 小时跑的 ETL 团队)
- Human-in-the-loop 成为主流场景
- 多 App 之间需要事件驱动协作
- Saga / 补偿事务成为常见需求

## Alternatives Considered

### 1. v1 直接上 Temporal(拒绝)
Temporal 学习曲线 1-2 周,且对 Subagent 的语义要重新建模(每个 subagent 是个 child workflow?activity?)。MVP 阶段额外引入复杂度不值。

### 2. 自研 DAG 编排引擎(拒绝)
自研意味着要解决:节点状态持久化、失败重试、并发控制、可视化调试。这些都比借用 Claude Code Subagent 重得多,且与 Subagent 模型功能重叠。

### 3. 用 LangGraph(拒绝)
LangGraph 是单 Agent 内部 ReAct 循环的状态机,不是跨 Agent 编排引擎。不匹配 supervisor 模型。

### 4. Claude Code Subagent + Temporal 混合(可选 v2)
长流程在 Temporal,内部每步是一个 Claude Code session;Subagent 仍由 Claude Code 处理。v2 演进路径预留这种形态。
