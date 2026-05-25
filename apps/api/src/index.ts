import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { HttpError } from './lib/errors.js';
import { requireAuth } from './modules/auth/plugin.js';
import { authRoutes } from './modules/auth/routes.js';
import { skillRoutes } from './modules/skill/routes.js';
import { agentRoutes } from './modules/agent/routes.js';
import { appRoutes } from './modules/app/routes.js';
import { sessionRoutes } from './modules/session/routes.js';
import { registerMcpRoutes } from './modules/skill-executor/mcp-server.js';
import { registerHookRoutes } from './modules/trace/hook-routes.js';
import { bootstrapBuiltinSkills } from './modules/skill-executor/registry.js';
import { sessionManager } from './modules/session/manager.js';

const PUBLIC_PATH_PREFIXES = [
  '/auth/login',
  '/auth/register',
  '/auth/logout',
  '/internal/',
  '/mcp/',
  '/health',
];

function isPublic(url: string): boolean {
  // 去掉 query string
  const path = url.split('?')[0] ?? url;
  return PUBLIC_PATH_PREFIXES.some(p => path === p || path.startsWith(p));
}

export async function buildApp() {
  const app = Fastify({
    loggerInstance: logger,
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,   // 2MB
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (_origin, cb) => cb(null, true),
    credentials: true,
  });

  // 全局鉴权 hook(直接挂在 app 上,不进 plugin encapsulation)
  app.addHook('preHandler', async (req, reply) => {
    if (isPublic(req.url)) return;
    return requireAuth(req, reply);
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) {
      reply.code(err.statusCode).send({
        error: err.errorCode,
        message: err.message,
        details: err.details,
      });
      return;
    }
    if (err instanceof ZodError) {
      reply.code(400).send({
        error: 'validation_error',
        message: '请求参数校验失败',
        details: { issues: err.flatten() },
      });
      return;
    }
    req.log.error({ err }, 'http_error');
    reply.code(typeof err.statusCode === 'number' ? err.statusCode : 500).send({
      error: 'internal_error',
      message: config.NODE_ENV === 'production' ? '服务器内部错误' : (err.message ?? 'unknown'),
    });
  });

  // health 不走鉴权(在 PUBLIC 白名单)
  app.get('/health', async () => ({ ok: true, version: '0.1.0' }));

  // 业务路由
  await app.register(authRoutes);
  await app.register(skillRoutes);
  await app.register(agentRoutes);
  await app.register(appRoutes);
  await app.register(sessionRoutes);

  // 内部路由(session token 鉴权,在路由内部完成)
  registerMcpRoutes(app);
  registerHookRoutes(app);

  return app;
}

async function main() {
  bootstrapBuiltinSkills();
  await sessionManager.reapZombies();

  const app = await buildApp();
  try {
    await app.listen({ host: '0.0.0.0', port: config.PORT });
    logger.info({ msg: 'api_started', port: config.PORT, env: config.NODE_ENV });
  } catch (err) {
    logger.fatal({ err, msg: 'startup_failed' });
    process.exit(1);
  }
}

process.on('unhandledRejection', (err) => {
  logger.fatal({ err, msg: 'unhandled_rejection' });
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err, msg: 'uncaught_exception' });
  process.exit(1);
});

main();
