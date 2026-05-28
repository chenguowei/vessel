# Architecture Decision Records (ADR)

按 [MADR](https://adr.github.io/madr/) 模板。每份 ADR 描述**一个**重大架构决策的:
- Context — 当时的处境与约束
- Decision — 决定做什么
- Consequences — 代价与后果
- Alternatives — 评估过但放弃的选项

**状态**:`Proposed` / `Accepted` / `Deprecated` / `Superseded`

---

## 索引

| ID | 标题 | 状态 |
|---|---|---|
| [ADR-0000](0000-agent-runtime-strategy.md) | Agent Runtime 策略 | Accepted |
| [ADR-0001](0001-orchestration-via-claude-code-subagent.md) | 编排引擎用 Claude Code 原生 Subagent | Accepted |
| [ADR-0002](0002-modular-monolith-typescript.md) | 平台架构风格:Modular Monolith / TS 单进程 | Accepted |
| [ADR-0003](0003-deployment-bare-process.md) | 部署:裸进程 + systemd / pm2,不上 K8s | Accepted |
| [ADR-0004](0004-skill-implementation-node-fn-mcp.md) | Skill 实现:Node 内置 + 内置 MCP server,无沙箱 | Accepted |
| [ADR-0005](0005-database-sqlite-drizzle.md) | 数据库:SQLite + Drizzle ORM,为切 Postgres 留口 | Accepted |
| [ADR-0006](0006-auth-jwt-hs256.md) | 认证:JWT (HS256) | Accepted |
| [ADR-0007](0007-skill-private-to-agent.md) | Skill 归属:Skill 是 Agent 私产 | Accepted |
| [ADR-0008](0008-no-redis-no-otel.md) | 缓存与可观测:进程内 LRU + pino,无 Redis / OTel | Accepted |
| [ADR-0009](0009-frontend-react-vite-shadcn.md) | 前端:React + Vite + shadcn/ui + TanStack Query | Accepted |
| [ADR-0010](0010-portal-pattern.md) | Portal Pattern:apps/portal/<name>/ 作为独立应用入口 | Accepted |
| [ADR-0011](0011-portal-external-identity-pat.md) | Portal 外部服务身份:`env` allowlist 注入 + GitHub 用 PAT | Accepted |

---

## 何时新增 ADR

任何**会改变项目长期形态**的决策都该写一份:
- 选用 / 替换主要技术(数据库、框架、Runtime)
- 改变核心数据模型语义(Skill 归属、租户隔离方式)
- 改变部署 / 运维方式
- 引入或下线一个 BC

不需要 ADR 的:bug 修复、UI 调整、单个模块内部重构。

---

## ADR 与 docs/ 其他章节的关系

ADR 记录"**为什么**这么决定 + **当时**的备选方案"。
docs/ 其他章节记录"**现在**的设计长啥样,**怎么实现**"。

读 docs/ 知道现状;读 ADR 知道为什么是这样、什么时候可以推翻。
