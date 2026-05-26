/**
 * 简单 fetch 包装,所有请求都打 portal/api(本地走 vite proxy → :4000)。
 * 浏览器拿到的永远是 portal/api 的相对路径,**永远见不到** APP_API_KEY 或平台 URL。
 */
export class PortalApiError extends Error {
  constructor(public status: number, public errorCode: string, message: string) {
    super(message);
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? safeParse(text) : undefined;
  if (!res.ok) throw new PortalApiError(res.status, (data as any)?.error ?? 'unknown', (data as any)?.message ?? res.statusText);
  return data as T;
}

function safeParse(s: string): unknown {
  try { return JSON.parse(s); } catch { return undefined; }
}

export const portalApi = {
  me: () => req<{ email: string }>('GET', '/me'),
  login: (email: string, password: string) => req<{ ok: true }>('POST', '/auth/login', { email, password }),
  logout: () => req<{ ok: true }>('POST', '/auth/logout'),
  manifest: () => req<{ id: string; name: string; description: string | null }>('GET', '/manifest'),
  startConversation: (message?: string) => req<{ sessionId: string }>('POST', '/conversations', message ? { message } : {}),
  getConversation: (cid: string) => req<{
    id: string; status: string; totalTokens: number; totalCostUsd: string;
    startedAt: number | null; endedAt: number | null;
  }>('GET', `/conversations/${cid}`),
  getMessages: (cid: string) => req<any[]>('GET', `/conversations/${cid}/messages`),
  sendMessage: (cid: string, text: string) =>
    req<{ accepted: true }>('POST', `/conversations/${cid}/messages`, { text }),
};
