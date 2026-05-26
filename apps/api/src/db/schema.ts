import { sqliteTable, text, integer, primaryKey, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// ───────────────────────────── Identity ─────────────────────────────

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'editor', 'viewer'] }).notNull().default('editor'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  emailUq: uniqueIndex('users_email_uq').on(t.email),
  tenantIdx: index('users_tenant_idx').on(t.tenantId),
}));

// ───────────────────────────── Skills ─────────────────────────────

export const skills = sqliteTable('skills', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  version: text('version').notNull(),
  category: text('category'),
  description: text('description'),
  manifest: text('manifest', { mode: 'json' }).notNull(),
  visibility: text('visibility', { enum: ['private', 'tenant', 'public'] }).notNull().default('tenant'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  nameVerUq: uniqueIndex('skills_tenant_name_ver_uq').on(t.tenantId, t.name, t.version),
  catIdx: index('skills_category_idx').on(t.category),
}));

// ───────────────────────────── Agents ─────────────────────────────

export const agents = sqliteTable('agents', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  model: text('model').notNull(),
  systemPrompt: text('system_prompt').notNull(),
  // Claude Code 内置工具白名单(渲染为 subagent frontmatter `tools:` 或主管 settings `permissions.allow`)
  // 不包含 MCP 工具 — MCP 工具走 agent_skills,渲染时派生为 mcpServers 引用
  allowedTools: text('allowed_tools', { mode: 'json' }).$type<string[]>().notNull().default(sql`'["Read","Write","Edit"]'`),
  config: text('config', { mode: 'json' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantNameUq: uniqueIndex('agents_tenant_name_uq').on(t.tenantId, t.name),
}));

export const agentSkills = sqliteTable('agent_skills', {
  agentId: text('agent_id').notNull().references(() => agents.id, { onDelete: 'cascade' }),
  skillId: text('skill_id').notNull().references(() => skills.id, { onDelete: 'restrict' }),
  versionSpec: text('version_spec').notNull(),
  config: text('config', { mode: 'json' }),
}, (t) => ({
  pk: primaryKey({ columns: [t.agentId, t.skillId] }),
}));

// ───────────────────────────── Apps ─────────────────────────────

export const apps = sqliteTable('apps', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  orchestrationKind: text('orchestration_kind', { enum: ['subagent', 'temporal'] }).notNull().default('subagent'),
  orchestrationRules: text('orchestration_rules'),
  config: text('config', { mode: 'json' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  tenantNameUq: uniqueIndex('apps_tenant_name_uq').on(t.tenantId, t.name),
}));

export const appAgents = sqliteTable('app_agents', {
  appId: text('app_id').notNull().references(() => apps.id, { onDelete: 'cascade' }),
  agentId: text('agent_id').notNull().references(() => agents.id, { onDelete: 'restrict' }),
  alias: text('alias').notNull(),
  isOrchestrator: integer('is_orchestrator', { mode: 'boolean' }).notNull().default(false),
}, (t) => ({
  pk: primaryKey({ columns: [t.appId, t.alias] }),
  agentIdx: index('app_agents_agent_idx').on(t.agentId),
}));

// App-scoped API Key:portal/api 用 Bearer 调 Outer API,绑死某个 App。
// 见 ADR-0010 / docs/02-core-concepts/05-portal.md
export const appApiKeys = sqliteTable('app_api_keys', {
  id: text('id').primaryKey(),
  appId: text('app_id').notNull().references(() => apps.id, { onDelete: 'cascade' }),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  hashedKey: text('hashed_key').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  revokedAt: integer('revoked_at', { mode: 'timestamp' }),
}, (t) => ({
  hashUq: uniqueIndex('app_api_keys_hash_uq').on(t.hashedKey),
  appIdx: index('app_api_keys_app_idx').on(t.appId),
}));

// ───────────────────────────── Sessions ─────────────────────────────

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  appId: text('app_id').notNull().references(() => apps.id, { onDelete: 'restrict' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  status: text('status', { enum: ['pending', 'running', 'paused', 'completed', 'failed'] }).notNull(),
  workingDir: text('working_dir').notNull(),
  pid: integer('pid'),
  startedAt: integer('started_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  endedAt: integer('ended_at', { mode: 'timestamp' }),
  totalTokens: integer('total_tokens').default(0),
  totalCostUsd: text('total_cost_usd').default('0'),
}, (t) => ({
  appIdx: index('sessions_app_idx').on(t.appId),
  statusIdx: index('sessions_status_idx').on(t.status),
}));

// ───────────────────────────── Trace ─────────────────────────────

export const messages = sqliteTable('messages', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  role: text('role', { enum: ['user', 'assistant', 'tool', 'system'] }).notNull(),
  agentAlias: text('agent_alias'),
  content: text('content', { mode: 'json' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  sessionIdx: index('messages_session_idx').on(t.sessionId, t.createdAt),
}));

export const toolCalls = sqliteTable('tool_calls', {
  id: text('id').primaryKey(),
  sessionId: text('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  agentAlias: text('agent_alias').notNull(),
  skillId: text('skill_id'),
  toolName: text('tool_name').notNull(),
  input: text('input', { mode: 'json' }),
  output: text('output', { mode: 'json' }),
  status: text('status', { enum: ['ok', 'error', 'denied'] }).notNull(),
  durationMs: integer('duration_ms'),
  costUsd: text('cost_usd'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
}, (t) => ({
  sessionIdx: index('tool_calls_session_idx').on(t.sessionId, t.createdAt),
  skillIdx: index('tool_calls_skill_idx').on(t.skillId),
}));

// ───────────────────────────── Tenant Quotas ─────────────────────────────

export const tenantQuotas = sqliteTable('tenant_quotas', {
  tenantId: text('tenant_id').primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  maxAgents: integer('max_agents').notNull().default(50),
  maxApps: integer('max_apps').notNull().default(20),
  maxConcurrentSessions: integer('max_concurrent_sessions').notNull().default(10),
  monthlyBudgetUsd: text('monthly_budget_usd').notNull().default('100'),
  monthlyTokenLimit: integer('monthly_token_limit'),
});

// ───── Schema bundle for drizzle relations / queries ─────

export const schema = {
  tenants, users,
  skills,
  agents, agentSkills,
  apps, appAgents, appApiKeys,
  sessions,
  messages, toolCalls,
  tenantQuotas,
};
