import { db } from '../../db/client.js';
import { apps, appAgents, agents } from '../../db/schema.js';
import { and, eq, inArray } from 'drizzle-orm';
import { id as makeId } from '../../lib/id.js';
import { Errors } from '../../lib/errors.js';
import type { AppCreate, AppUpdate, AppAgentMember } from '@newvessel/shared';

async function assertAgentsOwned(tenantId: string, members: AppAgentMember[]) {
  const ids = Array.from(new Set(members.map(m => m.agentId)));
  const rows = await db.select().from(agents).where(inArray(agents.id, ids));
  for (const m of members) {
    const found = rows.find(r => r.id === m.agentId);
    if (!found) throw Errors.notFound(`Agent ${m.agentId}`);
    if (found.tenantId !== tenantId) throw Errors.notFound(`Agent ${m.agentId}`);
  }
}

export const appService = {
  async list(tenantId: string) {
    const rows = await db.select().from(apps).where(eq(apps.tenantId, tenantId));
    if (rows.length === 0) return [];
    const links = await db.select({
      appId: appAgents.appId,
      agentId: appAgents.agentId,
      alias: appAgents.alias,
      isOrchestrator: appAgents.isOrchestrator,
      agentName: agents.name,
    })
      .from(appAgents)
      .innerJoin(agents, eq(appAgents.agentId, agents.id))
      .where(inArray(appAgents.appId, rows.map(r => r.id)));

    return rows.map(r => ({
      ...r,
      agents: links.filter(l => l.appId === r.id).map(l => ({
        agentId: l.agentId,
        alias: l.alias,
        isOrchestrator: l.isOrchestrator,
        agentName: l.agentName,
      })),
    }));
  },

  async get(tenantId: string, id: string) {
    const row = await db.query.apps.findFirst({
      where: and(eq(apps.id, id), eq(apps.tenantId, tenantId)),
    });
    if (!row) throw Errors.notFound('App');
    const links = await db.select({
      agentId: appAgents.agentId,
      alias: appAgents.alias,
      isOrchestrator: appAgents.isOrchestrator,
      agentName: agents.name,
    })
      .from(appAgents)
      .innerJoin(agents, eq(appAgents.agentId, agents.id))
      .where(eq(appAgents.appId, id));
    return { ...row, agents: links };
  },

  async create(tenantId: string, input: AppCreate) {
    await assertAgentsOwned(tenantId, input.agents);
    const appId = makeId('app');
    try {
      db.transaction((tx) => {
        tx.insert(apps).values({
          id: appId,
          tenantId,
          name: input.name,
          description: input.description,
          orchestrationKind: input.orchestrationKind,
          orchestrationRules: input.orchestrationRules,
          config: input.config as object | undefined,
        }).run();
        for (const m of input.agents) {
          tx.insert(appAgents).values({
            appId,
            agentId: m.agentId,
            alias: m.alias,
            isOrchestrator: m.isOrchestrator,
          }).run();
        }
      });
    } catch (err: any) {
      if (String(err.message).includes('UNIQUE')) {
        throw Errors.conflict(`App name 已存在: ${input.name}`);
      }
      throw err;
    }
    return this.get(tenantId, appId);
  },

  async update(tenantId: string, id: string, input: AppUpdate) {
    const existing = await this.get(tenantId, id);
    if (input.agents) await assertAgentsOwned(tenantId, input.agents);

    db.transaction((tx) => {
      tx.update(apps).set({
        description: input.description ?? existing.description,
        orchestrationKind: input.orchestrationKind ?? existing.orchestrationKind,
        orchestrationRules: input.orchestrationRules ?? existing.orchestrationRules,
        config: (input.config ?? existing.config) as object | undefined,
      })
        .where(and(eq(apps.id, id), eq(apps.tenantId, tenantId)))
        .run();

      if (input.agents) {
        tx.delete(appAgents).where(eq(appAgents.appId, id)).run();
        for (const m of input.agents) {
          tx.insert(appAgents).values({
            appId: id,
            agentId: m.agentId,
            alias: m.alias,
            isOrchestrator: m.isOrchestrator,
          }).run();
        }
      }
    });
    return this.get(tenantId, id);
  },

  async delete(tenantId: string, id: string) {
    await this.get(tenantId, id);
    await db.delete(apps).where(and(eq(apps.id, id), eq(apps.tenantId, tenantId)));
  },
};
