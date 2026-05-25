# 00-overview / 03 — 技术栈最终清单

## 总览

| 关注点 | 选型 | 备注 |
|---|---|---|
| **后端语言** | TypeScript (Node 20+) | |
| **后端框架** | Fastify(主推)或 Hono | JSON Schema / OpenAPI 内置 |
| **ORM** | Drizzle ORM | TS 体验最佳;SQLite ↔ Postgres 切换零改动 |
| **迁移** | drizzle-kit | |
| **数据库** | SQLite + better-sqlite3(WAL 模式) | 单进程同步驱动,极低延迟 |
| **校验** | Zod | 跨端共享 schema |
| **前端** | React 19 + Vite | |
| **UI 组件** | shadcn/ui + Tailwind CSS | 与 Marketplace 风格匹配 |
| **数据获取** | TanStack Query | |
| **路由** | TanStack Router 或 React Router | |
| **流式协议** | SSE(浏览器 ↔ 后端);stdio JSON(后端 ↔ Claude Code) | |
| **Claude Code 接入** | `claude` CLI(`stream-json` IO)或 `@anthropic-ai/claude-agent-sdk` | SDK 优先,降级 CLI |
| **子进程** | Node 内置 `child_process.spawn` + 自研 supervisor | |
| **Skill 执行** | Node 进程内函数 + 内置 MCP server | 不拆服务、不沙箱 |
| **缓存** | 进程内 LRU(`lru-cache`) | 不上 Redis |
| **认证** | JWT (HS256,`jose` 库) | Cookie httpOnly + Authorization Bearer |
| **日志** | pino(JSONL → 文件 + stdout) | 不上 OTel |
| **进程管理** | pm2 或 systemd | 单机 1-2 个 Node 进程 |
| **测试** | Vitest + Playwright(E2E) | |
| **包管理** | pnpm + Turborepo(monorepo) | |

---

## 显式排除项(为 MVP 速度)

| 排除 | 原因 | v2 何时引入 |
|---|---|---|
| Postgres | SQLite 足够 MVP;Drizzle 抽象保留切换可能 | 并发写 / 多机部署 时切 |
| Redis | 单进程 LRU 够用 | 多机部署 时切 |
| K8s / Docker | 单机进程托管即可 | 多机扩展 / 多租户隔离强需求 |
| Temporal | Claude Code 原生 Subagent 能编排 | 跨小时长流程 / Human-in-the-loop |
| OpenTelemetry | 日志够排查 | 用户量起来 / 多团队协作 |
| 沙箱(gVisor / Firecracker) | Skill 都可信 | 开放第三方 Skill 时 |
| OIDC / SAML | JWT 简单够用 | 企业客户接入 SSO |

---

## 选型理由速记

### Fastify vs Express
- Fastify schema-first,JSON Schema 内置,性能更好,TS 一流
- Hono 也可,Edge 友好但 Node 生态稍弱

### Drizzle vs Prisma
- Drizzle:零运行时、TS 推断更准、SQL 透明、迁移工具轻
- Prisma:文档全但运行时较重,SQLite ↔ Postgres 切换需要改 schema 文件
- **选 Drizzle**

### better-sqlite3 vs node:sqlite
- better-sqlite3:成熟、同步 API、性能好、社区广
- node:sqlite(Node 22+):内置但还在演进
- **选 better-sqlite3**(MVP 稳妥)

### shadcn/ui vs Ant Design vs Material UI
- shadcn:复制即拥有,Tailwind 原生,定制无门槛,与 Marketplace 风格契合
- Ant / MUI:开箱多但定制重
- **选 shadcn/ui**

### pino vs winston
- pino:更快,JSON-first,生态足够
- **选 pino**

---

## 环境与版本

```
Node     >= 20.10
pnpm     >= 9
TypeScript 5.5+
SQLite   3.45+(better-sqlite3 内置)
React    19.x
Vite     5.x
```

OS:Linux(部署)/ macOS(开发);Windows 不在 MVP 支持目标(Hooks 用 curl,Windows 需 PowerShell 等价命令)。
