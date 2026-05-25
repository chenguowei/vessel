/**
 * /internal/hooks/* — Claude Code hook wrapper 回调端点。
 * 鉴权用 session token(Bearer);路由不走全局 user JWT 中间件。
 *
 * MVP 行为:
 *   - PreToolUse: 总是放行(白名单/配额/预算等留到 v2)
 *   - PostToolUse: 异步落 trace,不阻挡
 *   - Stop:       触发 SessionManager.stop(natural)
 *   - SessionStart: 仅 trace
 */
import type { FastifyInstance } from 'fastify';
import { verifySessionToken } from '../auth/jwt.js';
import { logger } from '../../lib/logger.js';
import { traceService } from './service.js';
import { sessionManager } from '../session/manager.js';

export function registerHookRoutes(app: FastifyInstance<any, any, any, any, any>) {
  const verify = async (auth: string | undefined) => {
    const t = (auth ?? '').replace(/^Bearer /, '');
    return verifySessionToken(t).catch(() => null);
  };

  app.post('/internal/hooks/sessionstart', async (req, reply) => {
    const session = await verify(req.headers.authorization as string | undefined);
    if (!session) return reply.code(401).send({});
    logger.info({ sid: session.sid }, 'hook_session_start');
    return reply.send({});
  });

  app.post('/internal/hooks/pretooluse', async (req, reply) => {
    const session = await verify(req.headers.authorization as string | undefined);
    if (!session) return reply.code(401).send({});
    // 始终放行
    return reply.send({});
  });

  app.post('/internal/hooks/posttooluse', async (req, reply) => {
    const session = await verify(req.headers.authorization as string | undefined);
    if (!session) return reply.code(401).send({});
    // 不再把 hook payload 写入 messages — stream 的 tool_result 事件已覆盖。
    // 这里只是放行的观察点;v2 可改写到独立 audit 表或度量系统。
    return reply.send({});
  });

  app.post('/internal/hooks/stop', async (req, reply) => {
    const session = await verify(req.headers.authorization as string | undefined);
    if (!session) return reply.code(401).send({});
    logger.info({ sid: session.sid }, 'hook_stop');
    // 注意:Stop hook 只是 "本轮 assistant 自然结束" 的信号,
    // 不要在这里 kill 子进程 — 真正的 end-of-turn 由 stream `result` 事件驱动,
    // 而且子进程要保留以便接受下一条消息(多轮对话)。
    return reply.send({});
  });
}
