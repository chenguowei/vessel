import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChatShell, applyEvent, historyToBlocks, type ChatBlock } from '@newvessel/app-ui';
import { parseSseStream, type StreamEvent } from '@newvessel/app-client';
import { portalApi } from '../api';

interface Props {
  conversationId: string;
  projectId: string;
  onNewConversation?: () => void;
}

export function ConversationView({ conversationId, projectId, onNewConversation }: Props) {
  const qc = useQueryClient();

  const sessionQ = useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: () => portalApi.getConversation(conversationId),
    refetchInterval: 5000,
  });

  const historyQ = useQuery({
    queryKey: ['conversation', conversationId, 'messages'],
    queryFn: () => portalApi.getMessages(conversationId),
  });

  const [blocks, setBlocks] = useState<ChatBlock[]>([]);
  const [closed, setClosed] = useState(false);
  const counterRef = useRef(0);

  function nextKey(prefix: string) {
    counterRef.current += 1;
    return `${prefix}-${counterRef.current}`;
  }

  useEffect(() => {
    counterRef.current = 0;
    setBlocks([]);
    setClosed(false);
  }, [conversationId]);

  useEffect(() => {
    if (historyQ.data) setBlocks(historyToBlocks(historyQ.data as any));
  }, [historyQ.data, conversationId]);

  useEffect(() => {
    const status = sessionQ.data?.status;
    if (status !== 'running' && status !== 'pending') return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/conversations/${conversationId}/stream`, {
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
        if (!ac.signal.aborted) {
          setClosed(true);
          qc.invalidateQueries({ queryKey: ['conversations', projectId] });
        }
      }
    })();
    return () => ac.abort();
  }, [conversationId, sessionQ.data?.status, qc, projectId]);

  const status = sessionQ.data?.status ?? 'pending';
  const canChat = status === 'running' || status === 'pending';
  const title = sessionQ.data?.title ?? '会话';

  return (
    <div className="flex flex-col h-full">
      <header className="px-6 py-3 border-b border-canvas-200 bg-white flex items-center gap-3">
        <div className="font-medium text-canvas-900 flex-1 truncate">{title}</div>
        <div className="text-xs text-canvas-500">
          状态 <span className="text-canvas-800 font-medium">{status}</span>
          {' · '}
          {sessionQ.data?.totalTokens ?? 0} tokens
          {' · '}
          ${sessionQ.data?.totalCostUsd ?? '0'}
        </div>
        {onNewConversation && (
          <button
            onClick={onNewConversation}
            className="text-xs px-3 py-1 rounded border border-canvas-300 text-canvas-800 hover:bg-canvas-100"
          >
            + 新会话
          </button>
        )}
      </header>

      <div className="flex-1 overflow-hidden p-4 bg-canvas-50">
        <ChatShell
          blocks={blocks}
          onSend={(text) => { void portalApi.sendMessage(conversationId, text); }}
          canChat={canChat}
          closedHint={closed}
          placeholder="要求后续变更…(Cmd/Ctrl+Enter 发送)"
        />
      </div>
    </div>
  );
}
