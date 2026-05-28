/**
 * fetch 包装 — 所有请求都打 portal/api(本地走 vite proxy → :4000)。
 * APP_API_KEY 永远在 portal/api 进程内,不下放浏览器。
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
  if (!res.ok) {
    throw new PortalApiError(res.status, (data as any)?.error ?? 'unknown', (data as any)?.message ?? res.statusText);
  }
  return data as T;
}

function safeParse(s: string): unknown {
  try { return JSON.parse(s); } catch { return undefined; }
}

export interface Project {
  id: string;
  ownerEmail: string;
  name: string;
  githubRepo: string | null;
  githubRepoUrl: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationRef {
  id: string;
  projectId: string;
  ownerEmail: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface SessionInfo {
  id: string;
  status: string;
  totalTokens: number;
  totalCostUsd: string;
  startedAt: number | null;
  endedAt: number | null;
  projectId?: string;
  title?: string;
}

export interface GithubStatus {
  connected: boolean;
  login: string | null;
  email: string | null;
  name: string | null;
  tokenLast4: string | null;
  tokenKind: 'fine_grained' | 'classic' | 'unknown' | null;
  scopes: string | null;
  expiresAt: number | null;
  createdAt: number | null;
  validatedAt: number | null;
}

export interface GithubRepo {
  id: number;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  cloneUrl: string;
  sshUrl: string;
  pushedAt: string | null;
}

export const portalApi = {
  me: () => req<{ email: string }>('GET', '/me'),
  login: (email: string, password: string) => req<{ ok: true }>('POST', '/auth/login', { email, password }),
  logout: () => req<{ ok: true }>('POST', '/auth/logout'),
  manifest: () => req<{ id: string; name: string; description: string | null }>('GET', '/manifest'),

  listProjects: () => req<Project[]>('GET', '/projects'),
  createProject: (name: string) => req<Project>('POST', '/projects', { name }),
  renameProject: (pid: string, name: string) => req<Project>('PATCH', `/projects/${pid}`, { name }),
  deleteProject: (pid: string) => req<void>('DELETE', `/projects/${pid}`),
  listConversations: (pid: string) => req<ConversationRef[]>('GET', `/projects/${pid}/conversations`),
  setProjectGithubRepo: (pid: string, repo: { fullName: string; htmlUrl: string } | null) =>
    req<Project>('PUT', `/projects/${pid}/github-repo`, { repo }),

  startConversation: (args: { projectId: string; message?: string; title?: string }) =>
    req<{ sessionId: string; conversation: ConversationRef }>('POST', '/conversations', args),
  getConversation: (cid: string) => req<SessionInfo>('GET', `/conversations/${cid}`),
  renameConversation: (cid: string, title: string) =>
    req<ConversationRef>('PATCH', `/conversations/${cid}`, { title }),
  deleteConversation: (cid: string) => req<void>('DELETE', `/conversations/${cid}`),
  getMessages: (cid: string) => req<any[]>('GET', `/conversations/${cid}/messages`),
  sendMessage: (cid: string, text: string) =>
    req<{ accepted: true }>('POST', `/conversations/${cid}/messages`, { text }),

  // ───── GitHub ─────
  githubStatus: () => req<GithubStatus>('GET', '/github/status'),
  githubConnect: (token: string) => req<GithubStatus>('POST', '/github/connect', { token }),
  githubRevalidate: () => req<GithubStatus>('POST', '/github/revalidate'),
  githubDisconnect: () => req<void>('DELETE', '/github/connect'),
  listGithubRepos: () => req<GithubRepo[]>('GET', '/github/repos'),
  createGithubRepo: (args: { name: string; description?: string; private?: boolean; owner?: string }) =>
    req<GithubRepo>('POST', '/github/repos', args),
};
