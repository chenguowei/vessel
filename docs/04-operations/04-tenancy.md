# 04-operations / 04 — 多租户

## MVP 隔离层级

| 层 | 措施 | MVP 实现 |
|---|---|---|
| 数据 | 每张表带 `tenantId` 列;所有查询 WHERE 过滤 | ✅ Repository 强制 |
| API | 用户 JWT 中带 `tid`;query / mutation 自动注入 | ✅ |
| 文件系统 | session 工作目录按 `runtime-fs/<tenantId>/<sid>/` | ✅ |
| 进程 | 不做 OS 用户隔离(MVP) | ❌ v2 才考虑 |
| 网络 | 不限制(可信用户) | ❌ v2 才考虑 |

---

## 数据隔离(强约束)

### Repository 模式

不允许业务代码直接 `db.select().from(skills)`,统一通过 `repoFor(tenantId)`:

```typescript
// apps/api/src/db/tenant-repo.ts
import { eq, and } from 'drizzle-orm';
import { db } from './client';
import * as t from './schema';

export function repoFor(tenantId: string) {
  return {
    skills: {
      list: () => db.select().from(t.skills).where(eq(t.skills.tenantId, tenantId)),
      get:  (id: string) => db.query.skills.findFirst({
        where: and(eq(t.skills.id, id), eq(t.skills.tenantId, tenantId))
      }),
      create: (data: NewSkill) => db.insert(t.skills).values({ ...data, tenantId }),
      // ...
    },
    agents: { ... },
    apps:   { ... },
    sessions: { ... },
  };
}
```

业务路由获取 repo:

```typescript
fastify.get('/skills', { preHandler: requireAuth }, async (req) => {
  const repo = repoFor((req as any).user.tid);
  return await repo.skills.list();
});
```

**Code review 检查**:任何 `db.select` / `db.insert` / `db.update` / `db.delete` 直接调用都视为 bug,必须走 repo。

### 跨租户操作的边界

平台管理员(`role: admin` 且属于平台管理租户)的运维操作走**单独的 admin API**(`/admin/*`),不混在租户 API 里:

```typescript
// apps/api/src/modules/admin/routes.ts
fastify.get('/admin/tenants', {
  preHandler: [requireAuth, requireRole('platform_admin')]
}, async (req) => {
  return await db.select().from(t.tenants);          // 不带 tenantId 过滤
});
```

`platform_admin` 角色与租户内 `admin` 角色不同,只给少数运维人员。

---

## 文件系统隔离

```
runtime-fs/
├── <tenant-a>/
│   ├── <sid-1>/
│   └── <sid-2>/
└── <tenant-b>/
    └── <sid-3>/
```

每个租户的 session 严格落在自己的子目录,Composer 物化时**强制带 `tenantId` 前缀**:

```typescript
const workingDir = path.resolve(`./runtime-fs/${tenantId}/${sessionId}`);
```

MVP 不做 OS 文件权限隔离(所有目录都是 newvessel 用户拥有),但路径前缀让数据归属一目了然,出问题清理也方便。

---

## 配额(简版)

```typescript
// apps/api/src/db/schema.ts(扩展)
export const tenantQuotas = sqliteTable('tenant_quotas', {
  tenantId:           text('tenant_id').primaryKey().references(() => tenants.id),
  maxAgents:          integer('max_agents').default(50),
  maxApps:            integer('max_apps').default(20),
  maxConcurrentSessions: integer('max_concurrent_sessions').default(10),
  monthlyBudgetUsd:   text('monthly_budget_usd').default('100'),
  monthlyTokenLimit:  integer('monthly_token_limit'),
});
```

启动 session 前查配额:

```typescript
async function checkQuota(tenantId: string) {
  const q = await repoFor(tenantId).tenantQuotas.get();
  const running = await db.select({ n: count() })
    .from(t.sessions)
    .where(and(eq(t.sessions.tenantId, tenantId), eq(t.sessions.status, 'running')));

  if (running[0].n >= q.maxConcurrentSessions) {
    throw new QuotaError('max_concurrent_sessions');
  }

  const monthCost = await currentMonthCost(tenantId);
  if (monthCost >= parseFloat(q.monthlyBudgetUsd)) {
    throw new QuotaError('monthly_budget');
  }
}
```

**MVP 实现的配额**:
- ✅ 并发 session 数
- ✅ 月度成本(防爆账)
- ⏸ Agent / App 数量上限(可选)

---

## 计费(简版)

不做完整计费系统,仅做**用量记录 + 月度对账**:

- 每次 LLM 调用 → `tool_calls.cost_usd`
- 每次 session 结束 → `sessions.total_cost_usd`
- 月度对账查询(SQL 聚合即可)

```sql
-- 某租户当月成本
SELECT SUM(CAST(total_cost_usd AS REAL)) AS month_cost
FROM sessions
WHERE tenant_id = ?
  AND started_at >= unixepoch('now', 'start of month');

-- 某租户当月 token 用量
SELECT SUM(total_tokens) FROM sessions
WHERE tenant_id = ?
  AND started_at >= unixepoch('now', 'start of month');
```

v2 加完整计费(订阅、套餐、超额、发票)。

---

## v2 演进

| 改动 | 实现 |
|---|---|
| Postgres + RLS | DB 强制隔离,业务代码 WHERE 作为 defense-in-depth |
| OS 用户隔离 | 每租户对应一个 Linux user,Claude 子进程以该 user 启动 |
| 网络隔离 | iptables / nftables 限制各租户 session 出站 |
| 配额引擎 | 抽出独立 quota service,所有写操作统一前置校验 |
| 完整计费 | 订阅、套餐、套餐外计费、发票生成 |
