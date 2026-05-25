import type { FastifyInstance } from 'fastify';
import { AppCreateSchema, AppUpdateSchema } from '@newvessel/shared';
import { requireRole } from '../auth/plugin.js';
import { appService } from './service.js';

export async function appRoutes(app: FastifyInstance) {
  app.get('/apps', async (req) => {
    return appService.list(req.user!.tid);
  });

  app.get('/apps/:id', async (req) => {
    const { id } = req.params as { id: string };
    return appService.get(req.user!.tid, id);
  });

  app.post('/apps', { preHandler: requireRole('admin', 'editor') }, async (req, reply) => {
    const body = AppCreateSchema.parse(req.body);
    const created = await appService.create(req.user!.tid, body);
    reply.code(201);
    return created;
  });

  app.put('/apps/:id', { preHandler: requireRole('admin', 'editor') }, async (req) => {
    const { id } = req.params as { id: string };
    const body = AppUpdateSchema.parse(req.body);
    return appService.update(req.user!.tid, id, body);
  });

  app.delete('/apps/:id', { preHandler: requireRole('admin') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await appService.delete(req.user!.tid, id);
    reply.code(204);
  });
}
