import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { portalApi } from '../api';
import { GithubSettingsDialog } from './GithubSettingsDialog';

interface Props {
  email: string;
}

export function UserMenu({ email }: Props) {
  const [open, setOpen] = useState(false);
  const [ghOpen, setGhOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  const ghStatusQ = useQuery({
    queryKey: ['github-status'],
    queryFn: () => portalApi.githubStatus(),
    // 5 分钟缓存,UI 角标用,不需要太频繁
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  async function logout() {
    await portalApi.logout();
    location.href = '/login';
  }

  const initial = (email[0] ?? '?').toUpperCase();
  const ghConnected = !!ghStatusQ.data?.connected;
  const ghLogin = ghStatusQ.data?.login ?? null;

  return (
    <div ref={ref} className="relative border-t border-canvas-200 p-2">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 px-2 py-2 rounded hover:bg-canvas-200/60 transition-colors"
      >
        <div className="w-7 h-7 rounded-full bg-canvas-300 text-canvas-800 text-xs font-medium flex items-center justify-center flex-shrink-0">
          {initial}
        </div>
        <div className="flex-1 text-left min-w-0">
          <div className="text-xs text-canvas-800 truncate">{email}</div>
          <div className="text-[10px] text-canvas-500 flex items-center gap-1">
            <span className={'inline-flex w-1.5 h-1.5 rounded-full ' + (ghConnected ? 'bg-emerald-500' : 'bg-canvas-300')} />
            {ghConnected ? `GitHub @${ghLogin}` : 'GitHub 未连接'}
          </div>
        </div>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-canvas-500">
          <circle cx="12" cy="12" r="1" />
          <circle cx="12" cy="5" r="1" />
          <circle cx="12" cy="19" r="1" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-2 right-2 bottom-[calc(100%-4px)] mb-1 rounded-lg border border-canvas-200 bg-white shadow-lg overflow-hidden">
          <button
            className="w-full text-left px-3 py-2 text-sm text-canvas-800 hover:bg-canvas-100 flex items-center gap-2"
            onClick={() => { setOpen(false); setGhOpen(true); }}
          >
            <GithubMark className="w-4 h-4" />
            <span className="flex-1">{ghConnected ? 'GitHub 已连接' : '连接 GitHub'}</span>
            {ghConnected && <span className="text-[10px] text-canvas-500">@{ghLogin}</span>}
          </button>
          <button
            className="w-full text-left px-3 py-2 text-sm text-rose-700 hover:bg-rose-50 border-t border-canvas-200"
            onClick={logout}
          >
            登出
          </button>
        </div>
      )}

      <GithubSettingsDialog open={ghOpen} onClose={() => setGhOpen(false)} />
    </div>
  );
}

function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38l-.01-1.49c-2.22.48-2.69-.94-2.69-.94-.36-.92-.89-1.16-.89-1.16-.73-.5.05-.49.05-.49.81.06 1.24.83 1.24.83.72 1.23 1.88.88 2.34.67.07-.52.28-.87.5-1.07-1.77-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.13 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.11.16 1.93.08 2.13.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.19c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}
