import { db } from '../../db/client.js';
import { messages, toolCalls, sessions } from '../../db/schema.js';
import { eq, sql } from 'drizzle-orm';
import { id as makeId } from '../../lib/id.js';
import { logger } from '../../lib/logger.js';

export const traceService = {
  async recordMessage(opts: {
    sessionId: string;
    role: 'user' | 'assistant' | 'tool' | 'system';
    agentAlias?: string | null;
    content: unknown;
  }) {
    try {
      await db.insert(messages).values({
        id: makeId('msg'),
        sessionId: opts.sessionId,
        role: opts.role,
        agentAlias: opts.agentAlias ?? null,
        content: opts.content as object,
      });
    } catch (err) {
      logger.warn({ err, sid: opts.sessionId }, 'trace_record_message_failed');
    }
  },

  async recordToolCall(opts: {
    sessionId: string;
    agentAlias: string;
    skillId?: string | null;
    toolName: string;
    input: unknown;
    output: unknown;
    status: 'ok' | 'error' | 'denied';
    durationMs?: number;
    costUsd?: string | null;
  }) {
    try {
      await db.insert(toolCalls).values({
        id: makeId('tc'),
        sessionId: opts.sessionId,
        agentAlias: opts.agentAlias,
        skillId: opts.skillId ?? null,
        toolName: opts.toolName,
        input: (opts.input ?? null) as object | null,
        output: (opts.output ?? null) as object | null,
        status: opts.status,
        durationMs: opts.durationMs,
        costUsd: opts.costUsd ?? null,
      });
    } catch (err) {
      logger.warn({ err, sid: opts.sessionId }, 'trace_record_tool_call_failed');
    }
  },

  async accumulateUsage(sessionId: string, totalTokensDelta: number, costUsdDelta: number) {
    try {
      await db.update(sessions)
        .set({
          totalTokens: sql`coalesce(${sessions.totalTokens}, 0) + ${totalTokensDelta}`,
          totalCostUsd: sql`printf('%.6f', coalesce(cast(${sessions.totalCostUsd} as real), 0) + ${costUsdDelta})`,
        })
        .where(eq(sessions.id, sessionId));
    } catch (err) {
      logger.warn({ err, sid: sessionId }, 'trace_accumulate_usage_failed');
    }
  },
};
