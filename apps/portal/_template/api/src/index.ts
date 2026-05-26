/**
 * Portal 后端 scaffold:
 *  - 自有鉴权(MVP 用单一 demo 用户 + 签名 cookie;真实场景接 SSO / 自有用户表)
 *  - 持有 App API Key,转调平台 Outer API
 *  - SSE 中转(浏览器 → 本服务 → 平台)
 *
 * 复制此目录后通常要改的地方:
 *   - /auth/login:接入自有用户体系(SSO / DB)
 *   - /conversations 系列:加领域逻辑(项目归属、产物落库、副作用钩子等)
 *   - SSE 中转 handler:可在转发前做领域转换(text_delta → 结构化卡片等)
 */
import 'dotenv/config';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { AppClient, AppClientError } from '@newvessel/app-client';

// ───────────────── 配置 ─────────────────

const PORT = Number(process.env.PORT ?? 4000);
const PLATFORM_URL = mustEnv('PLATFORM_URL');
const APP_ID = mustEnv('APP_ID');
const APP_API_KEY = mustEnv('APP_API_KEY');
const SESSION_SECRET = mustEnv('SESSION_SECRET');
const DEMO_EMAIL = process.env.DEMO_EMAIL ?? 'demo@example.com';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'demopwd1234';

function mustEnv(k: string): string {
  const v = process.env[k];
  if (!v) throw new Error(`env ${k} required`);
  return v;
}

// ───────────────── 平台 client ─────────────────
// 关键:APP_API_KEY 只在本进程内存,绝不下放浏览器。
const platform = new AppClient({
  baseUrl: PLATFORM_URL,
  auth: { type: 'bearer', key: APP_API_KEY },
});

// ───────────────── Fastify ─────────────────

const app = Fastify({
  logger: { transport: { target: 'pino-pretty', options: { colorize: true } } },
});

await app.register(cookie, { secret: SESSION_SECRET });
await app.register(cors, {
  origin: (_origin, cb) => cb(null, true),
  credentials: true,
});

// 自有 session 校验(除登录 / 健康检查外都要)
const PUBLIC = ['/health', '/auth/login'];
app.addHook('preHandler', async (req, reply) => {
  if (PUBLIC.some(p => req.url === p || req.url.startsWith(p + '?'))) return;
  const raw = req.cookies['portal_session'];
  if (!raw) return reply.code(401).send({ error: 'unauthorized' });
  const unsigned = app.unsignCookie(raw);
  if (!unsigned.valid) return reply.code(401).send({ error: 'invalid_session' });
  (req as any).portalUser = { email: unsigned.value };
});

app.setErrorHandler((err: any, _req, reply) => {
  if (err instanceof AppClientError) {
    return reply.code(err.status).send({ error: err.errorCode, message: err.message });
  }
  reply.code(500).send({ error: 'internal', message: String(err.message ?? err) });
});

// ───────────────── 路由 ─────────────────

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

app.get('/me', async (req) => ({ email: (req as any).portalUser.email }));

app.get('/manifest', () => platform.manifest(APP_ID));

app.post('/conversations', async (req) => {
  const body = (req.body ?? {}) as { message?: string };
  return platform.startSession(APP_ID, body);
});

app.get('/conversations/:cid', async (req) => {
  const { cid } = req.params as { cid: string };
  return platform.getSession(APP_ID, cid);
});

app.get('/conversations/:cid/messages', async (req) => {
  const { cid } = req.params as { cid: string };
  return platform.getMessages(APP_ID, cid);
});

app.post('/conversations/:cid/messages', async (req, reply) => {
  const { cid } = req.params as { cid: string };
  const body = req.body as { text: string };
  await platform.sendMessage(APP_ID, cid, body.text);
  reply.code(202);
  return { accepted: true };
});

/** SSE 中转 — 把平台 stream 原样转给浏览器 */
app.get('/conversations/:cid/stream', async (req, reply) => {
  const { cid } = req.params as { cid: string };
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
  app.log.info({ msg: 'portal_api_started', port: PORT, platform: PLATFORM_URL, appId: APP_ID });
} catch (err) {
  app.log.fatal({ err, msg: 'portal_api_startup_failed' });
  process.exit(1);
}
