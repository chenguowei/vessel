# 01-architecture / 03 — 数据库 Schema(Drizzle / SQLite)

## 设计原则

1. **SQLite 优先,Postgres 兼容**:JSON 用 `text({ mode: 'json' })`(SQLite)→ 切 PG 时改 `jsonb`,Drizzle 自动序列化两边一致
2. **时间戳用 unix epoch integer**:跨 SQLite / PG 都直接用,Drizzle 提供 `mode: 'timestamp'` 自动转 JS Date
3. **boolean 用 integer 0/1**:SQLite 没原生 bool,Drizzle 自动转
4. **所有外键标 `ON DELETE CASCADE` 或 `RESTRICT`**:级联删除关系明确
5. **JSON 字段必须有顶层 Zod schema**:跨进程的契约靠 Zod,不让 JSON 自由生长(详见每个 BC 章节)

---

## 表清单总览

实施按 W1 → W6 渐进引入,**不是一次性建完**。

| 表 | 引入周 | 用途 |
|---|---|---|
| `tenants` | W1 | 租户 |
| `users` | W1 | 用户 |
| `skills` | W1 | Skill 索引(内容在 `$SKILLS_ROOT` / git,DB 只存元数据) |
| `agents` | W1 | Agent 定义 |
| `agent_skills` | W1 | Agent ↔ Skill 多对多 |
| `apps` | W1 | App 编排定义 |
| `app_agents` | W1 | App ↔ Agent 多对多 |
| `tenant_quotas` | W1 | 租户配额 |
| `sessions` | W2b | 会话 |
| `messages` | W2b | 消息流 |
| `tool_calls` | W3 | 工具调用 trace |
| `usage_records` | W3 | LLM 用量明细(计费基础) |
| `secrets` | W3 | 租户级 secret 存储(被 `agent_skills.config.env: "secret://..."` 引用) |
| `app_triggers` | W4 | Webhook / cron 触发器 |
| `audit_logs` | W4 | 审计日志(空表 W1 建,W4 起开始写) |

每张表的字段约束、索引、外键策略详见下方分章节。

---

## Identity:tenants / users

```typescript
export const tenants = sqliteTable('tenants', {
  id:        text('id').primaryKey(),
  name:      text('name').notNull(),                              // 显示名,可含空格 / 中文
  slug:      text('slug').notNull(),                              // URL 友好,如 'acme-corp'
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  slugUq: uniqueIndex('tenants_slug_uq').on(t.slug),
}));

export const users = sqliteTable('users', {
  id:           text('id').primaryKey(),
  tenantId:     text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  email:        text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  displayName:  text('display_name'),                             // 不止 email
  role:         text('role', { enum: ['admin', 'editor', 'viewer', 'platform_admin'] }).notNull().default('editor'),
  isDisabled:   integer('is_disabled', { mode: 'boolean' }).notNull().default(false),
  lastLoginAt:  integer('last_login_at', { mode: 'timestamp' }),
  createdAt:    integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  emailUq: uniqueIndex('users_email_uq').on(t.email),
  tenantIdx: index('users_tenant_idx').on(t.tenantId),
}));
```

**字段说明**:
- `tenants.slug` — URL 友好标识,前端路由用(`/t/acme-corp/...`,v2 启用)
- `users.role.platform_admin` — 跨租户运维角色;固定挂在系统租户(`tenants.slug='platform'`)
- `users.isDisabled` — 不删账号但禁用;`requireAuth` 要校验
- `users.lastLoginAt` — 登录时更新,审计与不活跃账号识别

---

## Skills

> 平台**只索引**,不存储内容。Skill 内容在文件系统(`SKILLS_ROOT`)或 git 仓库,DB 行只是引用 + frontmatter 缓存。详见 [02-core-concepts/01-skill.md](../02-core-concepts/01-skill.md)。

```typescript
export const skills = sqliteTable('skills', {
  id:          text('id').primaryKey(),
  tenantId:    text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  authorId:    text('author_id').references(() => users.id),

  // ── 标识(从 SKILL.md frontmatter 解析后冗余存,便于查询) ──
  name:        text('name').notNull(),                                   // frontmatter.name(标准:小写字母数字单连字符)
  version:     text('version').notNull(),                                // frontmatter.metadata.version,fallback 到 sourceRevision 前 7 位
  description: text('description').notNull(),                            // frontmatter.description
  license:     text('license'),                                          // frontmatter.license
  compatibility: text('compatibility'),                                  // frontmatter.compatibility
  metadata:    text('metadata', { mode: 'json' }),                       // frontmatter.metadata 全量(含 env 等)
  allowedTools: text('allowed_tools'),                                   // frontmatter['allowed-tools'](空格分隔字符串)

  // ── 平台扩展 ──
  category:    text('category'),
  visibility:  text('visibility', { enum: ['private', 'tenant', 'public'] }).notNull().default('tenant'),
  invocationKind: text('invocation_kind', { enum: ['bundle', 'platform_callable'] }).notNull().default('bundle'),
  archived:    integer('archived', { mode: 'boolean' }).notNull().default(false),

  // ── 内容寻址(关键)──
  source:         text('source', { enum: ['local', 'git', 'builtin'] }).notNull(),
  sourcePath:     text('source_path').notNull(),                         // 含义因 source 而异(见下表)
  sourceRevision: text('source_revision').notNull(),                     // git: commit sha;local: 目录内容 sha;builtin: 版本号

  // ── frontmatter 缓存(避免每次启动 session 重读 SKILL.md)──
  cachedSha256:   text('cached_sha256').notNull(),                       // 与 sourceRevision 通常一致;refresh 时更新
  cachedAt:       integer('cached_at', { mode: 'timestamp' }).notNull(),

  createdAt:   integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  nameVerUq:   uniqueIndex('skills_tenant_name_ver_uq').on(t.tenantId, t.name, t.version),
  catIdx:      index('skills_category_idx').on(t.category),
  archivedIdx: index('skills_archived_idx').on(t.archived),
  sourceIdx:   index('skills_source_idx').on(t.source, t.sourcePath),
}));
```

### `source` 与 `sourcePath` 语义

| source | sourcePath 例 | 物理位置 |
|---|---|---|
| `local` | `pdf-processing` | `$SKILLS_ROOT/pdf-processing/` |
| `git` | `anthropics/skills@v1.0.0:pdf-processing` | `$SKILLS_ROOT/.git-cache/anthropics__skills__<sha>/pdf-processing/` |
| `builtin` | `web-search` | 平台进程内注册名(无文件,只走 `platform_callable`) |

### 关键设计要点

1. **不存内容,只索引**:不存 manifest JSON、不存文件树。改一行 SKILL.md 不需要 redeploy 平台,改完调 `/skills/:id/refresh` 更新 cache 即可
2. **`sourceRevision` 必填**:`local` 也要算目录 sha 存进去。这是后期"内容是否变化"的唯一判据
3. **`agent_skills.versionSpec` 升级语义**:`latest` / `=<sha>` / `metadata-version: "1.0"` 三种锁定方式;详见 02-core-concepts
4. **`metadata.env`(JSON 字段)是平台扩展但不破坏标准**:其他客户端会忽略它,我们解析它做环境变量管理
5. **路径遍历防护**:`sourcePath` 严格校验,resolve 后必须落在 `$SKILLS_ROOT` 下

### 配置

`apps/api/src/config.ts` 增加:

```typescript
SKILLS_ROOT: z.string().default('./data/skills'),    // dev:相对仓库根;prod:绝对路径如 /var/newvessel/skills
```

---

## Agents

> Agent 是 Claude Code subagent 的平台抽象。`agents` 表的字段直接对应 Claude Code 官方支持的 [subagent frontmatter 字段](https://code.claude.com/docs/zh-CN/sub-agents#supported-frontmatter-fields)。Composer 物化时把这些字段透传到 `.claude/agents/<alias>.md` 的 YAML frontmatter。

```typescript
export const agents = sqliteTable('agents', {
  id:           text('id').primaryKey(),
  tenantId:     text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name:         text('name').notNull(),
  description:  text('description'),
  model:        text('model').notNull(),                          // claude-opus-4-7 / sonnet / haiku / inherit / 完整 model ID
  systemPrompt: text('system_prompt').notNull(),

  // ── Claude Code frontmatter 透传字段(都是可选,与官方 spec 1:1 对应)──

  /** 工具白名单。MCP 工具不在这里,走 mcpServers / skills 字段(平台 Composer 派生) */
  allowedTools:    text('allowed_tools', { mode: 'json' }).$type<string[]>().notNull().default(sql`'["Read","Write","Edit"]'`),

  /** 工具黑名单(从 allowedTools 或继承列表中删除)*/
  disallowedTools: text('disallowed_tools', { mode: 'json' }).$type<string[]>(),

  /** 权限模式:default | acceptEdits | auto | dontAsk | bypassPermissions | plan */
  permissionMode:  text('permission_mode', {
    enum: ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions', 'plan']
  }),

  /** subagent 单独的最大轮次(在主管 maxTurns 内细粒度限制)*/
  maxTurns:        integer('max_turns'),

  /** 持久内存范围:user(全项目共享)| project(随仓库)| local(随仓库但不入版本控制)*/
  memory:          text('memory', { enum: ['user', 'project', 'local'] }),

  /** 努力级别(覆盖 session 默认):low | medium | high | xhigh | max */
  effort:          text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),

  /** 是否始终后台运行 */
  background:      integer('background', { mode: 'boolean' }).notNull().default(false),

  /** UI 显示颜色 */
  color:           text('color', { enum: ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'] }),

  // ── 平台扩展 ──

  /** 模型参数 + 平台扩展配置(temperature / maxTokens / topP / promptVariables 等) */
  config:       text('config', { mode: 'json' }),

  createdAt:    integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt:    integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantNameUq: uniqueIndex('agents_tenant_name_uq').on(t.tenantId, t.name),
}));

export const agentSkills = sqliteTable('agent_skills', {
  agentId:     text('agent_id').notNull().references(() => agents.id, { onDelete: 'cascade' }),
  skillId:     text('skill_id').notNull().references(() => skills.id, { onDelete: 'restrict' }),
  versionSpec: text('version_spec').notNull(),                    // 'latest' | '=<sha>' | 'metadata-version: "1.0"'
  config:      text('config', { mode: 'json' }),                  // AgentSkillBindingConfig(env 等)
  createdAt:   integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  pk: primaryKey({ columns: [t.agentId, t.skillId] }),
}));
```

### Frontmatter 字段对应表

| `agents` 列 | Claude Code frontmatter | 必填 | 备注 |
|---|---|---|---|
| `name` | `name` | ✅ | Composer 用 `app_agents.alias` 覆盖,而非 `agents.name`(主管的 alias 在不同 App 可不同) |
| `description` | `description` | ✅ | |
| `model` | `model` | ❌ | 默认 `inherit` |
| `systemPrompt` | (markdown body) | ✅ | |
| `allowedTools` | `tools` | ❌ | YAML 渲染为 comma-separated:`tools: Read, Write, Edit` |
| `disallowedTools` | `disallowedTools` | ❌ | 同上 comma-separated |
| `permissionMode` | `permissionMode` | ❌ | |
| `maxTurns` | `maxTurns` | ❌ | |
| `memory` | `memory` | ❌ | 启用后 Claude Code 自动注入读写说明,系统 prompt 含 `MEMORY.md` 前 200 行 |
| `effort` | `effort` | ❌ | 可用值取决于 model |
| `background` | `background` | ❌ | |
| `color` | `color` | ❌ | UI 增强 |
| (派生)`mcpServers` | `mcpServers` | ❌ | 由 Composer 根据 `agent_skills` 中 `invocationKind=platform_callable` 派生 |
| (派生)`skills` | `skills` | ❌ | 由 Composer 根据 `agent_skills` 中 `invocationKind=bundle` 派生 |
| (派生)`hooks` | `hooks` | ❌ | 由 Composer 根据 App 全局策略派生(主管级别) |

### `config` JSON 字段(平台扩展,不进 frontmatter)

```typescript
export const AgentConfigSchema = z.object({
  // 模型参数(透传给 Claude Code SDK options,而非 frontmatter)
  temperature: z.number().min(0).max(2).optional(),
  maxTokens:   z.number().int().positive().optional(),
  topP:        z.number().min(0).max(1).optional(),

  // 渲染 systemPrompt 时的 {{var}} 替换
  promptVariables: z.record(z.string()).optional(),
}).strict();
```

> 注意:`background / effort / memory` 现在是**独立列**(从 `config` 中移出),因为它们是 Claude Code frontmatter 一等公民。`temperature / maxTokens / topP` 保留在 `config` 里,因为它们是 SDK 参数而非 frontmatter。

### 关键约束

1. **`tools` 与 `disallowedTools` 同时设置时**:Claude Code 先应用 `disallowedTools`,然后 `tools` 在剩余池里筛选。同时列在两者中的工具被删除。
2. **`memory` 启用的副作用**:Claude Code 自动启用 `Read / Write / Edit` 工具,无论 `allowedTools` 是否包含。Composer 渲染时若 `memory != null` 且 `allowedTools` 不含这三个,警告但不阻止。
3. **`bypassPermissions` 与 `acceptEdits` 父级优先**:如果父会话已是这两种模式之一,子 Agent 的 `permissionMode` 被忽略。文档体现即可,无需平台校验。
4. **Plugin subagents 限制**(v2):若未来引入 plugin 分发,`hooks / mcpServers / permissionMode` 字段会被 Claude Code 忽略。

详见 [02-core-concepts/02-agent.md](../02-core-concepts/02-agent.md)。

### `agent_skills.config` 的结构

```typescript
export const AgentSkillBindingConfigSchema = z.object({
  // 环境变量覆盖 — 字面值或 secret:// 引用
  env: z.record(
    z.string().regex(/^[A-Z_][A-Z0-9_]*$/),                    // 标准 ENV_VAR 命名
    z.string(),                                                // 字面值或 'secret://<name>'
  ).optional(),
}).strict();
```

环境变量来源(从低到高叠加):
1. SKILL.md `metadata.env.<KEY>.default`(Skill 默认值)
2. `agent_skills.config.env.<KEY>: "<literal>"`(绑定时覆盖)
3. `agent_skills.config.env.<KEY>: "secret://<name>"` → 解密 `secrets` 表

详见 [02-core-concepts/01-skill.md](../02-core-concepts/01-skill.md) "环境变量" 段落。

---

## Apps

```typescript
export const apps = sqliteTable('apps', {
  id:                 text('id').primaryKey(),
  tenantId:           text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name:               text('name').notNull(),
  description:        text('description'),
  orchestrationKind:  text('orchestration_kind', { enum: ['subagent', 'temporal'] }).notNull().default('subagent'),
  orchestrationRules: text('orchestration_rules'),                // 主管的工作流准则文本
  config:             text('config', { mode: 'json' }),           // AppConfig(见下方 Zod schema)
  createdAt:          integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt:          integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantNameUq: uniqueIndex('apps_tenant_name_uq').on(t.tenantId, t.name),
}));

export const appAgents = sqliteTable('app_agents', {
  appId:           text('app_id').notNull().references(() => apps.id, { onDelete: 'cascade' }),
  agentId:         text('agent_id').notNull().references(() => agents.id, { onDelete: 'restrict' }),
  alias:           text('alias').notNull(),                       // researcher / architect / ...
  isOrchestrator:  integer('is_orchestrator', { mode: 'boolean' }).notNull().default(false),
}, (t) => ({
  pk: primaryKey({ columns: [t.appId, t.alias] }),
  agentIdx: index('app_agents_agent_idx').on(t.agentId),
}));
```

### `apps.config` 的结构(Zod schema 锁定)

```typescript
export const AppConfigSchema = z.object({
  maxTurns:       z.number().int().positive().default(30),
  maxCostUsd:     z.number().positive().default(5),
  timeoutSeconds: z.number().int().positive().default(1800),

  // 透传到 ClaudeCodeRuntime,影响主 session 启动参数
  permissionMode: z.enum(['default', 'acceptEdits', 'bypassPermissions', 'plan']).default('default'),

  // 触发器 — 只是声明,真正反查路由走 app_triggers 表
  // 这里只用于 UI 列表展示
  triggers: z.array(z.object({
    type: z.enum(['web-chat', 'webhook', 'cron']),
    label: z.string().optional(),
  })).optional(),
}).partial();
```

---

## Sessions

```typescript
export const sessions = sqliteTable('sessions', {
  id:           text('id').primaryKey(),
  tenantId:     text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  appId:        text('app_id').notNull().references(() => apps.id, { onDelete: 'restrict' }),
  userId:       text('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),

  status:       text('status', { enum: ['pending', 'running', 'paused', 'completed', 'failed'] }).notNull(),
  finishReason: text('finish_reason', { enum: ['natural', 'user', 'limit', 'error', 'timeout'] }),  // 终态原因;running 时 null

  triggerKind:  text('trigger_kind', { enum: ['web_chat', 'webhook', 'cron', 'api'] }).notNull().default('web_chat'),
  triggerId:    text('trigger_id').references(() => appTriggers.id, { onDelete: 'set null' }),       // webhook/cron 时引用
  initialPrompt: text('initial_prompt'),                          // 首条用户消息(列表页展示与归档用)

  workingDir:   text('working_dir').notNull(),
  pid:          integer('pid'),
  startedAt:    integer('started_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  endedAt:      integer('ended_at', { mode: 'timestamp' }),
  totalTokens:  integer('total_tokens').default(0),
  totalCostUsd: text('total_cost_usd').default('0'),              // text 存定长精度,避免浮点
}, (t) => ({
  appIdx:        index('sessions_app_idx').on(t.appId),
  statusIdx:     index('sessions_status_idx').on(t.status),
  tenantUserIdx: index('sessions_tenant_user_idx').on(t.tenantId, t.userId, t.startedAt),
}));
```

**`status` 与 `finishReason` 的对应**:

| status | finishReason | 含义 |
|---|---|---|
| `running` / `pending` | null | 进行中 |
| `completed` | `natural` | 主管自然结束 |
| `completed` | `user` | 用户主动停止 |
| `failed` | `limit` | 触发 maxTurns / maxCostUsd |
| `failed` | `timeout` | 触发 timeoutSeconds |
| `failed` | `error` | Runtime 异常 / 进程崩溃 |

---

## Trace:messages / tool_calls

```typescript
export const messages = sqliteTable('messages', {
  id:               text('id').primaryKey(),
  sessionId:        text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  parentMessageId:  text('parent_message_id'),                    // 主管派 subagent 时,subagent 的消息父指向主管的"派活"那条;弱 FK,不加 reference
  role:             text('role', { enum: ['user', 'assistant', 'tool', 'system'] }).notNull(),
  agentAlias:       text('agent_alias'),                          // 哪个 subagent 产出;主管为 null
  turnSeq:          integer('turn_seq').notNull(),                // 同 session 内单调递增,稳定排序
  content:          text('content', { mode: 'json' }).notNull(), // 原始消息(含 tool_use / tool_result blocks)
  createdAt:        integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  sessionIdx: index('messages_session_idx').on(t.sessionId, t.turnSeq),
  parentIdx:  index('messages_parent_idx').on(t.parentMessageId),
}));

export const toolCalls = sqliteTable('tool_calls', {
  id:                  text('id').primaryKey(),
  sessionId:           text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  toolUseMessageId:    text('tool_use_message_id').references(() => messages.id, { onDelete: 'cascade' }),    // 哪条 assistant 消息的 tool_use
  toolResultMessageId: text('tool_result_message_id').references(() => messages.id, { onDelete: 'set null' }),// 结果回到的 user/tool 消息
  agentAlias:          text('agent_alias').notNull(),
  skillId:             text('skill_id').references(() => skills.id, { onDelete: 'set null' }),                 // 可空:Read/Write/Bash 等内置工具无 skillId
  toolName:            text('tool_name').notNull(),                                                            // 'Read' / 'mcp__platform-skills-researcher__web_search'
  input:               text('input', { mode: 'json' }),
  output:              text('output', { mode: 'json' }),
  status:              text('status', { enum: ['ok', 'error', 'denied'] }).notNull(),
  deniedBy:            text('denied_by', { enum: ['permission', 'quota', 'budget'] }),    // status=denied 时填
  deniedReason:        text('denied_reason'),
  durationMs:          integer('duration_ms'),
  costUsd:             text('cost_usd'),
  createdAt:           integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  sessionIdx: index('tool_calls_session_idx').on(t.sessionId, t.createdAt),
  skillIdx:   index('tool_calls_skill_idx').on(t.skillId),
  statusIdx:  index('tool_calls_status_idx').on(t.status),
}));
```

**关键设计**:
- `messages.parentMessageId` + `agentAlias` + `turnSeq` 三者足以重建主管/subagent 的消息树。前端 Chat 页折叠 subagent 消息块就用这套
- `tool_calls.toolUseMessageId / toolResultMessageId` 串起完整 trace 链:assistant 消息发起调用 → 平台执行 → 结果回到下一条消息
- `tool_calls.deniedBy + deniedReason` 区分被 PreToolUse hook 拒的原因(白名单 / 配额 / 预算),便于排查

---

## Usage Records(W3 引入)

LLM 用量明细。`sessions.totalTokens / totalCostUsd` 是从这张表聚合得到的快照。

```typescript
export const usageRecords = sqliteTable('usage_records', {
  id:               text('id').primaryKey(),
  sessionId:        text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  messageId:        text('message_id').references(() => messages.id, { onDelete: 'set null' }),
  agentAlias:       text('agent_alias'),
  model:            text('model').notNull(),                     // 实际请求的 model(可能因 fallback 不同于 agent.model)
  inputTokens:      integer('input_tokens').notNull(),
  outputTokens:     integer('output_tokens').notNull(),
  cacheReadTokens:  integer('cache_read_tokens').default(0),
  cacheWriteTokens: integer('cache_write_tokens').default(0),
  costUsd:          text('cost_usd').notNull(),
  createdAt:        integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  sessionIdx: index('usage_records_session_idx').on(t.sessionId, t.createdAt),
  modelIdx:   index('usage_records_model_idx').on(t.model, t.createdAt),
}));
```

W6 月度对账查询:

```sql
SELECT model, SUM(CAST(cost_usd AS REAL)) AS cost
FROM usage_records ur
JOIN sessions s ON s.id = ur.session_id
WHERE s.tenant_id = ?
  AND ur.created_at >= unixepoch('now', 'start of month')
GROUP BY model;
```

---

## Secrets(W3 引入)

租户级密钥存储。`agent_skills.config.env.<KEY>` 用 `secret://<name>` 引用;Composer 物化 / Skill Executor 调用时按 scope 解密注入。

```typescript
export const secrets = sqliteTable('secrets', {
  id:         text('id').primaryKey(),
  tenantId:   text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name:       text('name').notNull(),                              // 'search-api-key'
  scope:      text('scope', { enum: ['tenant', 'agent_skill'] }).notNull().default('tenant'),
  agentId:    text('agent_id').references(() => agents.id, { onDelete: 'cascade' }),    // scope='agent_skill' 时填
  skillId:    text('skill_id').references(() => skills.id, { onDelete: 'cascade' }),
  ciphertext: text('ciphertext').notNull(),                        // AES-GCM 加密;key 由 SECRETS_KMS_KEY 派生
  createdAt:  integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt:  integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantNameScopeUq: uniqueIndex('secrets_tenant_name_scope_uq').on(t.tenantId, t.name, t.scope, t.agentId, t.skillId),
}));
```

**设计要点**:
- `scope='tenant'`:整个租户共享(如 `acme-search-key`)
- `scope='agent_skill'`:某个 Agent 在某个 Skill 上的独立密钥(可针对不同 Agent 配不同 Notion token)
- 加密密钥独立环境变量 `SECRETS_KMS_KEY`(不复用 `JWT_SECRET`),v2 切 KMS 时只换加解密实现
- API 不能直接返回 `ciphertext`;只支持 set / list (无 value) / delete

### secret 解析顺序

`agent_skills.config.env.SEARCH_API_KEY = "secret://search-api-key"` 的解析:

1. 先查 `(tenantId, name='search-api-key', scope='agent_skill', agentId, skillId)` — 最具体
2. fallback 查 `(tenantId, name='search-api-key', scope='tenant')` — 租户共享
3. 都没找到 → 启动 session 失败,fail loud(避免静默用空字符串)

---

## App Triggers(W4 引入)

Webhook / cron 触发器需要按路径或调度反查 App,放 `apps.config` JSON 里查不到。

```typescript
export const appTriggers = sqliteTable('app_triggers', {
  id:        text('id').primaryKey(),
  appId:     text('app_id').notNull().references(() => apps.id, { onDelete: 'cascade' }),
  kind:      text('kind', { enum: ['webhook', 'cron'] }).notNull(),
  path:      text('path'),                                        // kind='webhook':'/triggers/<token>',全局唯一
  cronExpr:  text('cron_expr'),                                   // kind='cron':'0 9 * * MON'
  hmacSecret: text('hmac_secret'),                                // webhook HMAC 验签用,kind='webhook' 必填
  isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  appIdx:  index('app_triggers_app_idx').on(t.appId),
  pathUq:  uniqueIndex('app_triggers_path_uq').on(t.path),       // path 全局唯一,nginx + Fastify 反查
}));
```

---

## Audit Logs(W1 建空表,W4 起开始写)

合规与排查必需。所有"会改变状态的请求"都要写一行。

```typescript
export const auditLogs = sqliteTable('audit_logs', {
  id:          text('id').primaryKey(),
  tenantId:    text('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),    // 跨租户事件可为 null
  actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action:      text('action').notNull(),                          // 'agent.create' / 'session.start' / 'auth.login' / ...
  targetType:  text('target_type'),                               // 'agent' / 'app' / 'session' / ...
  targetId:    text('target_id'),
  metadata:    text('metadata', { mode: 'json' }),                // 自由结构(如 diff、来源、reason)
  ip:          text('ip'),
  userAgent:   text('user_agent'),
  createdAt:   integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantIdx: index('audit_logs_tenant_idx').on(t.tenantId, t.createdAt),
  actorIdx:  index('audit_logs_actor_idx').on(t.actorUserId, t.createdAt),
  actionIdx: index('audit_logs_action_idx').on(t.action),
}));
```

W4 起在 Service 层埋点(创建 / 更新 / 删除 / 启停 session / 登录 / 失败的鉴权)。

---

## Tenant Quotas

```typescript
export const tenantQuotas = sqliteTable('tenant_quotas', {
  tenantId:              text('tenant_id').primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  maxAgents:             integer('max_agents').notNull().default(50),
  maxApps:               integer('max_apps').notNull().default(20),
  maxAgentsPerApp:       integer('max_agents_per_app').notNull().default(20),
  maxSkillsPerAgent:     integer('max_skills_per_agent').notNull().default(30),
  maxConcurrentSessions: integer('max_concurrent_sessions').notNull().default(10),
  maxSessionTurns:       integer('max_session_turns').notNull().default(100),
  monthlyBudgetUsd:      text('monthly_budget_usd').notNull().default('100'),
  monthlyTokenLimit:     integer('monthly_token_limit'),
});
```

---

## Agent 工具组成(关键设计)

物化到 `.claude/agents/<alias>.md` frontmatter 时,subagent 的能力面**来自两个并列字段**:

| frontmatter | 来源 | 说明 |
|---|---|---|
| `tools:` | `agents.allowedTools` 列(JSON 数组) | Claude Code **内置工具**:`Read / Write / Edit / Bash / Glob / Grep / WebFetch / Agent / TodoWrite ...` |
| `mcpServers:` | 由 `app_agents.alias` 派生 + `agent_skills` 展开 | 平台 Skill 通过 `platform-skills-<alias>` 这一 MCP server 暴露;subagent 自动获得该 server 全部 tools |

**为什么这么拆**:
- 内置工具是 Claude Code 一等公民,只能写在 `tools:` 白名单;MCP 工具**不能**直接列在 `tools:` 字段
- Skill 由平台动态暴露,server 名固定 = `platform-skills-<alias>`,**不需要落库**(派生数据)
- 一个 Agent 的能力 = "内置白名单"+"私有 Skill 集合",前者存 `agents.allowedTools`,后者存 `agent_skills`

**约定的默认值**(`packages/shared` 导出常量):
- `DEFAULT_MEMBER_TOOLS = ['Read', 'Write', 'Edit']` — 工作 Agent 默认
- `DEFAULT_ORCHESTRATOR_TOOLS = ['Agent', 'Read', 'Write', 'TodoWrite']` — 主管 Agent 默认

校验:`packages/shared` 的 `ClaudeBuiltinTool` Zod enum 限定可选工具名,非法值在 API 入口 400 拒绝。

详细 Composer 物化逻辑见 [03-runtime/04-composer.md](../03-runtime/04-composer.md)。

---

## Drizzle Client 注册

`db/client.ts` 必须把 schema 注入,这样 `db.query.<table>.findFirst` 才能用。这是 Drizzle 必备但容易遗漏的一步:

```typescript
// apps/api/src/db/client.ts
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { config } from '../config';

const sqlite = new Database(config.DB_URL);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

export const db = drizzle(sqlite, { schema });
```

---

## NPM Scripts

`apps/api/package.json` 必须包含以下 scripts:

```json
{
  "scripts": {
    "dev":         "tsx watch src/index.ts",
    "build":       "tsc -p tsconfig.json",
    "start":       "node dist/index.js",
    "db:generate": "drizzle-kit generate",
    "db:migrate":  "drizzle-kit migrate",
    "db:studio":   "drizzle-kit studio",
    "seed":        "tsx scripts/seed.ts",
    "bootstrap":   "tsx scripts/bootstrap.ts"
  }
}
```

---

## 索引策略

- **唯一索引**:`(tenantId, name)`、`tenants.slug`、`users.email`、`app_triggers.path` 等防重复
- **查询索引**:按 `tenantId`、`sessionId + turnSeq`、`status` 等高频条件
- **审计索引**:`audit_logs` 按 `tenantId + createdAt` 与 `actorUserId + createdAt` 双索引
- 分页排序统一用 `createdAt DESC`

---

## 迁移管理

```bash
# 修改 schema.ts 后
pnpm --filter api db:generate     # 生成迁移 SQL 到 drizzle/migrations
pnpm --filter api db:migrate      # 应用到本地 SQLite
```

`drizzle.config.ts`:

```typescript
import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { resolve } from 'node:path';

const dbUrl = process.env.DB_URL ?? './data/newvessel.db';
const absUrl = dbUrl.startsWith('/') ? dbUrl : resolve(process.cwd(), '../..', dbUrl);

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle/migrations',
  dialect: 'sqlite',
  dbCredentials: { url: absUrl },
  verbose: true,
  strict: true,
});
```

---

## 切换到 Postgres 的改动清单(v2)

1. `dialect: 'sqlite'` → `'postgresql'`
2. `text({ mode: 'json' })` → `jsonb('...')`
3. `sql\`(unixepoch())\`` → `sql\`now()\``(或保持 epoch integer)
4. driver:`better-sqlite3` → `postgres-js` / `pg`
5. 重新生成迁移 SQL

业务代码与 Repository 逻辑**几乎不变**。

---

## 未来演进(P2,v2 引入)

| 表 / 字段 | 触发场景 |
|---|---|
| `agent_external_mcp_servers` | 用户自接 Notion / GitHub / 公司内部 MCP(开放第三方时) |
| `evaluations / eval_runs / eval_cases` | 评估系统(质量回归门禁) |
| `model_routes`(LLM Gateway) | 引入第二个 Runtime 或多模型供应商时 |
| `agent_versions / app_versions` | 配置版本化 / 一键回滚 |
| `organizations / workspaces` | 多层组织(企业版) |
| `skill_signatures` | Skill 签名 + 供应链安全(开放第三方上传) |
| `webhook_deliveries` | Webhook 投递记录(失败重试) |

**MVP 阶段不建表、不留位**;v2 真有需求时按需加。
