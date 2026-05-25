import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError, type AppRow } from '../api/client';

export function AppsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<AppRow[]>('/apps'),
  });

  const startSession = useMutation({
    mutationFn: async (appId: string) => {
      setError(null);
      const r = await api.post<{ sessionId: string }>('/sessions', { appId });
      return r.sessionId;
    },
    onSuccess: async (sid) => {
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      nav(`/sessions/${sid}`);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) setError(`${err.errorCode}: ${err.message}`);
      else setError(String(err));
    },
  });

  if (isLoading) return <div className="text-stone-500 text-sm">加载中...</div>;
  const apps = data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-medium text-stone-900">Apps & Teams</h1>
        <Link to="/apps/new"
          className="bg-stone-900 text-white text-[12px] px-3 py-1.5 rounded-md hover:bg-stone-700">
          新建 App
        </Link>
      </div>
      {error && (
        <div className="text-[13px] bg-rose-50 border border-rose-200 text-rose-700 rounded-md px-3 py-2">{error}</div>
      )}
      {apps.length === 0 ? (
        <div className="text-stone-400 text-sm py-8 text-center border border-dashed border-stone-200 rounded-xl">
          没有 App。点右上"新建 App"开始。
        </div>
      ) : (
        <div className="space-y-2">
          {apps.map(a => (
            <div key={a.id} className="bg-white border border-stone-200 rounded-xl px-5 py-4 hover:border-stone-300 transition">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <Link to={`/apps/${a.id}`} className="font-medium text-stone-900 hover:underline">{a.name}</Link>
                  <p className="text-[13px] text-stone-600 mt-0.5">{a.description}</p>
                </div>
                <div className="flex gap-1 flex-shrink-0">
                  <button
                    onClick={() => startSession.mutate(a.id)}
                    disabled={startSession.isPending}
                    className="text-[12px] px-3 py-1 bg-stone-900 text-white rounded-md hover:bg-stone-700 disabled:bg-stone-300">
                    启动
                  </button>
                  <Link to={`/apps/${a.id}`}
                    className="text-[12px] px-3 py-1 text-stone-500 hover:text-stone-900 hover:bg-stone-100 rounded-md">
                    编辑
                  </Link>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {a.agents.map(m => (
                  <span key={m.alias}
                    className={`text-[11px] px-2 py-0.5 rounded ${
                      m.isOrchestrator
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-stone-100 text-stone-600'
                    }`}>
                    {m.isOrchestrator && <span className="mr-0.5">●</span>}
                    {m.alias} <span className="text-stone-400">→ {m.agentName}</span>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
