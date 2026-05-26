# ADR-0010 — Portal Pattern:apps/portal/<name>/ 作为独立应用入口

- **Status**: Accepted
- **Date**: 2026-05-26

## Context

平台底座(`apps/api`)已经能管 Skill / Agent / App&Team / Session;通用管理 UI(`apps/web`)适合 Agent Builder / 运营视角,但有一类需求它满足不了:

- 把某个 App&Team 作为「独立产品」对外推:自己的品牌、域名、引导页
- 嵌进内部业务系统,走 SSO / 内网鉴权,不走平台登录
- 给某条产品线 / 某个客户做私有化分发,只暴露一个 App
- 提供领域专属的 UI(PRD 编辑、结构化产物面板),而不是通用聊天气泡
- 提供平台不该承担的副作用:导出 PDF、发邮件、写 Notion、嵌进运维工单系统

候选:
1. **在 `apps/web` 内做主题化 / 路由分流** — 一套代码塞多种皮肤
2. **每个产品自己 fork 一套平台** — 复制 `apps/api` + `apps/web` 各自演化
3. **底座 + 独立入口(Portal Pattern)** — 底座只暴露能力,入口包装体验

观察:
- 配置(Skill / Agent / App 定义)集中管理是平台核心价值,fork 等于放弃
- 终端用户的鉴权、领域逻辑、副作用,塞进平台会污染 BC 边界
- 「入口」需要自己的领域数据(项目、导出、审计、用户),所以必然是完整应用(前端+后端),不只是一层皮

## Decision

引入 **Portal Pattern**,在 `apps/portal/<name>/` 下落地独立应用入口,与平台底座组成「能力 + 体验」两层。`<name>` 是具体入口名(例:`sep` 表示「软件开发平台」这一具体 portal)。

### 形态

```
apps/portal/<name>/
  api/   — 自有 Fastify 后端:持 API Key、自有 DB / 用户 / 鉴权、领域逻辑、副作用、SSE 中转
  web/   — 自有 Vite 前端:只跟 portal/api 说话,不感知平台
```

一个 portal 一对一绑定平台上的一个 App。

### 平台对外切两层 API

| 层 | 给谁 | 鉴权 | 路径 |
|---|---|---|---|
| Inner | `apps/web` admin | 平台 JWT + role | `/skills`、`/agents`、`/apps`、`/sessions`、`/internal/hooks/*` |
| Outer **(新)** | `apps/portal/*/api` | App-scoped API Key | `/apps/:appId/...` |

**Outer API 最小集**:
- `POST /apps/:appId/sessions`
- `POST /apps/:appId/sessions/:sid/messages`
- `GET  /apps/:appId/sessions/:sid/stream`(SSE)
- `GET  /apps/:appId/sessions/:sid`
- `GET  /apps/:appId/manifest`(只读 App 元数据:name / welcome / suggested prompts)

Outer API **不暴露** Skill / Agent / Trace 细节。

### 新增数据

`app_api_keys (id, app_id, tenant_id, name, hashed_key, created_at, revoked_at)`,由 `apps/web` admin 签发。中间件 `verify → req.app`。

### 共享包

- `packages/app-client` — Outer API SDK + SSE 解析,被 `apps/portal/*/api` 使用
- `packages/app-ui` — 默认 ChatShell,被 `apps/portal/*/web` 使用(可覆盖)

### 红线(规则化)

1. portal **不能**写 App / Agent / Skill 配置 — Outer API 纯只读
2. portal **不能**放宽 App 限额(maxTurns / maxCost / timeout / permissionMode),只能更严
3. portal **不感知** Skill / Agent 概念,只面对「一个 App + 消息流」
4. portal **不能**在自己侧拼 system prompt 或干预编排
5. App API Key **只**存 portal/api,从不下放 portal/web
6. SSE 由 portal/api 中转,portal/web **不**直连平台

### MVP 范围

一个 portal = 一个 tenant 里的一个 App,一对一绑定。

留 v2:跨 App / 跨 tenant 入口、session-scoped 短 token(免 SSE 中转)、入口侧 override 配置、Webhook 回传给 portal。

## Consequences

正面:
- 配置归平台、体验归入口,边界清晰
- API Key 只在 portal 后端,从不下放浏览器,安全面收敛
- 入口可以接 SSO / 自有用户 / 自有 DB / 副作用,平台不被污染
- 平台 surface 极小(Outer API 5 个端点),好测、好稳
- 新增产品入口的成本 ≈ 复制 `_template/` + 改 appId + 主题 + 领域 UI

负面:
- portal 入口数量 N 增加会带来 N 套依赖维护负担 — 靠模板 + 共享包 + 强制升级脚本约束
- SSE 经 portal/api 中转,高并发场景 portal/api 是连接瓶颈 — MVP 接受,v2 上短 token 直连
- 入口端用户的鉴权流程要各自实现 — 接受,因为这是入口存在的理由之一
- 平台无法直接给 portal 终端用户做精细 trace / 审计;运营 trace 全在 `apps/web` — 接受,可在 v2 加 trace 共享接口

## Alternatives Considered

### 1. `apps/web` 内主题化(拒绝)

一套代码 + 路由分流 + 主题切换。表面省事,实际:
- 不能拆鉴权:平台 admin 和终端用户必须同套登录态
- 不能拆部署:无法只给客户私有化部署一个 App
- 不能拆副作用:领域逻辑塞进 `apps/web` 会破坏其「平台 admin」单一职责
- 终端用户能看到平台路由痕迹,体验割裂

### 2. 各产品 fork 平台(拒绝)

各自 fork `apps/api + apps/web`,独立演化。
- 失去配置集中管理的核心价值
- Skill / Agent 升级要在多份 fork 同步,长期等于多份平台
- 跨产品复用 Agent 完全不可能

### 3. portal 只做纯前端 SPA(拒绝)

portal 只是一层 React,直接持 API Key 调平台。
- API Key 落浏览器 — 安全不可接受
- 入口没有「自己的领域数据 / 用户」,无法做导出、审计、SSO 等真实产品需要的事
- 短期省 30% 工作量,长期所有真实需求都顶不住,必然回到 BFF 形态

### 4. 在 portal 侧允许 override App 配置(拒绝)

允许入口覆盖欢迎语、maxTurns 上限、permissionMode 等。
- 两侧配置漂移,出问题没人对账
- 破坏「配置归平台」的核心边界,portal 会逐步把业务逻辑塞回来,平台 App 定义沦为空壳
- MVP 没有这个需求;v2 若真要,加显式 override 字段 + 漂移检测,而不是默认开

### 5. Session-scoped 短 token + portal/web 直连平台(MVP 拒绝,v2 候选)

portal/api 用 API Key 向平台换一个仅绑某 session、短期有效的 token,发给 portal/web。portal/web 拿该 token 直连平台 SSE。
- 优点:免 SSE 中转,portal/api 不是瓶颈
- 缺点:平台需多一个 token 签发接口和验证路径,MVP 没必要先上
- 决定:MVP 走中转,v2 在出现真实瓶颈时再加
