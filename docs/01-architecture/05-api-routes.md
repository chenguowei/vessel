# 01-architecture / 05 — API 路由清单

> Single source of truth。所有路由统一**不带 `/api` 前缀**;`/api` 由 nginx 加并 strip(详见 [04-operations/03-deployment.md](../04-operations/03-deployment.md))。

W1 用 Fastify JSON Schema 启动时生成 `openapi.json`,该文档手工维护,与代码同步。

---

## 路由分组

| 路由前缀 | 鉴权 | 触达者 |
|---|---|---|
| `/auth/*` | 部分公开 | 用户 |
| `/health` | 公开 | k8s / load balancer |
| `/internal/hooks/*` | session token | Claude Code 子进程(hook wrapper) |
| `/mcp/:agentAlias` | session token | Claude Code 子进程(MCP client) |
| `/admin/*` | platform_admin role | 平台管理员 |
| 其他(`/skills` `/agents` `/apps` `/sessions`)| user JWT | 用户 / API 客户端 |

---

## /auth

| Method | 路径 | 鉴权 | 描述 |
|---|---|---|---|
| POST | `/auth/login` | 公开 | 邮箱密码登录,返回 JWT,设置 cookie |
| POST | `/auth/logout` | user JWT | 清 cookie |
| GET  | `/auth/me` | user JWT | 当前用户信息 |
| POST | `/auth/register` | **仅在 users 表为空时可调** | 首次部署 bootstrap;非空返 403 |

> 没有 `/auth/refresh`。MVP 仅 7 天 access token。

---

## /skills

> Skill 是**注册引用**而非"上传内容"。平台读 `$SKILLS_ROOT/<sourcePath>/SKILL.md` 解析后入库,内容仍然在文件系统 / git。详见 [02-core-concepts/01-skill.md](../02-core-concepts/01-skill.md)。

| Method | 路径 | 角色 | 描述 |
|---|---|---|---|
| GET    | `/skills` | viewer | 列出本租户可见 Skill(自有 + public) |
| GET    | `/skills/:id` | viewer | Skill 详情(元数据 + 解析后的 frontmatter) |
| GET    | `/skills/:id/skill-md` | viewer | 实时读源目录的 SKILL.md(商店预览用) |
| GET    | `/skills/:id/files` | viewer | 列源目录文件树(预览,只读) |
| GET    | `/skills/:id/files/*path` | viewer | 读单个文件(预览,只读) |
| POST   | `/skills` | editor / admin | 注册一个 Skill(给 source + sourcePath) |
| POST   | `/skills/:id/refresh` | editor / admin | 重新读源目录的 SKILL.md 更新 cache(local 改了 / git 上了新 commit) |
| PUT    | `/skills/:id` | editor / admin | 改元数据(category / visibility / archived);**内容不可在此修改** |
| DELETE | `/skills/:id` | admin | 删除 skills 行(不删源目录文件) |

请求示例:

```http
POST /skills
{
  "source": "local",
  "sourcePath": "pdf-processing",
  "category": "research",
  "visibility": "tenant"
}
```

或 git 来源(v1.5):

```http
POST /skills
{
  "source": "git",
  "sourcePath": "anthropics/skills@v1.0.0:pdf-processing"
}
```

**没有"上传 zip"路由** — 改 Skill 内容的工作流在外部:
- `local` 源:SSH 改 `$SKILLS_ROOT` 下文件,或 git pull
- `git` 源:GitHub PR → 重新调 `/skills/:id/refresh` 解析新 sha

> v2 可加 `POST /skills/import-archive`(zip 上传 → 解压到 `$SKILLS_ROOT/<tenantId>/<name>/` → 自动注册为 local source)作为 UX 增强,但**不是核心路径**。

---

## /agents

| Method | 路径 | 角色 | 描述 |
|---|---|---|---|
| GET    | `/agents` | viewer | 列出本租户 Agents |
| GET    | `/agents/:id` | viewer | 含 skills binding 的详情 |
| POST   | `/agents` | editor / admin | 创建 Agent;body 含 skills[] (id + versionSpec + config) |
| PUT    | `/agents/:id` | editor / admin | 更新 Agent;skills[] 全量替换 |
| DELETE | `/agents/:id` | admin | 删除(若被任意 App 引用则 409) |

请求示例:

```http
POST /agents
{
  "name": "researcher",
  "description": "调研、找 source、总结现状",
  "model": "claude-sonnet-4-6",
  "systemPrompt": "你是研究员...",
  "config": { "temperature": 0.3 },
  "allowedTools": ["Read", "Write", "Edit", "WebFetch"],
  "skills": [
    {
      "skillId": "<id>",
      "versionSpec": "latest",
      "config": {
        "env": {
          "SEARCH_REGION": "zh-cn",
          "SEARCH_API_KEY": "secret://acme-search-key"
        }
      }
    },
    { "skillId": "<id>", "versionSpec": "=abc1234", "config": {} }
  ]
}
```

**versionSpec 取值**:
- `latest` — 总用 `skills.sourceRevision` 当前值
- `=<sha>` — 锁定到具体 sha
- `metadata-version: "1.0"` — 锁定 SKILL.md 的 `metadata.version`

---

## /apps

| Method | 路径 | 角色 | 描述 |
|---|---|---|---|
| GET    | `/apps` | viewer | 列出本租户 Apps |
| GET    | `/apps/:id` | viewer | 含 agents 列表的详情 |
| POST   | `/apps` | editor / admin | 创建 App;body 含 agents[] (agentId + alias + isOrchestrator) |
| PUT    | `/apps/:id` | editor / admin | 更新 App |
| DELETE | `/apps/:id` | admin | 删除(若有 running session 则 409) |

请求示例:

```http
POST /apps
{
  "name": "software-design-team",
  "description": "大型软件架构设计团队",
  "orchestrationRules": "...",
  "config": { "maxTurns": 30, "maxCostUSD": 5, "timeoutSeconds": 1800 },
  "agents": [
    { "agentId": "<id>", "alias": "supervisor",  "isOrchestrator": true },
    { "agentId": "<id>", "alias": "researcher" },
    { "agentId": "<id>", "alias": "architect" },
    { "agentId": "<id>", "alias": "scribe" },
    { "agentId": "<id>", "alias": "reviewer" }
  ]
}
```

---

## /sessions

| Method | 路径 | 角色 | 描述 |
|---|---|---|---|
| POST   | `/sessions` | editor | 启动一个 App session;body: `{appId, message?}`;返回 `{sessionId}` |
| GET    | `/sessions/:id` | viewer | session 元信息(状态、cost、turns) |
| GET    | `/sessions/:id/messages` | viewer | 历史消息 + tool_calls(分页) |
| POST   | `/sessions/:id/messages` | editor | 追加消息;返回 202;事件由 SSE 流出 |
| GET    | `/sessions/:id/stream` | viewer | SSE 订阅事件流(详见 03-runtime/03) |
| DELETE | `/sessions/:id` | editor | 用户主动停止 session |
| GET    | `/sessions` | viewer | 列出当前用户的 session(分页 + 筛选 status) |

⚠️ **跨用户访问检查**:除 admin 外,普通用户只能访问 `userId == self` 的 session(repo 强制)。

---

## /internal/hooks/*

由 Claude Code hook wrapper 脚本调用,**不走 user JWT**,用 session token。

| Method | 路径 | 描述 |
|---|---|---|
| POST | `/internal/hooks/sessionstart`  | session 启动信号(可用于初始化日志等) |
| POST | `/internal/hooks/pretooluse`    | 工具调用前;返回 `{decision:"block",reason}` 可阻止 |
| POST | `/internal/hooks/posttooluse`   | 工具调用后;落 trace,不能 block |
| POST | `/internal/hooks/stop`          | 主管自然结束;触发 session.stop(natural) |

请求体格式由 Claude Code hook payload 决定(stdin 转发),典型 PreToolUse 包含:`session_id`, `transcript_path`, `tool_name`, `tool_input`, `agent_alias?`。

---

## /mcp/:agentAlias

由 Claude Code subagent 通过 MCP 协议调用。**不走 user JWT**,用 session token。

| Method | 路径 | 描述 |
|---|---|---|
| POST | `/mcp/:agentAlias` | JSON-RPC,实现 MCP `initialize` / `tools/list` / `tools/call` |

详见 [03-runtime/05-skill-executor.md](../03-runtime/05-skill-executor.md)。

---

## /admin/*

| Method | 路径 | 角色 | 描述 |
|---|---|---|---|
| GET    | `/admin/tenants` | platform_admin | 列出所有租户 |
| POST   | `/admin/tenants` | platform_admin | 创建租户(并创建首个 admin user) |
| GET    | `/admin/users` | platform_admin | 跨租户列出用户 |
| GET    | `/admin/sessions` | platform_admin | 跨租户活跃 sessions |

`platform_admin` 是与租户内 `admin` 不同的角色,只给少数运维人员。

---

## /health

| Method | 路径 | 描述 |
|---|---|---|
| GET | `/health` | 200 OK + `{ok: true, version, db: 'up'}`;无鉴权 |

---

## 响应约定

成功:

```json
// 200 / 201 / 202
{ /* 业务数据 */ }
```

错误:

```json
// 400 / 401 / 403 / 404 / 409 / 500
{
  "error": "<machine_readable_code>",
  "message": "<human readable>",
  "details": { /* 可选,Zod 校验细节等 */ }
}
```

错误 code 表:

| Code | HTTP | 含义 |
|---|---|---|
| `invalid_credentials` | 401 | 登录失败 |
| `unauthorized` | 401 | 缺 token |
| `invalid_token` | 401 | token 解析失败 |
| `forbidden` | 403 | 角色不足 |
| `not_found` | 404 | 资源不存在或不属于本租户 |
| `conflict` | 409 | 唯一约束冲突 / 关联未解除 |
| `quota_exceeded` | 429 | 配额超限 |
| `validation_error` | 400 | Zod 校验失败,看 `details` |
| `internal_error` | 500 | 兜底 |

---

## OpenAPI

W1 末尾交付一份 `openapi.json`,通过 Fastify schema 自动生成。前端通过 `openapi-typescript` 生成 TS 客户端类型。
