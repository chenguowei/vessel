# 02-core-concepts / 05 — Portal(独立应用入口)

## 一句话原则

> **平台底座只暴露能力,Portal 包装体验。一个 Portal 一对一绑定一个 App,纯只读,自带前后端,SSE 由 portal/api 中转。**

---

## 为什么需要 Portal

`apps/web` 是平台 admin / Agent Builder 工作台,不是终端用户产品。一类需求它满足不了:

- 把某个 App 作为独立产品对外(品牌、域名、引导页)
- 嵌进内部业务系统,走 SSO / 内网鉴权
- 给客户做私有化,只暴露一个 App
- 提供领域专属 UI(PRD 编辑器、结构化产物面板),而非通用聊天气泡
- 平台不该承担的副作用(导出 PDF、发邮件、写 Notion、嵌运维工单)

Portal 是这一层的归宿。决策依据见 [ADR-0010](../05-adr/0010-portal-pattern.md)。

---

## 形态

```
apps/
├── api/                    # 平台底座(Skill/Agent/App/Session/Runtime/Trace)
├── web/                    # 平台 admin(管 App 配置 + 签发 API Key)
└── portal/
    ├── _template/          # 脚手架:复制后改 appId / 主题 / 领域 UI
    │   ├── api/            # Fastify + 自有 DB + 自有 auth + 平台 client
    │   └── web/            # Vite + 默认 ChatShell + 自有 UI
    ├── sep/                # 示例:软件开发平台(具体 portal)
    │   ├── api/
    │   └── web/
    └── <name>/
        ├── api/
        └── web/

packages/
├── app-client              # Outer API SDK + SSE 解析,给 portal/*/api 用
├── app-ui                  # 默认 ChatShell,给 portal/*/web 用(可覆盖)
└── ...
```

**portal/api** 是完整的应用后端:
- 持 App API Key(env / 自有 secrets)
- 自有 DB(用户、项目、导出、审计……领域数据)
- 自有鉴权(login / SSO / 内部 token,自由选择)
- 调用平台 Outer API
- SSE 中转给 portal/web
- 副作用(发邮件、导出、第三方集成)

**portal/web** 是完整的应用前端:
- 自有路由 / 主题 / 品牌
- 只跟 portal/api 说话
- 完全不感知平台、不感知 Skill / Agent

---

## 平台对外契约:Outer API

平台路由分两层:

| 层 | 给谁 | 鉴权 | 路径前缀 |
|---|---|---|---|
| Inner | `apps/web` admin | 平台 JWT + role | `/skills`、`/agents`、`/apps`、`/sessions`、`/internal/hooks/*` |
| Outer | `apps/portal/*/api` | App-scoped API Key(Bearer) | `/apps/:appId/...` |

### Outer API 最小集

| Method | Path | 用途 |
|---|---|---|
| `POST` | `/apps/:appId/sessions` | 启动一次会话 |
| `POST` | `/apps/:appId/sessions/:sid/messages` | 发消息(202 立即返回) |
| `GET`  | `/apps/:appId/sessions/:sid/stream` | SSE 订阅流式输出 |
| `GET`  | `/apps/:appId/sessions/:sid` | 拉历史 |
| `GET`  | `/apps/:appId/manifest` | 对外可见的 App 元数据(name/welcome/suggested prompts) |

**绝不暴露**:Skill / Agent / Trace 细节、Inner CRUD。

### 鉴权中间件

```
Authorization: Bearer <app-api-key>
  ↓ verify in middleware
req.app = { id, tenantId, ... }   ← 后续路由从这里取 appId
```

URL 的 `:appId` 必须与 token 绑定的 appId **一致**,否则 403。

---

## App API Key

新增一张表:

```sql
app_api_keys (
  id           text primary key,
  app_id       text not null references apps(id),
  tenant_id    text not null,
  name         text not null,            -- 给运营看(prod/staging/...)
  hashed_key   text not null,            -- 仅存 hash
  created_at   integer not null,
  revoked_at   integer
)
```

- 由 `apps/web` admin 在 App 详情页「API Keys」面板签发
- 明文只展示一次,之后存 hash
- 单 App 可有多个 key(prod / staging / 客户 A / 客户 B)
- revoke 立即生效

---

## 外部服务身份(GitHub / 第三方)

agent 在 session 内可能要调用外部服务(`gh`、`git push`、Linear API 等)。这些**身份归 portal 管,平台只透传**。决策依据见 [ADR-0011](../05-adr/0011-portal-external-identity-pat.md)。

### 平台侧:`env` allowlist 注入

`POST /apps/:appId/sessions` 接受可选 `env` 字段;平台对 key **强制 allowlist**(非白名单一律 400):

```
GH_TOKEN
GH_HOST
GIT_AUTHOR_NAME
GIT_AUTHOR_EMAIL
GIT_COMMITTER_NAME
GIT_COMMITTER_EMAIL
```

平台 spawn 子进程时合并:`childEnv = { ...process.env, ...session.runtimeEnv }`。

**关键**:`runtimeEnv` 是**运行时上下文**,不是配置:
- 仅 in-memory,不入 DB / trace / log
- session GC 时丢弃
- 单次 session 内不可变
- 平台**不感知** key 的业务含义(GitHub vs Linear 都一样)

新增外部服务 = portal 自己做集成 + 申请扩 allowlist key,平台业务零改动。

### portal 侧:凭据存储与拼装

每个 portal 自己定:

- **存储**:加密落 portal DB(AES-GCM,密钥来自 portal 自有 env)
- **入口**:portal 设置页让用户连接(粘 PAT、OAuth 跳转……由 portal 选)
- **绑定模型**:由 portal 决定(用户级 / 项目级 / tenant 级)
- **拼装时机**:portal 起 session 时查凭据,组装 `env`,通过 Outer API 传

`apps/portal/sep` 规划(参 [ADR-0011](../05-adr/0011-portal-external-identity-pat.md);尚未实现):用户级 PAT,1:1;项目隐式继承 owner 的 GitHub 凭据;agent 提交以 owner 身份出现。

### 红线(在通用红线之上加)

7. 外部服务凭据 **只**存 portal/api,**不**进 `App.config`、不进任何平台表
8. 凭据 plaintext 永不返 portal/web、永不进 log
9. 平台 `env` 注入只接 allowlist key — portal 想加新 key,改平台 allowlist(显式审核),不能在 portal 侧绕

---

## 红线(必须遵守)

1. portal **不能**写 App / Agent / Skill 配置 — Outer API 纯只读
2. portal **不能**放宽 App 限额(maxTurns / maxCost / timeout / permissionMode),只能更严
3. portal **不感知** Skill / Agent 概念,只面对「一个 App + 消息流」
4. portal **不能**在自己侧拼 system prompt 或干预编排
5. App API Key **只**存 portal/api,**从不**下放 portal/web
6. SSE 由 portal/api 中转,portal/web **不**直连平台

---

## 端到端数据流

```
终端用户在 portal/web 发消息
  ↓ POST /portal-api/conversations/:cid/messages   (portal/api 自有 API)
portal/api 校验自有用户态
  ↓ app-client.sendMessage(appId, sid, text)
  ↓ POST /apps/:appId/sessions/:sid/messages  Authorization: Bearer <api-key>
平台 Outer API → 复用 SessionManager.sendMessageAsync(已实现)
  ↓ ClaudeCodeRuntime → spawn claude → subagent → MCP → ...
平台 SSE event-stream
  ↓ GET /apps/:appId/sessions/:sid/stream  Authorization: Bearer <api-key>
portal/api 拿到 SSE 流
  ↓ 中转(可加领域转换、过滤、埋点)
  ↓ GET /portal-api/conversations/:cid/stream
portal/web 收 SSE,自有 UI 渲染
```

portal/api 同时:
- 把会话状态 / 产物落自己的 DB(用户能看见自己的历史)
- 触发副作用(导出 PDF、发邮件…)
- 做领域转换(把 chat stream 转成 PRD 章节卡片)

---

## UI 呈现

| 页面 | 平台 admin (`apps/web`) | Portal (`apps/portal/*/web`) |
|---|---|---|
| Skills 列表 | ✅ | ❌ |
| Agents 列表 | ✅ | ❌ |
| Apps 列表 + 编辑 | ✅ | ❌ |
| App API Keys 签发 / 撤销 | ✅(新增) | ❌ |
| 全局 Sessions / Trace | ✅ | ❌ |
| **某 App 的对话 / 产物** | ✅(通用 Chat) | ✅(领域专属 UI) |
| 自有用户管理 / 领域数据 | ❌ | ✅ |

**心智对齐**:平台 admin 看见的是「能力库存」,portal 看见的是「一个产品」。

---

## 与 `apps/web` 的关系

- `apps/web` 不会消失,它仍是配置 / 运营入口
- `apps/web` 内部调用 Outer API 的代码也切到 `packages/app-client`,避免两套实现
- 一个 App 同时存在「在 `apps/web` 通用 Chat 用」和「在 portal 专用 UI 用」两条路径,配置共用,体验各异

---

## MVP 范围 vs v2

| 能力 | MVP | v2 |
|---|---|---|
| 一个 portal 绑一个 App | ✅ | ✅ |
| App-scoped API Key | ✅ | ✅ |
| portal/api SSE 中转 | ✅ | (可选)session-scoped 短 token 直连 |
| portal 自有用户 / DB | ✅(由 portal 自己实现) | ✅ |
| 入口侧 override 配置 | ❌ | 显式 override 字段 + 漂移检测 |
| 跨 App / 跨 tenant 入口 | ❌ | ✅ |
| 平台 → portal 的 Webhook 回传 | ❌ | ✅ |
| portal 端 trace 查看 | ❌ | ✅(限定自己 App) |
| 外部服务身份(GitHub 等)凭据存 portal | 📋(规划:PAT,参 ADR-0011) | GitHub App + OAuth(自动轮换 / webhook) |
| 平台 `env` allowlist 注入 | 📋(规划:GH_TOKEN / GIT_*) | 按需扩 key |

---

## 新增一个 Portal 的步骤(实操)

1. `apps/web` admin 进入目标 App → 「API Keys」→ 新建,记录明文 key
2. `cp -r apps/portal/_template apps/portal/<name>`
3. 改两份 `package.json` 的 `name` 字段:
   - `@newvessel/portal-template-api` → `@newvessel/portal-<name>-api`
   - `@newvessel/portal-template-web` → `@newvessel/portal-<name>-web`
4. `<name>/api/.env`(从 `.env.example` 复制):填 `PLATFORM_URL` / `APP_ID` / `APP_API_KEY` / `SESSION_SECRET`
5. 改主题 / 领域 UI / 领域路由 / 副作用钩子(`<name>/web/src/pages/*`)
6. `pnpm install`,然后 `pnpm --filter @newvessel/portal-<name>-api dev` + `pnpm --filter @newvessel/portal-<name>-web dev`

---

## 反模式提醒

- ❌ 在 portal 里偷偷拼 system prompt / Skill 选择 → **红线 3、4**,违反就回到 fork 平台的死路
- ❌ App API Key 落 portal/web `.env` → **红线 5**,只要打开浏览器 devtools 就泄露
- ❌ 把领域数据塞回平台 DB(图省事) → 污染平台 BC,Trace / 配额 / 多租户都会出问题
- ❌ portal 之间共享代码靠 git submodule / 复制粘贴 → 走 `packages/`
