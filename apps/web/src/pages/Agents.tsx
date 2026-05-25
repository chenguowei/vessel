import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type Agent } from '../api/client';

export function AgentsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['agents'],
    queryFn: () => api.get<Agent[]>('/agents'),
  });

  if (isLoading) return <div className="text-stone-500 text-sm">加载中...</div>;
  const agents = data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-medium text-stone-900">Agents</h1>
        <Link to="/agents/new"
          className="bg-stone-900 text-white text-[12px] px-3 py-1.5 rounded-md hover:bg-stone-700">
          新建 Agent
        </Link>
      </div>
      {agents.length === 0 ? (
        <div className="text-stone-400 text-sm py-8 text-center border border-dashed border-stone-200 rounded-xl">
          没有 Agent。先建一个,或跑 <code className="px-1 py-0.5 bg-stone-100 rounded text-stone-700">pnpm --filter @newvessel/api seed</code> 灌入示例。
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          {agents.map((a, i) => (
            <Link key={a.id} to={`/agents/${a.id}`}
              className={`block px-5 py-3.5 hover:bg-stone-50 transition ${i > 0 ? 'border-t border-stone-100' : ''}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="font-medium text-stone-900 text-[14px] truncate">{a.name}</span>
                  <span className="text-[11px] text-stone-400">{a.model}</span>
                </div>
                <span className="text-[11px] text-stone-400">→ 编辑</span>
              </div>
              <p className="text-[13px] text-stone-600 mt-1 line-clamp-1">{a.description}</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {a.allowedTools.map(t => (
                  <span key={t} className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">{t}</span>
                ))}
                {a.skills.map(s => (
                  <span key={s.skillId} className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-100">
                    {s.name}
                  </span>
                ))}
                {a.allowedTools.length === 0 && a.skills.length === 0 && (
                  <span className="text-[10px] text-stone-400">无工具配置</span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
