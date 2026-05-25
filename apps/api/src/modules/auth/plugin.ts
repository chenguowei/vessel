import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifyUserToken } from './jwt.js';
import { Errors } from '../../lib/errors.js';
import type { Role } from '@newvessel/shared';

const PUBLIC_PATH_PREFIXES = [
  '/auth/login',
  '/auth/register',
  '/internal/',
  '/mcp/',
  '/health',
];

function isPublic(url: string): boolean {
  return PUBLIC_PATH_PREFIXES.some(p => url === p || url.startsWith(p));
}

export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  const fromHeader = req.headers.authorization?.replace(/^Bearer /, '');
  const fromCookie = req.cookies?.token;
  const token = fromHeader || fromCookie;
  if (!token) throw Errors.unauthorized();
  try {
    req.user = await verifyUserToken(token);
  } catch {
    throw Errors.invalidToken();
  }
}

export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!req.user) throw Errors.unauthorized();
    if (!roles.includes(req.user.role)) throw Errors.forbidden();
  };
}

/**
 * 全局鉴权 hook:除白名单外都要 user JWT。
 * 白名单内的路由(login / internal / mcp)走自己的鉴权方式。
 */
export async function authPlugin(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    if (isPublic(req.url)) return;
    return requireAuth(req, reply);
  });
}
