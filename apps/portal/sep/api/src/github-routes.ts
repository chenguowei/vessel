/**
 * sep portal/api 的 GitHub 路由 — 用户级凭据 + 仓库列表 + 创建仓库。
 *
 * 设计:
 *   - 凭据 1:1 绑用户(ADR-0011);plaintext 永不返前端
 *   - 错误码:not_connected(412) / token_invalid(401) / token_expired(412)
 *     上游 GithubApiError 翻译成 sep 自己的错误形态
 */
import type { FastifyInstance } from 'fastify';
import { decryptSecret, encryptSecret, classifyToken, tokenLast4 } from './crypto.js';
import { GithubApiError, GithubClient, type GithubRepoSummary } from './github.js';
import type { GithubCredential, Store } from './store.js';

interface Deps {
  store: Store;
  /** 当前请求的 portal 用户 — 路由从全局 preHandler 拿邮箱 */
  getUser: (req: any) => { email: string };
}

export interface PublicGithubStatus {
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

function publicCred(c: GithubCredential | undefined): PublicGithubStatus {
  if (!c) {
    return {
      connected: false, login: null, email: null, name: null,
      tokenLast4: null, tokenKind: null, scopes: null,
      expiresAt: null, createdAt: null, validatedAt: null,
    };
  }
  return {
    connected: true,
    login: c.githubLogin,
    email: c.githubEmail,
    name: c.githubName,
    tokenLast4: c.tokenLast4,
    tokenKind: c.tokenKind,
    scopes: c.scopes,
    expiresAt: c.expiresAt,
    createdAt: c.createdAt,
    validatedAt: c.validatedAt,
  };
}

/** sep portal/api 启会话前用 — 没绑 / 过期 → 抛清晰错误,路由层翻译为 412 */
export class GithubCredentialMissingError extends Error {
  constructor(public code: 'not_connected' | 'token_expired') { super(code); }
}

export function loadActiveCredential(store: Store, ownerEmail: string): GithubCredential {
  const c = store.getGithubCredential(ownerEmail);
  if (!c) throw new GithubCredentialMissingError('not_connected');
  if (c.expiresAt && c.expiresAt < Date.now()) throw new GithubCredentialMissingError('token_expired');
  return c;
}

/** 从凭据拼出注入子进程的 allowlist env */
export function buildGithubEnv(c: GithubCredential, ownerEmail: string): Record<string, string> {
  const author = c.githubName?.trim() || c.githubLogin;
  const email = c.githubEmail || `${c.githubUserId}+${c.githubLogin}@users.noreply.github.com`;
  void ownerEmail; // 留作未来溯源 footer 的入口,这里不用
  return {
    GH_TOKEN: decryptSecret(c.encryptedToken),
    GIT_AUTHOR_NAME: author,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: author,
    GIT_COMMITTER_EMAIL: email,
  };
}

function mapGithubError(err: unknown): { status: number; body: { error: string; message: string } } {
  if (err instanceof GithubApiError) {
    if (err.status === 401) return { status: 401, body: { error: 'token_invalid', message: 'GitHub token 无效或已过期' } };
    if (err.status === 403) return { status: 403, body: { error: 'forbidden', message: err.message } };
    if (err.status === 404) return { status: 404, body: { error: 'not_found', message: err.message } };
    if (err.status === 422) return { status: 422, body: { error: 'unprocessable', message: err.message } };
    return { status: err.status, body: { error: 'github_error', message: err.message } };
  }
  return { status: 500, body: { error: 'github_error', message: String((err as Error)?.message ?? err) } };
}

export async function githubRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  // ───── 状态 ─────
  app.get('/github/status', async (req): Promise<PublicGithubStatus> => {
    const { email } = deps.getUser(req);
    return publicCred(deps.store.getGithubCredential(email));
  });

  // ───── 连接(粘 PAT) ─────
  app.post('/github/connect', async (req, reply) => {
    const { email } = deps.getUser(req);
    const body = (req.body ?? {}) as { token?: string; host?: string };
    const token = (body.token ?? '').trim();
    if (!token) return reply.code(400).send({ error: 'token_required' });

    const client = new GithubClient({ token, host: body.host });
    let user;
    try {
      user = await client.validate();
    } catch (err) {
      const m = mapGithubError(err);
      return reply.code(m.status).send(m.body);
    }

    const now = Date.now();
    const cred: GithubCredential = {
      ownerEmail: email,
      encryptedToken: encryptSecret(token),
      tokenLast4: tokenLast4(token),
      tokenKind: classifyToken(token),
      githubLogin: user.login,
      githubUserId: user.id,
      githubEmail: user.email,
      githubName: user.name,
      scopes: user.scopes,
      // PAT 自身不带过期信息;sep MVP 不主动查 /user/<id>;留空,UI 提示用户自行管理
      expiresAt: null,
      createdAt: now,
      validatedAt: now,
    };
    await deps.store.upsertGithubCredential(cred);
    return publicCred(cred);
  });

  // ───── 重新校验(用户主动点 / 过期判断) ─────
  app.post('/github/revalidate', async (req, reply) => {
    const { email } = deps.getUser(req);
    const cred = deps.store.getGithubCredential(email);
    if (!cred) return reply.code(412).send({ error: 'not_connected' });
    const client = new GithubClient({ token: decryptSecret(cred.encryptedToken) });
    try {
      const user = await client.validate();
      const next: GithubCredential = {
        ...cred,
        githubLogin: user.login,
        githubUserId: user.id,
        githubEmail: user.email ?? cred.githubEmail,
        githubName: user.name ?? cred.githubName,
        scopes: user.scopes,
        validatedAt: Date.now(),
      };
      await deps.store.upsertGithubCredential(next);
      return publicCred(next);
    } catch (err) {
      const m = mapGithubError(err);
      return reply.code(m.status).send(m.body);
    }
  });

  // ───── 断开 ─────
  app.delete('/github/connect', async (req, reply) => {
    const { email } = deps.getUser(req);
    await deps.store.deleteGithubCredential(email);
    reply.code(204);
  });

  // ───── 仓库列表(创建项目时挑) ─────
  app.get('/github/repos', async (req, reply) => {
    const { email } = deps.getUser(req);
    const cred = deps.store.getGithubCredential(email);
    if (!cred) return reply.code(412).send({ error: 'not_connected' });
    const client = new GithubClient({ token: decryptSecret(cred.encryptedToken) });
    try {
      const repos = await client.listRepos({ perPage: 50, sort: 'updated' });
      void deps.store.touchGithubValidation(email);
      return repos satisfies GithubRepoSummary[];
    } catch (err) {
      const m = mapGithubError(err);
      return reply.code(m.status).send(m.body);
    }
  });

  // ───── 创建远程仓库 ─────
  app.post('/github/repos', async (req, reply) => {
    const { email } = deps.getUser(req);
    const body = (req.body ?? {}) as {
      name?: string;
      description?: string;
      private?: boolean;
      autoInit?: boolean;
      owner?: string;
    };
    const name = (body.name ?? '').trim();
    if (!name) return reply.code(400).send({ error: 'name_required' });

    const cred = deps.store.getGithubCredential(email);
    if (!cred) return reply.code(412).send({ error: 'not_connected' });

    const client = new GithubClient({ token: decryptSecret(cred.encryptedToken) });
    try {
      const repo = await client.createRepo({
        name,
        description: body.description,
        private: body.private,
        autoInit: body.autoInit,
        owner: body.owner,
      });
      reply.code(201);
      return repo;
    } catch (err) {
      const m = mapGithubError(err);
      return reply.code(m.status).send(m.body);
    }
  });
}
