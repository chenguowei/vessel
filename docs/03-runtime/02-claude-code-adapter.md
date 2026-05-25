# 03-runtime / 02 — Claude Code 适配器

## 任务

把 Claude Code CLI 包装成符合 `AgentRuntime` 接口的 `ClaudeCodeRuntime` 实现 — 通过继承 [`BaseCliRuntime`](01-agent-runtime-interface.md#basecliruntime--统一-cli-适配器基类) 基类,只实现 4 个抽象方法。

## 接入方式:CLI(唯一)

> 见 [ADR-0000 Decision 2](../05-adr/0000-agent-runtime-strategy.md):**所有 Runtime adapter 都通过 CLI 子进程 + stream-json IO 集成,不使用 SDK**。这让多 runtime 平台只有一种执行模型,加 Codex / Cursor 等只是新增 `BaseCliRuntime` 子类。

`ClaudeCodeRuntime` 通过 `spawn('claude', [...])` 子进程方式执行,主进程跟它 stdio 通信。

---

## 核心实现

```typescript
// apps/api/src/modules/runtime/claude-code-cli.ts
import { BaseCliRuntime, type RuntimeEvent, type StartSessionRequest, type Capabilities, type UserMessage } from '@newvessel/runtime-types';

export class ClaudeCodeRuntime extends BaseCliRuntime {
  name()    { return 'claude-code'; }
  command() { return 'claude'; }

  args(req: StartSessionRequest): string[] {
    return [
      '-p',                                              // print 模式 + stream-json IO 兼容(实测确认)
      '--output-format', 'stream-json',
      '--input-format',  'stream-json',
      '--include-partial-messages',                      // 启用 token 增量流
      '--permission-mode', req.permissions.mode ?? 'default',
    ];
  }

  parseStreamEvent(line: string): RuntimeEvent | null {
    const ev = JSON.parse(line);
    return mapClaudeCodeEvent(ev);
  }

  serializeUserMessage(msg: UserMessage): string {
    // ⚠️ 完整 message 对象,不是字符串(实测确认)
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

  protected sessionEnv(req: StartSessionRequest): Record<string, string> {
    return {
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY ?? '',
      // 注意:Composer 把 NV_SESSION_TOKEN / NV_SESSION_ID / NV_API_URL / NV_<SKILL>_<KEY> 等
      // 写入 .claude/settings.json 的 env 字段,Claude Code 启动子进程时会注入。
      // 这里只补充 ANTHROPIC_API_KEY。
    };
  }
}
```

业务模块只 import `AgentRuntime` 接口,不直接 import `ClaudeCodeRuntime` 类(避免漏抽象):

```typescript
// apps/api/src/modules/session/manager.ts
import type { AgentRuntime } from '@newvessel/runtime-types';
import { ClaudeCodeRuntime } from '../runtime/claude-code-cli';

const runtime: AgentRuntime = new ClaudeCodeRuntime();
```

---

## stream-json 事件映射

```typescript
function mapClaudeCodeEvent(ev: any): RuntimeEvent | null {
  switch (ev.type) {
    case 'message_start':
      return null;                                       // 不上抛(主管 / subagent 区分由 alias 字段做)

    case 'content_block_delta':
      return ev.delta?.type === 'text_delta'
        ? { type: 'text_delta', text: ev.delta.text, agentAlias: ev.subagent_alias }
        : null;

    case 'tool_use':
      return {
        type: 'tool_use',
        toolId: ev.id,
        name: ev.name,
        input: ev.input,
        agentAlias: ev.subagent_alias,
      };

    case 'tool_result':
      return {
        type: 'tool_result',
        toolId: ev.tool_use_id,
        output: ev.content,
        isError: !!ev.is_error,
      };

    case 'subagent_start':
      return { type: 'subagent_start', alias: ev.alias, prompt: ev.prompt };

    case 'subagent_end':
      return { type: 'subagent_end', alias: ev.alias, result: ev.result };

    case 'message_stop':
      // message_stop 可能附带 usage 信息,作两个事件抛出
      if (ev.usage) {
        // 这里返回 usage;如果实现允许,可以同时 yield 一个 done(reason: 'stop')
        return {
          type: 'usage',
          inputTokens: ev.usage.input_tokens ?? 0,
          outputTokens: ev.usage.output_tokens ?? 0,
          cacheReadTokens: ev.usage.cache_read_input_tokens,
          cacheWriteTokens: ev.usage.cache_creation_input_tokens,
          costUsd: ev.usage.cost_usd ?? 0,
        };
      }
      return { type: 'done', reason: 'stop' };

    case 'error':
      return {
        type: 'error',
        code: ev.error?.code ?? 'unknown',
        message: ev.error?.message ?? '',
      };

    default:
      return null;                                       // 未识别事件丢弃,记 debug 日志
  }
}
```

> 实际事件名以 W2a spike 锁定的 Claude Code 版本为准,实施时核对。

---

## 关键事实(实测确认,不要踩)

| 事项 | 正确做法 | 错误做法 |
|---|---|---|
| **CLI flag 组合** | `-p --output-format stream-json --input-format stream-json` | 不要交互模式 + stream-json |
| **stdin 用户消息格式** | 完整 message 对象 `{type, message:{role, content:[{type, text}]}}` | ❌ `{type:'user', message:'<string>'}` |
| **stdin 关闭时机** | 每次 sendMessage 后只 `write` 不 `end`;close(sid) 时才 `end` | 写完就 end → Claude 会立刻退出 |
| **stdout 是 line-delimited JSON** | 按 `\n` 切行,逐行 `JSON.parse`(`BaseCliRuntime` 已实现增量缓冲)| 直接 `JSON.parse(全部 stdout)` 会失败 |
| **stderr 内容** | 用 pino 包成 child log channel,不上抛事件流 | 把 stderr 也送给业务层会污染流 |
| **环境变量** | 通过 `child_process.spawn` 的 `env` 参数注入 | 别在 args 里嵌密钥 |

---

## 工作目录里要有什么

Composer 在调 `startSession` 之前已物化:

```
<workingDir>/
├── .mcp.json                # 项目级 MCP servers(平台只为 platform_callable Skill 生成;无则不写)
├── .agents/
│   └── skills/              # bundle 形态 Skill 的物理拷贝(.agents 是跨客户端约定路径)
│       ├── pdf-processing/
│       └── data-analysis/
├── .claude/
│   ├── CLAUDE.md            # 主管 system prompt
│   ├── settings.json        # 主管 model + permissions + hooks + env(session token + skill envs)
│   ├── agent-memory/        # memory: project 启用时
│   │   └── <alias>/MEMORY.md
│   └── agents/
│       ├── researcher.md    # 含 skills: + mcpServers: + tools 等 frontmatter
│       └── ...
└── workspace/               # Agent 工作区
```

详见 [04-composer.md](04-composer.md)。

---

## 退出码与 finishReason 映射

| 退出 | finishReason |
|---|---|
| 正常退出 (code 0) | `natural` |
| 错误退出 (code 1) | `error` |
| SIGTERM(SessionManager 主动 kill,如超限) | 由 SessionManager 决定:`limit` / `timeout` / `user` |
| SIGINT (`interrupt`) | `user` |
| 进程崩溃 (signal SIGKILL / SIGSEGV) | `error` |

`BaseCliRuntime.close(sid)` 发 SIGTERM;具体 `finishReason` 由 SessionManager 在 `await this.runtime.close(sid)` 之后落库时确定。

---

## 版本锁定与兼容性

经实测确认:派子 Agent 的工具名是 **`Agent`**(v2.1.63 之前是 `Task`)。MVP 要求 Claude Code CLI ≥ 2.1.63。

锁定方式:
- W2a spike 完成时记录实测 CLI 版本到 ADR-0000
- 部署文档(`04-operations/03-deployment.md`)里加 "Claude Code CLI 版本要求" 段
- CI smoke test 启动前检查 `claude --version`

CLI 协议变化时:升级流程
1. 在测试环境装新版,跑 smoke
2. `parseStreamEvent` 若有事件名变化在这一处修补
3. 更新版本号到部署文档

---

## v2:加新 Runtime 时的清单

引入 Codex / Cursor / Goose 等只需:

1. 写一个 `BaseCliRuntime` 子类(参考 [01-agent-runtime-interface.md](01-agent-runtime-interface.md) 末尾的 `CodexRuntime` 示例)
2. 实现 4 个抽象方法 + capabilities
3. 注册到 `RuntimeRegistry`(`agents.runtimeKind` 字段决定用哪个)
4. App / Agent 创建时按 capability 校验

不需要改:`SessionManager` / Composer / API 路由 / 前端。这是 `BaseCliRuntime` 抽象的核心价值。
