import type { FastifyInstance } from 'fastify';
import { SkillCreateSchema, SkillUpdateSchema } from '@newvessel/shared';
import { requireRole } from '../auth/plugin.js';
import { skillService } from './service.js';

export async function skillRoutes(app: FastifyInstance) {
  app.get('/skills', async (req) => {
    return skillService.list(req.user!.tid);
  });

  app.get('/skills/:id', async (req) => {
    const { id } = req.params as { id: string };
    return skillService.get(req.user!.tid, id);
  });

  app.post('/skills', { preHandler: requireRole('admin', 'editor') }, async (req, reply) => {
    const body = SkillCreateSchema.parse(req.body);
    const created = await skillService.create(req.user!.tid, body);
    reply.code(201);
    return created;
  });

  app.put('/skills/:id', { preHandler: requireRole('admin', 'editor') }, async (req) => {
    const { id } = req.params as { id: string };
    const body = SkillUpdateSchema.parse(req.body);
    return skillService.update(req.user!.tid, id, body);
  });

  app.delete('/skills/:id', { preHandler: requireRole('admin') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await skillService.delete(req.user!.tid, id);
    reply.code(204);
  });
}
