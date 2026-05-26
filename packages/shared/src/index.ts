import { z } from 'zod';

// ───── Skill ─────────────────────────────────────────────

export const SkillVisibility = z.enum(['private', 'tenant', 'public']);
export type SkillVisibility = z.infer<typeof SkillVisibility>;

export const SkillManifestSchema = z.object({
  description: z.string(),
  inputSchema: z.record(z.unknown()),    // JSON Schema(运行时校验由 Zod 在 SDK 内做)
  outputSchema: z.record(z.unknown()),
  invocation: z.object({
    type: z.enum(['node-fn', 'http']),
    handler: z.string().optional(),       // node-fn 时的内置 handler 标识
    endpoint: z.string().url().optional(),// http 时
    method: z.string().optional(),
    timeout: z.string().optional(),       // '30s' 等
  }),
  prompts: z.object({
    invocation: z.string().optional(),
  }).optional(),
  config: z.record(z.unknown()).optional(),
  bindings: z.record(z.unknown()).optional(),  // v2 留口
});
export type SkillManifest = z.infer<typeof SkillManifestSchema>;

export const SkillCreateSchema = z.object({
  name: z.string().min(1).max(100).regex(/^[a-z0-9_-]+$/),
  version: z.string().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  manifest: SkillManifestSchema,
  visibility: SkillVisibility.default('tenant'),
});
export type SkillCreate = z.infer<typeof SkillCreateSchema>;

export const SkillUpdateSchema = SkillCreateSchema.partial().omit({ name: true, version: true });
export type SkillUpdate = z.infer<typeof SkillUpdateSchema>;

// ───── Agent ─────────────────────────────────────────────

/**
 * Claude Code 内置工具白名单。
 * MCP 工具(`mcp__server__tool`)**不**写在这里 — 走 mcpServers 字段,由平台 Skill 派生。
 */
export const ClaudeBuiltinTool = z.enum([
  // 文件
  'Read', 'Write', 'Edit', 'Glob', 'Grep',
  // 执行
  'Bash', 'BashOutput', 'KillBash',
  // 网络
  'WebFetch', 'WebSearch',
  // 编排 / 计划(主管常用)
  'Agent', 'TodoWrite',
  // 其他
  'NotebookEdit', 'Skill',
]);
export type ClaudeBuiltinTool = z.infer<typeof ClaudeBuiltinTool>;

export const DEFAULT_MEMBER_TOOLS: ClaudeBuiltinTool[] = ['Read', 'Write', 'Edit'];
export const DEFAULT_ORCHESTRATOR_TOOLS: ClaudeBuiltinTool[] = ['Agent', 'Read', 'Write', 'TodoWrite'];

export const AgentSkillBindingSchema = z.object({
  skillId: z.string(),
  versionSpec: z.string().min(1),         // '1.0.0' | '^1.4' | '2.x'
  config: z.record(z.unknown()).optional(),
});
export type AgentSkillBinding = z.infer<typeof AgentSkillBindingSchema>;

export const AgentCreateSchema = z.object({
  name: z.string().min(1).max(100).regex(/^[a-z0-9_-]+$/),
  description: z.string().optional(),
  model: z.string().min(1),
  systemPrompt: z.string().min(1),
  allowedTools: z.array(ClaudeBuiltinTool).default(DEFAULT_MEMBER_TOOLS),
  config: z.record(z.unknown()).optional(),
  skills: z.array(AgentSkillBindingSchema).default([]),
});
export type AgentCreate = z.infer<typeof AgentCreateSchema>;

export const AgentUpdateSchema = AgentCreateSchema.partial().omit({ name: true });
export type AgentUpdate = z.infer<typeof AgentUpdateSchema>;

// ───── App ─────────────────────────────────────────────

export const AppAgentMemberSchema = z.object({
  agentId: z.string(),
  alias: z.string().min(1).max(50).regex(/^[a-z0-9_-]+$/),
  isOrchestrator: z.boolean().default(false),
});
export type AppAgentMember = z.infer<typeof AppAgentMemberSchema>;

export const AppConfigSchema = z.object({
  maxTurns: z.number().int().positive().default(30),
  maxCostUsd: z.number().positive().default(5),
  timeoutSeconds: z.number().int().positive().default(1800),
  triggers: z.array(z.object({
    type: z.enum(['web-chat', 'webhook']),
    path: z.string().optional(),
  })).optional(),
}).partial();
export type AppConfig = z.infer<typeof AppConfigSchema>;

export const AppCreateSchema = z.object({
  name: z.string().min(1).max(100).regex(/^[a-z0-9_-]+$/),
  description: z.string().optional(),
  orchestrationKind: z.enum(['subagent', 'temporal']).default('subagent'),
  orchestrationRules: z.string().optional(),
  config: AppConfigSchema.optional(),
  agents: z.array(AppAgentMemberSchema).min(1)
    .refine(arr => arr.filter(a => a.isOrchestrator).length === 1,
            { message: '必须有且只有一个 isOrchestrator: true 的 Agent' })
    .refine(arr => new Set(arr.map(a => a.alias)).size === arr.length,
            { message: 'alias 必须唯一' }),
});
export type AppCreate = z.infer<typeof AppCreateSchema>;

export const AppUpdateSchema = AppCreateSchema.partial().omit({ name: true });
export type AppUpdate = z.infer<typeof AppUpdateSchema>;

// ───── App API Key(Outer API 鉴权,见 ADR-0010)─────

export const AppApiKeyCreateSchema = z.object({
  name: z.string().min(1).max(100),
});
export type AppApiKeyCreate = z.infer<typeof AppApiKeyCreateSchema>;

export const AppApiKeySchema = z.object({
  id: z.string(),
  appId: z.string(),
  name: z.string(),
  createdAt: z.number().nullable(),
  revokedAt: z.number().nullable(),
});
export type AppApiKey = z.infer<typeof AppApiKeySchema>;

// create 响应:明文 plaintext 只在签发时返回一次,之后永远不会再有
export const AppApiKeyCreatedSchema = AppApiKeySchema.extend({
  plaintext: z.string(),
});
export type AppApiKeyCreated = z.infer<typeof AppApiKeyCreatedSchema>;

// ───── Outer API:对 portal/api 暴露的最小 App 元数据 ─────

export const AppManifestSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});
export type AppManifest = z.infer<typeof AppManifestSchema>;

// ───── Auth ─────────────────────────────────────────────

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const RegisterBootstrapSchema = z.object({
  tenantName: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(8),
});
export type RegisterBootstrapInput = z.infer<typeof RegisterBootstrapSchema>;

// ───── Common ─────────────────────────────────────────────

export const ErrorResponseSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.record(z.unknown()).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export type Role = 'admin' | 'editor' | 'viewer';
export type UserPayload = { uid: string; tid: string; role: Role };
