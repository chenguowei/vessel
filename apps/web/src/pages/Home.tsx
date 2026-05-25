import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type AppRow, type SessionRow } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { fmtRelative } from '../lib/time';

export function HomePage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();

  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<AppRow[]>('/apps'),
  });
  const recent = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api.get<SessionRow[]>('/sessions'),
  });

  const [pickedAppId, setPickedAppId] = useState<string>('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pickedAppId && apps.data?.length) {
      setPickedAppId(apps.data[0]!.id);
    }
  }, [apps.data, pickedAppId]);

  const startSession = useMutation({
    mutationFn: async () => {
      setError(null);
      if (!pickedAppId) throw new Error('请先选择一个 App / Team');
      const r = await api.post<{ sessionId: string }>('/sessions', {
        appId: pickedAppId,
        message: text.trim() || undefined,
      });
      return r.sessionId;
    },
    onSuccess: async (sid) => {
      await qc.invalidateQueries({ queryKey: ['sessions'] });
      nav(`/sessions/${sid}`);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) setError(`${err.errorCode}: ${err.message}`);
      else setError(String((err as Error).message ?? err));
    },
  });

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 6) return '夜深了';
    if (h < 12) return '早上好';
    if (h < 18) return '下午好';
    return '晚上好';
  })();

  const allApps = apps.data ?? [];
  const pickedApp = allApps.find(a => a.id === pickedAppId);
  const recentSessions = (recent.data ?? []).slice(0, 8);

  return (
    <div className="space-y-12 pt-8">
      {/* Hero */}
      <div className="text-center space-y-2">
        <h1 className="text-[32px] font-medium text-stone-900 tracking-tight">
          {greeting},<span className="text-stone-500 font-normal">{user?.uid?.slice(0, 8)}</span>
        </h1>
        <p className="text-[14px] text-stone-500">
          选一个 App 或 Team,告诉它你想做什么。
        </p>
      </div>

      {/* Composer */}
      <div className="space-y-3">
        <div className="bg-white border border-stone-200 rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.04)] overflow-hidden">
          <textarea rows={4} value={text}
            disabled={!pickedAppId || startSession.isPending}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                startSession.mutate();
              }
            }}
            placeholder={pickedAppId ? '提问或指派任务给团队...' : '先在下方选一个 App'}
            className="w-full px-5 py-4 text-[14px] resize-none focus:outline-none disabled:bg-stone-50/50 placeholder:text-stone-400" />

          <div className="border-t border-stone-100 px-3 py-2 flex items-center gap-2 flex-wrap">
            {allApps.length === 0 ? (
              <Link to="/apps/new" className="text-[12px] text-stone-500 hover:text-stone-900 px-2">
                还没有 App,去新建一个 →
              </Link>
            ) : (
              <>
                <span className="text-[11px] text-stone-400 ml-1 mr-1">App</span>
                {allApps.map(a => (
                  <button key={a.id} onClick={() => setPickedAppId(a.id)}
                    className={`text-[12px] px-2.5 py-1 rounded-md transition ${
                      a.id === pickedAppId
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-600 hover:bg-stone-100'
                    }`}>
                    {a.name}
                  </button>
                ))}
                <Link to="/apps/new"
                  className="text-[12px] px-2 py-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-100">
                  + 新建
                </Link>
              </>
            )}
            <div className="flex-1" />
            <span className="text-[10px] text-stone-400">⌘ + ↵</span>
            <button onClick={() => startSession.mutate()}
              disabled={!pickedAppId || startSession.isPending}
              className="bg-stone-900 text-white text-[12px] px-3 py-1.5 rounded-md hover:bg-stone-700 disabled:bg-stone-300 transition">
              {startSession.isPending ? '启动中' : '发送'}
            </button>
          </div>
        </div>

        {pickedApp && (
          <div className="px-2 flex items-center gap-2 flex-wrap text-[11px] text-stone-500">
            <span>{pickedApp.description}</span>
            {pickedApp.agents.length > 0 && <span className="text-stone-300">·</span>}
            {pickedApp.agents.map(m => (
              <span key={m.alias}>
                {m.isOrchestrator && <span className="text-amber-600 mr-0.5">●</span>}
                {m.alias}
              </span>
            )).reduce<React.ReactNode[]>((acc, el, i) => {
              if (i > 0) acc.push(<span key={`sep-${i}`} className="text-stone-300">·</span>);
              acc.push(el);
              return acc;
            }, [])}
          </div>
        )}

        {error && (
          <div className="text-[13px] text-rose-600 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
            {error}
          </div>
        )}
      </div>

      {/* Recent */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-[12px] font-medium text-stone-500 uppercase tracking-wider">最近会话</h2>
          <Link to="/sessions" className="text-[12px] text-stone-400 hover:text-stone-700">查看全部 →</Link>
        </div>
        {recentSessions.length === 0 ? (
          <div className="text-[13px] text-stone-400 py-8 text-center border border-dashed border-stone-200 rounded-xl">
            还没有会话。在上方提一个问题开始第一次对话。
          </div>
        ) : (
          <div className="border border-stone-200 rounded-xl overflow-hidden bg-white">
            {recentSessions.map((s, i) => (
              <Link key={s.id} to={`/sessions/${s.id}`}
                className={`flex items-center gap-3 px-4 py-2.5 hover:bg-stone-50 transition ${
                  i > 0 ? 'border-t border-stone-100' : ''
                }`}>
                <StatusDot status={s.status} />
                <div className="font-medium text-[13px] text-stone-800 truncate flex-1 min-w-0">
                  {allApps.find(a => a.id === s.appId)?.name ?? s.appId.slice(0, 8)}
                </div>
                <div className="text-[11px] text-stone-400">${s.totalCostUsd ?? '0'}</div>
                <div className="text-[11px] text-stone-400 w-16 text-right">{s.totalTokens ?? 0} tk</div>
                <div className="text-[11px] text-stone-400 w-20 text-right">{fmtRelative(s.startedAt)}</div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function StatusDot({ status }: { status: string }) {
  const map: Record<string, string> = {
    running:   'bg-emerald-500',
    pending:   'bg-amber-500',
    completed: 'bg-stone-400',
    failed:    'bg-rose-500',
    paused:    'bg-sky-500',
  };
  return <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${map[status] ?? 'bg-stone-400'}`} />;
}
