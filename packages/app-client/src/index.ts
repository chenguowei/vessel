/**
 * Outer API SDK — portal/api(server-side)和 apps/web(浏览器)都用同一份。
 *
 * 两种鉴权:
 *   - bearer:服务端拿 App API Key 调,Authorization: Bearer <key>
 *   - cookie:浏览器拿平台 JWT cookie 调(apps/web 平台 admin 复用同一份 SDK)
 *
 * SSE 解析:fetch + ReadableStream,Node 18+ / 现代浏览器都原生支持。
 */

export type AuthOption =
  | { type: 'bearer'; key: string }
  | { type: 'cookie' };

export type StreamEvent =
  | { type: 'text_delta'; text: string; agentAlias?: string }
  | { type: 'tool_use'; toolId: string; name: string; input: unknown; agentAlias?: string }
  | { type: 'tool_result'; toolId: string; output: unknown; isError: boolean }
  | { type: 'subagent_start'; alias: string; prompt: string }
  | { type: 'subagent_end'; alias: string; result: unknown }
  | { type: 'usage'; inputTokens: number; outputTokens: number; costUsd: number }
  | { type: 'done'; reason: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'user_message'; text: string };

export interface AppManifest {
  id: string;
  name: string;
  description: string | null;
}

export interface SessionInfo {
  id: string;
  appId: string;
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | string;
  startedAt: number | null;
  endedAt: number | null;
  totalTokens: number;
  totalCostUsd: string;
}

export interface MessageRow {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'tool' | 'system' | string;
  agentAlias: string | null;
  content: unknown;
  createdAt: string | null;
}

export class AppClientError extends Error {
  constructor(
    public status: number,
    public errorCode: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'AppClientError';
  }
}

export interface AppClientOptions {
  /** 平台底座地址,如 http://localhost:3000 或 /api(浏览器经 vite proxy 反代时) */
  baseUrl: string;
  auth: AuthOption;
  /** 自定义 fetch(测试用) */
  fetch?: typeof fetch;
}

export class AppClient {
  private fetchFn: typeof fetch;

  constructor(private opts: AppClientOptions) {
    this.fetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
  }

  // ───────── 基础请求 ─────────

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.opts.auth.type === 'bearer') {
      h['Authorization'] = `Bearer ${this.opts.auth.key}`;
    }
    return h;
  }

  private get credentials(): RequestCredentials {
    return this.opts.auth.type === 'cookie' ? 'include' : 'omit';
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.opts.baseUrl}${path}`;
    const headers = this.buildHeaders(init.headers as Record<string, string> | undefined);
    if (init.body && !('Content-Type' in headers)) headers['Content-Type'] = 'application/json';

    const res = await this.fetchFn(url, { ...init, headers, credentials: this.credentials });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data = text ? safeParseJson(text) : undefined;
    if (!res.ok) {
      throw new AppClientError(
        res.status,
        (data && (data as any).error) ?? 'unknown',
        (data && (data as any).message) ?? res.statusText,
        (data && (data as any).details),
      );
    }
    return data as T;
  }

  // ───────── Outer API 端点 ─────────

  manifest(appId: string): Promise<AppManifest> {
    return this.req<AppManifest>(`/apps/${appId}/manifest`);
  }

  /**
   * 启动一次会话。
   *
   * env 是 portal 注入的运行时上下文(GitHub PAT、git author 信息……),
   * 平台对 key 强制 allowlist;非白名单一律 400。详见 ADR-0011。
   */
  startSession(
    appId: string,
    opts?: { message?: string; env?: Record<string, string> },
  ): Promise<{ sessionId: string }> {
    return this.req(`/apps/${appId}/sessions`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    });
  }

  getSession(appId: string, sid: string): Promise<SessionInfo> {
    return this.req(`/apps/${appId}/sessions/${sid}`);
  }

  getMessages(appId: string, sid: string): Promise<MessageRow[]> {
    return this.req(`/apps/${appId}/sessions/${sid}/messages`);
  }

  sendMessage(appId: string, sid: string, text: string): Promise<{ accepted: true }> {
    return this.req(`/apps/${appId}/sessions/${sid}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  }

  /**
   * SSE 流。返回 AsyncIterable,for await 即可。
   * 用 AbortSignal 提前结束。
   */
  async *stream(appId: string, sid: string, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    const url = `${this.opts.baseUrl}/apps/${appId}/sessions/${sid}/stream`;
    const headers = this.buildHeaders({ Accept: 'text/event-stream' });
    const res = await this.fetchFn(url, {
      method: 'GET',
      headers,
      credentials: this.credentials,
      signal,
    });
    yield* parseSseStream(res);
  }
}

/**
 * 独立工具:把任意 Response(SSE 流)解析为 StreamEvent 异步迭代。
 * apps/web 调 Inner API 的 SSE 也用同一份逻辑(避免两套 EventSource 实现)。
 */
export async function* parseSseStream(response: Response): AsyncIterable<StreamEvent> {
  if (!response.ok || !response.body) {
    throw new AppClientError(response.status, 'sse_failed', `SSE open failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const ev = parseSseBlock(block);
        if (ev) yield ev;
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
}

function safeParseJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return undefined; }
}

function parseSseBlock(block: string): StreamEvent | null {
  // 心跳行(以 ":" 开头),忽略
  if (block.startsWith(':')) return null;
  const lines = block.split('\n');
  let data = '';
  for (const line of lines) {
    if (line.startsWith('data:')) {
      data += (data ? '\n' : '') + line.slice(5).trim();
    }
  }
  if (!data) return null;
  try { return JSON.parse(data) as StreamEvent; } catch { return null; }
}
