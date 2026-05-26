import { useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type MessageRow, type SessionRow } from '../api/client';
import { parseSseStream, type StreamEvent } from '@newvessel/app-client';
import { ChatShell, applyEvent, historyToBlocks, type ChatBlock } from '@newvessel/app-ui';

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
  const [closed, setClosed] = useState(false);
  const counterRef = useRef(0);

  function nextKey(prefix: string) {
    counterRef.current += 1;
    return `${prefix}-${counterRef.current}`;
  }

  // 初次渲染:把历史消息映射为 blocks
  useEffect(() => {
    if (!historyQuery.data) return;
    setBlocks(historyToBlocks(historyQuery.data as any));
  }, [historyQuery.data]);

  // SSE 订阅(fetch + ReadableStream,统一走 app-client 的 parseSseStream)
  useEffect(() => {
    const status = sessionQuery.data?.status;
    if (status !== 'running' && status !== 'pending') return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/sessions/${sid}/stream`, {
          credentials: 'include',
          headers: { Accept: 'text/event-stream' },
          signal: ac.signal,
        });
        for await (const ev of parseSseStream(res)) {
          setBlocks(b => applyEvent(b, ev as StreamEvent, nextKey));
        }
      } catch (err) {
        if (!ac.signal.aborted) setClosed(true);
      } finally {
        if (!ac.signal.aborted) setClosed(true);
      }
    })();
    return () => ac.abort();
  }, [sid, sessionQuery.data?.status]);

  async function send(text: string) {
    await api.post(`/sessions/${sid}/messages`, { text });
  }

  async function stop() {
    await api.delete(`/sessions/${sid}`);
  }

  const session = sessionQuery.data;
  const status = session?.status ?? 'pending';
  const canChat = status === 'running' || status === 'pending';

  const header = (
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
          <button onClick={stop} className="text-rose-600 hover:bg-rose-50 px-2 py-0.5 rounded">停止</button>
        )}
      </div>
    </div>
  );

  return (
    <div className="h-[calc(100vh-100px)]">
      <ChatShell
        blocks={blocks}
        onSend={send}
        canChat={canChat}
        headerSlot={header}
        closedHint={closed}
      />
    </div>
  );
}
