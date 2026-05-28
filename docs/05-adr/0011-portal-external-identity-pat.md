# ADR-0011 — Portal 外部服务身份:`env` allowlist 注入 + GitHub 用 PAT

- **Status**: Accepted
- **Date**: 2026-05-27
- **Related**: [ADR-0010](0010-portal-pattern.md)

## Context

ADR-0010 把 portal 与平台底座切成「体验 + 能力」两层后,出现一类新需求:portal 里的 agent 要能调用**外部服务**(第一例:GitHub `gh` CLI / git push)。这把以下问题摆上台面:

1. agent 跑 `gh repo clone` / `gh pr create` 时,以**谁的身份**对 GitHub 说话?
2. 这个身份的凭据(token)**存在哪一层**?
3. 平台底座(`apps/api`)是否要感知 GitHub 这件事?

平台 spawn 出来的 `claude` 子进程的 environment 是平台进程控制的,不是 portal 进程控制的 — 所以即便决定「token 归 portal」,仍需一条「portal → 平台 → 子进程 env」的路径。

ADR-0010 红线对本决策的约束:
- 红线 1:portal **不能写** App / Agent / Skill 配置 → 排除「token 塞进 `App.config`」
- 红线 3:portal **不感知** Skill / Agent;反向也成立,平台**不必感知** GitHub
- 红线 5:`APP_API_KEY` 只存 portal/api → 类比,**外部服务凭据归 portal/api**

产品形态决定(sep portal):
- **项目持有身份** — sep 项目通过其 `ownerEmail` 隐式继承用户的 GitHub 凭据;同一项目内不同用户发起会话,提交都以 owner 身份出现
- 一个 sep 用户最多绑定 1 把 GitHub 凭据(用户 1:1 凭据,用户 1:N 项目)

## Decision

引入两件事:

### A. 平台 Outer API 增加 `env` allowlist 注入(运行时上下文,**不是**配置)

`POST /apps/:appId/sessions` 接受可选 `env` 字段:

```ts
{
  message?: string,
  env?: Record<string, string>,
}
```

平台侧 middleware **强制 allowlist** 校验 — 当前白名单(可演进):

```
GH_TOKEN
GH_HOST
GIT_AUTHOR_NAME
GIT_AUTHOR_EMAIL
GIT_COMMITTER_NAME
GIT_COMMITTER_EMAIL
```

非 allowlist key 一律 400 拒绝。

平台 runtime(`runtime/claude-code.ts`)在 spawn 子进程时合并:

```ts
const childEnv = { ...process.env, ...session.runtimeEnv };
```

**关键约束**(写进单元测试):
- `runtimeEnv` 仅存在于 session 运行时上下文(in-memory),**不入 DB**
- 不写 trace、不写 log,Fastify 路由层对 `req.body.env` 配 redaction
- session GC 时一并丢弃
- 单次 session 内 `env` 不可变 — 一次会话一份身份

### B. portal/sep 用 PAT 接 GitHub(MVP),不引入 GitHub App

sep portal/api 增加:

```
UserGithubCredential
  userId
  encryptedToken   AES-GCM,密钥来自 sep 的 GH_ENC_KEY(env 里 32 字节随机)
  tokenLast4       UI 显示用
  tokenKind        'fine_grained' | 'classic' (前缀启发式)
  githubLogin
  githubEmail
  scopes           classic PAT 才有(逗号分隔);fine-grained 留空,权限模型走 repo permissions
  expiresAt        fine-grained 必有;classic 可能 null
  createdAt
  validatedAt
```

入口路径:

1. sep 设置页提供 **「连接 GitHub」** 卡片,要求用户粘贴 PAT
2. UI 文案推 fine-grained PAT(per-repo 颗粒度 + 强制过期);代码上同时接 classic
3. POST 时 sep portal/api 调 `GET https://api.github.com/user` 验证 + 拉 `login` / `id`;再调 `GET /user/emails` 拿主邮箱
   - `/user/emails` 对 **fine-grained PAT 通常 403**(默认无 email 权限) — fallback 到 `<userId>+<login>@users.noreply.github.com` 作为 `GIT_AUTHOR_EMAIL`
4. 落库前 AES-GCM 加密;**plaintext 永不返前端**

session 启动流程:

```
sep portal/api: POST /conversations { projectId, message }
  ├─ project = store.getProject(projectId)
  ├─ cred = store.getGithubCred(project.ownerEmail)
  ├─ cred 缺失 → 412 precondition_failed:owner 需要去设置页关联
  ├─ cred.expiresAt < now → 412:owner 需要重连
  └─ POST /apps/:appId/sessions
       env: {
         GH_TOKEN: decrypt(cred.encryptedToken),
         GIT_AUTHOR_NAME: cred.githubLogin,
         GIT_AUTHOR_EMAIL: cred.githubEmail,
         GIT_COMMITTER_NAME: cred.githubLogin,
         GIT_COMMITTER_EMAIL: cred.githubEmail,
       }
```

平台对这条路径 **完全不感知**「GitHub」三个字 — 它只看到 allowlist 里的 key。

### 红线(规则化)

1. GitHub token **不**进 `App.config`、不进任何平台 DB 表
2. 平台 `env` 注入 **只接** allowlist key;非白名单一律 400
3. `runtimeEnv` 不入 trace、不入 log、不入 DB,session GC 时丢弃
4. portal 端 token **加密落库**,plaintext 永不返前端、永不进日志
5. portal **不**调 GitHub API 帮用户 revoke token — 撤销链路只删本地行,UI 引导用户去 GitHub 自己撤
6. 同一项目内不同 sep 用户发起的会话,都用 **项目 owner** 的 GitHub 身份(commit message footer 加 `Sep-Initiated-By: <实际发起人>` 用作溯源,owner 在 sep trace 里能看到)

## Consequences

正面:
- 平台 surface 只多一个字段(`env`),且语义是「运行时上下文」,与「App 配置」边界不冲突 — 不污染 ADR-0010 红线
- 凭据放 portal/api,与 `APP_API_KEY` 一致 — 「身份归入口、配置归平台」 整体一致
- 平台对外部服务零感知 — 明天 sep 想接 Linear / Jira,加 allowlist key 即可,平台业务零改动
- PAT 路径用户 0 安装成本,单人 / 小团队 / 自部署友好
- fine-grained PAT 的 per-repo 颗粒度让 blast radius 可控

负面:
- PAT **没有自动轮换**:fine-grained 最长 1 年,过期需用户手动重连;sep 提供过期提醒已是最大努力
- PAT 一旦泄漏 = 该 token 全部权限暴露(fine-grained 限定到选定 repo 已极大缓解)
- **无 webhook 链路** — 未来若想做「GitHub PR 评论 → 触发 sep 会话」需要回头加 GitHub App,本 ADR 不解决
- **审计被部分模糊**:Bob 在 Alice 拥有的项目里发起会话,GitHub 那边看到的提交者是 Alice;靠 commit footer + sep trace 双向溯源,但 GitHub 单边视图仍是 Alice
- **owner 离场 / token 撤销 → 项目失活**:模型固有死区,需要「转移项目所有权」端点缓解(MVP 不做,留 v2)

## Alternatives Considered

### 1. GitHub App + 用户授权(拒绝,但留作 v2 升级路径)

GitHub App 同时签 installation token + user OAuth token,用户体验好(per-repo 安装颗粒度 + 短期 token 自动签发),且天然带 webhook。

拒绝原因:
- 集成成本中等:需注册 GitHub App、管 private key、维护 OAuth callback、token 刷新
- 我们当前规模(单人 / 小团队、自部署 demo)不需要 webhook
- PAT 已能覆盖核心需求(fine-grained 也有 per-repo)

未来若 sep 进入「需要 webhook」「PAT 轮换成本不可忍受」「需要无凭据自动签发」任一阶段,升级到 GitHub App。本 ADR 的数据模型与平台 `env` 注入机制都不需要改 — `UserGithubCredential` 表加 `installationId` 字段即可承接。

### 2. OAuth App(传统 OAuth)单跑(拒绝)

只能整账号授权,无法限定到 repo;GitHub 自身在文档中已把 OAuth App 推为 legacy 路径,新集成不该走。

### 3. installation token 单跑(拒绝)

actor 是 App 本身(`nv-bot[bot]`),提交署名是 bot,违背「项目持有身份 = 真实用户身份」的产品决定。

### 4. token 塞进 `App.config`(拒绝)

直接违反 ADR-0010 红线 1。即便规避红线,App 是「一份配置 N 用户共用」,把单用户 token 钉在 App 上要么共用一把(权限放大、审计崩),要么平台引入 user-scoped 子表(平台被领域逻辑污染)。

### 5. portal 侧维护 git checkout 缓存,自己做 git 操作(超出本 ADR)

「portal 自己 clone / push,不让 agent 碰 git」是另一种方向,但与本仓库的产品形态(agent 自主完成开发任务)不符 — agent 必须能在 session 内主动 `gh` / `git`,所以凭据必须传到子进程。
