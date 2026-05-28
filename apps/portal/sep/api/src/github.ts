/**
 * 极简 GitHub REST 客户端 — 给 portal sep 用。
 *
 * 设计原则:
 *   - 只覆盖 sep 需要的端点:校验 token / 拉用户 / 列私有 repo / 创建 repo
 *   - PAT 永远以参数传入,**不**做 in-process cache
 *   - 失败就抛 GithubApiError,带 GitHub 原因 — 路由层翻译为 portal 错误码
 */
const DEFAULT_HOST = 'api.github.com';
const UA = 'newvessel-portal-sep';

export class GithubApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = 'GithubApiError';
  }
}

export interface GithubUser {
  login: string;
  id: number;
  email: string | null;
  name: string | null;
}

export interface GithubRepoSummary {
  id: number;
  name: string;
  fullName: string;             // owner/name
  htmlUrl: string;
  description: string | null;
  private: boolean;
  defaultBranch: string;
  cloneUrl: string;
  sshUrl: string;
  pushedAt: string | null;
}

interface RawRepo {
  id: number; name: string; full_name: string; html_url: string;
  description: string | null; private: boolean; default_branch: string;
  clone_url: string; ssh_url: string; pushed_at: string | null;
}

function summarize(r: RawRepo): GithubRepoSummary {
  return {
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    htmlUrl: r.html_url,
    description: r.description ?? null,
    private: !!r.private,
    defaultBranch: r.default_branch,
    cloneUrl: r.clone_url,
    sshUrl: r.ssh_url,
    pushedAt: r.pushed_at ?? null,
  };
}

export class GithubClient {
  constructor(private opts: { token: string; host?: string }) {}

  private base(): string {
    const host = this.opts.host?.trim() || DEFAULT_HOST;
    return `https://${host}`;
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': UA,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: unknown;
    try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
    if (!res.ok) {
      const msg = (data as any)?.message ?? res.statusText;
      const code = res.status === 401 ? 'unauthorized'
        : res.status === 403 ? 'forbidden'
        : res.status === 404 ? 'not_found'
        : res.status === 422 ? 'unprocessable'
        : 'github_error';
      throw new GithubApiError(res.status, code, msg, data);
    }
    return data as T;
  }

  /** 校验 token + 拉用户。一并尝试拉主邮箱,fine-grained 无权限就静默 fallback。 */
  async validate(): Promise<GithubUser & { scopes: string | null; rateLimit: { remaining: number } | null }> {
    // /user 同时返回 X-OAuth-Scopes(classic 才有),fine-grained 留空
    const res = await fetch(`${this.base()}/user`, {
      headers: {
        Authorization: `Bearer ${this.opts.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': UA,
      },
    });
    if (res.status === 401) throw new GithubApiError(401, 'unauthorized', 'GitHub token 无效或已过期');
    if (!res.ok) {
      const text = await res.text();
      throw new GithubApiError(res.status, 'github_error', `GitHub /user 失败:${text || res.statusText}`);
    }
    const u = await res.json() as { login: string; id: number; email: string | null; name: string | null };
    const scopes = res.headers.get('X-OAuth-Scopes');
    const rrem = res.headers.get('X-RateLimit-Remaining');

    let email: string | null = u.email ?? null;
    if (!email) {
      try {
        const emails = await this.req<{ email: string; primary: boolean; verified: boolean }[]>('GET', '/user/emails');
        const primary = emails.find(e => e.primary && e.verified) ?? emails[0];
        if (primary) email = primary.email;
      } catch (err) {
        // fine-grained PAT 默认无 user:email 权限 → 403 / 404,fallback 由调用方决定
        if (!(err instanceof GithubApiError) || ![403, 404].includes(err.status)) throw err;
      }
    }

    return {
      login: u.login,
      id: u.id,
      name: u.name ?? null,
      email,
      scopes: scopes ?? null,
      rateLimit: rrem ? { remaining: Number(rrem) } : null,
    };
  }

  /** 列出当前 token 能看见的 repo(分页,默认拉头 100 条;portal sep MVP 不做翻页) */
  async listRepos(opts?: { perPage?: number; sort?: 'updated' | 'pushed' | 'created' }): Promise<GithubRepoSummary[]> {
    const per = Math.min(opts?.perPage ?? 50, 100);
    const sort = opts?.sort ?? 'updated';
    const rows = await this.req<RawRepo[]>(
      'GET',
      `/user/repos?per_page=${per}&sort=${sort}&affiliation=owner,collaborator`,
    );
    return rows.map(summarize);
  }

  /**
   * 创建 repo — 默认在当前用户 namespace 下;给定 owner 时建到 organization 下。
   * sep MVP 默认 private + autoInit(给一个空 README,这样 clone 出来就能 commit / push)。
   */
  async createRepo(args: {
    name: string;
    description?: string;
    private?: boolean;
    autoInit?: boolean;
    owner?: string;       // 留空 = 个人;给值 = 组织
  }): Promise<GithubRepoSummary> {
    const body = {
      name: args.name,
      description: args.description ?? '',
      private: args.private ?? true,
      auto_init: args.autoInit ?? true,
    };
    const path = args.owner && args.owner.length > 0 ? `/orgs/${args.owner}/repos` : '/user/repos';
    const r = await this.req<RawRepo>('POST', path, body);
    return summarize(r);
  }
}
