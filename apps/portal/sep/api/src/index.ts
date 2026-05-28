/**
 * Portal sep — 软件开发平台入口后端。
 *
 * 在 _template 基础上加入「项目」领域:
 *  - 项目是 portal 侧的概念,平台只知道 session
 *  - 会话必须归属一个项目;portal 自己存项目 ↔ 会话映射
 *  - 平台的会话 CRUD/SSE 仍然中转,不下放 API Key
 */
import 'dotenv/config';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { AppClient, AppClientError } from '@newvessel/app-client';
import { Store } from './store.js';
import {
  buildGithubEnv,
  GithubCredentialMissingError,
  githubRoutes,
  loadActiveCredential,
} from './github-routes.js';

// ───────────────── 配置 ─────────────────

const PORT = Number(process.env.PORT ?? 4000);
const PLATFORM_URL = mustEnv('PLATFORM_URL');
const APP_ID = mustEnv('APP_ID');
const APP_API_KEY = mustEnv('APP_API_KEY');
const SESSION_SECRET = mustEnv('SESSION_SECRET');
const DEMO_EMAIL = process.env.DEMO_EMAIL ?? 'demo@example.com';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'demopwd1234';
const DATA_FILE = resolve(process.cwd(), process.env.PORTAL_DATA_FILE ?? './data/sep-store.json');

function mustEnv(k: string): string {
  const v = process.env[k];
  if (!v) throw new Error(`env ${k} required`);
  return v;
}

// ───────────────── 平台 client + 本地 store ─────────────────

const platform = new AppClient({
  baseUrl: PLATFORM_URL,
  auth: { type: 'bearer', key: APP_API_KEY },
});

const store = new Store(DATA_FILE);
await store.load();

// ───────────────── Fastify ─────────────────

const app = Fastify({
  logger: { transport: { target: 'pino-pretty', options: { colorize: true } } },
});

await app.register(cookie, { secret: SESSION_SECRET });
await app.register(cors, {
  origin: (_origin, cb) => cb(null, true),
  credentials: true,
});

const PUBLIC = ['/health', '/auth/login'];
app.addHook('preHandler', async (req, reply) => {
  if (PUBLIC.some(p => req.url === p || req.url.startsWith(p + '?'))) return;
  const raw = req.cookies['portal_session'];
  if (!raw) return reply.code(401).send({ error: 'unauthorized' });
  const unsigned = app.unsignCookie(raw);
  if (!unsigned.valid) return reply.code(401).send({ error: 'invalid_session' });
  (req as any).portalUser = { email: unsigned.value };
});

function currentUser(req: any): { email: string } {
  return req.portalUser;
}

app.setErrorHandler((err: any, _req, reply) => {
  if (err instanceof AppClientError) {
    return reply.code(err.status).send({ error: err.errorCode, message: err.message });
  }
  reply.code(500).send({ error: 'internal', message: String(err.message ?? err) });
});

// ───────────────── 鉴权 / 基础 ─────────────────

app.get('/health', async () => ({ ok: true }));

app.post('/auth/login', async (req, reply) => {
  const body = req.body as { email?: string; password?: string };
  if (body?.email !== DEMO_EMAIL || body?.password !== DEMO_PASSWORD) {
    return reply.code(401).send({ error: 'invalid_credentials' });
  }
  reply.setCookie('portal_session', DEMO_EMAIL, {
    httpOnly: true, path: '/', sameSite: 'lax', signed: true,
  });
  return { ok: true };
});

app.post('/auth/logout', async (_req, reply) => {
  reply.clearCookie('portal_session', { path: '/' });
  return { ok: true };
});

app.get('/me', async (req) => ({ email: currentUser(req).email }));

app.get('/manifest', () => platform.manifest(APP_ID));

// ───────────────── GitHub 凭据 / 仓库 ─────────────────

await app.register(async (s) => {
  await githubRoutes(s, { store, getUser: currentUser });
});

// ───────────────── 项目 ─────────────────

app.get('/projects', async (req) => {
  const { email } = currentUser(req);
  return store.listProjects(email);
});

app.post('/projects', async (req, reply) => {
  const { email } = currentUser(req);
  const body = (req.body ?? {}) as { name?: string };
  const name = (body.name ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'invalid_name' });
  return store.createProject(email, name);
});

app.patch('/projects/:pid', async (req, reply) => {
  const { email } = currentUser(req);
  const { pid } = req.params as { pid: string };
  const body = (req.body ?? {}) as { name?: string };
  const name = (body.name ?? '').trim();
  if (!name) return reply.code(400).send({ error: 'invalid_name' });
  const updated = await store.renameProject(email, pid, name);
  if (!updated) return reply.code(404).send({ error: 'not_found' });
  return updated;
});

app.delete('/projects/:pid', async (req, reply) => {
  const { email } = currentUser(req);
  const { pid } = req.params as { pid: string };
  const ok = await store.deleteProject(email, pid);
  if (!ok) return reply.code(404).send({ error: 'not_found' });
  reply.code(204);
});

/** 绑 / 解绑 GitHub repo;repo=null → 解绑 */
app.put('/projects/:pid/github-repo', async (req, reply) => {
  const { email } = currentUser(req);
  const { pid } = req.params as { pid: string };
  const body = (req.body ?? {}) as { repo: { fullName: string; htmlUrl: string } | null };
  if (!store.getProject(email, pid)) return reply.code(404).send({ error: 'not_found' });
  const updated = await store.setProjectGithubRepo(email, pid, body.repo ?? null);
  if (!updated) return reply.code(404).send({ error: 'not_found' });
  return updated;
});

app.get('/projects/:pid/conversations', async (req, reply) => {
  const { email } = currentUser(req);
  const { pid } = req.params as { pid: string };
  if (!store.getProject(email, pid)) return reply.code(404).send({ error: 'not_found' });
  return store.listConversations(email, pid);
});

// ───────────────── 会话 ─────────────────

/**
 * 新建会话 — 必须归属项目。
 * body: { projectId, message?, title? }
 *
 * 流程:
 *   1) owner 若已绑 GitHub 凭据,则解密 → 拼 allowlist env(GH_TOKEN / GIT_AUTHOR_*)透传
 *      没绑 / 已过期 → 不注入 env,会话照常起(agent 在会话里就拿不到 gh,这是用户自己的选择)
 *   2) 平台对 GitHub 完全无感知,只看 allowlist key
 */
app.post('/conversations', async (req, reply) => {
  const { email } = currentUser(req);
  const body = (req.body ?? {}) as { projectId?: string; message?: string; title?: string };
  if (!body.projectId) return reply.code(400).send({ error: 'project_id_required' });
  const project = store.getProject(email, body.projectId);
  if (!project) return reply.code(404).send({ error: 'project_not_found' });

  let env: Record<string, string> | undefined;
  try {
    const cred = loadActiveCredential(store, project.ownerEmail);
    env = buildGithubEnv(cred, project.ownerEmail);
  } catch (err) {
    if (!(err instanceof GithubCredentialMissingError)) throw err;
    // not_connected / token_expired → 不注入,继续起会话
    env = undefined;
  }

  const session = await platform.startSession(APP_ID, {
    ...(body.message ? { message: body.message } : {}),
    ...(env ? { env } : {}),
  });
  const title = (body.title ?? body.message?.slice(0, 40) ?? '新会话').trim() || '新会话';
  const ref = await store.attachConversation({
    ownerEmail: email,
    projectId: body.projectId,
    sessionId: session.sessionId,
    title,
  });
  return { sessionId: session.sessionId, conversation: ref };
});

app.get('/conversations/:cid', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  const ref = store.getConversation(email, cid);
  if (!ref) return reply.code(404).send({ error: 'not_found' });
  const remote = await platform.getSession(APP_ID, cid);
  return { ...remote, projectId: ref.projectId, title: ref.title };
});

app.patch('/conversations/:cid', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  const body = (req.body ?? {}) as { title?: string };
  const title = (body.title ?? '').trim();
  if (!title) return reply.code(400).send({ error: 'invalid_title' });
  const updated = await store.renameConversation(email, cid, title);
  if (!updated) return reply.code(404).send({ error: 'not_found' });
  return updated;
});

app.delete('/conversations/:cid', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  const ok = await store.deleteConversation(email, cid);
  if (!ok) return reply.code(404).send({ error: 'not_found' });
  reply.code(204);
});

app.get('/conversations/:cid/messages', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  if (!store.getConversation(email, cid)) return reply.code(404).send({ error: 'not_found' });
  return platform.getMessages(APP_ID, cid);
});

app.post('/conversations/:cid/messages', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  if (!store.getConversation(email, cid)) return reply.code(404).send({ error: 'not_found' });
  const body = req.body as { text: string };
  await platform.sendMessage(APP_ID, cid, body.text);
  await store.touchConversation(email, cid);
  reply.code(202);
  return { accepted: true };
});

/** SSE 中转 — 把平台 stream 原样转给浏览器 */
app.get('/conversations/:cid/stream', async (req, reply) => {
  const { email } = currentUser(req);
  const { cid } = req.params as { cid: string };
  if (!store.getConversation(email, cid)) return reply.code(404).send({ error: 'not_found' });

  reply.raw.setHeader('Content-Type', 'text/event-stream');
  reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
  reply.raw.setHeader('Connection', 'keep-alive');
  reply.raw.setHeader('X-Accel-Buffering', 'no');
  reply.raw.flushHeaders?.();

  const ac = new AbortController();
  req.raw.on('close', () => ac.abort());

  const heartbeat = setInterval(() => {
    try { reply.raw.write(':heartbeat\n\n'); } catch { ac.abort(); }
  }, 25_000);

  let seq = 0;
  try {
    for await (const ev of platform.stream(APP_ID, cid, ac.signal)) {
      seq += 1;
      reply.raw.write(`id: ${seq}\n`);
      reply.raw.write(`event: ${(ev as any).type ?? 'message'}\n`);
      reply.raw.write(`data: ${JSON.stringify(ev)}\n\n`);
    }
  } catch (err) {
    if (!ac.signal.aborted) req.log.warn({ err }, 'sse_relay_error');
  } finally {
    clearInterval(heartbeat);
    try { reply.raw.end(); } catch { /* ignore */ }
  }
});

// ───────────────── start ─────────────────

try {
  await app.listen({ host: '0.0.0.0', port: PORT });
  app.log.info({ msg: 'portal_sep_started', port: PORT, platform: PLATFORM_URL, appId: APP_ID, dataFile: DATA_FILE });
} catch (err) {
  app.log.fatal({ err, msg: 'portal_sep_startup_failed' });
  process.exit(1);
}
