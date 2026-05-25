# NewVessel — 多 Agent 平台架构文档

> 一个面向团队的多 Agent 平台:Skill 商店 → 组装 Agent → 编排成 App / Team。
> v1 MVP 完全押注 Claude Code 原生能力(Subagent / Skills / Hooks / MCP)作为执行底座,自身只做"管理面 + 配置物化 + 治理"。

---

## 文档结构

| 目录 | 内容 |
|---|---|
| [00-overview](00-overview/) | 产品愿景、MVP 范围、技术栈最终选型 |
| [01-architecture](01-architecture/) | 架构总览、Bounded Context、C4 模型、Monorepo、SQLite/Drizzle Schema、API 路由清单 |
| [02-core-concepts](02-core-concepts/) | Skill / Agent / App 三层模型,Skill 私有化原则 |
| [03-runtime](03-runtime/) | AgentRuntime 接口、Claude Code 适配器、Session 生命周期、Composer 物化、Skill Executor / 内置 MCP Server |
| [04-operations](04-operations/) | JWT 鉴权、结构化日志、部署形态、多租户 |
| [05-adr](05-adr/) | 10 份架构决策记录(MADR 模板) |
| [06-roadmap](06-roadmap/) | 6 周 MVP 路线图(含 W2a Claude Code spike)、v2 演进入口、风险清单 |
| [07-frontend](07-frontend/) | Web Console 页面设计 |

---

## 阅读顺序建议

**第一次阅读**:`00 → 02 → 01 → 03 → 04 → 06 → 05`
- 先理解产品(00)
- 再看核心概念(02,Skill/Agent/App 模型)
- 然后是架构骨架(01)与运行时实现(03)
- 配套运维(04)与时间表(06)
- ADR(05)按需查阅

**实施时**:`06-roadmap/01-mvp-6-weeks.md` → 各周对应的章节

---

## 一句话方案

> **平台 = Claude Code 的"管理面" + 一个 Node 单进程 API。** 用户在 Web 上配置 Skill / Agent / App,平台把这些配置物化成 `.claude/` 目录,起 Claude Code 子进程跑起来。Skill 是 **Agent 私产**,主管 Agent 只负责调度 subagent,看不见具体工具。

---

## 核心选型速览

| 关注点 | 选型 |
|---|---|
| 后端 | TypeScript + Fastify + Drizzle ORM + better-sqlite3 |
| 前端 | React 19 + Vite + shadcn/ui + TanStack Query |
| 数据库 | SQLite(MVP)→ Postgres(v2)|
| Agent 运行时 | Claude Code(CLI / SDK,stream-json)|
| 编排 | Claude Code 原生 Subagent(Agent tool) |
| Skill 执行 | Node 进程内 + 内置 MCP Server |
| 认证 | JWT(HS256,jose)|
| 日志 | pino → JSONL |
| 部署 | systemd / pm2,单机起步 |
| 不上 | Redis / K8s / Docker / Temporal / OTel / 沙箱 |

---

## License

文档采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
