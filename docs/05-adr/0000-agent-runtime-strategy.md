# ADR-0000 — Agent Runtime 策略

- **Status**: Accepted
- **Date**: 2026-05-19(Decision 1)+ 2026-05-22(Decision 2 补充)
- **Deciders**: 项目发起人

## Context

平台需要"Agent 执行内核":运行 LLM 调用循环、Tool use、Subagent 派生、文件读写、Bash 执行、Hooks 拦截、会话上下文管理。

可选方向:
1. **自研 Agent Loop**:从零写 ReAct 循环、tool registry、subagent 模型、上下文压缩等
2. **借用 Claude Code 作为执行内核**:平台只做管理面,把 Agent 配置物化为 `.claude/` 目录,fork 子进程
3. **借用 Codex / 其他 agent runtime**

约束:
- 团队规模小(3-5 人),无力投入大量 agent runtime 工程
- 用户已有完整架构方法论调研,希望快速落地 MVP
- Claude Code 已具备 Skills、Subagents、Hooks、MCP、Permission Mode、Sessions
- Codex / Hermes 等 runtime 仍在快速演进
- 长期不应锁定单一供应商
- Claude Code、Codex、Cursor、Goose 等都有成熟 CLI(`claude` / `codex` / `cursor-agent` / `goose`),都支持 stream-json IO

## Decision 1:Runtime 单一性 + 接口抽象

**v1 MVP 单一 Runtime:Claude Code**。但平台核心代码不直接 import claude 相关库,所有 Agent 执行经过 `AgentRuntime` 接口(定义在 `packages/runtime-types`)。

接口契约见 [docs/03-runtime/01-agent-runtime-interface.md](../03-runtime/01-agent-runtime-interface.md)。

第二个 Runtime(Codex / Hermes / 其他)推迟到 v2,触发条件见 Consequences。

## Decision 2:统一采用 CLI 适配器模式(2026-05-22 补充)

**所有 Runtime adapter 都通过 CLI 子进程 + stream-json IO 集成,不使用 SDK。**

理由:
- **统一执行模型**:Claude Code、Codex、Cursor、Goose 都有成熟 CLI;统一 spawn + stdio 模式,平台只需一份 spawn 逻辑
- **降低 SDK 演进风险**:SDK 协议比 CLI 协议变更更频繁;CLI `--output-format stream-json` 是事实标准
- **故障隔离强**:子进程崩了不影响平台主进程
- **可观察性好**:子进程是独立 OS 进程,strace / ps / pgrep 能看
- **多 runtime 切换简单**:加新 adapter 只是变 `command()` + `args()` + 事件解析逻辑

实现方案:
- `BaseCliRuntime` 抽象基类:封装 spawn / stdio / 进程生命周期
- 每个具体 runtime 实现 4 个抽象方法:`command() / args() / parseStreamEvent() / serializeUserMessage()`
- 通过 `Capabilities` 协商每个 runtime 支持什么(subagents / hooks / memory / mcpServers 等),编排层启动 session 前校验

详见 [docs/03-runtime/01-agent-runtime-interface.md](../03-runtime/01-agent-runtime-interface.md) 的 `BaseCliRuntime` 章节。

## Consequences

正面:
- 不重复造轮子,快速跑通 MVP
- Claude Code 的能力变化(新 model、新 hook、新 skill 形态)平台天然继承
- `AgentRuntime` 接口让 v1→v2 平滑;v2 加 adapter 只需 ~ 200 行代码(`BaseCliRuntime` 子类)
- 平台代码量少(无 SDK 学习成本,无 SDK 版本兼容矩阵)
- 子进程崩溃 = 单个 session 失败,不波及其他 session

负面:
- v1 锁定 Anthropic 一家供应商(LLM API + Claude Code 协议)
- Claude Code CLI 协议变化时,适配器需要返工(锁定 minor 版本 + smoke test 缓解)
- CLI 冷启动比 SDK 慢(~1-2s vs <500ms)— 对长生命周期 session 不影响,session 启动延迟可接受
- 每 session 一个 OS 进程 — MVP < 50 并发可承受;v2 多机部署再优化
- CLI 间 stream-json 字段名可能不完全一致,各 adapter 要做归一化(`parseStreamEvent` 责任)

引入第二个 Runtime 的触发条件(任一):
- 用户明确要求其他模型供应商(GPT / 国产)
- 同一 App 中需要混用不同 Runtime 的 Agent
- Claude Code 协议变化频繁,适配层需要做大量补丁,且这些补丁有共性可抽到接口层

## Alternatives Considered

### A1. 自研 Agent Loop(拒绝)
完整重写 ReAct + tool calling + subagent 调度。优点:完全可控,无外部依赖。缺点:工程量大,Subagent 调度、上下文压缩、Hooks 这些都要从零设计实现,会让 MVP 推迟 2-3 个月。

### A2. 借用 LangGraph / OpenAI Swarm(拒绝)
LangGraph 适合**单 Agent 内部状态机**,不是"主管 + 多 subagent"模型;Swarm 是平等 handoff 模式,与平台想要的 supervisor 模型不一致。Hooks / Permission / Skills 这套治理能力也都要自己加。

### A3. v1 同时支持 Claude Code + Codex(拒绝)
表面上"接口先行 + 双实现"更稳,但实际上 Codex / Hermes 的 subagent 模型和 Claude Code 不一样,会让接口要么过抽象、要么早绑死。**先用一个跑通,再加第二个时按需升接口**更安全。

### A4. 用 SDK(`@anthropic-ai/claude-agent-sdk`)而非 CLI(2026-05-22 评估后拒绝)

优点:
- 启动更快(<500ms vs CLI ~1-2s)
- 事件类型化(TS 类型保护强)
- 不需要外部 `claude` 二进制

缺点(决定性):
- SDK 协议变更比 CLI 频繁;v1 单 runtime 没问题,但 v2 加 Codex 时要再学 Codex 的 SDK 范式 — 工作量翻倍
- 多 runtime 平台的本质是"协议转换器",CLI + stream-json 已是事实标准协议;SDK 是封装层之上的封装层,反而增加抽象成本
- SDK 在主进程运行 = 与平台主进程共享内存空间;Skill / Agent 异常更容易污染平台。CLI 子进程隔离强
- SDK 升级要 redeploy 平台;CLI 升级独立(锁版本即可)

结论:**CLI 是平台多 runtime 战略的更好基础**。SDK 在"嵌入到自家应用"场景更合适,平台不属于这种场景。
