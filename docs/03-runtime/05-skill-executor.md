# 03-runtime / 05 — Skill Executor 与内置 MCP Server

## 角色

平台 Node 主进程内的一个**模块**(不拆服务),职责:
1. 维护 `platform_callable` Skill 的内置注册表(进程内函数)
2. 暴露 HTTP MCP server 给 Claude Code 子进程调用(`platform_callable` 路径)
3. 按 subagent alias 路由,保证 Skill 私有化
4. 解析环境变量(含 `secret://` 引用)注入 `ExecutionContext.env`

⚠️ **本模块只处理 `platform_callable` Skill**。`bundle` 形态的 Skill 由 Claude Code 自己读 `.agents/skills/<name>/SKILL.md` 自己跑里面的脚本,不经过 Skill Executor。

详见 [02-core-concepts/01-skill.md](../../02-core-concepts/01-skill.md) 的 "两种 invocationKind" 段落。

---

## Skill 注册表(只注册 builtin 源)

```typescript
// apps/api/src/modules/skill-executor/registry.ts
import { defineSkill, type SkillDefinition } from '@newvessel/skill-sdk';

const registry = new Map<string, SkillDefinition>();

/** name 用作 registry key,与 skills.sourcePath(builtin 源)对应。 */
export function register(skill: SkillDefinition) {
  if (registry.has(skill.id)) throw new Error(`skill already registered: ${skill.id}`);
  registry.set(skill.id, skill);
}

export function get(id: string): SkillDefinition | undefined {
  return registry.get(id);
}

// 启动时注册内置 Skills(都是 platform_callable 形态)
import { webSearch }   from './builtin/web-search';
import { fetchUrl }    from './builtin/fetch-url';
import { notionWriter } from './builtin/notion-writer';

export function bootstrap() {
  register(webSearch);
  register(fetchUrl);
  register(notionWriter);
}
```

> 注意:`bundle` 形态(如 `pdf-processing`)**不在这里注册**。它们的内容在 `$SKILLS_ROOT` 文件系统,由 Composer 拷贝到 session 工作目录,Claude Code 子进程自己读自己跑。

---

## HTTP MCP Server 路由

```typescript
// apps/api/src/modules/skill-executor/mcp-server.ts
import type { FastifyInstance } from 'fastify';
import { verifySessionToken } from '../auth/session-token';
import { agentPlatformCallableSkillsBySession } from '../session/repo';
import { resolveSkillEnv } from '../skill/env-resolver';
import * as registry from './registry';

export function registerMcpRoutes(app: FastifyInstance) {
  app.post('/mcp/:agentAlias', async (req, reply) => {
    // 1. 鉴权(session token)
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const session = await verifySessionToken(token).catch(() => null);
    if (!session) return reply.code(401).send({ error: 'unauthorized' });

    const sid = session.sid;
    const { agentAlias } = req.params as { agentAlias: string };

    // 2. 加载该 alias 在该 session 中的 platform_callable skills
    //    (bundle 形态的 Skill 不在这里出现 — 那由 Claude Code 直接读 SKILL.md)
    const skills = await agentPlatformCallableSkillsBySession(sid, agentAlias);
    if (!skills) return reply.code(404).send({ error: 'agent_not_found_in_session' });

    const rpc = req.body as JsonRpcRequest;

    switch (rpc.method) {
      case 'initialize':
        return reply.send({
          jsonrpc: '2.0', id: rpc.id,
          result: {
            protocolVersion: '2024-11-05',
            serverInfo: { name: `platform-skills-${agentAlias}`, version: '1.0' },
            capabilities: { tools: {} }
          }
        });

      case 'tools/list':
        return reply.send({
          jsonrpc: '2.0', id: rpc.id,
          result: {
            tools: skills.map(s => ({
              name: s.name,
              description: s.description,
              inputSchema: registry.get(s.sourcePath)?.input?._def
                ?? { type: 'object' },                           // Zod → JSON Schema(简化)
            }))
          }
        });

      case 'tools/call': {
        const { name, arguments: args } = rpc.params as { name: string; arguments: unknown };

        const skill = skills.find(s => s.name === name);
        if (!skill) {
          return reply.send({
            jsonrpc: '2.0', id: rpc.id,
            error: { code: -32601, message: 'tool not allowed for this agent' }
          });
        }

        const def = registry.get(skill.sourcePath);
        if (!def) {
          return reply.send({
            jsonrpc: '2.0', id: rpc.id,
            error: { code: -32603, message: 'skill implementation not registered' }
          });
        }

        // 解析环境变量(SKILL.md metadata.env defaults + binding env + secret://)
        const env = await resolveSkillEnv(skill, /* agentId from binding */ skill.binding?.agentId);

        const startedAt = Date.now();
        try {
          const result = await def.invoke({
            input: args,
            ctx: {
              tenantId: session.tid,
              sessionId: sid,
              agentAlias,
              skillId: skill.id,
              binding: skill.binding,
              env,                                                  // ← 解析后的最终环境变量
              secrets: req.server.secrets,
              logger: req.log,
              signal: req.raw.signal,
            }
          });

          await traceService.recordToolCall({
            sessionId: sid, agentAlias,
            skillId: skill.id, toolName: name,
            input: args, output: result, status: 'ok',
            durationMs: Date.now() - startedAt,
          });

          return reply.send({
            jsonrpc: '2.0', id: rpc.id,
            result: { content: [{ type: 'text', text: JSON.stringify(result) }] }
          });
        } catch (err: any) {
          await traceService.recordToolCall({
            sessionId: sid, agentAlias,
            skillId: skill.id, toolName: name,
            input: args, output: { error: err.message }, status: 'error',
            durationMs: Date.now() - startedAt,
          });
          return reply.send({
            jsonrpc: '2.0', id: rpc.id,
            error: { code: -32603, message: err.message }
          });
        }
      }

      default:
        return reply.send({
          jsonrpc: '2.0', id: rpc.id,
          error: { code: -32601, message: 'method not found' }
        });
    }
  });
}
```

---

## 内置 Skill 示例:web-search

```typescript
// apps/api/src/modules/skill-executor/builtin/web-search.ts
import { defineSkill } from '@newvessel/skill-sdk';
import { z } from 'zod';

export const webSearch = defineSkill({
  id: 'web-search',
  version: '1.0.0',
  description: 'Search the web and return ranked results',

  input: z.object({
    query: z.string().min(1).max(500),
    top_k: z.number().int().positive().max(20).default(5),
  }),

  output: z.object({
    results: z.array(z.object({
      title: z.string(),
      url: z.string().url(),
      snippet: z.string(),
    })),
  }),

  prompts: {
    invocation: 'Use when user asks about current events, facts requiring web verification, or recent information.',
  },

  async invoke({ input, ctx }) {
    // 直接从 ctx.env 读(已解析了 secret://)
    const apiKey = ctx.env.SEARCH_API_KEY;
    const region = ctx.env.SEARCH_REGION ?? 'us-en';
    if (!apiKey) throw new Error('SEARCH_API_KEY not configured');

    const url = `https://api.search.com/v1/search?q=${encodeURIComponent(input.query)}&n=${input.top_k}&r=${region}`;
    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: ctx.signal,
    });
    if (!r.ok) throw new Error(`search api ${r.status}`);
    const data = await r.json();
    return {
      results: data.items.map((i: any) => ({
        title: i.title, url: i.url, snippet: i.snippet,
      })),
    };
  },
});
```

> 注意:`platform_callable` Skill 的 `id` 字段直接对应 `skills.sourcePath`(`source: 'builtin'` 时)。Composer 物化为 `skills` 表行时:
> - `name = 'web-search'`(同 SKILL.md 标准)
> - `source = 'builtin'`,`sourcePath = 'web-search'`,`invocationKind = 'platform_callable'`
> - `metadata.env` 描述 SEARCH_API_KEY / SEARCH_REGION,与 SKILL.md 标准一致

---

## SkillSDK 接口

```typescript
// packages/skill-sdk/src/define.ts
import type { z } from 'zod';

export interface ExecutionContext {
  tenantId: string;
  sessionId: string;
  agentAlias: string;
  skillId: string;
  binding?: Record<string, unknown>;
  env: Readonly<Record<string, string>>;     // ← 新增:已解析的最终 env(含 secrets 解密值)
  secrets: SecretsResolver;
  logger: Logger;
  signal: AbortSignal;
}

export interface SecretsResolver {
  /** 直接按 name 取 secret 值(明文)。Skill 函数一般用 ctx.env,不直接调这个。 */
  get(name: string): Promise<string | undefined>;
}

export interface SkillDefinition<I = unknown, O = unknown> {
  id: string;
  version: string;
  description: string;
  input: z.ZodSchema<I>;
  output: z.ZodSchema<O>;
  prompts?: { invocation?: string };
  invoke: (params: { input: I; ctx: ExecutionContext }) => Promise<O>;
}

export function defineSkill<I, O>(def: SkillDefinition<I, O>): SkillDefinition<I, O> {
  return def;
}
```

---

## 环境变量解析

```typescript
// apps/api/src/modules/skill/env-resolver.ts
import { db } from '../../db/client.js';
import { decryptSecret } from '../auth/secrets-crypto.js';
import { secrets } from '../../db/schema.js';
import { and, eq, or, isNull } from 'drizzle-orm';

export async function resolveSkillEnv(
  skill: SkillRowWithBinding,
  agentId: string,
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const envSpec = (skill.metadata?.env ?? {}) as Record<string, EnvVarSpec>;
  const bindingEnv = (skill.binding?.env ?? {}) as Record<string, string>;

  // 1. Skill 默认值
  for (const [k, def] of Object.entries(envSpec)) {
    if (def.default !== undefined) result[k] = def.default;
  }

  // 2. Binding 覆盖(字面值或 secret://)
  for (const [k, v] of Object.entries(bindingEnv)) {
    if (typeof v === 'string' && v.startsWith('secret://')) {
      const secretName = v.slice('secret://'.length);
      result[k] = await resolveSecret(skill.tenantId, agentId, skill.id, secretName);
    } else {
      result[k] = String(v);
    }
  }

  // 3. 校验必填 + 拒绝明文 secret
  for (const [k, def] of Object.entries(envSpec)) {
    if (def.required && result[k] === undefined) {
      throw new Error(`Skill ${skill.name}: 必填环境变量 ${k} 未配置`);
    }
    if (def.secret && bindingEnv[k] && !bindingEnv[k].startsWith('secret://')) {
      throw new Error(`Skill ${skill.name}: ${k} 标记为 secret,必须用 secret:// 引用,不能明文`);
    }
  }

  return result;
}

async function resolveSecret(tenantId: string, agentId: string, skillId: string, name: string): Promise<string> {
  // 优先匹配 (tenantId, name, scope='agent_skill', agentId, skillId)
  const specific = await db.query.secrets.findFirst({
    where: and(
      eq(secrets.tenantId, tenantId),
      eq(secrets.name, name),
      eq(secrets.scope, 'agent_skill'),
      eq(secrets.agentId, agentId),
      eq(secrets.skillId, skillId),
    ),
  });
  if (specific) return decryptSecret(specific.ciphertext);

  // fallback 到租户级
  const tenant = await db.query.secrets.findFirst({
    where: and(
      eq(secrets.tenantId, tenantId),
      eq(secrets.name, name),
      eq(secrets.scope, 'tenant'),
    ),
  });
  if (tenant) return decryptSecret(tenant.ciphertext);

  throw new Error(`Secret not found: ${name}`);
}
```

> 同样的 resolver 也被 Composer 调用(物化 bundle Skill 的 env 写入 `.claude/settings.json`)。

---

## 加载 session 内 alias 的 platform_callable skills

```typescript
// apps/api/src/modules/session/repo.ts
import { db } from '../../db/client';
import { eq, and } from 'drizzle-orm';
import { sessions, appAgents, agentSkills, skills } from '../../db/schema';

export async function agentPlatformCallableSkillsBySession(sid: string, alias: string) {
  const session = await db.query.sessions.findFirst({ where: eq(sessions.id, sid) });
  if (!session) return null;

  const link = await db.query.appAgents.findFirst({
    where: and(eq(appAgents.appId, session.appId), eq(appAgents.alias, alias)),
  });
  if (!link) return null;

  // 只取 invocationKind = 'platform_callable' 的;bundle 形态由 Claude Code 自处理
  const rows = await db.select()
    .from(agentSkills)
    .innerJoin(skills, eq(agentSkills.skillId, skills.id))
    .where(and(
      eq(agentSkills.agentId, link.agentId),
      eq(skills.invocationKind, 'platform_callable'),
    ));

  return rows.map(r => ({
    id: r.skills.id,
    name: r.skills.name,
    description: r.skills.description,
    sourcePath: r.skills.sourcePath,
    metadata: r.skills.metadata,
    tenantId: r.skills.tenantId,
    binding: { ...r.agent_skills.config, agentId: link.agentId },
  }));
}
```

---

## 缓存

每个 session 内 alias → skills 集合在 session 生命周期内不变,用进程内 LRU:

```typescript
import { LRUCache } from 'lru-cache';

const cache = new LRUCache<string, any[]>({ max: 1000, ttl: 5 * 60 * 1000 });

// agentPlatformCallableSkillsBySession 包裹一层缓存,key = `${sid}::${alias}`
// session 结束时 SessionManager.stop 清除该 session 的所有 cache key
```

---

## 与 hooks 接收点的关系

| 路由 | 谁调 | 作用 |
|---|---|---|
| `/mcp/:agentAlias` | Claude Code 子进程(MCP client) | `platform_callable` Skill 工具调用 |
| `/internal/hooks/*` | Claude Code 子进程(hooks command 触发) | 治理(白名单、计费、trace) |

两者**鉴权方式相同**(session token),但路由分开,语义清楚。

---

## Hook handler 注册表(为 v2 各扩展功能预留)

`/internal/hooks/*` 路由后端实现一个**声明式 dispatcher**,而不是把所有逻辑直接写在 route handler 里。这样新增能力(cost cap / aidefence / memory pipeline)时只增 registry,不改路由。

```typescript
// apps/api/src/modules/trace/hook-registry.ts
type HookEvent = 'PreToolUse' | 'PostToolUse' | 'SessionStart' | 'Stop' | /* ... */;

interface HookContext {
  sessionId: string;
  tenantId: string;
  agentAlias: string;
  payload: unknown;          // 原始 hook payload
  logger: Logger;
}

interface HookResponse {
  decision?: 'allow' | 'block';
  reason?: string;
  // PreToolUse 才看 decision;其他事件 handler 仅副作用
}

type HookHandler = (ctx: HookContext) => Promise<HookResponse | void>;

const handlerRegistry: Record<HookEvent, HookHandler[]> = {
  PreToolUse:   [traceHandler /*, costCapHandler v2, aiDefenceHandler v2 */],
  PostToolUse:  [traceHandler],
  SessionStart: [traceHandler /*, memoryBridgeImport v2.10.1, memoryRetrieve v2.10.2 */],
  Stop:         [traceHandler /*, memoryBridgeSync v2.10.1, learningPipeline v2.10.3 */],
};

export async function dispatch(event: HookEvent, ctx: HookContext): Promise<HookResponse> {
  for (const handler of handlerRegistry[event] ?? []) {
    const r = await handler(ctx);
    // PreToolUse: 任一 handler 返回 block 即拦截
    if (event === 'PreToolUse' && r?.decision === 'block') return r;
  }
  return { decision: 'allow' };
}
```

**MVP 范围**:
- 只接 `traceHandler`(必选)
- 其他位置先空着或 noop,不要现在就实现 cost cap / memory pipeline

**v2 扩展位**:

| Hook 事件 | v1 handler | v2 候选 handler |
|---|---|---|
| `PreToolUse` | trace + 白名单 | cost cap 实时熔断、aidefence(prompt injection 扫描) |
| `PostToolUse` | trace | usage delta 实时统计 |
| `SessionStart` | trace | **v2.10.1 memoryBridgeImport**、**v2.10.2 memoryRetrieve**(注入主管 CLAUDE.md) |
| `Stop` | trace + finishReason 写入 | **v2.10.1 memoryBridgeSync**、**v2.10.3 learningPipeline**(JUDGE → DISTILL → CONSOLIDATE) |

详见 [06-roadmap/02-v2-evolution.md](../06-roadmap/02-v2-evolution.md) "v2.10 Memory & Learning"。

---

## 不属于 Skill Executor 的事

- ❌ `bundle` Skill 的执行(由 Claude Code 子进程自己跑 `.agents/skills/<name>/scripts/*`,平台只负责物化目录)
- ❌ `bundle` Skill 的环境变量注入(那是 Composer 的事:写入 `.claude/settings.json` 的 `env` 字段)
- ❌ Skill 内容的 CRUD(平台只索引,内容在 `$SKILLS_ROOT` / git)
- ❌ 解析 SKILL.md frontmatter(那是 Skill 注册时的事,在 `apps/api/src/modules/skill/service.ts`)

Skill Executor 在 MVP 中只是「**给 platform_callable Skill 提供 RPC 通道**」的薄层。
