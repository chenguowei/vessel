/**
 * AgentRuntime 接口契约。
 * MVP 唯一实现是 ClaudeCodeRuntime;v2 加 Codex/Hermes 等。
 */

export interface AgentRuntime {
  startSession(req: StartSessionRequest): Promise<SessionHandle>;
  sendMessage(sid: string, msg: UserMessage): AsyncIterable<RuntimeEvent>;
  interrupt(sid: string): Promise<void>;
  close(sid: string): Promise<void>;
  capabilities(): Capabilities;
}

export interface StartSessionRequest {
  sessionId: string;
  workingDir: string;          // .mcp.json + .claude/ 已物化
  app: AppSpecLite;
  permissions: PermissionPolicy;
  hooks: HookPolicy;
  limits: ResourceLimits;
  tenant: TenantContext;
  /**
   * portal 注入的运行时上下文(GH_TOKEN / GIT_AUTHOR_* …),已通过 outer-api allowlist 校验。
   * **仅 in-memory** — 不入 DB、不进 trace、不写 log,session 关闭即消失。
   */
  runtimeEnv?: Record<string, string>;
}

export interface AppSpecLite {
  id: string;
  name: string;
  agents: Array<{
    agentId: string;
    alias: string;
    isOrchestrator: boolean;
    model: string;
  }>;
}

export interface PermissionPolicy {
  allow: string[];
  deny?: string[];
}

export interface HookPolicy {
  PreToolUse?: HookSpec[];
  PostToolUse?: HookSpec[];
  Stop?: HookSpec[];
  SessionStart?: HookSpec[];
}

export interface HookSpec {
  matcher?: string;
  command: string;
}

export interface ResourceLimits {
  maxTurns: number;
  maxCostUsd: number;
  timeoutSeconds: number;
}

export interface TenantContext {
  id: string;
}

export interface SessionHandle {
  sessionId: string;
  pid?: number;
}

export interface UserMessage {
  text: string;
  meta?: Record<string, unknown>;
}

// ───── Stream events ─────────────────────────────────────

export type RuntimeEvent =
  | TextDelta
  | ToolUse
  | ToolResult
  | SubagentStart
  | SubagentEnd
  | Usage
  | Done
  | RuntimeErrorEvent;

export interface TextDelta {
  type: 'text_delta';
  agentAlias?: string;
  parentToolUseId?: string;
  text: string;
}

export interface ToolUse {
  type: 'tool_use';
  agentAlias?: string;
  parentToolUseId?: string;
  toolId: string;
  name: string;
  input: unknown;
}

export interface ToolResult {
  type: 'tool_result';
  toolId: string;
  parentToolUseId?: string;
  output: unknown;
  isError: boolean;
}

export interface SubagentStart {
  type: 'subagent_start';
  alias: string;
  parentTaskId?: string;
  prompt: string;
}

export interface SubagentEnd {
  type: 'subagent_end';
  alias: string;
  result: unknown;
}

export interface Usage {
  type: 'usage';
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd: number;
}

export interface Done {
  type: 'done';
  reason: 'stop' | 'error' | 'timeout' | 'limit';
}

export interface RuntimeErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

// ───── Capabilities ─────────────────────────────────────

export interface Capabilities {
  subagents: boolean;
  hooks: string[];
  fileSystem: boolean;
  bash: boolean;
  streamingTokens: boolean;
  maxContextTokens: number;
  models: string[];
}

// ───── Errors(throw 型,与 RuntimeErrorEvent 区分) ─────

export type RuntimeErrorCode =
  | 'session_not_found'
  | 'session_already_running'
  | 'spawn_failed'
  | 'protocol_error'
  | 'limit_exceeded'
  | 'timeout'
  | 'capability_unsupported';

export class RuntimeError extends Error {
  public override readonly name = 'RuntimeError';
  public readonly code: RuntimeErrorCode;
  public override readonly cause?: unknown;
  constructor(code: RuntimeErrorCode, message: string, cause?: unknown) {
    super(message);
    this.code = code;
    this.cause = cause;
  }
}

export { BaseCliRuntime } from './cli-base.js';
export type { MinimalLogger } from './cli-base.js';
