import { db } from '../../db/client.js';
import { skills } from '../../db/schema.js';
import { and, eq, or } from 'drizzle-orm';
import { id as makeId } from '../../lib/id.js';
import { Errors } from '../../lib/errors.js';
import type { SkillCreate, SkillUpdate } from '@newvessel/shared';

export const skillService = {
  /** 列出当前租户可见的 Skill(自己 + public)。 */
  async list(tenantId: string) {
    return db.select().from(skills)
      .where(or(eq(skills.tenantId, tenantId), eq(skills.visibility, 'public')));
  },

  async get(tenantId: string, id: string) {
    const row = await db.query.skills.findFirst({
      where: and(
        eq(skills.id, id),
        or(eq(skills.tenantId, tenantId), eq(skills.visibility, 'public'))!,
      ),
    });
    if (!row) throw Errors.notFound('Skill');
    return row;
  },

  async create(tenantId: string, input: SkillCreate) {
    const skillId = makeId('skl');
    try {
      await db.insert(skills).values({
        id: skillId,
        tenantId,
        name: input.name,
        version: input.version,
        category: input.category,
        description: input.description,
        manifest: input.manifest as object,
        visibility: input.visibility,
      });
    } catch (err: any) {
      if (String(err.message).includes('UNIQUE')) {
        throw Errors.conflict(`Skill 已存在: ${input.name}@${input.version}`);
      }
      throw err;
    }
    return this.get(tenantId, skillId);
  },

  async update(tenantId: string, id: string, input: SkillUpdate) {
    const existing = await this.get(tenantId, id);
    if (existing.tenantId !== tenantId) throw Errors.forbidden();
    await db.update(skills)
      .set({
        category: input.category ?? existing.category,
        description: input.description ?? existing.description,
        manifest: (input.manifest ?? existing.manifest) as object,
        visibility: input.visibility ?? existing.visibility,
      })
      .where(and(eq(skills.id, id), eq(skills.tenantId, tenantId)));
    return this.get(tenantId, id);
  },

  async delete(tenantId: string, id: string) {
    // FK on agent_skills 是 RESTRICT;若被绑定则会报错
    try {
      await db.delete(skills).where(and(eq(skills.id, id), eq(skills.tenantId, tenantId)));
    } catch (err: any) {
      if (String(err.message).includes('FOREIGN KEY')) {
        throw Errors.conflict('Skill 仍被 Agent 绑定,先解除绑定再删除');
      }
      throw err;
    }
  },
};
