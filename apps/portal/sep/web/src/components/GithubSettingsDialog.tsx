/**
 * GitHub 设置对话框 — 粘 PAT、查看状态、断开。
 *
 * 设计取舍:
 *   - 文案推 fine-grained PAT(per-repo + 强制过期),classic 兼容但不主推
 *   - PAT 输入框 type=password,提交后清空,plaintext 不留状态
 *   - 失败信息直接展示后端 message(已过滤敏感字段)
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { portalApi, PortalApiError } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
}

export function GithubSettingsDialog({ open, onClose }: Props) {
  const qc = useQueryClient();
  const statusQ = useQuery({
    queryKey: ['github-status'],
    queryFn: () => portalApi.githubStatus(),
    enabled: open,
  });

  const [token, setToken] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const connect = useMutation({
    mutationFn: (t: string) => portalApi.githubConnect(t),
    onSuccess: async () => {
      setToken('');
      setErrMsg(null);
      await qc.invalidateQueries({ queryKey: ['github-status'] });
    },
    onError: (e: unknown) => {
      setErrMsg(e instanceof PortalApiError ? `${e.errorCode}: ${e.message}` : String((e as Error)?.message ?? e));
    },
  });

  const disconnect = useMutation({
    mutationFn: () => portalApi.githubDisconnect(),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['github-status'] });
    },
  });

  const revalidate = useMutation({
    mutationFn: () => portalApi.githubRevalidate(),
    onSuccess: async () => {
      setErrMsg(null);
      await qc.invalidateQueries({ queryKey: ['github-status'] });
    },
    onError: (e: unknown) => {
      setErrMsg(e instanceof PortalApiError ? `${e.errorCode}: ${e.message}` : String((e as Error)?.message ?? e));
    },
  });

  if (!open) return null;
  const s = statusQ.data;

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-[520px] max-w-[92vw] overflow-hidden">
        <header className="px-5 py-3 border-b border-canvas-200 flex items-center gap-2">
          <GithubMark className="w-5 h-5 text-canvas-800" />
          <div className="text-sm font-semibold text-canvas-900 flex-1">GitHub 设置</div>
          <button onClick={onClose} className="text-canvas-500 hover:text-canvas-800 text-xl leading-none">×</button>
        </header>

        <div className="px-5 py-4 space-y-4">
          {statusQ.isLoading && <div className="text-xs text-canvas-500">加载中…</div>}

          {s?.connected && (
            <div className="rounded-lg border border-canvas-200 bg-canvas-50 p-3 space-y-1 text-sm">
              <div className="flex items-center gap-2">
                <span className="inline-flex w-2 h-2 rounded-full bg-emerald-500" />
                <span className="font-medium text-canvas-900">@{s.login}</span>
                <span className="text-canvas-500 text-xs">{s.tokenKind ?? 'unknown'}</span>
              </div>
              <div className="text-xs text-canvas-500">
                邮箱 <span className="text-canvas-800">{s.email ?? '(未公开,提交将走 noreply)'}</span>
              </div>
              <div className="text-xs text-canvas-500">
                token 末四位 <code className="text-canvas-800">{s.tokenLast4}</code>
                {s.scopes ? <> · scopes <code className="text-canvas-800">{s.scopes || '(无)'}</code></> : null}
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => revalidate.mutate()}
                  disabled={revalidate.isPending}
                  className="text-xs px-3 py-1 rounded border border-canvas-300 text-canvas-800 hover:bg-canvas-100"
                >
                  {revalidate.isPending ? '校验中…' : '重新校验'}
                </button>
                <button
                  onClick={() => { if (confirm('断开 GitHub?这会让所有项目无法在新会话中调用 git/gh。')) disconnect.mutate(); }}
                  disabled={disconnect.isPending}
                  className="text-xs px-3 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                >
                  断开
                </button>
              </div>
            </div>
          )}

          {!s?.connected && (
            <div className="space-y-2 text-xs text-canvas-600">
              <div className="text-sm text-canvas-800 font-medium">连接 GitHub</div>
              <p>
                推荐使用
                <a className="text-blue-700 underline mx-1"
                   href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noreferrer">
                  fine-grained Personal Access Token
                </a>
                — 可指定到具体仓库、强制过期。
              </p>
              <p>
                所需权限:<code>Contents: Read &amp; write</code>、<code>Metadata: Read</code>(创建仓库还需
                <code className="ml-1">Administration: Read &amp; write</code>)。
              </p>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs text-canvas-500">{s?.connected ? '更新 PAT(粘新值即覆盖)' : '粘贴 Personal Access Token'}</label>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={e => setToken(e.target.value)}
              placeholder="github_pat_… 或 ghp_…"
              className="w-full text-sm font-mono px-3 py-2 rounded border border-canvas-300 focus:outline-none focus:border-canvas-500"
            />
            {errMsg && <div className="text-xs text-rose-700">{errMsg}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={onClose}
                className="text-sm px-3 py-1.5 rounded text-canvas-700 hover:bg-canvas-100"
              >
                取消
              </button>
              <button
                onClick={() => { if (token.trim()) connect.mutate(token.trim()); }}
                disabled={!token.trim() || connect.isPending}
                className="text-sm px-3 py-1.5 rounded bg-canvas-800 text-canvas-50 hover:bg-canvas-900 disabled:bg-canvas-300"
              >
                {connect.isPending ? '校验中…' : s?.connected ? '更新' : '连接'}
              </button>
            </div>
          </div>

          <div className="text-[11px] text-canvas-400 leading-relaxed">
            sep 把 PAT 加密保存在 portal 自有数据库,**永不**暴露给前端、永不进平台底座。
            撤销时请同时去 GitHub 设置页删除该 token —
            sep 不会替你撤销远端 token。
          </div>
        </div>
      </div>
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
