/**
 * 订阅 session 事件流(SSE)。
 * 注意:浏览器 EventSource 不支持自定义 header,鉴权依靠 cookie(httpOnly token)。
 */
export type SseEvent =
  | { type: 'text_delta'; text: string; agentAlias?: string }
  | { type: 'tool_use'; toolId: string; name: string; input: unknown; agentAlias?: string }
  | { type: 'tool_result'; toolId: string; output: unknown; isError: boolean }
  | { type: 'subagent_start'; alias: string; prompt: string }
  | { type: 'subagent_end'; alias: string; result: unknown }
  | { type: 'usage'; inputTokens: number; outputTokens: number; costUsd: number }
  | { type: 'done'; reason: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'user_message'; text: string };

export function subscribeSession(
  sid: string,
  onEvent: (ev: SseEvent) => void,
  onClose?: () => void,
): () => void {
  const es = new EventSource(`/api/sessions/${sid}/stream`, { withCredentials: true });

  const TYPES = [
    'text_delta', 'tool_use', 'tool_result',
    'subagent_start', 'subagent_end',
    'usage', 'done', 'error', 'user_message',
  ];
  for (const t of TYPES) {
    es.addEventListener(t, (e: MessageEvent) => {
      try { onEvent(JSON.parse(e.data) as SseEvent); } catch { /* ignore */ }
    });
  }

  es.onerror = () => {
    es.close();
    onClose?.();
  };

  return () => es.close();
}
