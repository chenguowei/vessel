/**
 * Session Manager:
 *   - 启动 / 停止 Claude Code 子进程
 *   - 接收用户消息,串接 RuntimeEvent → DB(trace) + EventEmitter(SSE)
 *   - 限额监控
 *
 * 单进程内存维护 running 表;进程重启后 in-memory 状态丢失,DB 中 running session 在启动巡检时标记 failed(error)。
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sessions } from '../../db/schema.js';
import { id as makeId } from '../../lib/id.js';
import { logger } from '../../lib/logger.js';
import { config } from '../../config.js';
import { signSessionToken } from '../auth/jwt.js';
import { Errors } from '../../lib/errors.js';
import type { RuntimeEvent } from '@newvessel/runtime-types';
import { ClaudeCodeRuntime } from '../runtime/claude-code.js';
import { appService } from '../app/service.js';
import { agentService, type AgentWithSkills } from '../agent/service.js';
import { materializeApp, type AppForCompose } from './composer.js';
import { traceService } from '../trace/service.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../..');
const RUNTIME_FS = path.join(REPO_ROOT, 'runtime-fs');

export function sessionWorkingDir(sessionId: string): string {
  // 当前 in-memory map 知道完整路径;此函数给 file-io skill 等用,基于 SessionManager 的真实 workingDir
  const rs = sessionManager.getRunning(sessionId);
  if (rs) return rs.workingDir;
  // fallback:不知道 tenantId,只能返回相对结构(运行时 file-io 期望 session 在跑)
  return path.join(RUNTIME_FS, '_unknown_', sessionId);
}

export function sessionWorkspaceDir(sessionId: string): string {
  return path.join(sessionWorkingDir(sessionId), 'workspace');
}

interface RunningSession {
  sid: string;
  tenantId: string;
  userId: string;
  appId: string;
  workingDir: string;
  emitter: EventEmitter;
  startedAt: number;
  costUsdAccum: number;
  tokenAccum: number;
  turnCount: number;
  limits: { maxTurns: number; maxCostUsd: number; timeoutSeconds: number };
  /** 限额超限时记录原因,用于 stop 路径区分 */
  breachReason?: 'max_turns' | 'max_cost' | 'timeout';
  /** Agent tool 调用的 toolId → 派遣的 subagent alias 映射;subagent 流式事件用 parentToolUseId 反查 */
  agentToolToAlias: Map<string, string>;
  /** 同一 alias(包括主管 = '_main')的 text_delta 累计缓冲;到 done 或下一次 tool_use 时 flush 入库 */
  textBuffers: Map<string, string>;
}

class SessionManager {
  private runtime = new ClaudeCodeRuntime();
  private running = new Map<string, RunningSession>();

  getRunning(sid: string): RunningSession | undefined {
    return this.running.get(sid);
  }

  async start(opts: {
    tenantId: string;
    userId: string;
    appId: string;
    /** portal 注入的 allowlist env(GH_TOKEN 等);仅 in-memory,不入 DB / trace / log。 */
    runtimeEnv?: Record<string, string>;
  }): Promise<string> {
    const appRow = await appService.get(opts.tenantId, opts.appId);

    // 加载完整 Agent(含 skills);composer 需要
    const memberAgents: AgentWithSkills[] = await Promise.all(
      appRow.agents.map(m => agentService.get(opts.tenantId, m.agentId)),
    );

    const orchAlias = appRow.agents.find(a => a.isOrchestrator)?.alias;
    if (!orchAlias) throw Errors.conflict('App 没有 orchestrator');

    const sid = makeId('ses');
    const workingDir = path.join(RUNTIME_FS, opts.tenantId, sid);
    await mkdir(workingDir, { recursive: true });

    const sessionToken = await signSessionToken(sid, opts.tenantId);

    const composeApp: AppForCompose = {
      id: appRow.id,
      name: appRow.name,
      description: appRow.description,
      orchestrationRules: appRow.orchestrationRules ?? null,
      config: appRow.config as AppForCompose['config'] | null,
      members: appRow.agents.map(m => {
        const agent = memberAgents.find(a => a.id === m.agentId)!;
        return {
          alias: m.alias,
          isOrchestrator: m.isOrchestrator,
          agent,
        };
      }),
    };

    await materializeApp({
      workingDir,
      app: composeApp,
      sessionId: sid,
      sessionToken,
      apiUrl: `http://127.0.0.1:${config.PORT}`,
      hookWrapperPath: path.resolve(REPO_ROOT, config.HOOK_WRAPPER_PATH),
    });

    await db.insert(sessions).values({
      id: sid,
      tenantId: opts.tenantId,
      userId: opts.userId,
      appId: opts.appId,
      status: 'pending',
      workingDir,
    });

    const limitsRaw = (composeApp.config ?? {}) as any;
    const limits = {
      maxTurns: Number(limitsRaw.maxTurns ?? 30),
      maxCostUsd: Number(limitsRaw.maxCostUsd ?? 5),
      timeoutSeconds: Number(limitsRaw.timeoutSeconds ?? 1800),
    };

    let pid: number | undefined;
    try {
      const handle = await this.runtime.startSession({
        sessionId: sid,
        workingDir,
        app: {
          id: appRow.id,
          name: appRow.name,
          agents: composeApp.members.map(m => ({
            agentId: m.agent.id,
            alias: m.alias,
            isOrchestrator: m.isOrchestrator,
            model: m.agent.model,
          })),
        },
        permissions: { allow: ['*'] },
        hooks: {},
        limits,
        tenant: { id: opts.tenantId },
        runtimeEnv: opts.runtimeEnv,
      });
      pid = handle.pid;
    } catch (err) {
      await db.update(sessions).set({ status: 'failed' }).where(eq(sessions.id, sid));
      throw err;
    }

    await db.update(sessions).set({ status: 'running', pid: pid ?? null }).where(eq(sessions.id, sid));

    const rs: RunningSession = {
      sid,
      tenantId: opts.tenantId,
      userId: opts.userId,
      appId: opts.appId,
      workingDir,
      emitter: new EventEmitter(),
      startedAt: Date.now(),
      costUsdAccum: 0,
      tokenAccum: 0,
      turnCount: 0,
      limits,
      agentToolToAlias: new Map(),
      textBuffers: new Map(),
    };
    rs.emitter.setMaxListeners(50);
    this.running.set(sid, rs);

    logger.info({ sid, appId: opts.appId, pid }, 'session_started');
    return sid;
  }

  async sendMessageAsync(sid: string, text: string): Promise<void> {
    const rs = this.must(sid);
    await traceService.recordMessage({
      sessionId: sid,
      role: 'user',
      content: { text },
    });
    rs.emitter.emit('event', { type: 'user_message', text });
    void this.runMessageLoop(rs, text).catch((err: unknown) => {
      logger.error({ err, sid }, 'message_loop_unhandled');
    });
  }

  private async runMessageLoop(rs: RunningSession, text: string) {
    try {
      for await (const ev of this.runtime.sendMessage(rs.sid, { text })) {
        // 关键:把 parentToolUseId → agentAlias,放到事件里给前端用
        const enriched = this.enrichEvent(rs, ev);
        await this.processEvent(rs, enriched);
        this.checkLimits(rs);
        if (rs.breachReason) {
          rs.emitter.emit('event', { type: 'error', code: 'limit_breached', message: rs.breachReason });
          await this.stop(rs.sid, 'limit');
          return;
        }
        rs.emitter.emit('event', enriched);
        if (enriched.type === 'done') return;
      }
    } catch (err) {
      logger.error({ err, sid: rs.sid }, 'runtime_loop_error');
      rs.emitter.emit('event', { type: 'error', code: 'runtime_error', message: String((err as Error).message ?? err) });
      await this.stop(rs.sid, 'error');
    }
  }

  /** Agent tool 调用建立 toolId → alias 映射;后续 subagent 流式事件靠 parentToolUseId 回填 alias。 */
  private enrichEvent(rs: RunningSession, ev: RuntimeEvent): RuntimeEvent {
    // 主管派 subagent:Agent tool_use 事件,input.subagent_type = 'researcher' 等
    if (ev.type === 'tool_use' && ev.name === 'Agent') {
      const inp = ev.input as any;
      const alias = inp?.subagent_type;
      if (typeof alias === 'string' && alias.length > 0) {
        rs.agentToolToAlias.set(ev.toolId, alias);
        // 合成 subagent_start 事件
        rs.emitter.emit('event', {
          type: 'subagent_start',
          alias,
          parentTaskId: ev.toolId,
          prompt: typeof inp?.prompt === 'string' ? inp.prompt : '',
        });
      }
    }
    // tool_result 回到 Agent 派遣 → 合成 subagent_end + 把 alias 回填给 tool_result 自身
    if (ev.type === 'tool_result') {
      const alias = rs.agentToolToAlias.get(ev.toolId);
      if (alias) {
        rs.emitter.emit('event', {
          type: 'subagent_end',
          alias,
          result: ev.output,
        });
        rs.agentToolToAlias.delete(ev.toolId);
        // 直接给 tool_result 也打上 agentAlias,trace 显示更清楚
        return { ...ev, agentAlias: alias } as RuntimeEvent;
      }
      // 非 Agent 派遣的 tool_result(MCP / builtin),用 parentToolUseId 反查它属于哪个 subagent
      const ptuid = (ev as any).parentToolUseId as string | undefined;
      if (ptuid) {
        const alias2 = rs.agentToolToAlias.get(ptuid);
        if (alias2) return { ...ev, agentAlias: alias2 } as RuntimeEvent;
      }
    }
    // parent_tool_use_id → alias(text_delta / tool_use)
    const ptuid = (ev as any).parentToolUseId as string | undefined;
    if (ptuid) {
      const alias = rs.agentToolToAlias.get(ptuid);
      if (alias && (ev.type === 'text_delta' || ev.type === 'tool_use')) {
        return { ...ev, agentAlias: alias };
      }
    }
    return ev;
  }

  private async processEvent(rs: RunningSession, ev: RuntimeEvent) {
    switch (ev.type) {
      case 'usage': {
        rs.costUsdAccum += ev.costUsd ?? 0;
        rs.tokenAccum += (ev.inputTokens ?? 0) + (ev.outputTokens ?? 0);
        await traceService.accumulateUsage(rs.sid, (ev.inputTokens ?? 0) + (ev.outputTokens ?? 0), ev.costUsd ?? 0);
        break;
      }
      case 'subagent_start':
      case 'subagent_end':
        rs.turnCount += 1;
        break;
      case 'tool_use':
        // 在工具调用前先 flush 上一段流式文本(同一 alias 的话)
        await this.flushTextBuffer(rs, ev.agentAlias ?? null);
        await traceService.recordMessage({
          sessionId: rs.sid,
          role: 'assistant',
          agentAlias: ev.agentAlias ?? null,
          content: ev,
        });
        break;
      case 'tool_result':
        await traceService.recordMessage({
          sessionId: rs.sid,
          role: 'tool',
          agentAlias: (ev as any).agentAlias ?? null,
          content: ev,
        });
        break;
      case 'text_delta': {
        const key = ev.agentAlias ?? '_main';
        rs.textBuffers.set(key, (rs.textBuffers.get(key) ?? '') + (ev.text ?? ''));
        break;
      }
      case 'done':
        // 一轮结束:把所有 alias 的累计文本 flush
        for (const alias of Array.from(rs.textBuffers.keys())) {
          await this.flushTextBuffer(rs, alias === '_main' ? null : alias);
        }
        break;
    }
  }

  private async flushTextBuffer(rs: RunningSession, agentAlias: string | null) {
    const key = agentAlias ?? '_main';
    const text = rs.textBuffers.get(key);
    if (!text) return;
    rs.textBuffers.delete(key);
    await traceService.recordMessage({
      sessionId: rs.sid,
      role: 'assistant',
      agentAlias,
      content: { type: 'text', text },
    });
  }

  private checkLimits(rs: RunningSession) {
    if (rs.turnCount > rs.limits.maxTurns) rs.breachReason = 'max_turns';
    else if (rs.costUsdAccum > rs.limits.maxCostUsd) rs.breachReason = 'max_cost';
    else if ((Date.now() - rs.startedAt) / 1000 > rs.limits.timeoutSeconds) rs.breachReason = 'timeout';
  }

  /**
   * SSE 订阅:返回 async iterator,会在 abortSignal aborted / session 结束时退出。
   */
  async *subscribe(sid: string, abortSignal: AbortSignal): AsyncIterable<RuntimeEvent | { type: 'user_message'; text: string }> {
    const rs = this.must(sid);
    const queue: any[] = [];
    let resolveNext: (() => void) | null = null;
    const onEvent = (ev: any) => {
      queue.push(ev);
      if (resolveNext) {
        const r = resolveNext;
        resolveNext = null;
        r();
      }
    };
    rs.emitter.on('event', onEvent);
    abortSignal.addEventListener('abort', () => {
      if (resolveNext) {
        const r = resolveNext;
        resolveNext = null;
        r();
      }
    }, { once: true });

    try {
      while (!abortSignal.aborted) {
        while (queue.length > 0) yield queue.shift();
        if (abortSignal.aborted) break;
        await new Promise<void>(r => { resolveNext = r; });
      }
    } finally {
      rs.emitter.off('event', onEvent);
    }
  }

  async stop(sid: string, reason: 'natural' | 'user' | 'limit' | 'error') {
    const rs = this.running.get(sid);
    if (!rs) {
      // 已停或不存在:仅更新 DB 状态(若仍是 running)
      await db.update(sessions)
        .set({
          status: reason === 'natural' || reason === 'user' ? 'completed' : 'failed',
          endedAt: new Date(),
        })
        .where(eq(sessions.id, sid));
      return;
    }
    try { await this.runtime.close(sid); } catch { /* ignore */ }

    rs.emitter.emit('event', { type: 'done', reason: reason === 'natural' ? 'stop' : reason });
    rs.emitter.removeAllListeners();

    await db.update(sessions)
      .set({
        status: reason === 'natural' || reason === 'user' ? 'completed' : 'failed',
        endedAt: new Date(),
        totalCostUsd: String(rs.costUsdAccum.toFixed(6)),
        totalTokens: rs.tokenAccum,
      })
      .where(eq(sessions.id, sid));

    this.running.delete(sid);
    logger.info({ sid, reason }, 'session_stopped');
  }

  /** 启动巡检:把上次进程退出时的 running session 全部标 failed。 */
  async reapZombies() {
    const orphans = await db.select().from(sessions).where(eq(sessions.status, 'running'));
    for (const s of orphans) {
      await db.update(sessions)
        .set({ status: 'failed', endedAt: new Date() })
        .where(eq(sessions.id, s.id));
      logger.warn({ sid: s.id }, 'session_zombie_marked_failed');
    }
  }

  private must(sid: string): RunningSession {
    const rs = this.running.get(sid);
    if (!rs) throw Errors.notFound(`session ${sid}`);
    return rs;
  }
}

export const sessionManager = new SessionManager();
