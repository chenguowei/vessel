/**
 * Claude Code CLI adapter — 通过 BaseCliRuntime 子进程 + stream-json IO。
 *
 * CLI 启动参数(实测 2.1.142):
 *   claude -p --verbose --output-format stream-json --input-format stream-json
 *          --include-partial-messages --permission-mode bypassPermissions
 *
 * 实测事件结构:
 *   {type:'system', subtype:'init|status|hook_started|hook_response', ...}
 *   {type:'stream_event', event:{type:'message_start|content_block_start|content_block_delta|content_block_stop|message_delta|message_stop', ...},
 *      session_id, parent_tool_use_id, uuid}
 *   {type:'assistant', message:{...full msg with content[]...}, parent_tool_use_id, session_id}
 *   {type:'user',      message:{role:'user', content:[{type:'tool_result', tool_use_id, content, is_error}]}, parent_tool_use_id}
 *   {type:'result',    subtype:'success|error', total_cost_usd, usage, num_turns, result, stop_reason}
 */
import {
  BaseCliRuntime,
  type Capabilities,
  type RuntimeEvent,
  type StartSessionRequest,
  type UserMessage,
} from '@newvessel/runtime-types';
import { config } from '../../config.js';
import { logger } from '../../lib/logger.js';

export class ClaudeCodeRuntime extends BaseCliRuntime {
  constructor() { super(logger); }

  name(): string { return 'claude-code'; }
  command(): string { return process.env.CLAUDE_CLI ?? 'claude'; }

  args(_req: StartSessionRequest): string[] {
    return [
      '-p',
      '--verbose',
      '--output-format', 'stream-json',
      '--input-format',  'stream-json',
      '--include-partial-messages',
      '--permission-mode', 'bypassPermissions',
    ];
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
      hooks: ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SessionStart', 'Stop'],
      fileSystem: true,
      bash: true,
      streamingTokens: true,
      maxContextTokens: 200_000,
      models: ['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'inherit'],
    };
  }

  protected override sessionEnv(req: StartSessionRequest) {
    const env: Record<string, string> = {};
    const k = config.ANTHROPIC_API_KEY?.trim();
    if (k && k.startsWith('sk-ant-') && k.length > 30) {
      env.ANTHROPIC_API_KEY = k;
    }
    // portal 注入的 allowlist env(由 outer-api 校验过)直接合并到子进程 env;不写日志、不入 DB。
    if (req.runtimeEnv) {
      for (const [name, value] of Object.entries(req.runtimeEnv)) {
        env[name] = value;
      }
    }
    return env;
  }

  /** BaseCliRuntime 兼容点:单事件入口。复杂行走 parseStreamEvents。 */
  parseStreamEvent(line: string): RuntimeEvent | null {
    const evs = this.parseStreamEvents(line);
    return evs[0] ?? null;
  }

  override parseStreamEvents(line: string): RuntimeEvent[] {
    let raw: any;
    try { raw = JSON.parse(line); } catch { return []; }
    const events = this.mapClaudeEvent(raw);
    if (process.env.NV_DEBUG_STREAM) {
      logger.debug({ raw_type: raw?.type, events: events.map(e => e.type) }, 'cc_stream_event');
    }
    return events;
  }
  // 设 NV_DEBUG_STREAM=1 + LOG_LEVEL=debug 可看每条原始事件 → 映射结果。

  private mapClaudeEvent(ev: any): RuntimeEvent[] {
    if (!ev || typeof ev !== 'object') return [];

    if (ev.type === 'stream_event' && ev.event) {
      const e = ev.event;
      const parentTuid: string | undefined = ev.parent_tool_use_id ?? undefined;

      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
        return [{
          type: 'text_delta',
          text: e.delta.text ?? '',
          parentToolUseId: parentTuid,
        }];
      }
      // 其他子事件不上抛(message_start/stop/delta、content_block_start/stop、input_json_delta)
      return [];
    }

    if (ev.type === 'assistant' && ev.message?.content) {
      const parentTuid: string | undefined = ev.parent_tool_use_id ?? undefined;
      const out: RuntimeEvent[] = [];
      for (const block of ev.message.content) {
        if (block.type === 'tool_use') {
          out.push({
            type: 'tool_use',
            toolId: block.id ?? '',
            name: block.name ?? '',
            input: block.input ?? {},
            parentToolUseId: parentTuid,
          });
        }
      }
      return out;
    }

    if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
      const parentTuid: string | undefined = ev.parent_tool_use_id ?? undefined;
      const out: RuntimeEvent[] = [];
      for (const block of ev.message.content) {
        if (block.type === 'tool_result') {
          out.push({
            type: 'tool_result',
            toolId: block.tool_use_id ?? '',
            output: block.content ?? null,
            isError: !!block.is_error,
            parentToolUseId: parentTuid,
          });
        }
      }
      return out;
    }

    if (ev.type === 'result') {
      // turn 结束:usage + done
      const usage: RuntimeEvent = {
        type: 'usage',
        inputTokens: ev.usage?.input_tokens ?? 0,
        outputTokens: ev.usage?.output_tokens ?? 0,
        cacheReadTokens: ev.usage?.cache_read_input_tokens,
        cacheWriteTokens: ev.usage?.cache_creation_input_tokens,
        costUsd: typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : 0,
      };
      const done: RuntimeEvent = {
        type: 'done',
        reason: ev.subtype === 'error' ? 'error' : 'stop',
      };
      return [usage, done];
    }

    if (ev.type === 'system') {
      return [];
    }

    if (ev.type === 'error' || ev.subtype === 'error') {
      return [{
        type: 'error',
        code: ev.error?.code ?? 'unknown',
        message: ev.error?.message ?? ev.message ?? '',
      }];
    }

    return [];
  }
}
