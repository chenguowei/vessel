# 01-architecture / 04 — Monorepo 结构

## 顶层布局

```
newvessel/
├── apps/
│   ├── api/                        # 后端 Node 服务(主进程,啥都做)
│   └── web/                        # 前端 React SPA
├── packages/
│   ├── shared/                     # 跨端共享 types + Zod schemas
│   ├── runtime-types/              # AgentRuntime interface(v2 留)
│   └── skill-sdk/                  # Skill 作者用的 SDK
├── runtime-fs/                     # session 工作目录根(.gitignore)
│   └── <tenant>/<session-id>/.claude/
├── data/                           # SQLite 数据库 + 日志
│   ├── newvessel.db
│   └── logs/
├── docs/                           # 本目录
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

`pnpm-workspace.yaml`:

```yaml
packages:
  - apps/*
  - packages/*
```

`turbo.json`(简版):

```json
{
  "$schema": "https://turbo.build/schema.json",
  "tasks": {
    "build":   { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "dev":     { "cache": false, "persistent": true },
    "test":    { "dependsOn": ["^build"] },
    "lint":    {},
    "typecheck": { "dependsOn": ["^build"] }
  }
}
```

---

## `apps/api`(后端)

```
apps/api/
├── src/
│   ├── index.ts                    # Fastify 入口
│   ├── config.ts                   # 环境变量 + Zod 校验
│   ├── db/
│   │   ├── client.ts               # better-sqlite3 + Drizzle 单例
│   │   ├── schema.ts               # 所有表定义
│   │   └── migrations/             # drizzle-kit 生成
│   ├── modules/                    # 按 BC 切分(同一进程内)
│   │   ├── auth/
│   │   │   ├── jwt.ts
│   │   │   ├── plugin.ts           # Fastify hook 校验 token
│   │   │   ├── routes.ts           # /auth/login /auth/register
│   │   │   └── service.ts
│   │   ├── skill/
│   │   │   ├── routes.ts
│   │   │   ├── service.ts
│   │   │   ├── repo.ts             # Drizzle 查询
│   │   │   └── manifest-schema.ts  # Zod schema
│   │   ├── agent/
│   │   │   ├── routes.ts
│   │   │   ├── service.ts
│   │   │   └── repo.ts
│   │   ├── app/
│   │   │   ├── routes.ts
│   │   │   ├── service.ts
│   │   │   └── repo.ts
│   │   ├── session/
│   │   │   ├── routes.ts           # /apps/:id/sessions, /sessions/:id/messages, SSE
│   │   │   ├── manager.ts          # 启停子进程
│   │   │   ├── composer.ts         # 物化 .claude/
│   │   │   └── repo.ts
│   │   ├── runtime/
│   │   │   ├── interface.ts        # AgentRuntime 接口(re-export packages/runtime-types)
│   │   │   ├── claude-code.ts      # ClaudeCodeRuntime 实现
│   │   │   └── stream-decoder.ts   # 解析 stream-json
│   │   ├── skill-executor/
│   │   │   ├── registry.ts         # 内置 Skill 注册表
│   │   │   ├── mcp-server.ts       # /mcp/:agentAlias 路由
│   │   │   └── builtin/            # 内置 Skill 实现
│   │   │       ├── web-search.ts
│   │   │       ├── fetch-url.ts
│   │   │       └── file-io.ts
│   │   ├── trace/
│   │   │   ├── routes.ts           # /internal/hooks/* 接收点
│   │   │   ├── service.ts
│   │   │   └── repo.ts
│   │   └── billing/
│   │       └── service.ts          # token 用量累加
│   ├── lib/
│   │   ├── logger.ts               # pino
│   │   ├── id.ts                   # nanoid
│   │   ├── error.ts                # 自定义错误类
│   │   └── result.ts               # Result<T, E> 类型
│   └── routes/
│       └── index.ts                # 注册所有模块路由
├── tests/                          # vitest
├── drizzle.config.ts
├── tsconfig.json
└── package.json
```

---

## `apps/web`(前端)

```
apps/web/
├── src/
│   ├── main.tsx
│   ├── routes/                     # TanStack Router 文件式路由
│   ├── pages/
│   │   ├── skills/
│   │   │   ├── list.tsx            # Skill 商店(对应截图)
│   │   │   ├── detail.tsx
│   │   │   └── create.tsx
│   │   ├── agents/
│   │   │   ├── list.tsx
│   │   │   └── editor.tsx          # Agent Composer
│   │   ├── apps/
│   │   │   ├── list.tsx
│   │   │   └── editor.tsx          # App Composer
│   │   └── chat/
│   │       └── session.tsx         # SSE 流式对话
│   ├── api/                        # fetch 客户端 + Zod 解析
│   │   ├── client.ts
│   │   ├── skills.ts
│   │   ├── agents.ts
│   │   ├── apps.ts
│   │   └── sessions.ts
│   ├── components/                 # shadcn/ui copy + 自有组件
│   ├── hooks/
│   └── lib/
├── index.html
├── vite.config.ts
├── tailwind.config.ts
└── package.json
```

---

## `packages/shared`

跨端 types + Zod schemas;前后端都依赖。

```
packages/shared/
├── src/
│   ├── index.ts
│   ├── skill.ts                    # SkillManifest schema
│   ├── agent.ts                    # AgentSpec schema
│   ├── app.ts                      # AppSpec schema
│   ├── session.ts                  # SessionEvent schema
│   └── runtime-event.ts            # RuntimeEvent union
└── package.json
```

后端 routes 的请求/响应、前端 fetch 解析都从这里 import。

---

## `packages/runtime-types`

只放 `AgentRuntime` 接口与事件类型。**故意独立**:v2 加 Codex/Hermes Runtime 时,这个包是它们都依赖的契约。

```
packages/runtime-types/
└── src/
    ├── runtime.ts                  # AgentRuntime, Capabilities
    └── events.ts                   # RuntimeEvent
```

---

## `packages/skill-sdk`

Skill 作者用的最小 SDK。

```
packages/skill-sdk/
└── src/
    ├── define.ts                   # defineSkill({ id, version, input, output, invoke })
    ├── context.ts                  # ExecutionContext 类型
    └── secrets.ts                  # secrets resolver 接口
```

后续如果开放第三方 Skill,他们只依赖这个包即可。

---

## 启动开发环境

```bash
# 安装
pnpm install

# 初始化 SQLite + 跑迁移
pnpm --filter api db:migrate

# 同时跑 api + web(turbo 并行)
pnpm dev

# 单独跑
pnpm --filter api dev      # http://localhost:3000
pnpm --filter web dev      # http://localhost:5173
```
