/**
 * Session API 路由:
 *  - POST   /sessions             启动(可附带首条 message)
 *  - GET    /sessions             我的 session 列表
 *  - GET    /sessions/:id         详情
 *  - GET    /sessions/:id/messages 历史消息
 *  - POST   /sessions/:id/messages 追加消息(202)
 *  - GET    /sessions/:id/stream  SSE 事件流
 *  - DELETE /sessions/:id         用户主动停止
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sessions, messages } from '../../db/schema.js';
import { sessionManager } from './manager.js';
import { Errors } from '../../lib/errors.js';

const StartBodySchema = z.object({
  appId: z.string().min(1),
  message: z.string().optional(),
});

const SendBodySchema = z.object({
  text: z.string().min(1).max(20_000),
});

async function assertOwned(tenantId: string, userId: string, sid: string, role: string) {
  const row = await db.query.sessions.findFirst({ where: eq(sessions.id, sid) });
  if (!row) throw Errors.notFound('Session');
  if (row.tenantId !== tenantId) throw Errors.notFound('Session');
  if (row.userId !== userId && role !== 'admin') throw Errors.forbidden();
  return row;
}

export async function sessionRoutes(app: FastifyInstance) {
  app.post('/sessions', async (req, reply) => {
    const body = StartBodySchema.parse(req.body);
    const u = req.user!;
    const sid = await sessionManager.start({ tenantId: u.tid, userId: u.uid, appId: body.appId });
    if (body.message) {
      await sessionManager.sendMessageAsync(sid, body.message);
    }
    reply.code(201);
    return { sessionId: sid };
  });

  app.get('/sessions', async (req) => {
    const u = req.user!;
    return db.select()
      .from(sessions)
      .where(and(eq(sessions.tenantId, u.tid), eq(sessions.userId, u.uid)))
      .orderBy(desc(sessions.startedAt))
      .limit(50);
  });

  app.get('/sessions/:id', async (req) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    return assertOwned(u.tid, u.uid, id, u.role);
  });

  app.get('/sessions/:id/messages', async (req) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    await assertOwned(u.tid, u.uid, id, u.role);
    return db.select()
      .from(messages)
      .where(eq(messages.sessionId, id))
      .orderBy(messages.createdAt)
      .limit(500);
  });

  app.post('/sessions/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    await assertOwned(u.tid, u.uid, id, u.role);
    const body = SendBodySchema.parse(req.body);
    await sessionManager.sendMessageAsync(id, body.text);
    reply.code(202);
    return { accepted: true };
  });

  app.delete('/sessions/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    await assertOwned(u.tid, u.uid, id, u.role);
    await sessionManager.stop(id, 'user');
    reply.code(204);
  });

  // SSE 流式
  app.get('/sessions/:id/stream', async (req, reply) => {
    const { id } = req.params as { id: string };
    const u = req.user!;
    await assertOwned(u.tid, u.uid, id, u.role);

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
      for await (const ev of sessionManager.subscribe(id, ac.signal)) {
        seq += 1;
        const data = JSON.stringify(ev);
        reply.raw.write(`id: ${seq}\n`);
        reply.raw.write(`event: ${(ev as any).type ?? 'message'}\n`);
        reply.raw.write(`data: ${data}\n\n`);
      }
    } catch (err) {
      req.log.warn({ err }, 'sse_loop_error');
    } finally {
      clearInterval(heartbeat);
      try { reply.raw.end(); } catch { /* ignore */ }
    }
  });
}
