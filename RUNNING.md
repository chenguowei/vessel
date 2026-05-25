# NewVessel MVP — 启动与使用

按照 [docs/](docs/) 设计实现的可运行 MVP。Skill→Agent→App/Team 三层组装平台,执行底座是 Claude Code CLI。

## 前置依赖

- Node 20.10+
- pnpm 9+
- `claude` CLI 2.1.x+(`brew install anthropics/claude/claude` 或参考官方文档)
- 一个 `ANTHROPIC_API_KEY`(填到 `.env`,Claude Code 子进程会继承)

## 一次性初始化

```bash
# 1. 安装依赖
pnpm install

# 2. 配置环境(.env 已带强随机 JWT_SECRET;只需要换 ANTHROPIC_API_KEY)
cp .env.example .env       # 如还没有 .env
$EDITOR .env

# 3. 建库 + 跑迁移
pnpm --filter @newvessel/api db:migrate

# 4. 灌入 demo 数据(1 个 tenant + 1 个 admin + 3 个 builtin Skill + 4 个 Agent + 1 个 App)
pnpm --filter @newvessel/api seed
# 默认登录:admin@example.com / demopwd1234
```

或自己 bootstrap:

```bash
pnpm --filter @newvessel/api bootstrap \
  --tenant "Acme" --email a@b.com --password 'mypwd1234'
```

## 起服务

```bash
# 同时跑 api + web
pnpm dev
# 或分开
pnpm --filter @newvessel/api dev      # http://localhost:3000
pnpm --filter @newvessel/web dev      # http://localhost:5173
```

打开 http://localhost:5173,登录,进 **Apps** → 点 ▶ 启动新会话 → 进 Chat 页发消息。

## 端到端流程(发生了什么)

```
Web Chat 发消息
  ↓ POST /sessions/:id/messages   (202 立即返回)
SessionManager.sendMessageAsync
  ↓ runtime.sendMessage(sid, text)  fire-and-forget loop
ClaudeCodeRuntime → spawn 'claude' 子进程(在 runtime-fs/<tid>/<sid>/ 下)
  - 主管 session 加载 .claude/CLAUDE.md + settings.json
  - .mcp.json 项目级声明 platform-skills-<alias> servers
  - 主管派 subagent → 子会话加载 .claude/agents/<alias>.md frontmatter
  - subagent.mcpServers 列了自己 alias 的 MCP server,通过 HTTP MCP 调平台
    POST /mcp/<alias>     ← 走 session JWT,反查 alias 的私有 Skill 列表
  - hook wrapper 在 PreToolUse/PostToolUse/Stop/SessionStart 触发
    POST /internal/hooks/<event>
平台收 stream-json 事件 → 入库 trace + EventEmitter 推 SSE
Web Chat 通过 GET /sessions/:id/stream 订阅
```

## 关键文件

| 路径 | 职责 |
|---|---|
| `apps/api/src/modules/session/manager.ts` | 启停 / message loop / 限额 / SSE pub-sub |
| `apps/api/src/modules/session/composer.ts` | 物化 .claude/ + .mcp.json + frontmatter |
| `apps/api/src/modules/runtime/claude-code.ts` | Claude Code CLI adapter(继承 BaseCliRuntime) |
| `apps/api/src/modules/skill-executor/mcp-server.ts` | HTTP MCP server(JSON-RPC 2.0) |
| `apps/api/src/modules/skill-executor/builtin/*.ts` | 内置 Skill 实现 |
| `apps/api/src/modules/trace/hook-routes.ts` | /internal/hooks/* 端点 |
| `apps/api/scripts/hook-wrapper.sh` | Claude Code hook → 平台 HTTP 转发 |
| `packages/runtime-types/src/cli-base.ts` | BaseCliRuntime(子进程 + stream-json IO) |
| `apps/web/src/pages/Chat.tsx` | SSE 流式 Chat 页 |

## 常见问题

- **`.env` 里的 `ANTHROPIC_API_KEY=sk-ant-...` 占位符** 会被 BaseCliRuntime 自动剔除(短于 30 字符或不以 `sk-ant-` 开头),让 `claude` 子进程用 `~/.claude/settings.json` 里的登录态。要平台带自己的 key,把它换成真 key
- **Claude Code 报 "stream-json requires --verbose"**:已修(`runtime/claude-code.ts:args()`)
- **`Stop` hook 不停子进程**:Claude Code 在每轮 assistant 自然结束时发 Stop hook,但平台只把它当"本轮结束"信号 — 真正的 end-of-turn 由 stream `result` 事件驱动,子进程保留以便下一条消息(多轮对话)
- **登录后跨域被拒**:Vite dev 已配 `/api` proxy,把 5173 → 3000 转发并带 cookie
- **session 启动后 claude 立刻退出**:看 `data/logs/api.log`,搜 `cli_stderr`
- **想看每条原始 stream-json 事件**:`NV_DEBUG_STREAM=1 LOG_LEVEL=debug pnpm --filter @newvessel/api dev`
- **SSE 不动**:浏览器开发者工具 Network 看 `stream` 请求,确认 `event-stream` content-type 与 `:heartbeat` 注释
- **进程重启后 DB 里 running session 是僵尸**:`SessionManager.reapZombies()` 启动时巡检并标 `failed`

## 不在 MVP 内(参考 [docs/06-roadmap/](docs/06-roadmap/))

bundle 形态 Skill 物化 / git source / secrets 表加密 / OIDC / Postgres / Temporal / OTel 看板 / 沙箱 / 评估系统 / Webhook & cron 触发器(全部 v2 起)。
