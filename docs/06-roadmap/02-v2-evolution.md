# 06-roadmap / 02 — v2 演进入口

每个 v2 项 = "什么时候做 + MVP 留好的接缝 + 切换工作量估算"。

> **MVP 的核心承诺**:不在 v1 实现这些,但 v1 的**接口、数据模型、模块划分**已经为它们留好位置。切换时业务代码改动最小。

---

## v2 候选项汇总

| 优先级 | 项目 | 触发信号 | MVP 接缝 | 估算 |
|---|---|---|---|---|
| **P1** | 多 Runtime(Codex / Hermes) | 用户要求其他模型 / 多 Runtime 协作 | `AgentRuntime` 接口 + Skill manifest `bindings` | 2-3 周 |
| **P1** | 切换 Postgres | 写并发瓶颈 / 多机部署 / 数据量过大 | Drizzle 抽象 + JSON 兼容字段 | 3-5 天 |
| **P2** | Temporal / 长流程编排 | 跨小时流程 / Human-in-the-loop / Saga | App 表 `orchestration_kind` 字段 + Session 状态机 | 3-4 周 |
| **P2** | 评估系统(eval suite) | 用户开始关心质量回归 | trace 已是 JSONL + tool_calls 表完整 | 2 周 |
| **P3** | 沙箱(gVisor / Firecracker) | 开放第三方 Skill 上传 | Skill SDK 已抽 `invoke({input, ctx})` | 2-3 周 |
| **P3** | OIDC / SSO | 企业客户接入 | `requireAuth` 中间件抽象 | 1-2 周 |
| **P3** | 多机部署 + Redis | 单机撑不住 | `Cache` 接口 + Session Manager 的 `Placer` 接口预留 | 2-4 周 |
| **P4** | 完整可观测(OTel + Grafana) | 用户量 > 100 / 多团队协作 | pino 已结构化 | 1-2 周 |
| **P4** | K8s 部署 | 多机 / 自动扩缩容 / 多客户独立部署 | 进程模型已抽离 | 4-6 周 |
| **P2** | v2.10 Memory & Learning(三阶段) | 用户抱怨 Agent 跨 session 不记得上次结论 / 团队希望沉淀项目知识 | `memories` 表预留 + Hook handler registry 抽象 | 4-6 周 |

---

## 各 v2 项详细切换路径

### v2.1 多 Runtime(Codex / Hermes)

**触发**:用户明确要求其他模型供应商;或一个 App 中需要混用 Runtime。

**MVP 接缝**:
- `packages/runtime-types/AgentRuntime` 接口已定义
- 业务模块只 import `AgentRuntime`,不直接 import claude
- Skill manifest 已支持 `bindings`(预留 codex / mcp / others)

**切换工作**:
1. 新增 `packages/runtime-codex` 实现 `AgentRuntime`
2. 在 `runtime` 模块加 RuntimeRegistry,根据 Agent.config 选 Runtime
3. Composer 改为根据目标 Runtime 物化(Claude Code 物化 `.claude/`,Codex 物化对应配置)
4. Skill Executor 输出适配各 Runtime 的工具协议(MCP / OpenAI Functions)
5. 用 Capability 模型决定能跑哪些 App

**风险**:
- 不同 Runtime 的 subagent 模型可能不一致;接口可能需要调整(届时按需重构)
- 用户认知复杂度上升("我的 Agent 用什么 Runtime?")

---

### v2.2 切换 Postgres

**触发**:写并发瓶颈;多机部署;数据量 > 10GB。

**MVP 接缝**:
- Drizzle ORM 抽象
- JSON 字段用 `text({ mode: 'json' })`
- 时间戳用 unix epoch integer
- Boolean 用 integer 0/1

**切换工作**:
1. `drizzle.config.ts`:`dialect: 'sqlite'` → `'postgresql'`
2. `text({ mode: 'json' })` → `jsonb`
3. driver:`better-sqlite3` → `postgres-js` / `pg`
4. 时间函数 `unixepoch()` → 保留 epoch integer 或改 `now()`
5. 重新生成迁移
6. 数据迁移脚本(用 SQLite 导 SQL → 适配后导入 PG)

**业务代码几乎不变**(repoFor / Repository 不变)。

---

### v2.3 Temporal / 长流程编排

**触发**:出现"小时级长流程"需求;Human-in-the-loop 成主流。

**MVP 接缝**:
- App 表预留 `orchestration_kind` 字段
- Session 状态机已落 DB,可搬到 Workflow

**切换工作**:
1. 引入 Temporal cluster(Docker / 自管 / Temporal Cloud)
2. Session 状态搬到 Temporal Workflow,每个 turn 是一个 Activity
3. 主管的"派子 Agent"成为 child workflow
4. 长生命周期 session 的 checkpoint / resume
5. UI 加 Human-in-the-loop 节点

**注意**:不要让所有 App 都迁;可以 supervisor 模式继续用 Subagent,只把"长流程 / 含 HIL"的 App 放 Temporal。

---

### v2.4 评估系统

**触发**:用户开始关心 Agent 改 prompt 后的质量回归。

**MVP 接缝**:
- trace 是 JSONL,可直接喂给 eval
- tool_calls 表完整,可重放

**切换工作**:
1. eval suite 模型(测试用例 + 评判标准)
2. 离线 eval runner(给 Agent 喂用例,跑 session,LLM-as-judge 打分)
3. 在线 eval(抽样线上 session 打分)
4. 回归门禁:Agent 改 prompt → 自动跑 eval → 通过率退化 > 5% 阻断
5. UI 看板:Agent 历次评分趋势

---

### v2.5 沙箱(gVisor / Firecracker)

**触发**:开放第三方 Skill 上传。

**MVP 接缝**:
- Skill SDK 已抽 `invoke({input, ctx})` 契约

**切换工作**:
1. Skill 打包成 container 镜像 / WASM 模块
2. Skill Executor 改为按 manifest `runtime` 决定执行方式
3. 沙箱集成(gVisor / Firecracker / Wasmtime)
4. 网络白名单 / 文件系统 / 资源限制
5. Skill 签名 + 供应链安全

---

### v2.6 OIDC

**触发**:企业客户接入。

**MVP 接缝**:
- `requireAuth` 中间件已抽象

**切换工作**:
1. 选择 OIDC IdP(Auth0 / Keycloak / Authentik)
2. 替换 `requireAuth` 为 OIDC verifier
3. User 表加 `oidc_subject` 字段
4. 用户绑定流程 / 自动注册

---

### v2.7 多机部署 + Redis

**触发**:单机 CPU / 内存撑不住。

**MVP 接缝**:
- `Cache` 接口抽象(只换实现)
- Session Manager 的 `Placer` 接口预留(MVP 实现是本机 fork)

**切换工作**:
1. `RedisCache` 实现 `Cache` 接口
2. Redis 做 session 注册表(sid → 节点)
3. nginx / Traefik 一致性哈希路由 sid 到节点
4. Hooks 上报路由不同节点的处理(通过 Redis 中转或直接访问 sid 所在节点)
5. SQLite → Postgres(见 v2.2)

---

### v2.8 完整可观测

**触发**:用户量 > 100 / 多团队协作。

**MVP 接缝**:
- pino 已结构化

**切换工作**:
1. pino transport 加 OTel exporter
2. `prom-client` 暴露 `/metrics`
3. Loki(日志)+ Tempo(trace)+ Prometheus(metrics)
4. Grafana dashboard
5. 接入 Sentry / GlitchTip 错误监控

---

### v2.9 K8s 部署

**触发**:多机 + 多客户独立部署 + 自动扩缩容。

**MVP 接缝**:
- 业务进程已是无状态(state 在 DB / FS)
- session 工作目录可挂 PVC / 共享存储

**切换工作**:
1. Dockerfile + 多阶段构建
2. Helm chart / Argo CD 部署
3. session 工作目录:NFS / EFS / Longhorn
4. 子进程 spawn:K8s Job 替代本机 fork(资源开销可能不可接受;评估折中)
5. 配置管理(ConfigMap / Secret)

> **注意**:K8s + per-session pod 的成本可能高过单机 + fork;不一定值得。届时再权衡。

---

### v2.10 Memory & Learning(三阶段)

**触发**:
- 内测期开始有用户反馈"上次说过的事 Agent 又问一遍"
- 团队希望平台沉淀项目知识(成功模式、踩坑、用户偏好)
- 单 Agent `memory: project` 已经在用,但缺跨 Agent / 跨 session 共享

**MVP 接缝**:
- DB 预留 `memories` + `memory_links` 表(W1 schema 中作为空表存在)
- Hook handler registry 抽象(详见 [03-runtime/05-skill-executor.md](../03-runtime/05-skill-executor.md) "Hook handler 注册表")
- Composer 渲染 `.claude/CLAUDE.md` 时支持"记忆注入段落"模板变量(v1 渲染为空)

**架构借鉴 Ruflo**:
- ✅ HNSW 向量索引 + 384-dim ONNX 嵌入(`all-MiniLM-L6-v2`)
- ✅ 4 步管线 RETRIEVE → JUDGE → DISTILL → CONSOLIDATE
- ✅ 命名空间约定(`patterns` / `tasks` / `solutions` / `feedback` / `claude-memories`)
- ✅ Claude Code MEMORY.md 双向桥接(SessionStart import / Stop sync)

**显式不抄**:
- ❌ AgentDB alpha 包(自己用 `sqlite-vec` + `onnxruntime-node` 实现 ~200 行)
- ❌ SONA / MicroLoRA / EWC++ 适配(团队场景过重,简化为 LLM-as-judge + 相似合并)
- ❌ IPFS 跨实例 pattern transfer(单机 + tenant 隔离不需要)
- ❌ MutationGuard / AttestationLog / WASM 证明(企业版再说)
- ❌ Ruflo 的 `pattern` / `patterns` 双命名空间(Ruflo 自己文档承认是命名失误)

#### v2.10.1 基础记忆(1-2 周)

**新表**:

```sql
memories (
  id              text primary key,         -- mem-<uuid> / pattern-<hash>
  tenant_id       text not null,
  namespace       text not null,            -- patterns | tasks | solutions | feedback | claude-memories
  scope           text not null,            -- 'tenant' | 'agent' | 'session'
  scope_id        text,                     -- agent.id / session.id;tenant 级为 null
  key             text not null,
  value           text not null,
  value_meta      text mode json,           -- {source, links: [...], tags: [...]}
  embedding       blob,                     -- v2.10.2 才填
  created_at      integer not null,
  updated_at      integer not null,
  last_used_at    integer,
  use_count       integer default 0,
  unique (tenant_id, namespace, key)
)

memory_links (                              -- 对应 [[name]] 双链
  src_id          text not null,
  dst_id          text not null,
  link_type       text default 'ref',
  primary key (src_id, dst_id)
)
```

**功能**:
- 命名空间 + tenant 隔离 + scope(tenant / agent / session)
- SQL LIKE / FTS5 检索
- Claude Code MEMORY.md ↔ memories 表双向桥接(SessionStart / Stop hook)

**API**:

```http
POST   /memories                 # body: { namespace, scope, key, value, valueMeta }
GET    /memories                 # query: namespace=patterns&scope=agent&scopeId=...
GET    /memories/:id
PATCH  /memories/:id
DELETE /memories/:id
GET    /memories/search          # query: q=...&namespace=...&limit=10
```

#### v2.10.2 语义检索(1-2 周)

**技术选型**:

| 关注点 | 选型 | 理由 |
|---|---|---|
| 嵌入模型 | `all-MiniLM-L6-v2` (384-dim, ONNX) | 与 Ruflo 同款;本机跑无需外发;~22MB |
| 推理运行时 | `onnxruntime-node` | TS/Node 生态;CPU 即可 ~10ms/文档 |
| 向量索引 | `sqlite-vec` 扩展 | SQLite 内嵌、零运维;上规模再切 `hnswlib-node` |

**功能**:
- 入库时自动嵌入,写入 `memories.embedding`
- `GET /memories/search?q=...&semantic=true` 走向量召回
- **pre-task hook**:session 启动 / 用户消息进入时自动检索 top-5 相关 memory,通过 Composer 注入主管 `.claude/CLAUDE.md` "## 历史相关知识"段落
- 检索结果通过 system prompt 注入,**不让 LLM 主动调 `memory_search` 工具**(节省 token 决策成本)

#### v2.10.3 学习管线(2 周)

**4 步管线**(简化版,无 LoRA/EWC++):

```
pre-task hook (SessionStart / 用户消息)
  ↓
RETRIEVE: memorySearch(query=user_msg, scope=tenant+agent)
  → top-5 注入主管 CLAUDE.md
─────────────────────────────────────────────
... session 跑 ...
─────────────────────────────────────────────
post-task hook (Stop)
  ↓
JUDGE: LLM-as-judge (haiku) 评判 session 成功度
  → score 0-1, verdict: success | partial | failure
  ↓
DISTILL: 若 score ≥ 0.7,LLM 抽取关键 pattern
  → "我们这次靠 X 解决了 Y,关键约束是 Z"
  ↓
CONSOLIDATE: 写入 memories 表 (namespace=patterns)
  + 嵌入入库;若与现有 pattern 相似度 > 0.9,合并而非新增
```

**简化版 Consolidation**:
- 新 pattern 入库前先 semantic search 找相似(>0.9)的现存 pattern
- 相似就更新现存 pattern 的 `value` + 增加 `use_count`
- 不相似就插入新行
- 后台 cron(每周)扫低 `use_count` (<2) 且 `last_used_at > 30d` 的 pattern 标记为 `archived`

**关键边界**:
- DISTILL 用 haiku 模型,每 session **最多 1 次**(成本控制)
- DISTILL 失败不阻断 session 完成
- 所有 memory 写入受 `tenant_quotas.max_memories_per_tenant` 配额(默认 10000 条)
- v2.10.3 默认关闭,tenant 级开关
- DISTILL 前过 PII detector(简单正则版),避免落入邮箱 / 手机号 / API key

**Agent spec 扩展**(v2 引入,v1 schema 留位):

```yaml
spec:
  memory: project                 # v1 已有(Claude Code 原生)
  memorySources:                  # v2.10 新增
    - kind: claude-native
      scope: project
    - kind: platform-tenant
      namespaces: [patterns, solutions]
      topK: 5
```

---

## v2 不做的事(永远不做或未来再说)

- ❌ 自研 Agent Loop / Tool Use / ReAct 循环 — 始终借用成熟 Runtime
- ❌ 自研工作流引擎 — Temporal / Restate / 等成熟方案
- ❌ 自研 LLM Gateway 替代 Anthropic / OpenAI — 仅做配额 / 审计代理