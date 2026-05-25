# ADR-0006 — 认证:JWT (HS256)

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台需要用户认证 + 多租户隔离 + 子进程鉴权(Hooks 回调 / MCP 调用)。

候选:
1. OIDC(Auth0 / Authentik / Keycloak / Cognito)
2. **JWT 自签**(HS256 / RS256)
3. Session-cookie(数据库存 session)

约束:
- MVP 简化优先,3-5 人团队
- 团队内部使用,不开放给陌生用户
- 后期可能接 SSO

## Decision

**JWT (HS256 共享密钥) + Cookie / Authorization Bearer**。两类 token:
- **User JWT**:用户登录后发,有效期 7 天
- **Session Token**:Session 启动时为 Claude Code 子进程签发,有效期 24h,scope 限定为 `purpose: session`,只接受 `/internal/hooks/*` 和 `/mcp/*` 路由

中间件抽象,v2 可平替为 OIDC verifier。

具体见 [docs/04-operations/01-auth.md](../04-operations/01-auth.md)。

## Consequences

正面:
- 零外部依赖(只用 `jose` 库)
- 实现简单,< 100 行
- Session token 是关键安全设计:子进程只能用 scoped token,不会拿到用户全部权限

负面:
- HS256 共享密钥泄漏 = 所有 token 失效;需要严格管理
- 没有 refresh token,7 天后必须重新登录(MVP 可接受)
- 没有 token 撤销列表(JWT 本身不支持;需要黑名单或缩短 TTL)
- 不支持 SSO

引入 OIDC 的触发条件(任一):
- 企业客户接入(SSO / SAML 需求)
- 用户量 > 100,要求账户管理 / 密码策略 / MFA
- 合规要求(SOC2 / ISO 等)

迁移工作量:
- 替换 `requireAuth` 中间件为 OIDC verifier
- 用户表加 `oidc_subject` 字段
- 业务代码无感

## Alternatives Considered

### 1. RS256 + JWKS(deferred)
更安全(私钥不下发),但 MVP 不需要分布式验证;v2 切换简单(只换签发与验证逻辑)。

### 2. Session-cookie + 服务端 session 存储(拒绝)
增加一张 sessions 表 + 每次请求查 DB,延迟稍高;JWT 无状态更简单。

### 3. 直接用 Auth0 / Authentik(拒绝)
对 MVP 是过度依赖。等到 SSO 真正需要时再引入。
