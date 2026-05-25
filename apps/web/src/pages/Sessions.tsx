import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type SessionRow } from '../api/client';
import { fmtAbsolute, fmtRelative } from '../lib/time';

const STATUS_COLORS: Record<string, string> = {
  running:   'bg-emerald-50 text-emerald-700 border-emerald-200',
  pending:   'bg-amber-50 text-amber-700 border-amber-200',
  completed: 'bg-stone-100 text-stone-600 border-stone-200',
  failed:    'bg-rose-50 text-rose-700 border-rose-200',
  paused:    'bg-sky-50 text-sky-700 border-sky-200',
};

export function SessionsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api.get<SessionRow[]>('/sessions'),
    refetchInterval: 5000,
  });

  if (isLoading) return <div className="text-stone-500 text-sm">加载中...</div>;
  const rows = data ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-medium text-stone-900">历史会话</h1>
      {rows.length === 0 ? (
        <div className="text-stone-400 text-sm py-8 text-center border border-dashed border-stone-200 rounded-xl">
          还没有 session。回 <Link to="/" className="text-stone-700 underline">Home</Link> 选一个 App 开始。
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          {rows.map((s, i) => (
            <Link key={s.id} to={`/sessions/${s.id}`}
              className={`flex items-center gap-3 px-4 py-3 hover:bg-stone-50 transition ${i > 0 ? 'border-t border-stone-100' : ''}`}>
              <div className="flex-1 min-w-0">
                <div className="font-mono text-[13px] text-stone-700 truncate">{s.id}</div>
                <div className="text-[11px] text-stone-400 mt-0.5">
                  开始 {fmtAbsolute(s.startedAt)} · 结束 {s.endedAt ? fmtRelative(s.endedAt) : '—'} · ${s.totalCostUsd ?? '0'} · {s.totalTokens ?? 0} tokens
                </div>
              </div>
              <span className={`text-[10px] px-2 py-0.5 rounded border ${STATUS_COLORS[s.status] ?? 'bg-stone-100 text-stone-600 border-stone-200'}`}>
                {s.status}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
