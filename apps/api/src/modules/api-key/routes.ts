/**
 * Admin Inner API:/apps/:appId/api-keys
 *  - GET    列表(可见字段不含 hash / plaintext)
 *  - POST   新建(响应里带 plaintext,**只显示一次**)
 *  - DELETE 撤销(置 revokedAt,不删行)
 *
 * 走平台 JWT 鉴权(req.user),admin / editor 可签发;admin 可撤销。
 */
import type { FastifyInstance } from 'fastify';
import { AppApiKeyCreateSchema } from '@newvessel/shared';
import { requireRole } from '../auth/plugin.js';
import { apiKeyService } from './service.js';

export async function apiKeyRoutes(app: FastifyInstance) {
  app.get('/apps/:appId/api-keys', async (req) => {
    const { appId } = req.params as { appId: string };
    return apiKeyService.list(req.user!.tid, appId);
  });

  app.post(
    '/apps/:appId/api-keys',
    { preHandler: requireRole('admin', 'editor') },
    async (req, reply) => {
      const { appId } = req.params as { appId: string };
      const body = AppApiKeyCreateSchema.parse(req.body);
      const created = await apiKeyService.create(req.user!.tid, appId, body.name);
      reply.code(201);
      return created;
    },
  );

  app.delete(
    '/apps/:appId/api-keys/:keyId',
    { preHandler: requireRole('admin') },
    async (req) => {
      const { appId, keyId } = req.params as { appId: string; keyId: string };
      return apiKeyService.revoke(req.user!.tid, appId, keyId);
    },
  );
}
