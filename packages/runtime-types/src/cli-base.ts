/**
 * BaseCliRuntime — 统一的 CLI + stream-json 适配器基类。
 *
 * 子类只实现差异:
 *   - command()                  — CLI 二进制名
 *   - args(req)                  — 启动参数
 *   - parseStreamEvent(line)     — 单行 JSON → RuntimeEvent
 *   - serializeUserMessage(msg)  — UserMessage → stdin JSON 行
 *   - capabilities()             — 能力声明
 */
import { spawn, type ChildProcess } from 'node:child_process';
import {
  RuntimeError,
  type AgentRuntime,
  type Capabilities,
  type RuntimeEvent,
  type SessionHandle,
  type StartSessionRequest,
  type UserMessage,
} from './index.js';

export interface MinimalLogger {
  debug?: (obj: object, msg?: string) => void;
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

interface SpawnedSession {
  sessionId: string;
  child: ChildProcess;
  stdoutBuffer: string;
  abortController: AbortController;
  /** 增量事件 queue + push/pull 信号(单消费者) */
  queue: RuntimeEvent[];
  resolveNext: (() => void) | null;
  exited: boolean;
}

export abstract class BaseCliRuntime implements AgentRuntime {
  protected sessions = new Map<string, SpawnedSession>();
  protected logger: MinimalLogger;

  constructor(logger?: MinimalLogger) {
    this.logger = logger ?? {
      info: () => {}, warn: console.warn, error: console.error,
    };
  }

  abstract name(): string;
  abstract command(): string;
  abstract args(req: StartSessionRequest): string[];
  /** 子类实现:把单行 stream-json 解析为一个 RuntimeEvent。返回 null 表示忽略该行。
   *  若一行需要拆成多个 RuntimeEvent,改用 parseStreamEvents 覆写。 */
  abstract parseStreamEvent(line: string): RuntimeEvent | null;
  /** 可覆写:把单行 stream-json 解析为多个 RuntimeEvent。默认实现包装 parseStreamEvent。 */
  parseStreamEvents(line: string): RuntimeEvent[] {
    const ev = this.parseStreamEvent(line);
    return ev ? [ev] : [];
  }
  abstract serializeUserMessage(msg: UserMessage): string;
  abstract capabilities(): Capabilities;

  /** 子类可覆盖,补充注入到子进程的环境变量(如 ANTHROPIC_API_KEY)。 */
  protected sessionEnv(_req: StartSessionRequest): Record<string, string> {
    return {};
  }

  /**
   * 构造子进程 env:
   *  1) 继承 process.env(必要 — PATH 等)
   *  2) 删除从 .env / dotenv 串进来的明显是 placeholder 的 LLM 凭据
   *     (避免 'sk-ant-...' 这种占位值覆盖 claude CLI 自己的登录配置)
   *  3) 叠加 sessionEnv(req)
   */
  protected buildSpawnEnv(req: StartSessionRequest): NodeJS.ProcessEnv {
    const inherited: NodeJS.ProcessEnv = { ...process.env };
    const k = inherited.ANTHROPIC_API_KEY?.trim() ?? '';
    if (!k || !k.startsWith('sk-ant-') || k.length < 30) {
      delete inherited.ANTHROPIC_API_KEY;
    }
    return { ...inherited, ...this.sessionEnv(req) };
  }

  async startSession(req: StartSessionRequest): Promise<SessionHandle> {
    const cmd = this.command();
    const args = this.args(req);

    let child: ChildProcess;
    try {
      const childEnv = this.buildSpawnEnv(req);
      child = spawn(this.command(), this.args(req), {
        cwd: req.workingDir,
        env: childEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      throw new RuntimeError('spawn_failed', `spawn ${this.command()} 失败: ${(err as Error).message}`, err);
    }

    const state: SpawnedSession = {
      sessionId: req.sessionId,
      child,
      stdoutBuffer: '',
      abortController: new AbortController(),
      queue: [],
      resolveNext: null,
      exited: false,
    };
    this.sessions.set(req.sessionId, state);

    const push = (ev: RuntimeEvent) => {
      state.queue.push(ev);
      if (state.resolveNext) {
        const r = state.resolveNext;
        state.resolveNext = null;
        r();
      }
    };

    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      state.stdoutBuffer += chunk;
      const lines = state.stdoutBuffer.split('\n');
      state.stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const evs = this.parseStreamEvents(trimmed);
          for (const ev of evs) push(ev);
        } catch (err) {
          this.logger.warn(
            { runtime: this.name(), sid: req.sessionId, line: trimmed.slice(0, 200), err: String(err) },
            'stream_parse_error',
          );
        }
      }
    });

    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => {
      this.logger.warn(
        { runtime: this.name(), sid: req.sessionId, text: chunk.slice(0, 1000) },
        'cli_stderr',
      );
    });

    child.on('exit', (code, signal) => {
      state.exited = true;
      this.logger.info(
        { runtime: this.name(), sid: req.sessionId, code, signal },
        'cli_exit',
      );
      // 退出 = 把缓冲剩余 flush + 推一个 done 让消费者退出循环
      const trailing = state.stdoutBuffer.trim();
      state.stdoutBuffer = '';
      if (trailing) {
        try {
          const evs = this.parseStreamEvents(trailing);
          for (const ev of evs) push(ev);
        } catch { /* ignore */ }
      }
      push({ type: 'done', reason: code === 0 ? 'stop' : 'error' });
    });

    child.on('error', (err) => {
      this.logger.error({ runtime: this.name(), sid: req.sessionId, err: String(err) }, 'cli_error');
      push({ type: 'error', code: 'spawn_failed', message: String(err) });
    });

    return { sessionId: req.sessionId, pid: child.pid };
  }

  async *sendMessage(sid: string, msg: UserMessage): AsyncIterable<RuntimeEvent> {
    const state = this.must(sid);
    if (state.exited) {
      yield { type: 'error', code: 'session_not_found', message: '子进程已退出' };
      return;
    }
    const line = this.serializeUserMessage(msg);
    state.child.stdin!.write(line + '\n');
    // 不关闭 stdin — close(sid) 时才关

    while (!state.abortController.signal.aborted) {
      while (state.queue.length > 0) {
        const ev = state.queue.shift()!;
        yield ev;
        if (ev.type === 'done') return;
      }
      if (state.exited) return;
      await new Promise<void>((resolve) => {
        state.resolveNext = resolve;
        // 一旦 abort 也唤醒
        const onAbort = () => {
          state.resolveNext = null;
          resolve();
        };
        state.abortController.signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  async interrupt(sid: string): Promise<void> {
    const s = this.sessions.get(sid);
    if (!s || s.exited) return;
    s.child.kill('SIGINT');
  }

  async close(sid: string): Promise<void> {
    const s = this.sessions.get(sid);
    if (!s) return;
    s.abortController.abort();
    if (!s.exited) {
      try { s.child.stdin?.end(); } catch { /* ignore */ }
      try { s.child.kill('SIGTERM'); } catch { /* ignore */ }
    }
    this.sessions.delete(sid);
  }

  protected must(sid: string): SpawnedSession {
    const s = this.sessions.get(sid);
    if (!s) throw new RuntimeError('session_not_found', sid);
    return s;
  }
}
