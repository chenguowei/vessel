/** 简单 fetch 包装,默认 cookie + JSON。 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public errorCode: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error ?? 'unknown',
      data?.message ?? res.statusText,
      data?.details,
    );
  }
  return data as T;
}

export const api = {
  get:    <T>(path: string) => request<T>('GET', path),
  post:   <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put:    <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

// ── 业务域 helper ───────────────────────────────────

export interface Skill {
  id: string;
  name: string;
  version: string;
  category: string | null;
  description: string | null;
  visibility: 'private' | 'tenant' | 'public';
  manifest: any;
}

export interface Agent {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  model: string;
  systemPrompt: string;
  allowedTools: string[];
  config: unknown;
  skills: Array<{ skillId: string; name: string; version: string; versionSpec: string; config?: unknown }>;
}

export interface AppRow {
  id: string;
  name: string;
  description: string | null;
  orchestrationKind: 'subagent' | 'temporal';
  orchestrationRules: string | null;
  config: { maxTurns?: number; maxCostUsd?: number; timeoutSeconds?: number } | null;
  agents: Array<{ agentId: string; alias: string; isOrchestrator: boolean; agentName: string }>;
}

export interface SessionRow {
  id: string;
  appId: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'paused';
  startedAt: string | null;     // ISO 字符串(Drizzle timestamp 模式)
  endedAt: string | null;
  totalTokens: number | null;
  totalCostUsd: string | null;
}

export interface MessageRow {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  agentAlias: string | null;
  content: any;
  createdAt: string | null;
}

export const CLAUDE_BUILTIN_TOOLS = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep',
  'Bash', 'BashOutput', 'KillBash',
  'WebFetch', 'WebSearch',
  'Agent', 'TodoWrite',
  'NotebookEdit', 'Skill',
] as const;
