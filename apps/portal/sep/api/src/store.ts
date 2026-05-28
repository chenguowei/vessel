/**
 * 极简 JSON 文件存储 — portal 自有的领域数据(项目、会话归属、标题)。
 * 平台底座只知道 session,不知道项目;项目是 portal 侧的概念。
 *
 * 设计取舍:
 *  - 单文件 + 整体读写,够用到几千行;再大就该上 SQLite。
 *  - 写入用 tmp + rename 原子替换,避免崩溃半写。
 */
import { promises as fs } from 'node:fs';
import { dirname } from 'node:path';

export interface Project {
  id: string;
  ownerEmail: string;
  name: string;
  /** 关联的远程 GitHub repo,full_name 形如 owner/name;无 → 项目暂未绑仓库 */
  githubRepo: string | null;
  /** UI 展示用 */
  githubRepoUrl: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationRef {
  id: string;            // 平台 sessionId
  projectId: string;
  ownerEmail: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * 用户级 GitHub 凭据。1:1 — 一个 sep 用户最多一把(ADR-0011)。
 *
 * 设计取舍:**plaintext 永不落盘** — encryptedToken 是 AES-256-GCM 串,密钥来自
 * portal 自有 env(GH_ENC_KEY)。tokenLast4 / tokenKind / login 等只用来给 UI 展示。
 */
export interface GithubCredential {
  ownerEmail: string;
  encryptedToken: string;
  tokenLast4: string;
  tokenKind: 'fine_grained' | 'classic' | 'unknown';
  githubLogin: string;
  githubUserId: number;
  githubEmail: string | null;
  githubName: string | null;
  scopes: string | null;
  expiresAt: number | null;
  createdAt: number;
  validatedAt: number;
}

interface Snapshot {
  version: 2;
  projects: Project[];
  conversations: ConversationRef[];
  githubCredentials: GithubCredential[];
}

const EMPTY: Snapshot = { version: 2, projects: [], conversations: [], githubCredentials: [] };

export class Store {
  private snapshot: Snapshot = EMPTY;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private file: string) {}

  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(this.file, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<Snapshot> & { version?: number };
      this.snapshot = {
        version: 2,
        projects: (parsed.projects ?? []).map(normalizeProject),
        conversations: parsed.conversations ?? [],
        githubCredentials: parsed.githubCredentials ?? [],
      };
    } catch (err: any) {
      if (err.code === 'ENOENT') {
        this.snapshot = { ...EMPTY };
        await this.flush();
        return;
      }
      throw err;
    }
  }

  private mutate(fn: (s: Snapshot) => void): Promise<void> {
    fn(this.snapshot);
    this.writeQueue = this.writeQueue.then(() => this.flush()).catch(() => {});
    return this.writeQueue;
  }

  private async flush(): Promise<void> {
    await fs.mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.snapshot, null, 2), 'utf-8');
    await fs.rename(tmp, this.file);
  }

  // ───────── 项目 ─────────
  listProjects(ownerEmail: string): Project[] {
    return this.snapshot.projects
      .filter(p => p.ownerEmail === ownerEmail)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getProject(ownerEmail: string, id: string): Project | undefined {
    return this.snapshot.projects.find(p => p.id === id && p.ownerEmail === ownerEmail);
  }

  async createProject(ownerEmail: string, name: string): Promise<Project> {
    const now = Date.now();
    const project: Project = {
      id: newId('prj'),
      ownerEmail,
      name,
      githubRepo: null,
      githubRepoUrl: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.mutate(s => { s.projects.push(project); });
    return project;
  }

  async renameProject(ownerEmail: string, id: string, name: string): Promise<Project | undefined> {
    let updated: Project | undefined;
    await this.mutate(s => {
      const p = s.projects.find(x => x.id === id && x.ownerEmail === ownerEmail);
      if (!p) return;
      p.name = name;
      p.updatedAt = Date.now();
      updated = p;
    });
    return updated;
  }

  async setProjectGithubRepo(ownerEmail: string, id: string, repo: { fullName: string; htmlUrl: string } | null): Promise<Project | undefined> {
    let updated: Project | undefined;
    await this.mutate(s => {
      const p = s.projects.find(x => x.id === id && x.ownerEmail === ownerEmail);
      if (!p) return;
      p.githubRepo = repo?.fullName ?? null;
      p.githubRepoUrl = repo?.htmlUrl ?? null;
      p.updatedAt = Date.now();
      updated = p;
    });
    return updated;
  }

  async deleteProject(ownerEmail: string, id: string): Promise<boolean> {
    let removed = false;
    await this.mutate(s => {
      const before = s.projects.length;
      s.projects = s.projects.filter(p => !(p.id === id && p.ownerEmail === ownerEmail));
      s.conversations = s.conversations.filter(c => !(c.projectId === id && c.ownerEmail === ownerEmail));
      removed = s.projects.length !== before;
    });
    return removed;
  }

  // ───────── 会话归属 ─────────
  listConversations(ownerEmail: string, projectId: string): ConversationRef[] {
    return this.snapshot.conversations
      .filter(c => c.projectId === projectId && c.ownerEmail === ownerEmail)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getConversation(ownerEmail: string, id: string): ConversationRef | undefined {
    return this.snapshot.conversations.find(c => c.id === id && c.ownerEmail === ownerEmail);
  }

  async attachConversation(args: { ownerEmail: string; projectId: string; sessionId: string; title: string }): Promise<ConversationRef> {
    const now = Date.now();
    const ref: ConversationRef = {
      id: args.sessionId,
      projectId: args.projectId,
      ownerEmail: args.ownerEmail,
      title: args.title,
      createdAt: now,
      updatedAt: now,
    };
    await this.mutate(s => {
      const existing = s.conversations.find(c => c.id === args.sessionId);
      if (existing) {
        existing.projectId = args.projectId;
        existing.title = args.title;
        existing.updatedAt = now;
      } else {
        s.conversations.push(ref);
      }
      const project = s.projects.find(p => p.id === args.projectId && p.ownerEmail === args.ownerEmail);
      if (project) project.updatedAt = now;
    });
    return ref;
  }

  async renameConversation(ownerEmail: string, id: string, title: string): Promise<ConversationRef | undefined> {
    let updated: ConversationRef | undefined;
    await this.mutate(s => {
      const c = s.conversations.find(x => x.id === id && x.ownerEmail === ownerEmail);
      if (!c) return;
      c.title = title;
      c.updatedAt = Date.now();
      updated = c;
    });
    return updated;
  }

  async touchConversation(ownerEmail: string, id: string): Promise<void> {
    await this.mutate(s => {
      const c = s.conversations.find(x => x.id === id && x.ownerEmail === ownerEmail);
      if (c) c.updatedAt = Date.now();
    });
  }

  async deleteConversation(ownerEmail: string, id: string): Promise<boolean> {
    let removed = false;
    await this.mutate(s => {
      const before = s.conversations.length;
      s.conversations = s.conversations.filter(c => !(c.id === id && c.ownerEmail === ownerEmail));
      removed = s.conversations.length !== before;
    });
    return removed;
  }

  // ───────── GitHub 凭据(用户级 1:1) ─────────
  getGithubCredential(ownerEmail: string): GithubCredential | undefined {
    return this.snapshot.githubCredentials.find(c => c.ownerEmail === ownerEmail);
  }

  async upsertGithubCredential(cred: GithubCredential): Promise<GithubCredential> {
    await this.mutate(s => {
      const idx = s.githubCredentials.findIndex(c => c.ownerEmail === cred.ownerEmail);
      if (idx >= 0) s.githubCredentials[idx] = cred;
      else s.githubCredentials.push(cred);
    });
    return cred;
  }

  async deleteGithubCredential(ownerEmail: string): Promise<boolean> {
    let removed = false;
    await this.mutate(s => {
      const before = s.githubCredentials.length;
      s.githubCredentials = s.githubCredentials.filter(c => c.ownerEmail !== ownerEmail);
      removed = s.githubCredentials.length !== before;
    });
    return removed;
  }

  async touchGithubValidation(ownerEmail: string): Promise<void> {
    await this.mutate(s => {
      const c = s.githubCredentials.find(x => x.ownerEmail === ownerEmail);
      if (c) c.validatedAt = Date.now();
    });
  }
}

function normalizeProject(p: Partial<Project> & { id: string; ownerEmail: string; name: string; createdAt: number; updatedAt: number }): Project {
  return {
    id: p.id,
    ownerEmail: p.ownerEmail,
    name: p.name,
    githubRepo: p.githubRepo ?? null,
    githubRepoUrl: p.githubRepoUrl ?? null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const t = Date.now().toString(36);
  return `${prefix}_${t}${rand}`;
}
