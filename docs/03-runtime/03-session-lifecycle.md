# 03-runtime / 03 — Session 生命周期

## Session 状态机

```mermaid
stateDiagram-v2
  [*] --> pending: create()
  pending --> running: start()
  running --> running: send(msg)
  running --> completed: done(natural)
  running --> failed: error / timeout / limit / killed
  completed --> [*]
  failed --> [*]
```

| 状态 | 含义 |
|---|---|
| `pending` | DB 行已建,子进程还没起 |
| `running` | 子进程运行中,可收发消息 |
| `completed` | 主管自然结束,产出已落 |
| `failed` | 异常退出 / 超限 / 被强杀 |

> MVP 不实现 `paused/resume`(中断后由用户重新发起新 session)。v2 引入 Temporal 时再加。

---

## 启动一个 Session(完整链路)

```typescript
// apps/api/src/modules/session/manager.ts
import { ClaudeCodeRuntime } from '../runtime/claude-code';
import { materializeApp } from './composer';
import { signSessionToken } from '../auth/session-token';
import { db } from '../../db/client';
import { sessions } from '../../db/schema';
import { nanoid } from 'nanoid';
import { mkdir } from 'fs/promises';
import path from 'path';
import { EventEmitter } from 'events';
import { eq } from 'drizzle-orm';

export interface RunningSession {
  sid: string;
  tenantId: string;
  emitter: EventEmitter;       // SSE 客户端订阅这里
  abortController: AbortController;
  startedAt: number;
  costUsdAccum: number;
  turnCount: number;
}

export class SessionManager {
  private running = new Map<string, RunningSession>();

  constructor(private runtime: AgentRuntime) {}

  // 启动 — 不接收用户消息,只把 session 跑起来
  async start(opts: { tenantId: string; userId: string; appId: string }) {
    const sid = nanoid();
    const workingDir = path.resolve(`./runtime-fs/${opts.tenantId}/${sid}`);
    await mkdir(workingDir, { recursive: true });

    const app = await appService.getWithAgents(opts.appId, opts.tenantId);

    const sessionToken = await signSessionToken(sid, opts.tenantId);
    await materializeApp(workingDir, app, sid, sessionToken);

    await db.insert(sessions).values({
      id: sid,
      tenantId: opts.tenantId,
      userId: opts.userId,
      appId: opts.appId,
      status: 'pending',
      workingDir,
    });

    const handle = await this.runtime.startSession({
      sessionId: sid,
      workingDir,
      app,
      permissions: derivePermissions(app),
      hooks: makeHookPolicy(sid),
      limits: app.config?.limits ?? { maxTurns: 30, maxCostUsd: 5, timeoutSeconds: 1800 },
      tenant: { id: opts.tenantId },
    });

    await db.update(sessions)
      .set({ status: 'running', pid: handle.pid })
      .where(eq(sessions.id, sid));

    const rs: RunningSession = {
      sid,
      tenantId: opts.tenantId,
      emitter: new EventEmitter(),
      abortController: new AbortController(),
      startedAt: Date.now(),
      costUsdAccum: 0,
      turnCount: 0,
    };
    this.running.set(sid, rs);

    logger.info({ msg: 'session_started', sid, appId: opts.appId, pid: handle.pid });
    return sid;
  }

  // 异步派发消息 — POST /sessions/:id/messages 调用此方法,立即返回 202
  // 实际事件流通过 emitter 推送给 SSE 订阅者
  async sendMessageAsync(sid: string, text: string) {
    const rs = this.must(sid);
    void this.runMessageLoop(rs, text);    // fire-and-forget
  }

  private async runMessageLoop(rs: RunningSession, text: string) {
    const limits = await this.getLimits(rs.sid);
    try {
      for await (const ev of this.runtime.sendMessage(rs.sid, { text })) {
        // 限额监控
        if (ev.type === 'usage')         rs.costUsdAccum += ev.costUsd;
        if (ev.type === 'subagent_end')  rs.turnCount += 1;
        const breach = this.checkLimit(rs, limits);
        if (breach) {
          rs.emitter.emit('event', { type: 'error', code: 'limit_breached', message: breach });
          await this.stop(rs.sid, 'limit');
          return;
        }

        // trace 异步写库,不阻塞流
        traceService.handleEventAsync(rs.sid, ev);

        // 推给 SSE 订阅者
        rs.emitter.emit('event', ev);
      }
    } catch (err) {
      logger.error({ err, msg: 'runtime_error', sid: rs.sid });
      rs.emitter.emit('event', { type: 'error', code: 'runtime_error', message: String(err) });
      await this.stop(rs.sid, 'error');
    }
  }

  // SSE 路由订阅事件流
  subscribe(sid: string): AsyncIterable<RuntimeEvent | SseControlEvent> {
    const rs = this.must(sid);
    return iteratorFromEmitter(rs.emitter, 'event', rs.abortController.signal);
  }

  async stop(sid: string, reason: 'user' | 'limit' | 'error' | 'natural') {
    const rs = this.running.get(sid);
    if (!rs) return;
    rs.abortController.abort();
    await this.runtime.close(sid);

    // 清缓存
    skillsCache.deleteByPrefix(`${sid}::`);

    await db.update(sessions)
      .set({
        status: reason === 'natural' || reason === 'user' ? 'completed' : 'failed',
        endedAt: new Date(),
        totalCostUsd: String(rs.costUsdAccum),
      })
      .where(eq(sessions.id, sid));

    rs.emitter.emit('event', { type: 'done', reason });
    rs.emitter.removeAllListeners();
    this.running.delete(sid);
    logger.info({ msg: 'session_stopped', sid, reason });
  }

  private must(sid: string): RunningSession {
    const rs = this.running.get(sid);
    if (!rs) throw new RuntimeError('session_not_found', sid);
    return rs;
  }

  private checkLimit(rs: RunningSession, limits: ResourceLimits): string | null {
    if (rs.turnCount > limits.maxTurns)                 return 'max_turns';
    if (rs.costUsdAccum > limits.maxCostUsd)            return 'max_cost';
    if ((Date.now() - rs.startedAt) / 1000 > limits.timeoutSeconds) return 'timeout';
    return null;
  }

  private async getLimits(sid: string): Promise<ResourceLimits> {
    // 从 session.app.config 读取,启动时已固化
    return /* ... */;
  }
}
```

**关键变化**(对照早期版):
- `start()` 只起进程,**不接收消息**
- `sendMessageAsync(sid, text)` 启动后台 message loop;立即返回(API 路由可立即 202)
- `subscribe(sid)` 返回 `AsyncIterable`,SSE 路由可直接迭代
- `runMessageLoop` 内做 trace 异步写、限额监控、错误处理

`iteratorFromEmitter` 实现:

```typescript
async function* iteratorFromEmitter(
  emitter: EventEmitter,
  eventName: string,
  signal: AbortSignal,
): AsyncIterable<unknown> {
  const queue: unknown[] = [];
  let resolve: ((v: void) => void) | null = null;
  const handler = (ev: unknown) => {
    queue.push(ev);
    resolve?.();
    resolve = null;
  };
  emitter.on(eventName, handler);
  try {
    while (!signal.aborted) {
      while (queue.length) yield queue.shift();
      await new Promise<void>(r => { resolve = r; });
    }
  } finally {
    emitter.off(eventName, handler);
  }
}
```

---

## API 路由

```typescript
// apps/api/src/modules/session/routes.ts
import { requireAuth } from '../auth/plugin';

// 启动 session(可同时附带首条消息)
fastify.post('/sessions', { preHandler: requireAuth }, async (req, reply) => {
  const { appId, message } = req.body as { appId: string; message?: string };
  const user = (req as any).user;
  const sid = await sessionManager.start({ tenantId: user.tid, userId: user.uid, appId });
  if (message) await sessionManager.sendMessageAsync(sid, message);
  reply.code(201).send({ sessionId: sid });
});

// 追加消息(返回 202,不在响应里返回事件)
fastify.post('/sessions/:id/messages', { preHandler: requireAuth }, async (req, reply) => {
  const { id } = req.params as { id: string };
  const { text } = req.body as { text: string };
  await assertSessionOwnedBy(id, (req as any).user);
  await sessionManager.sendMessageAsync(id, text);
  reply.code(202).send({ accepted: true });
});

// SSE 流式订阅事件
fastify.get('/sessions/:id/stream', { preHandler: requireAuth }, async (req, reply) => {
  const { id } = req.params as { id: string };
  await assertSessionOwnedBy(id, (req as any).user);

  reply.raw.setHeader('Content-Type', 'text/event-stream');
  reply.raw.setHeader('Cache-Control', 'no-cache');
  reply.raw.setHeader('X-Accel-Buffering', 'no');     // nginx 关 buffering 兜底
  reply.raw.flushHeaders();

  // 30s 心跳 — 防代理超时关连接
  const heartbeat = setInterval(() => {
    reply.raw.write(`:heartbeat\n\n`);
  }, 30_000);

  let id_seq = 0;
  try {
    for await (const ev of sessionManager.subscribe(id)) {
      const data = JSON.stringify(ev);
      reply.raw.write(`id: ${++id_seq}\n`);
      reply.raw.write(`event: ${(ev as any).type}\n`);
      reply.raw.write(`data: ${data}\n\n`);
    }
  } finally {
    clearInterval(heartbeat);
    reply.raw.end();
  }
});
```

**SSE 协议约定**:
- `event:` 字段 = `RuntimeEvent.type`(`text_delta` / `tool_use` / `subagent_start` / ...)
- `data:` 字段 = 完整事件 JSON
- `id:` 自增序号(reconnect 时浏览器自动带 `Last-Event-ID` header,平台 v2 可基于此恢复)
- 每 30s 一个 `:heartbeat\n\n` 注释行,防 nginx / CloudFlare 关连接

---

## Hook 协议(关键)

Claude Code 的 hook 协议(经实测确认):

| Hook 行为 | 实现方式 |
|---|---|
| 放行(默认) | exit code 0,stdout 空 |
| 阻止工具调用 | exit code 0 + stdout JSON `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`,**或** exit code 2 + stderr 写原因 |
| 错误(非阻止) | exit code 非 0 非 2 — Claude Code 视为 hook 错误,工具调用仍继续 |

> ⚠️ **早期版本误用 `curl -sf`** — `-sf` 让 curl 在 4xx/5xx 失败时 exit 非 0,且永远不输出响应体到 stdout,**两种 deny 信号都失效**。

正确做法:用 wrapper 脚本 `apps/api/scripts/hook-wrapper.sh`(详见 [04-composer.md](04-composer.md)),它读 platform 响应判断是否要 deny。

平台 hook endpoint 的响应约定:

```typescript
// apps/api/src/modules/trace/hook-routes.ts
fastify.post('/internal/hooks/pretooluse', async (req, reply) => {
  const sessionToken = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const session = await verifySessionToken(sessionToken).catch(() => null);
  if (!session) return reply.code(401).send({});

  const payload = req.body as PreToolUsePayload;
  // Claude Code 传:tool_name, tool_input, agent_alias?(若是 subagent)等
  const decision = await pretoolGuard.check(session.sid, payload);
  if (decision.block) {
    return reply.send({ decision: 'block', reason: decision.reason });
    // wrapper 脚本读到这个,转译为 Claude Code 期望的 hookSpecificOutput JSON
  }
  return reply.send({});           // 放行
});

fastify.post('/internal/hooks/posttooluse', async (req, reply) => {
  // 异步落 trace,绝不返 deny(已经发生过的事)
  void traceService.recordPostToolUse(payload);
  return reply.send({});
});

fastify.post('/internal/hooks/stop', async (req, reply) => {
  // session 自然结束信号
  void sessionManager.stop(session.sid, 'natural');
  return reply.send({});
});
```

---

## 终止条件汇总

| 条件 | 触发 | 转换到 |
|---|---|---|
| `maxTurns` 超限 | message loop 监控 `turnCount` | `failed` (limit) |
| `maxCostUsd` 超限 | usage 事件累加 | `failed` (limit) |
| `timeoutSeconds` 超限 | 每事件检查 wall clock | `failed` (limit) |
| Runtime 抛异常 | message loop catch | `failed` (error) |
| 主管自然结束 | Stop hook 触发 | `completed` (natural) |
| 用户手动停止 | DELETE /sessions/:id | `completed` (user) |
| 进程 kill | SessionManager 启动时巡检 zombie | `failed` (error) |

---

## 工作目录策略

```
runtime-fs/<tenantId>/<sid>/
├── .mcp.json                       # Composer 物化
├── .claude/                        # Composer 物化
└── workspace/                      # Agent 工作区(主管 Read/Write 落到这)
```

**保留策略**(MVP):
- 默认 session 结束后保留 7 天,过期清理
- 用户可在 UI 手动归档(打 zip 落本地存档目录)— v2

---

## 异常恢复(MVP 简化)

| 场景 | MVP 处理 |
|---|---|
| Claude Code 进程崩溃 | session 标 `failed`;不自动重启 |
| 平台 API 重启 | 启动时扫所有 `running` session → 标 `failed`,kill 失联 PID |
| Skill 执行异常 | tool_call 记 `error`;Claude Code 自决定下一步 |
| 网络抖动 | LLM 调用由 Claude Code 内部重试 |

> v2 才考虑断线续传 / checkpoint。MVP 失败就失败,用户重新发起。
