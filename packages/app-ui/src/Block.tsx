import type { ChatBlock } from './blocks.js';

interface Props {
  block: ChatBlock;
}

export function Block({ block: b }: Props) {
  const isUser = b.role === 'user';
  const isSystem = b.role === 'system';
  const icon = isUser ? '👤' : (b.agentAlias ? aliasToIcon(b.agentAlias) : '👑');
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

function aliasToIcon(alias: string): string {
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
