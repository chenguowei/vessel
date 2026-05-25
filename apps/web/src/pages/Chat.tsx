import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type MessageRow, type SessionRow } from '../api/client';
import { subscribeSession, type SseEvent } from '../api/sse';

interface ChatBlock {
  /** 单调递增 key */
  key: string;
  agentAlias: string | null;        // null = 主管 / user
  role: 'user' | 'assistant' | 'tool' | 'system';
  text: string;
  /** 工具调用记录(展开 / 折叠用) */
  toolCalls?: Array<{ id: string; name: string; input: unknown; output?: unknown; isError?: boolean }>;
  done?: boolean;
}

export function ChatPage() {
  const { id } = useParams<{ id: string }>();
  if (!id) return <div>缺少 session id</div>;
  return <Chat sid={id} />;
}

function Chat({ sid }: { sid: string }) {
  const sessionQuery = useQuery({
    queryKey: ['sessions', sid],
    queryFn: () => api.get<SessionRow>(`/sessions/${sid}`),
    refetchInterval: 5000,
  });

  const historyQuery = useQuery({
    queryKey: ['sessions', sid, 'messages'],
    queryFn: () => api.get<MessageRow[]>(`/sessions/${sid}/messages`),
  });

  const [blocks, setBlocks] = useState<ChatBlock[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [closed, setClosed] = useState(false);
  const counterRef = useRef(0);
  const blockMapRef = useRef<Map<string, ChatBlock>>(new Map());
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // 渲染历史消息(初次加载时)
  useEffect(() => {
    if (!historyQuery.data) return;
    const list: ChatBlock[] = [];
    for (const m of historyQuery.data) {
      const k = `hist-${m.id}`;
      if (m.role === 'user' && (m.content as any)?.text) {
        list.push({ key: k, agentAlias: null, role: 'user', text: String((m.content as any).text) });
      } else if (m.role === 'assistant' && (m.content as any)?.type === 'tool_use') {
        const c = m.content as any;
        list.push({
          key: k, agentAlias: m.agentAlias, role: 'assistant', text: '',
          toolCalls: [{ id: c.toolId, name: c.name, input: c.input }],
        });
      } else if (m.role === 'tool' && (m.content as any)?.type === 'tool_result') {
        const c = m.content as any;
        // 倒着找最近一条带相同 toolId 的 tool_use,把结果回填进去
        for (let i = list.length - 1; i >= 0; i--) {
          const last = list[i];
          if (!last) continue;
          const tc = last.toolCalls?.find((t) => t.id === c.toolId);
          if (tc) {
            tc.output = c.output;
            tc.isError = c.isError;
            break;
          }
        }
      } else {
        list.push({ key: k, agentAlias: m.agentAlias, role: m.role, text: JSON.stringify(m.content).slice(0, 200) });
      }
    }
    setBlocks(list);
  }, [historyQuery.data]);

  // SSE 订阅
  useEffect(() => {
    if (sessionQuery.data?.status !== 'running' && sessionQuery.data?.status !== 'pending') return;
    const unsub = subscribeSession(sid, (ev) => handleEvent(ev), () => setClosed(true));
    return unsub;
  }, [sid, sessionQuery.data?.status]);

  // 自动滚动到底
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [blocks]);

  function nextKey(prefix: string) {
    counterRef.current += 1;
    return `${prefix}-${counterRef.current}`;
  }

  function handleEvent(ev: SseEvent) {
    if (ev.type === 'user_message') {
      const k = nextKey('u');
      setBlocks(b => [...b, { key: k, agentAlias: null, role: 'user', text: ev.text }]);
      return;
    }
    if (ev.type === 'text_delta') {
      const alias = ev.agentAlias ?? null;
      const lastKey = `txt-${alias ?? 'main'}`;
      setBlocks(b => {
        const last = b[b.length - 1];
        if (last && last.role === 'assistant' && last.agentAlias === alias && last.key.startsWith(lastKey) && !last.done) {
          const updated = { ...last, text: last.text + ev.text };
          return [...b.slice(0, -1), updated];
        }
        return [...b, { key: nextKey(lastKey), agentAlias: alias, role: 'assistant', text: ev.text }];
      });
      return;
    }
    if (ev.type === 'tool_use') {
      const alias = ev.agentAlias ?? null;
      const tc = { id: ev.toolId, name: ev.name, input: ev.input };
      setBlocks(b => {
        const last = b[b.length - 1];
        if (last && last.role === 'assistant' && last.agentAlias === alias && !last.done) {
          const tcs = [...(last.toolCalls ?? []), tc];
          return [...b.slice(0, -1), { ...last, toolCalls: tcs }];
        }
        return [...b, { key: nextKey('tc'), agentAlias: alias, role: 'assistant', text: '', toolCalls: [tc] }];
      });
      return;
    }
    if (ev.type === 'tool_result') {
      setBlocks(b => b.map(bk => {
        const tc = bk.toolCalls?.find(t => t.id === ev.toolId);
        if (!tc) return bk;
        const updated = bk.toolCalls!.map(t => t.id === ev.toolId
          ? { ...t, output: ev.output, isError: ev.isError } : t);
        return { ...bk, toolCalls: updated };
      }));
      return;
    }
    if (ev.type === 'subagent_start') {
      setBlocks(b => [...b, {
        key: nextKey('sa'), agentAlias: ev.alias, role: 'system',
        text: `↪ 派给 ${ev.alias}: ${ev.prompt.slice(0, 200)}`,
      }]);
      return;
    }
    if (ev.type === 'subagent_end') {
      setBlocks(b => [...b, {
        key: nextKey('sae'), agentAlias: ev.alias, role: 'system',
        text: `✓ ${ev.alias} 返回`,
      }]);
      return;
    }
    if (ev.type === 'usage') {
      // 不渲染 — 已经累计在 session 状态
      return;
    }
    if (ev.type === 'done') {
      setBlocks(b => [...b, { key: nextKey('done'), agentAlias: null, role: 'system', text: `— 结束 (${ev.reason}) —` }]);
      return;
    }
    if (ev.type === 'error') {
      setBlocks(b => [...b, { key: nextKey('err'), agentAlias: null, role: 'system', text: `⚠ ${ev.code}: ${ev.message}` }]);
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await api.post(`/sessions/${sid}/messages`, { text });
      setInput('');
    } finally {
      setSending(false);
    }
  }

  async function stop() {
    await api.delete(`/sessions/${sid}`);
  }

  const session = sessionQuery.data;
  const status = session?.status ?? 'pending';
  const canChat = status === 'running' || status === 'pending';

  return (
    <div className="flex flex-col h-[calc(100vh-100px)]">
      <div className="flex items-center justify-between mb-3 pt-2">
        <div>
          <Link to="/sessions" className="text-xs text-stone-500 hover:text-stone-900">← 所有会话</Link>
          <div className="font-mono text-xs text-stone-500 mt-1">{sid}</div>
        </div>
        <div className="text-xs text-stone-500 flex items-center gap-3">
          <span>状态 <span className={`font-medium ${
            status === 'running' ? 'text-emerald-600' :
            status === 'completed' ? 'text-stone-700' :
            status === 'failed' ? 'text-rose-600' : 'text-amber-600'
          }`}>{status}</span></span>
          <span>${session?.totalCostUsd ?? '0'}</span>
          <span>{session?.totalTokens ?? 0} tokens</span>
          {canChat && (
            <button onClick={stop}
              className="text-rose-600 hover:bg-rose-50 px-2 py-0.5 rounded">停止</button>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto bg-white border border-stone-200 rounded-xl p-4 space-y-4">
        {blocks.length === 0 && (
          <div className="text-sm text-stone-400">输入下方消息开始对话。</div>
        )}
        {blocks.map(b => <Block key={b.key} block={b} />)}
        {closed && <div className="text-xs text-stone-400">连接已关闭。</div>}
      </div>

      <div className="mt-3 flex gap-2">
        <textarea rows={2} value={input}
          disabled={!canChat}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
          }}
          placeholder={canChat ? '输入消息(Cmd/Ctrl+Enter 发送)...' : '会话已结束'}
          className="flex-1 px-3 py-2 border border-stone-200 rounded-lg resize-none disabled:bg-stone-50 focus:outline-none focus:border-stone-400" />
        <button onClick={send} disabled={!canChat || sending}
          className="bg-stone-900 text-white text-sm px-4 rounded-lg hover:bg-stone-700 disabled:bg-stone-300">
          {sending ? '...' : '发送'}
        </button>
      </div>
    </div>
  );
}

function Block({ block: b }: { block: ChatBlock }) {
  const isUser = b.role === 'user';
  const isSystem = b.role === 'system';
  const icon = isUser ? '👤' : (b.agentAlias ? alias2icon(b.agentAlias) : '👑');
  const name = isUser ? 'User' : (b.agentAlias ?? 'supervisor');

  if (isSystem) {
    return <div className="text-xs text-stone-500 italic">{b.text}</div>;
  }

  return (
    <div className="flex gap-3">
      <div className="text-xl flex-shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-stone-500 mb-0.5">{name}</div>
        {b.text && (
          <div className="text-sm text-stone-800 whitespace-pre-wrap">{b.text}</div>
        )}
        {b.toolCalls?.map(tc => (
          <details key={tc.id} className="mt-1 text-xs">
            <summary className="cursor-pointer text-blue-600 hover:underline">
              ▶ tool: {tc.name}{tc.isError ? ' (error)' : tc.output !== undefined ? ' ✓' : ' ⏳'}
            </summary>
            <div className="mt-1 ml-4 space-y-1">
              <div>
                <span className="text-stone-500">input: </span>
                <code className="font-mono break-all">{JSON.stringify(tc.input)}</code>
              </div>
              {tc.output !== undefined && (
                <div>
                  <span className="text-stone-500">output: </span>
                  <code className="font-mono break-all">{truncate(JSON.stringify(tc.output), 500)}</code>
                </div>
              )}
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

function alias2icon(alias: string): string {
  const k = alias.toLowerCase();
  if (k.includes('research')) return '🔬';
  if (k.includes('arch') || k.includes('design')) return '🏛';
  if (k.includes('scrib') || k.includes('writer')) return '📝';
  if (k.includes('review')) return '🧐';
  if (k.includes('super')) return '👑';
  return '🤖';
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s;
}
