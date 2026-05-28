/**
 * Outer API:portal/api 用 App-scoped API Key 调,围绕单个 App 闭环。
 *
 *   GET    /apps/:appId/manifest                    ← 对外可见的 App 元数据
 *   POST   /apps/:appId/sessions                    ← 启 session(可附首条消息)
 *   GET    /apps/:appId/sessions/:sid               ← session 详情
 *   GET    /apps/:appId/sessions/:sid/messages      ← 历史消息
 *   POST   /apps/:appId/sessions/:sid/messages      ← 追加消息(202)
 *   GET    /apps/:appId/sessions/:sid/stream        ← SSE 流
 *
 * 见 ADR-0010 / docs/02-core-concepts/05-portal.md
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sessions, messages } from '../../db/schema.js';
import { sessionManager } from '../session/manager.js';
import { appService } from '../app/service.js';
import { Errors } from '../../lib/errors.js';
import { requireOuterAuth } from './middleware.js';
import { ensurePortalUser } from './portal-user.js';
import { sanitizeSessionEnv } from './env-allowlist.js';
import type { AppManifest } from '@newvessel/shared';

const StartBodySchema = z.object({
  message: z.string().optional(),
  // 运行时上下文(allowlist 校验 — 见 env-allowlist.ts);**不入** DB / log / trace。
  env: z.record(z.string(), z.string()).optional(),
});

const SendBodySchema = z.object({
  text: z.string().min(1).max(20_000),
});

async function findOuterSession(outerApp: { id: string; tenantId: string }, sid: string) {
  const row = await db.query.sessions.findFirst({ where: eq(sessions.id, sid) });
  if (!row) throw Errors.notFound('Session');
  // 三重校验:租户、App、(隐含)API Key 已经验过
  if (row.tenantId !== outerApp.tenantId) throw Errors.notFound('Session');
  if (row.appId !== outerApp.id) throw Errors.notFound('Session');
  return row;
}

function toSessionPublic(row: typeof sessions.$inferSelect) {
  return {
    id: row.id,
    appId: row.appId,
    status: row.status,
    startedAt: row.startedAt ? row.startedAt.getTime() / 1000 : null,
    endedAt: row.endedAt ? row.endedAt.getTime() / 1000 : null,
    totalTokens: row.totalTokens ?? 0,
    totalCostUsd: row.totalCostUsd ?? '0',
  };
}

export async function outerApiRoutes(app: FastifyInstance) {
  // plugin-scoped:本插件下所有路由都走 Bearer 鉴权
  app.addHook('preHandler', requireOuterAuth);

  app.get('/apps/:appId/manifest', async (req): Promise<AppManifest> => {
    const o = req.outerApp!;
    const a = await appService.get(o.tenantId, o.id);
    return { id: a.id, name: a.name, description: a.description ?? null };
  });

  app.post('/apps/:appId/sessions', async (req, reply) => {
    const o = req.outerApp!;
    const body = StartBodySchema.parse(req.body ?? {});
    const runtimeEnv = sanitizeSessionEnv(body.env);
    const userId = await ensurePortalUser(o.tenantId);
    const sid = await sessionManager.start({
      tenantId: o.tenantId,
      userId,
      appId: o.id,
      runtimeEnv,
    });
    if (body.message) {
      await sessionManager.sendMessageAsync(sid, body.message);
    }
    reply.code(201);
    return { sessionId: sid };
  });

  app.get('/apps/:appId/sessions/:sid', async (req) => {
    const { sid } = req.params as { sid: string };
    const row = await findOuterSession(req.outerApp!, sid);
    return toSessionPublic(row);
  });

  app.get('/apps/:appId/sessions/:sid/messages', async (req) => {
    const { sid } = req.params as { sid: string };
    await findOuterSession(req.outerApp!, sid);
    return db.select()
      .from(messages)
      .where(eq(messages.sessionId, sid))
      .orderBy(messages.createdAt)
      .limit(500);
  });

  app.post('/apps/:appId/sessions/:sid/messages', async (req, reply) => {
    const { sid } = req.params as { sid: string };
    await findOuterSession(req.outerApp!, sid);
    const body = SendBodySchema.parse(req.body);
    await sessionManager.sendMessageAsync(sid, body.text);
    reply.code(202);
    return { accepted: true };
  });

  app.get('/apps/:appId/sessions/:sid/stream', async (req, reply) => {
    const { sid } = req.params as { sid: string };
    await findOuterSession(req.outerApp!, sid);

    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.raw.flushHeaders?.();

    const ac = new AbortController();
    req.raw.on('close', () => ac.abort());

    const heartbeat = setInterval(() => {
      try { reply.raw.write(`:heartbeat\n\n`); } catch { ac.abort(); }
    }, 25_000);

    let seq = 0;
    try {
      for await (const ev of sessionManager.subscribe(sid, ac.signal)) {
        seq += 1;
        const data = JSON.stringify(ev);
        reply.raw.write(`id: ${seq}\n`);
        reply.raw.write(`event: ${(ev as any).type ?? 'message'}\n`);
        reply.raw.write(`data: ${data}\n\n`);
      }
    } catch (err) {
      req.log.warn({ err }, 'outer_sse_loop_error');
    } finally {
      clearInterval(heartbeat);
      try { reply.raw.end(); } catch { /* ignore */ }
    }
  });
}
