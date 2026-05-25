import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Skill } from '../api/client';

export function SkillsPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['skills'],
    queryFn: () => api.get<Skill[]>('/skills'),
  });
  const [picked, setPicked] = useState<Skill | null>(null);

  if (isLoading) return <div className="text-stone-500 text-sm">加载中...</div>;
  if (error) return <div className="text-rose-600 text-sm">加载失败:{String(error)}</div>;

  const skills = data ?? [];
  const cats = Array.from(new Set(skills.map(s => s.category ?? 'uncategorized'))).sort();

  return (
    <div className="space-y-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-medium text-stone-900">Skills</h1>
        <span className="text-[11px] text-stone-400">
          ⓘ MVP 不支持上传 — Skill 由平台预置或运维灌入
        </span>
      </div>

      {skills.length === 0 ? (
        <div className="text-stone-400 text-sm py-8 text-center border border-dashed border-stone-200 rounded-xl">
          没有 Skill。先跑 <code className="px-1 py-0.5 bg-stone-100 rounded text-stone-700">pnpm --filter @newvessel/api seed</code> 灌入示例。
        </div>
      ) : (
        <>
          {cats.map(cat => (
            <div key={cat} className="space-y-2">
              <h2 className="text-[11px] font-medium text-stone-400 uppercase tracking-wider">{cat}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {skills.filter(s => (s.category ?? 'uncategorized') === cat).map(s => (
                  <button key={s.id} onClick={() => setPicked(s)}
                    className="text-left bg-white border border-stone-200 rounded-xl px-4 py-3 hover:border-stone-300 hover:shadow-sm transition">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-medium text-stone-900 text-[14px] truncate flex-1 min-w-0">{s.name}</h3>
                      <span className="text-[10px] text-stone-400 flex-shrink-0">v{s.version}</span>
                    </div>
                    <p className="mt-1 text-[12px] text-stone-500 line-clamp-2">{s.description}</p>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </>
      )}
      {picked && <SkillModal skill={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}

function SkillModal({ skill, onClose }: { skill: Skill; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-30 bg-stone-900/40 flex items-center justify-center p-6"
      onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl max-w-3xl w-full max-h-[80vh] overflow-auto"
        onClick={e => e.stopPropagation()}>
        <div className="border-b border-stone-100 px-6 py-4 flex items-center justify-between sticky top-0 bg-white">
          <div>
            <h3 className="text-lg font-medium text-stone-900">{skill.name}</h3>
            <p className="text-[11px] text-stone-400">v{skill.version} · {skill.category ?? 'uncategorized'} · {skill.visibility}</p>
          </div>
          <button onClick={onClose} className="text-stone-400 hover:text-stone-900 text-xl leading-none">✕</button>
        </div>
        <div className="px-6 py-4 space-y-4">
          {skill.description && (
            <div>
              <div className="text-[11px] text-stone-400 mb-1 uppercase tracking-wider">描述</div>
              <p className="text-sm text-stone-700">{skill.description}</p>
            </div>
          )}
          {skill.manifest?.invocation && (
            <div>
              <div className="text-[11px] text-stone-400 mb-1 uppercase tracking-wider">实现</div>
              <code className="text-[12px] font-mono bg-stone-50 px-2 py-1 rounded border border-stone-100">
                {skill.manifest.invocation.type}
                {skill.manifest.invocation.handler ? ` · ${skill.manifest.invocation.handler}` : ''}
              </code>
            </div>
          )}
          {skill.manifest?.prompts?.invocation && (
            <div>
              <div className="text-[11px] text-stone-400 mb-1 uppercase tracking-wider">何时使用</div>
              <p className="text-sm bg-stone-50 px-3 py-2 rounded text-stone-700 border border-stone-100">{skill.manifest.prompts.invocation}</p>
            </div>
          )}
          <details>
            <summary className="text-[11px] text-stone-400 cursor-pointer uppercase tracking-wider">Manifest JSON</summary>
            <pre className="text-[11px] bg-stone-50 p-3 rounded mt-2 overflow-auto border border-stone-100 text-stone-700">{JSON.stringify(skill.manifest, null, 2)}</pre>
          </details>
        </div>
      </div>
    </div>
  );
}
