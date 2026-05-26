import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Block as DefaultBlock } from './Block.js';
import type { ChatBlock } from './blocks.js';

interface Props {
  blocks: ChatBlock[];
  onSend: (text: string) => void;
  canChat: boolean;
  /** 上方信息条(状态、cost 等),可选 */
  headerSlot?: ReactNode;
  /** 输入栏右侧或下方扩展槽,可选 */
  footerSlot?: ReactNode;
  /** 自定义 block 渲染,默认使用本包 Block */
  blockRenderer?: (block: ChatBlock) => ReactNode;
  /** 占位提示 */
  placeholder?: string;
  /** 会话已关闭(SSE 断了)的提示 */
  closedHint?: boolean;
}

export function ChatShell({
  blocks,
  onSend,
  canChat,
  headerSlot,
  footerSlot,
  blockRenderer,
  placeholder,
  closedHint,
}: Props) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [blocks]);

  async function send() {
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      onSend(text);
      setInput('');
    } finally {
      setSending(false);
    }
  }

  const render = blockRenderer ?? ((b: ChatBlock) => <DefaultBlock block={b} />);

  return (
    <div className="flex flex-col h-full">
      {headerSlot}

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto bg-white border border-stone-200 rounded-xl p-4 space-y-4"
      >
        {blocks.length === 0 && (
          <div className="text-sm text-stone-400">输入下方消息开始对话。</div>
        )}
        {blocks.map(b => (
          <div key={b.key}>{render(b)}</div>
        ))}
        {closedHint && <div className="text-xs text-stone-400">连接已关闭。</div>}
      </div>

      <div className="mt-3 flex gap-2">
        <textarea
          rows={2}
          value={input}
          disabled={!canChat}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={canChat ? (placeholder ?? '输入消息(Cmd/Ctrl+Enter 发送)...') : '会话已结束'}
          className="flex-1 px-3 py-2 border border-stone-200 rounded-lg resize-none disabled:bg-stone-50 focus:outline-none focus:border-stone-400"
        />
        <button
          onClick={send}
          disabled={!canChat || sending}
          className="bg-stone-900 text-white text-sm px-4 rounded-lg hover:bg-stone-700 disabled:bg-stone-300"
        >
          {sending ? '...' : '发送'}
        </button>
        {footerSlot}
      </div>
    </div>
  );
}
