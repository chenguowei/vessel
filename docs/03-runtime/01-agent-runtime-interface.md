# 03-runtime / 01 — AgentRuntime 接口

## 为什么 v1 就要有抽象接口

虽然 MVP 只用 Claude Code 一个 Runtime,接口仍然抽象一层 —— **避免 Claude Code 调用散落到各处**,并且为 v2 加 Codex / Hermes 留好接缝。

> 设计原则:**业务模块只 import `AgentRuntime`,不直接 import claude 相关的库或 spawn 命令**。

---

## 接口定义

```typescript
// packages/runtime-types/src/runtime.ts
import type { Readable } from 'stream';

export interface AgentRuntime {
  startSession(req: StartSessionRequest): Promise<SessionHandle>;
  sendMessage(sid: string, msg: UserMessage): AsyncIterable<RuntimeEvent>;
  interrupt(sid: string): Promise<void>;
  close(sid: string): Promise<void>;
  capabilities(): Capabilities;
}

export interface StartSessionRequest {
  sessionId:    string;
  workingDir:   string;                   // .claude/ 已物化
  app:          AppSpec;                  // 含主管 + 成员 + 编排准则
  permissions:  PermissionPolicy;
  hooks:        HookPolicy;
  limits:       ResourceLimits;
  tenant:       TenantContext;
}

export interface SessionHandle {
  sessionId: string;
  pid?:      number;                      // 子进程 PID(Claude Code 实现独有)
}

export type UserMessage = { text: string; meta?: Record<string, unknown> };

export interface ResourceLimits {
  maxTurns:       number;
  maxCostUsd:     number;
  timeoutSeconds: number;
}

export interface Capabilities {
  subagents:        boolean;
  hooks:            string[];             // 支持的 hook 事件名
  fileSystem:       boolean;
  bash:             boolean;
  streamingTokens:  boolean;
  maxContextTokens: number;
  models:           string[];
  memory:           boolean;               // 是否支持 frontmatter `memory: user/project/local`
  mcpServers:       boolean;               // 是否支持 MCP server
  skillsField:      boolean;               // 是否支持 frontmatter `skills:` 预加载
}
```

---

## BaseCliRuntime — 统一 CLI 适配器基类

> **平台所有 Runtime adapter 都通过 CLI 子进程 + stream-json IO 集成**(见 [ADR-0000 Decision 2](../05-adr/0000-agent-runtime-strategy.md))。这意味着 95% 的逻辑可以提到 `BaseCliRuntime` 基类,具体 runtime 只实现差异部分。

```typescript
// packages/runtime-types/src/cli-base.ts
import { spawn, ChildProcess } from 'node:child_process';

interface SpawnedSession {
  sessionId: string;
  child: ChildProcess;
  stdoutBuffer: string;        // 增量解析 stream-json 的缓冲
  abortController: AbortController;
  capabilities: Capabilities;
}

export abstract class BaseCliRuntime implements AgentRuntime {
  protected sessions = new Map<string, SpawnedSession>();

  // ========== 子类必须实现:adapter 之间的差异 ==========

  /** runtime 名(便于日志、capability 错误信息) */
  abstract name(): string;

  /** CLI 二进制名,如 'claude' / 'codex' / 'cursor-agent' */
  abstract command(): string;

  /** 构造 CLI 启动参数 */
  abstract args(req: StartSessionRequest): string[];

  /** 把单行 stream-json 解析为统一 RuntimeEvent;返回 null 表示忽略该行 */
  abstract parseStreamEvent(line: string): RuntimeEvent | null;

  /** 把用户消息序列化为该 runtime 期望的 stdin JSON 行 */
  abstract serializeUserMessage(msg: UserMessage): string;

  /** runtime 能力声明 */
  abstract capabilities(): Capabilities;

  // ========== 基类提供:进程生命周期 + IO ==========

  async startSession(req: StartSessionRequest): Promise<SessionHandle> {
    const child = spawn(this.command(), this.args(req), {
      cwd: req.workingDir,
      env: { ...process.env, ...this.sessionEnv(req) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const state: SpawnedSession = {
      sessionId: req.sessionId,
      child,
      stdoutBuffer: '',
      abortController: new AbortController(),
      capabilities: this.capabilities(),
    };
    this.sessions.set(req.sessionId, state);

    child.stderr!.on('data', (buf) =>
      logger.warn({ runtime: this.name(), sid: req.sessionId, msg: 'stderr', text: buf.toString() }),
    );
    child.on('exit', (code, signal) =>
      logger.info({ runtime: this.name(), sid: req.sessionId, msg: 'exit', code, signal }),
    );

    return { sessionId: req.sessionId, pid: child.pid };
  }

  async *sendMessage(sid: string, msg: UserMessage): AsyncIterable<RuntimeEvent> {
    const state = this.must(sid);
    state.child.stdin!.write(this.serializeUserMessage(msg) + '\n');
    // 不关闭 stdin — close(sid) 时才关

    yield* this.readStreamEvents(state);
  }

  async interrupt(sid: string): Promise<void> {
    this.sessions.get(sid)?.child.kill('SIGINT');
  }

  async close(sid: string): Promise<void> {
    const state = this.sessions.get(sid);
    if (!state) return;
    state.abortController.abort();
    state.child.stdin!.end();
    state.child.kill('SIGTERM');
    this.sessions.delete(sid);
  }

  // ========== 子类可覆盖:扩展点 ==========

  /** 注入到子进程的环境变量。子类可覆盖,例如把 ANTHROPIC_API_KEY 之外的密钥也加进来。 */
  protected sessionEnv(req: StartSessionRequest): Record<string, string> {
    return {};
  }

  // ========== 内部:行式 stream-json 解析 ==========

  private async *readStreamEvents(state: SpawnedSession): AsyncIterable<RuntimeEvent> {
    const reader = state.child.stdout![Symbol.asyncIterator]();
    while (!state.abortController.signal.aborted) {
      const { value, done } = await reader.next();
      if (done) break;
      state.stdoutBuffer += value.toString();

      // 按 '\n' 切行;最后一段(可能不完整)留在 buffer 里下一轮处理
      const lines = state.stdoutBuffer.split('\n');
      state.stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const ev = this.parseStreamEvent(line);
          if (ev) yield ev;
        } catch (err) {
          logger.warn({ runtime: this.name(), msg: 'stream_parse_error', line: line.slice(0, 200), err });
        }
      }
    }
  }

  protected must(sid: string): SpawnedSession {
    const s = this.sessions.get(sid);
    if (!s) throw new RuntimeError('session_not_found', sid);
    return s;
  }
}
```

### 子类只实现差异

```typescript
// apps/api/src/modules/runtime/claude-code-cli.ts
export class ClaudeCodeRuntime extends BaseCliRuntime {
  name() { return 'claude-code'; }
  command() { return 'claude'; }

  args(req: StartSessionRequest): string[] {
    return [
      '-p',                                              // 关键:print 模式 + stream-json IO 兼容(实测确认)
      '--output-format', 'stream-json',
      '--input-format',  'stream-json',
      '--include-partial-messages',
      '--permission-mode', req.permissions.mode ?? 'default',
    ];
  }

  parseStreamEvent(line: string): RuntimeEvent | null {
    const ev = JSON.parse(line);
    // 把 Claude Code stream-json 各事件类型映射到 RuntimeEvent
    switch (ev.type) {
      case 'message_start': return null;     // 不上抛
      case 'content_block_delta':
        return ev.delta?.type === 'text_delta'
          ? { type: 'text_delta', text: ev.delta.text, agentAlias: ev.subagent_alias }
          : null;
      case 'tool_use':
        return { type: 'tool_use', toolId: ev.id, name: ev.name, input: ev.input,
                 agentAlias: ev.subagent_alias };
      case 'tool_result':
        return { type: 'tool_result', toolId: ev.tool_use_id, output: ev.content, isError: !!ev.is_error };
      case 'subagent_start':
        return { type: 'subagent_start', alias: ev.alias, prompt: ev.prompt };
      case 'subagent_end':
        return { type: 'subagent_end', alias: ev.alias, result: ev.result };
      case 'message_stop':
        return ev.usage
          ? { type: 'usage', inputTokens: ev.usage.input_tokens,
              outputTokens: ev.usage.output_tokens, costUsd: ev.usage.cost_usd ?? 0 }
          : { type: 'done', reason: 'stop' };
      case 'error':
        return { type: 'error', code: ev.error?.code ?? 'unknown', message: ev.error?.message ?? '' };
      default:
        return null;
    }
  }

  serializeUserMessage(msg: UserMessage): string {
    return JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: msg.text }] },
    });
  }

  capabilities(): Capabilities {
    return {
      subagents: true,
      hooks: ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'Stop', 'SubagentStart', 'SubagentStop'],
      fileSystem: true,
      bash: true,
      streamingTokens: true,
      maxContextTokens: 200_000,
      models: ['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'inherit'],
      memory: true,
      mcpServers: true,
      skillsField: true,
    };
  }

  protected sessionEnv(req: StartSessionRequest) {
    return { ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? '' };
  }
}
```

### 未来 Codex adapter(v2 示例)

```typescript
// apps/api/src/modules/runtime/codex-cli.ts(v2)
export class CodexRuntime extends BaseCliRuntime {
  name() { return 'codex'; }
  command() { return 'codex'; }

  args(req) {
    return ['--output-format', 'stream-json', /* ... codex 特定参数 */];
  }

  parseStreamEvent(line) { /* Codex 有自己的事件名,在这里映射 */ }

  serializeUserMessage(msg) {
    // Codex 可能格式不同,如 { input: msg.text }
    return JSON.stringify({ input: msg.text });
  }

  capabilities() {
    return {
      subagents: false,            // Codex 当前不支持原生 subagent
      hooks: [],                   // 没有 hook 机制
      fileSystem: true,
      bash: true,
      streamingTokens: true,
      maxContextTokens: 128_000,
      models: ['gpt-5'],
      memory: false,
      mcpServers: true,            // Codex 支持 MCP
      skillsField: false,          // 没有原生 skills 预加载
    };
  }
}
```

---

## Capabilities 协商

不同 Runtime 能力不对齐。编排层启动 session 前查询 Capabilities,**不支持的能力降级或 reject**:

```typescript
// SessionManager.start 中
const caps = runtime.capabilities();
if (!caps.subagents && app.agents.length > 1) {
  throw Errors.runtimeIncompatible(
    `Runtime ${runtime.name()} 不支持 subagent;App 有多个 agent,无法运行`
  );
}
if (!caps.memory && app.agents.some(a => a.memory)) {
  throw Errors.runtimeIncompatible(
    `Runtime ${runtime.name()} 不支持 memory 字段;请移除 Agent.memory 配置`
  );
}
if (!caps.skillsField && app.agents.some(a => a.skills.some(s => s.invocationKind === 'bundle'))) {
  throw Errors.runtimeIncompatible(
    `Runtime ${runtime.name()} 不支持 skills 字段;App 中有 bundle Skill,无法运行`
  );
}
```

MVP 只 Claude Code,这些校验都会通过;但代码就位,v2 加 Codex 时无需改 SessionManager。

---

## RuntimeEvent(流式事件)

```typescript
// packages/runtime-types/src/events.ts
export type RuntimeEvent =
  | TextDelta
  | ToolUse
  | ToolResult
  | SubagentStart
  | SubagentEnd
  | Usage
  | Done
  | RuntimeErrorEvent;

export interface TextDelta {
  type: 'text_delta';
  agentAlias?: string;       // 哪个 agent 在说话(undefined = 主管)
  text: string;
}

export interface ToolUse {
  type: 'tool_use';
  agentAlias?: string;
  toolId: string;
  name: string;              // mcp__platform-skills-researcher__web_search
  input: unknown;
}

export interface ToolResult {
  type: 'tool_result';
  toolId: string;
  output: unknown;
  isError: boolean;
}

export interface SubagentStart {
  type: 'subagent_start';
  alias: string;
  parentTaskId?: string;
  prompt: string;
}

export interface SubagentEnd {
  type: 'subagent_end';
  alias: string;
  result: unknown;
}

export interface Usage {
  type: 'usage';
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd: number;
}

export interface Done {
  type: 'done';
  reason: 'stop' | 'error' | 'timeout' | 'limit';
}

export interface RuntimeErrorEvent {
  type: 'error';
  code: string;
  message: string;
}
```

---

## Capabilities 协商(已上移)

详见上方 `BaseCliRuntime` 之后的 "Capabilities 协商" 段落。MVP 只 Claude Code,但代码就位,v2 加 Codex / Cursor 时无需改 SessionManager。

---

## 错误模式

```typescript
// 抛出型错误(类),与上面 RuntimeErrorEvent(union 成员)是不同概念
export class RuntimeError extends Error {
  constructor(
    public code:
      | 'session_not_found'
      | 'session_already_running'
      | 'spawn_failed'
      | 'protocol_error'
      | 'limit_exceeded'
      | 'timeout'
      | 'capability_unsupported',
    message: string,
    public cause?: unknown,
  ) { super(message); }
}
```

⚠️ 注意区分:
- `RuntimeErrorEvent` — 流式事件之一,`type: 'error'`,通过 `sendMessage` 流出
- `RuntimeError` — 抛出型 Error 子类,`startSession` / `sendMessage` 调用本身的失败(找不到 session 等)

业务层 catch 这些 code 决定怎么对用户显示。

---

## 多 Runtime 何时引入(v2 信号)

不引入第二个 Runtime,直到出现以下任一信号:
- 用户明确希望使用其他模型供应商(GPT / 国产)
- 需要在同一 App 中混用不同 Runtime 的 Agent
- Claude Code 协议变更需要在适配层做兼容,且这个改动有共性可抽象

否则就**别提前优化**,保持只有一个 ClaudeCodeRuntime 的简单。
