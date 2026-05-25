# 04-operations / 01 — 认证与授权(JWT)

## 设计原则

- MVP 极简:**HS256 共享密钥 + Cookie / Authorization Bearer**
- 不上 OIDC、不上 SSO、不上 refresh token 轮转
- 但接口抽象一层,v2 可平替为 OIDC verifier

---

## 两类 token

| 类型 | 谁拿 | 谁验 | 用途 |
|---|---|---|---|
| **User JWT** | 用户浏览器 / API 客户端 | API 路由 `preHandler` | 调平台 API |
| **Session Token** | Composer 注入到 `.claude/settings.json` 和 `.claude/mcp.json` | `/internal/hooks/*` 和 `/mcp/*` 路由 | Hooks 回调 + MCP 调用 |

**为何分开**:Claude Code 子进程拿不到也不应该拿到用户 JWT;给它一个**短期、scoped 的 session-only token**,泄漏风险小,且 audit log 区分清晰。

---

## User JWT

### 签发

```typescript
// apps/api/src/modules/auth/jwt.ts
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../../config';

const secret = new TextEncoder().encode(config.JWT_SECRET);

export async function signUserToken(payload: {
  uid: string;
  tid: string;
  role: 'admin' | 'editor' | 'viewer';
}) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .setSubject(payload.uid)
    .setAudience('newvessel-api')
    .sign(secret);
}

export async function verifyUserToken(token: string) {
  const { payload } = await jwtVerify(token, secret, { audience: 'newvessel-api' });
  return payload as { uid: string; tid: string; role: string };
}
```

### 路由

```typescript
// apps/api/src/modules/auth/routes.ts
import bcrypt from 'bcryptjs';
import { z } from 'zod';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (req, reply) => {
    const body = LoginSchema.parse(req.body);
    const user = await db.query.users.findFirst({ where: eq(users.email, body.email) });
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    const token = await signUserToken({ uid: user.id, tid: user.tenantId, role: user.role });

    reply.setCookie('token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60,
      path: '/',
    });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  });

  app.post('/auth/logout', async (_req, reply) => {
    reply.clearCookie('token', { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: requireAuth }, async (req) => {
    return { user: (req as any).user };
  });
}
```

### 首次部署 / Bootstrap

新机器、空数据库时,第一个租户和管理员怎么来?

### 方案:CLI 命令(MVP 主推)

```bash
# 部署后第一次跑
pnpm --filter api bootstrap \
  --tenant-name "Acme Corp" \
  --admin-email "admin@acme.com" \
  --admin-password "<strong>"
```

`apps/api/scripts/bootstrap.ts` 实现:
- 校验 `users` 表必须为空(防误操作覆盖)
- 创建 tenant + 一个 `admin` 角色 user
- 写入 `tenant_quotas` 默认值
- 不依赖任何路由,直接用 db client

```typescript
// apps/api/scripts/bootstrap.ts(伪代码)
import { db } from '../src/db/client';
import bcrypt from 'bcryptjs';
import { nanoid } from 'nanoid';

async function bootstrap(opts: { tenantName: string; adminEmail: string; adminPassword: string }) {
  const existing = await db.query.users.findFirst();
  if (existing) {
    console.error('refuse: users table not empty. Use admin UI to add tenants.');
    process.exit(1);
  }
  const tenantId = nanoid();
  const userId = nanoid();
  const hash = await bcrypt.hash(opts.adminPassword, 12);
  await db.transaction(async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, name: opts.tenantName });
    await tx.insert(users).values({
      id: userId, tenantId, email: opts.adminEmail,
      passwordHash: hash, role: 'admin',
    });
    await tx.insert(tenantQuotas).values({ tenantId });
  });
  console.log(`bootstrap done. tenant=${tenantId} admin=${opts.adminEmail}`);
}
```

### 备用方案:`/auth/register` 路由

仅当 `users` 表为空时可用:

```typescript
fastify.post('/auth/register', async (req, reply) => {
  const existing = await db.query.users.findFirst();
  if (existing) return reply.code(403).send({ error: 'bootstrap_done' });
  // ... 创建 tenant + admin user,与 bootstrap CLI 同逻辑
});
```

CLI 与路由实现共用同一个底层函数。生产环境推荐 CLI(更安全 — 不开放 HTTP 端口期间也能跑)。

---

## 后续添加用户

MVP **不实现 self-register**(没有"忘记密码"等流程)。新用户由 `admin` 角色调:

```http
POST /admin/users
{ "email": "alice@acme.com", "password": "tmp_pwd_2024", "role": "editor" }
```

或通过 CLI:`pnpm --filter api add-user --email ... --role editor --tenant <tid>`。

---

## 中间件

```typescript
// apps/api/src/modules/auth/plugin.ts
import { verifyUserToken } from './jwt';

export const requireAuth = async (req: any, reply: any) => {
  const fromHeader = req.headers.authorization?.replace(/^Bearer /, '');
  const fromCookie = req.cookies?.token;
  const token = fromHeader || fromCookie;

  if (!token) return reply.code(401).send({ error: 'unauthorized' });

  try {
    req.user = await verifyUserToken(token);
  } catch {
    return reply.code(401).send({ error: 'invalid_token' });
  }
};

// 全局插件:除白名单外都要 auth
export const authPlugin = async (app: FastifyInstance) => {
  app.addHook('preHandler', async (req, reply) => {
    if (req.url.startsWith('/auth/'))     return;   // 登录登出
    if (req.url.startsWith('/internal/')) return;   // session token
    if (req.url.startsWith('/mcp/'))      return;   // session token
    if (req.url === '/health')            return;
    return requireAuth(req, reply);
  });
};
```

---

## Session Token

```typescript
// apps/api/src/modules/auth/session-token.ts
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../../config';

const secret = new TextEncoder().encode(config.JWT_SECRET);

export async function signSessionToken(sessionId: string, tenantId: string) {
  return await new SignJWT({ sid: sessionId, tid: tenantId, purpose: 'session' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('24h')
    .setAudience('newvessel-session')
    .sign(secret);
}

export async function verifySessionToken(token: string) {
  const { payload } = await jwtVerify(token, secret, { audience: 'newvessel-session' });
  if ((payload as any).purpose !== 'session') throw new Error('invalid purpose');
  return payload as { sid: string; tid: string };
}
```

`/mcp/*` 和 `/internal/hooks/*` 路由用 `verifySessionToken`,**不走全局 requireAuth**。

---

## RBAC(简版)

MVP 只 3 个角色:`admin / editor / viewer`。

```typescript
export function requireRole(...roles: ('admin' | 'editor' | 'viewer')[]) {
  return async (req: any, reply: any) => {
    if (!roles.includes(req.user.role)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
  };
}

// 用法
fastify.post('/skills', { preHandler: [requireAuth, requireRole('admin', 'editor')] }, ...);
fastify.delete('/apps/:id', { preHandler: [requireAuth, requireRole('admin')] }, ...);
```

---

## 多租户隔离

每个查询都要带 `req.user.tid`:

```typescript
// 不要写
const list = await db.select().from(skills);

// 要写
const list = await db.select().from(skills).where(eq(skills.tenantId, req.user.tid));
```

封装一个 `repoFor(tenantId)` 强制开发者带租户:

```typescript
export function repoFor(tenantId: string) {
  return {
    skills: {
      list: () => db.select().from(skills).where(eq(skills.tenantId, tenantId)),
      get:  (id: string) => db.query.skills.findFirst({
        where: and(eq(skills.id, id), eq(skills.tenantId, tenantId))
      }),
    },
    // ... agents / apps / sessions
  };
}
```

> 这是 v2 切到 Postgres + RLS 之前的等效方案。代码 review 时重点检查所有 DB 查询是否带租户过滤。

---

## 密钥管理

```env
# .env(生产用 secret manager,MVP 用环境变量)
JWT_SECRET=<32+ 字节随机>
ANTHROPIC_API_KEY=<...>
SEARCH_API_KEY=<...>
```

`config.ts` 用 Zod 校验:

```typescript
// apps/api/src/config.ts
import { z } from 'zod';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  JWT_SECRET: z.string().min(32),
  ANTHROPIC_API_KEY: z.string().min(1),
  DB_URL: z.string().default('./data/newvessel.db'),
  LOG_LEVEL: z.string().default('info'),
});

export const config = ConfigSchema.parse(process.env);
```

启动时 fail-fast,不会带着空密钥跑起来。

---

## v2 演进路径

| 改动 | 影响面 |
|---|---|
| HS256 → RS256 + JWKS | 换 `verify` 实现,业务无感 |
| OIDC | `requireAuth` 中间件替换为 OIDC verifier(同样注入 `req.user`) |
| Refresh Token | 加一对路由 + DB 表;现有 access token 流程不变 |
| Postgres RLS | 数据库强约束租户隔离;业务代码 WHERE 可保留作为 defense-in-depth |
