# 01-architecture / 01 — 高层架构

## 设计哲学

1. **Modular Monolith**:0→1 默认起点。一个 Node 进程,内部按 Bounded Context 切模块。
2. **借 Runtime,自做组装**:Agent 执行内核完全用 Claude Code,平台只做"把用户配置物化成 .claude/ 目录 + 起进程 + 收事件 + 治理"。
3. **Skill 私产化**:Skill 是 Agent 的私有工具箱,主管 Agent 不加载,通过 subagent 隔离上下文与权限。
4. **抽象接口先行**:`AgentRuntime` 接口冻结后再写实现,为 v2 多 Runtime 留好接缝。

---

## 系统级视图(C4 Level 1 — System Context)

```mermaid
graph LR
  U[终端用户] -->|Web UI / API| P[NewVessel Platform]
  D[Skill 作者 / 管理员] -->|Web Console| P
  P -->|LLM API| LLM[Anthropic Claude API]
  P -->|外部 API| EXT[Web 搜索 / 外部 SaaS]
  P --> FS[(本地文件系统<br/>session 工作目录)]
  P --> DB[(SQLite)]
```

---

## 容器视图(C4 Level 2 — Container)

```mermaid
graph TB
  subgraph Frontend
    Web[Web Console<br/>React + Vite]
  end

  subgraph Backend[Modular Monolith — 单 Node 进程]
    GW[API Gateway / BFF<br/>Fastify]
    SR[Skill Registry]
    AC[Agent Composer]
    AP[App Composer]
    SS[Session Manager]
    RT[Runtime Abstractor<br/>+ ClaudeCodeRuntime]
    SE[Skill Executor<br/>+ MCP Server]
    AU[Auth / JWT]
    LG[Logger / Trace]
  end

  subgraph Subprocesses[子进程 — 按需 spawn]
    CC1[claude session 1]
    CC2[claude session 2]
    CCN[claude session N]
  end

  subgraph DataPlane
    DB[(SQLite + WAL)]
    FS[(/runtime-fs/<br/>session 工作目录)]
    LOG[(JSONL 日志)]
  end

  Web --> GW
  GW --> AU & SR & AC & AP & SS
  SS --> RT
  RT -->|spawn + stdio| CC1 & CC2 & CCN
  CC1 & CC2 & CCN -->|MCP HTTP| SE
  CC1 & CC2 & CCN -->|hooks HTTP| GW
  SR & AC & AP & SS --> DB
  RT --> FS
  LG --> LOG
```

**全部模块在同一个 Node 进程内**(`apps/api`)。Skill Executor 也是这个进程的内置路由,不拆服务。

---

## 关键数据流

### 启动一个 App 会话

```
用户在 Web 点 "Run"
  ↓ HTTP POST /apps/<id>/sessions
GW(Fastify)
  ↓ 调 SS.startSession()
SS(Session Manager)
  ├── 从 DB 加载 App + Agents + per-Agent Skills
  ├── 调 Composer 物化 .claude/ 目录
  └── 调 RT(ClaudeCodeRuntime).startSession()
       └── child_process.spawn('claude', [...])
             ├── stdin  ← 用户消息(JSON-RPC)
             ├── stdout → 流式事件(stream-json)
             └── stderr → 日志
SS 解析事件 → 写 messages / tool_calls 表 → 通过 SSE 推 Web

(并行)Claude Code 子进程内部:
  - 主管收到指令 → 决定派给哪个 subagent
  - 子 Agent 调 Skill → MCP 调到 GW(同一 Node 进程!)
  - GW /mcp/<alias> → SE 执行 Skill → 返回结果
  - hooks 在 PreToolUse / PostToolUse / Stop 回调到 GW /internal/hooks/*
```

---

## 模块划分(同进程,但代码按 BC 隔离)

| 模块 | 路径 | 职责 |
|---|---|---|
| `auth` | `src/modules/auth` | JWT 签发与校验、用户/租户登录 |
| `skill` | `src/modules/skill` | Skill CRUD、manifest 校验 |
| `agent` | `src/modules/agent` | Agent CRUD、与 Skill 的多对多绑定 |
| `app` | `src/modules/app` | App CRUD、与 Agent 的多对多关系(含 alias / orchestrator 标记) |
| `session` | `src/modules/session` | Session 生命周期、Composer 物化 .claude/ |
| `runtime` | `src/modules/runtime` | AgentRuntime 接口 + ClaudeCodeRuntime 实现 |
| `skill-executor` | `src/modules/skill-executor` | 内置 Skill 注册表 + MCP server 路由 |
| `trace` | `src/modules/trace` | 接收 Hooks 上报、写 messages / tool_calls |
| `billing` | `src/modules/billing` | Token 用量与成本累加(简版) |

**模块间通信规则**:
- 同进程通过普通函数调用 / 内部事件总线(EventEmitter)
- 不允许跨模块直接读对方的 DB 表(先封装 Service / Repository)
- 这种"内部边界"是为了 v2 拆服务时容易切

---

## v1 → v2 演进位

| v2 项 | v1 留好的接缝 |
|---|---|
| 多 Runtime(Codex/Hermes) | `AgentRuntime` 接口已抽象;只新增 adapter |
| Postgres | Drizzle 改 driver + 调时间函数;schema 几乎不变 |
| Skill 沙箱 | Skill SDK 已抽 `invoke({input, ctx})` 契约;v2 把 invoke 包到子进程 |
| Temporal 长流程 | Session 状态机已落库,可搬到 Workflow |
| 多机部署 | Session Manager 抽 `Placer` 接口,v1 实现是本机 fork |
| Redis | 内存缓存抽 `Cache` 接口,切 Redis 只换实现 |
| OIDC | JWT 中间件抽象,替换为 OIDC verifier |
