import type { FastifyInstance } from 'fastify';
import { AgentCreateSchema, AgentUpdateSchema } from '@newvessel/shared';
import { requireRole } from '../auth/plugin.js';
import { agentService } from './service.js';

export async function agentRoutes(app: FastifyInstance) {
  app.get('/agents', async (req) => {
    return agentService.list(req.user!.tid);
  });

  app.get('/agents/:id', async (req) => {
    const { id } = req.params as { id: string };
    return agentService.get(req.user!.tid, id);
  });

  app.post('/agents', { preHandler: requireRole('admin', 'editor') }, async (req, reply) => {
    const body = AgentCreateSchema.parse(req.body);
    const created = await agentService.create(req.user!.tid, body);
    reply.code(201);
    return created;
  });

  app.put('/agents/:id', { preHandler: requireRole('admin', 'editor') }, async (req) => {
    const { id } = req.params as { id: string };
    const body = AgentUpdateSchema.parse(req.body);
    return agentService.update(req.user!.tid, id, body);
  });

  app.delete('/agents/:id', { preHandler: requireRole('admin') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    await agentService.delete(req.user!.tid, id);
    reply.code(204);
  });
}
