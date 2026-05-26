import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChatShell, applyEvent, historyToBlocks, type ChatBlock } from '@newvessel/app-ui';
import { parseSseStream, type StreamEvent } from '@newvessel/app-client';
import { portalApi } from '../api';

export function ChatPage() {
  const [cid, setCid] = useState<string | null>(null);

  const manifestQ = useQuery({
    queryKey: ['manifest'],
    queryFn: () => portalApi.manifest(),
  });

  async function start() {
    const { sessionId } = await portalApi.startConversation();
    setCid(sessionId);
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="bg-white border-b px-6 py-3 flex items-center justify-between">
        <div>
          <div className="text-lg font-semibold">{manifestQ.data?.name ?? '...'}</div>
          {manifestQ.data?.description && (
            <div className="text-xs text-stone-500">{manifestQ.data.description}</div>
          )}
        </div>
        <button onClick={async () => { await portalApi.logout(); location.href = '/login'; }}
          className="text-sm text-stone-500 hover:text-stone-900">登出</button>
      </header>

      <main className="max-w-4xl mx-auto p-6">
        {!cid ? (
          <div className="bg-white border rounded-lg p-6 text-center space-y-3">
            <div className="text-stone-600">开启一次对话:</div>
            <button onClick={start}
              className="bg-stone-900 text-white px-5 py-2 rounded text-sm hover:bg-stone-700">
              新建会话
            </button>
          </div>
        ) : (
          <div className="h-[calc(100vh-180px)]">
            <Conversation cid={cid} />
          </div>
        )}
      </main>
    </div>
  );
}

function Conversation({ cid }: { cid: string }) {
  const sessionQ = useQuery({
    queryKey: ['conv', cid],
    queryFn: () => portalApi.getConversation(cid),
    refetchInterval: 5000,
  });
  const historyQ = useQuery({
    queryKey: ['conv', cid, 'messages'],
    queryFn: () => portalApi.getMessages(cid),
  });

  const [blocks, setBlocks] = useState<ChatBlock[]>([]);
  const [closed, setClosed] = useState(false);
  const counterRef = useRef(0);

  function nextKey(prefix: string) {
    counterRef.current += 1;
    return `${prefix}-${counterRef.current}`;
  }

  useEffect(() => {
    if (historyQ.data) setBlocks(historyToBlocks(historyQ.data as any));
  }, [historyQ.data]);

  useEffect(() => {
    const status = sessionQ.data?.status;
    if (status !== 'running' && status !== 'pending') return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/conversations/${cid}/stream`, {
          credentials: 'include',
          headers: { Accept: 'text/event-stream' },
          signal: ac.signal,
        });
        for await (const ev of parseSseStream(res)) {
          setBlocks(b => applyEvent(b, ev as StreamEvent, nextKey));
        }
      } catch {
        if (!ac.signal.aborted) setClosed(true);
      } finally {
        if (!ac.signal.aborted) setClosed(true);
      }
    })();
    return () => ac.abort();
  }, [cid, sessionQ.data?.status]);

  const status = sessionQ.data?.status ?? 'pending';
  const canChat = status === 'running' || status === 'pending';

  return (
    <ChatShell
      blocks={blocks}
      onSend={(text) => { void portalApi.sendMessage(cid, text); }}
      canChat={canChat}
      headerSlot={
        <div className="text-xs text-stone-500 mb-2">
          状态 <span className="font-medium">{status}</span> · {sessionQ.data?.totalTokens ?? 0} tokens · ${sessionQ.data?.totalCostUsd ?? '0'}
        </div>
      }
      closedHint={closed}
    />
  );
}
