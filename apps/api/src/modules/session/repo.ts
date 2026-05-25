/**
 * Per-session repo:从 DB 加载某个 alias 在该 session 下绑定的 Skills(含 manifest)。
 * MCP server 与 hook handler 用此函数把 alias → skill list 反查出来。
 */
import { db } from '../../db/client.js';
import { sessions, appAgents, agentSkills, skills } from '../../db/schema.js';
import { and, eq } from 'drizzle-orm';
import type { SkillManifest } from '@newvessel/shared';

export interface SessionAgentSkill {
  skillId: string;
  name: string;
  version: string;
  versionSpec: string;
  description: string | null;
  manifest: SkillManifest;
  binding: Record<string, unknown> | null;
  agentId: string;
  tenantId: string;
}

export async function sessionInfo(sessionId: string) {
  return db.query.sessions.findFirst({ where: eq(sessions.id, sessionId) });
}

export async function loadSessionAgentSkills(
  sessionId: string,
  alias: string,
): Promise<SessionAgentSkill[] | null> {
  const session = await sessionInfo(sessionId);
  if (!session) return null;

  const link = await db.query.appAgents.findFirst({
    where: and(eq(appAgents.appId, session.appId), eq(appAgents.alias, alias)),
  });
  if (!link) return null;

  const rows = await db.select({
    skillId: skills.id,
    name: skills.name,
    version: skills.version,
    description: skills.description,
    manifest: skills.manifest,
    versionSpec: agentSkills.versionSpec,
    config: agentSkills.config,
    tenantId: skills.tenantId,
  })
    .from(agentSkills)
    .innerJoin(skills, eq(agentSkills.skillId, skills.id))
    .where(eq(agentSkills.agentId, link.agentId));

  return rows.map(r => ({
    skillId: r.skillId,
    name: r.name,
    version: r.version,
    description: r.description,
    manifest: r.manifest as SkillManifest,
    versionSpec: r.versionSpec,
    binding: (r.config as Record<string, unknown> | null) ?? null,
    agentId: link.agentId,
    tenantId: r.tenantId,
  }));
}
