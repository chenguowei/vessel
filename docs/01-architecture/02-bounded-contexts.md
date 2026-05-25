# 01-architecture / 02 — Bounded Context 与领域模型

## 7 个 Bounded Context

按 DDD 战略设计划分。MVP 阶段所有 BC 都跑在同一个 Node 进程内,但代码上保持独立(独立模块 + 独立数据访问层),为未来拆服务留位。

| Bounded Context | 核心职责 | 关键聚合 |
|---|---|---|
| **Identity & Tenancy** | 用户、租户、角色、JWT | User, Tenant, Role |
| **Skill Registry** | Skill 的 CRUD、版本、manifest 校验、分类 | Skill, SkillVersion, Category |
| **Agent Composer** | Agent 定义、Prompt 模板、Skill 绑定 | Agent, AgentSkillBinding |
| **App Composer** | App 编排定义、Agent 成员 + alias + 主管 | App, AppAgent |
| **Runtime / Session** | Session 生命周期、Claude Code 子进程管理 | Session, ProcessHandle |
| **Skill Execution** | Skill 注册表 + MCP server + 调用执行 | SkillFunction, ExecutionContext |
| **Trace & Billing** | 消息、工具调用、Token 用量、成本 | Message, ToolCall, Usage |

---

## 上下文映射(Context Map)

```
[Identity] ─── customer/supplier ──▶ [Skill Registry]
                                       │
                                       │ customer/supplier
                                       ▼
[App Composer] ◀── customer ── [Agent Composer]
       │                            │
       │ shared kernel              │ (Agent 与 Skill 多对多)
       │                            │
       ▼                            ▼
[Runtime / Session] ◀── conformist ── [Skill Execution]
       │
       │
       ▼
[Trace & Billing]  (downstream;通过事件订阅)
```

**关键关系**:
- Skill Registry 是上游,被 Agent Composer 消费
- Agent Composer 与 Skill 是 **多对多**(`agent_skills`)
- App Composer 与 Agent 也是 **多对多**(`app_agents`,带 alias 和 isOrchestrator)
- **App 不直接消费 Skill** — Skill 完全由 Agent 持有

---

## 核心聚合详解

### Skill(原子层)

```
Skill {
  id, tenantId, name, version, category, description,
  manifest: {                                  // 完整 manifest JSON
    inputSchema, outputSchema,                 // JSON Schema
    invocation: { type, ... },                 // node-fn / http / mcp ...
    prompts: { invocation }                    // 给 LLM 的调用提示
  },
  visibility: private | tenant | public
}
```

不变量:
- `(tenantId, name, version)` 唯一
- `manifest.inputSchema / outputSchema` 必须是合法 JSON Schema
- 上线后不可改 `version`(改值要新增 version)

### Agent(组装层)

```
Agent {
  id, tenantId, name, description,
  model,                                       // claude-opus-4-7 等
  systemPrompt,                                // 含变量占位符
  config: { temperature, maxTokens, ... },
  skills: AgentSkillBinding[]                  // ← 私有绑定
}

AgentSkillBinding {
  agentId, skillId, config                     // per-binding 配置
}
```

不变量:
- 一个 Agent 至少应该有 `model` 和 `systemPrompt`
- Skill 绑定可有 `config`(如 `{ apiKey: 'secret://search-key' }`)
- **Skill 是 Agent 私产**(详见 [02-core-concepts/04-skill-per-agent](../02-core-concepts/04-skill-per-agent.md))

### App(编排层)

```
App {
  id, tenantId, name, description,
  orchestrationRules,                          // 主管的工作流准则文本
  agents: AppAgent[],                          // 成员 + alias + 主管标记
  config: { maxTurns, maxCostUSD, timeout, triggers }
}

AppAgent {
  appId, agentId, alias, isOrchestrator
}
```

不变量:
- 一个 App **恰好一个** `isOrchestrator: true` 的 Agent
- Alias 在同一 App 内唯一
- Agent 删除前必须解除所有 App 关联(由 FK ON DELETE 控制)

### Session

```
Session {
  id, tenantId, appId, userId,
  status: running | paused | completed | failed,
  workingDir,                                  // /runtime-fs/<tenant>/<sid>/
  pid,                                         // claude 子进程 PID
  startedAt, endedAt,
  totalTokens, totalCostUsd
}
```

每个 Session 对应**一个 Claude Code 子进程 + 一个独立工作目录**。

### Message / ToolCall

```
Message {
  id, sessionId, role, agentAlias,             // 哪个 subagent 产出
  content: { ...原始消息体 },
  createdAt
}

ToolCall {
  id, sessionId, agentAlias, skillId, toolName,
  input, output, status: ok | error | denied,
  durationMs, costUsd, createdAt
}
```

---

## 模块边界规则(代码层面)

为 v2 拆服务做准备,从 v1 就执行:

1. **每个模块只读写自己的表**
   - `agent` 模块不直连 `apps` 表;要拿 App 数据走 `appService.getById()`
   - 数据访问层(Repository)按模块隔离

2. **跨模块通信走 Service 接口**
   - `session.startSession()` 调 `appService.getWithAgents()` 而非直查 `apps + app_agents` JOIN
   - 失败模式定义清楚(TS 中用 `Result<T, E>` 风格或 throw 自定义 Error)

3. **领域事件用 EventEmitter**
   - `session:started`, `tool:called`, `session:ended` ...
   - `trace` 模块订阅事件写 trace,不嵌入到主流程
