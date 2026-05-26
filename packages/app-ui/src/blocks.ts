/**
 * ChatBlock + 事件 / 历史 → blocks 的纯转换。
 *
 * 这一层与 React 无关 — apps/web 和 portal 都用它,在自己的 state 里调用即可。
 */
import type { StreamEvent, MessageRow } from '@newvessel/app-client';

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  output?: unknown;
  isError?: boolean;
}

export interface ChatBlock {
  /** 单调递增 key */
  key: string;
  agentAlias: string | null;        // null = 主管 / user
  role: 'user' | 'assistant' | 'tool' | 'system';
  text: string;
  toolCalls?: ToolCall[];
  done?: boolean;
}

/**
 * 历史消息 → ChatBlock 数组(用于首次渲染)。
 * 把 tool_use 和 tool_result 配对回填到同一 block 上。
 */
export function historyToBlocks(messages: MessageRow[]): ChatBlock[] {
  const list: ChatBlock[] = [];
  for (const m of messages) {
    const k = `hist-${m.id}`;
    const c = m.content as any;
    if (m.role === 'user' && c?.text) {
      list.push({ key: k, agentAlias: null, role: 'user', text: String(c.text) });
    } else if (m.role === 'assistant' && c?.type === 'tool_use') {
      list.push({
        key: k,
        agentAlias: m.agentAlias,
        role: 'assistant',
        text: '',
        toolCalls: [{ id: c.toolId, name: c.name, input: c.input }],
      });
    } else if (m.role === 'tool' && c?.type === 'tool_result') {
      // 倒着找最近一条带相同 toolId 的 tool_use,把结果回填
      for (let i = list.length - 1; i >= 0; i--) {
        const last = list[i];
        if (!last) continue;
        const tc = last.toolCalls?.find(t => t.id === c.toolId);
        if (tc) {
          tc.output = c.output;
          tc.isError = c.isError;
          break;
        }
      }
    } else if (m.role === 'assistant' && c?.type === 'text') {
      list.push({ key: k, agentAlias: m.agentAlias, role: 'assistant', text: String(c.text ?? '') });
    } else {
      list.push({
        key: k,
        agentAlias: m.agentAlias,
        role: m.role as ChatBlock['role'],
        text: JSON.stringify(m.content).slice(0, 200),
      });
    }
  }
  return list;
}

/**
 * 一条 stream event 应用到当前 blocks 上,返回新 blocks 数组。
 * 副作用 nextKey 由调用方提供(避免本模块持有可变状态)。
 */
export function applyEvent(
  blocks: ChatBlock[],
  ev: StreamEvent,
  nextKey: (prefix: string) => string,
): ChatBlock[] {
  if (ev.type === 'user_message') {
    return [...blocks, { key: nextKey('u'), agentAlias: null, role: 'user', text: ev.text }];
  }
  if (ev.type === 'text_delta') {
    const alias = ev.agentAlias ?? null;
    const lastKey = `txt-${alias ?? 'main'}`;
    const last = blocks[blocks.length - 1];
    if (last && last.role === 'assistant' && last.agentAlias === alias && last.key.startsWith(lastKey) && !last.done) {
      return [...blocks.slice(0, -1), { ...last, text: last.text + ev.text }];
    }
    return [...blocks, { key: nextKey(lastKey), agentAlias: alias, role: 'assistant', text: ev.text }];
  }
  if (ev.type === 'tool_use') {
    const alias = ev.agentAlias ?? null;
    const tc: ToolCall = { id: ev.toolId, name: ev.name, input: ev.input };
    const last = blocks[blocks.length - 1];
    if (last && last.role === 'assistant' && last.agentAlias === alias && !last.done) {
      const tcs = [...(last.toolCalls ?? []), tc];
      return [...blocks.slice(0, -1), { ...last, toolCalls: tcs }];
    }
    return [...blocks, { key: nextKey('tc'), agentAlias: alias, role: 'assistant', text: '', toolCalls: [tc] }];
  }
  if (ev.type === 'tool_result') {
    return blocks.map(bk => {
      if (!bk.toolCalls?.some(t => t.id === ev.toolId)) return bk;
      return {
        ...bk,
        toolCalls: bk.toolCalls.map(t => t.id === ev.toolId
          ? { ...t, output: ev.output, isError: ev.isError }
          : t),
      };
    });
  }
  if (ev.type === 'subagent_start') {
    return [...blocks, {
      key: nextKey('sa'),
      agentAlias: ev.alias,
      role: 'system',
      text: `↪ 派给 ${ev.alias}: ${ev.prompt.slice(0, 200)}`,
    }];
  }
  if (ev.type === 'subagent_end') {
    return [...blocks, {
      key: nextKey('sae'),
      agentAlias: ev.alias,
      role: 'system',
      text: `✓ ${ev.alias} 返回`,
    }];
  }
  if (ev.type === 'usage') {
    return blocks; // 不渲染,调用方自己累加 cost/token
  }
  if (ev.type === 'done') {
    return [...blocks, {
      key: nextKey('done'),
      agentAlias: null,
      role: 'system',
      text: `— 结束 (${ev.reason}) —`,
    }];
  }
  if (ev.type === 'error') {
    return [...blocks, {
      key: nextKey('err'),
      agentAlias: null,
      role: 'system',
      text: `⚠ ${ev.code}: ${ev.message}`,
    }];
  }
  return blocks;
}
