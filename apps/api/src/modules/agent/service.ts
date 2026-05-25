import { db } from '../../db/client.js';
import { agents, agentSkills, skills } from '../../db/schema.js';
import { and, eq, inArray } from 'drizzle-orm';
import { id as makeId } from '../../lib/id.js';
import { Errors } from '../../lib/errors.js';
import type { AgentCreate, AgentUpdate, AgentSkillBinding, ClaudeBuiltinTool } from '@newvessel/shared';

export interface AgentWithSkills {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  model: string;
  systemPrompt: string;
  allowedTools: ClaudeBuiltinTool[];
  config: unknown;
  skills: Array<{
    skillId: string;
    name: string;
    version: string;
    versionSpec: string;
    config: unknown;
  }>;
}

async function assertSkillsAccessible(tenantId: string, bindings: AgentSkillBinding[]) {
  if (bindings.length === 0) return;
  const ids = bindings.map(b => b.skillId);
  const rows = await db.select().from(skills).where(inArray(skills.id, ids));
  for (const b of bindings) {
    const found = rows.find(r => r.id === b.skillId);
    if (!found) throw Errors.notFound(`Skill ${b.skillId}`);
    const visible = found.tenantId === tenantId || found.visibility === 'public';
    if (!visible) throw Errors.notFound(`Skill ${b.skillId}`);
  }
}

export const agentService = {
  async list(tenantId: string): Promise<AgentWithSkills[]> {
    const rows = await db.select().from(agents).where(eq(agents.tenantId, tenantId));
    if (rows.length === 0) return [];
    const bindings = await db.select({
      agentId: agentSkills.agentId,
      skillId: agentSkills.skillId,
      versionSpec: agentSkills.versionSpec,
      config: agentSkills.config,
      name: skills.name,
      version: skills.version,
    })
      .from(agentSkills)
      .innerJoin(skills, eq(agentSkills.skillId, skills.id))
      .where(inArray(agentSkills.agentId, rows.map(r => r.id)));

    return rows.map(r => ({
      ...r,
      allowedTools: r.allowedTools as ClaudeBuiltinTool[],
      skills: bindings
        .filter(b => b.agentId === r.id)
        .map(b => ({
          skillId: b.skillId,
          name: b.name,
          version: b.version,
          versionSpec: b.versionSpec,
          config: b.config,
        })),
    }));
  },

  async get(tenantId: string, id: string): Promise<AgentWithSkills> {
    const row = await db.query.agents.findFirst({
      where: and(eq(agents.id, id), eq(agents.tenantId, tenantId)),
    });
    if (!row) throw Errors.notFound('Agent');
    const bindings = await db.select({
      skillId: agentSkills.skillId,
      versionSpec: agentSkills.versionSpec,
      config: agentSkills.config,
      name: skills.name,
      version: skills.version,
    })
      .from(agentSkills)
      .innerJoin(skills, eq(agentSkills.skillId, skills.id))
      .where(eq(agentSkills.agentId, id));
    return { ...row, allowedTools: row.allowedTools as ClaudeBuiltinTool[], skills: bindings };
  },

  async create(tenantId: string, input: AgentCreate): Promise<AgentWithSkills> {
    await assertSkillsAccessible(tenantId, input.skills);
    const agentId = makeId('agt');

    try {
      db.transaction((tx) => {
        tx.insert(agents).values({
          id: agentId,
          tenantId,
          name: input.name,
          description: input.description,
          model: input.model,
          systemPrompt: input.systemPrompt,
          allowedTools: input.allowedTools,
          config: input.config as object | null,
        }).run();
        for (const b of input.skills) {
          tx.insert(agentSkills).values({
            agentId,
            skillId: b.skillId,
            versionSpec: b.versionSpec,
            config: (b.config ?? null) as object | null,
          }).run();
        }
      });
    } catch (err: any) {
      if (String(err.message).includes('UNIQUE')) {
        throw Errors.conflict(`Agent name 已存在: ${input.name}`);
      }
      throw err;
    }
    return this.get(tenantId, agentId);
  },

  async update(tenantId: string, id: string, input: AgentUpdate): Promise<AgentWithSkills> {
    const existing = await this.get(tenantId, id);
    if (input.skills) await assertSkillsAccessible(tenantId, input.skills);

    db.transaction((tx) => {
      tx.update(agents).set({
        description: input.description ?? existing.description,
        model: input.model ?? existing.model,
        systemPrompt: input.systemPrompt ?? existing.systemPrompt,
        allowedTools: input.allowedTools ?? existing.allowedTools,
        config: (input.config ?? existing.config) as object | null,
      })
        .where(and(eq(agents.id, id), eq(agents.tenantId, tenantId)))
        .run();

      if (input.skills) {
        // 全量替换 skill 绑定
        tx.delete(agentSkills).where(eq(agentSkills.agentId, id)).run();
        for (const b of input.skills) {
          tx.insert(agentSkills).values({
            agentId: id,
            skillId: b.skillId,
            versionSpec: b.versionSpec,
            config: (b.config ?? null) as object | null,
          }).run();
        }
      }
    });
    return this.get(tenantId, id);
  },

  async delete(tenantId: string, id: string) {
    try {
      // 必须先确认存在 + 属于本租户
      await this.get(tenantId, id);
      await db.delete(agents).where(and(eq(agents.id, id), eq(agents.tenantId, tenantId)));
    } catch (err: any) {
      if (String(err.message).includes('FOREIGN KEY')) {
        throw Errors.conflict('Agent 被 App 引用,先从 App 移除再删除');
      }
      throw err;
    }
  },
};
