import type { FastifyInstance } from 'fastify';
import { LoginSchema, RegisterBootstrapSchema } from '@newvessel/shared';
import { config } from '../../config.js';
import { signUserToken } from './jwt.js';
import { authService } from './service.js';
import { requireAuth } from './plugin.js';

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (req, reply) => {
    const body = LoginSchema.parse(req.body);
    const user = await authService.login(body.email, body.password);
    const token = await signUserToken({
      uid: user.id,
      tid: user.tenantId,
      role: user.role,
    });
    reply.setCookie('token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60,
      path: '/',
    });
    return {
      token,
      user: { id: user.id, email: user.email, role: user.role, tenantId: user.tenantId },
    };
  });

  app.post('/auth/logout', async (_req, reply) => {
    reply.clearCookie('token', { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: requireAuth }, async (req) => {
    return { user: req.user };
  });

  /** 首次部署 — 仅 users 表为空时可调。 */
  app.post('/auth/register', async (req) => {
    const body = RegisterBootstrapSchema.parse(req.body);
    const { tenantId, userId } = await authService.bootstrap({
      tenantName: body.tenantName,
      email: body.email,
      password: body.password,
    });
    return { tenantId, userId };
  });
}
