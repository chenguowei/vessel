import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiKeys, type AppApiKeyCreated } from '../api/apiKeys';
import { ApiError } from '../api/client';

interface Props {
  appId: string;
}

export function ApiKeysPanel({ appId }: Props) {
  const qc = useQueryClient();
  const listQ = useQuery({
    queryKey: ['apiKeys', appId],
    queryFn: () => apiKeys.list(appId),
  });

  const [name, setName] = useState('');
  const [createdKey, setCreatedKey] = useState<AppApiKeyCreated | null>(null);
  const [error, setError] = useState<string | null>(null);

  const createM = useMutation({
    mutationFn: (n: string) => apiKeys.create(appId, n),
    onSuccess: async (res) => {
      setCreatedKey(res);
      setName('');
      setError(null);
      await qc.invalidateQueries({ queryKey: ['apiKeys', appId] });
    },
    onError: (e: unknown) => {
      setError(e instanceof ApiError ? `${e.errorCode}: ${e.message}` : String(e));
    },
  });

  const revokeM = useMutation({
    mutationFn: (keyId: string) => apiKeys.revoke(appId, keyId),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['apiKeys', appId] });
    },
  });

  const rows = listQ.data ?? [];

  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
  }

  return (
    <div className="space-y-4 bg-white border rounded-lg p-4">
      <div>
        <h2 className="text-lg font-semibold">API Keys</h2>
        <p className="text-sm text-stone-500 mt-1">
          供 portal/api 调用 Outer API(<code>/apps/{appId}/...</code>)。明文只在签发时显示一次,务必妥善保存。
        </p>
      </div>

      {createdKey && (
        <div className="border-l-4 border-amber-400 bg-amber-50 p-3 rounded">
          <div className="text-sm font-semibold text-amber-900">
            ⚠️ 这是 API Key 「{createdKey.name}」的明文 — 只显示这一次,关闭后无法找回。
          </div>
          <div className="mt-2 flex items-center gap-2">
            <code className="flex-1 text-xs bg-white border rounded px-2 py-1 break-all">
              {createdKey.plaintext}
            </code>
            <button onClick={() => copy(createdKey.plaintext)}
              className="text-sm bg-amber-600 text-white px-3 py-1 rounded hover:bg-amber-700">
              复制
            </button>
            <button onClick={() => setCreatedKey(null)}
              className="text-sm text-amber-900 px-3 py-1 hover:underline">
              我已保存,关闭
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="名称(如 prod / staging / customer-A)"
          className="flex-1 px-3 py-2 border rounded text-sm"
        />
        <button
          disabled={!name.trim() || createM.isPending}
          onClick={() => createM.mutate(name.trim())}
          className="bg-stone-900 text-white text-sm px-4 py-2 rounded hover:bg-stone-700 disabled:bg-stone-400"
        >
          {createM.isPending ? '签发中...' : '+ 新建 Key'}
        </button>
      </div>

      {error && <div className="text-red-600 text-sm">{error}</div>}

      {listQ.isLoading ? (
        <div className="text-sm text-stone-500">加载中...</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-stone-500">还没有 API Key。</div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-stone-500 border-b">
              <th className="py-2">名称</th>
              <th className="py-2">创建时间</th>
              <th className="py-2">状态</th>
              <th className="py-2 w-24"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(k => (
              <tr key={k.id} className="border-b last:border-0">
                <td className="py-2 font-mono text-xs">{k.name}</td>
                <td className="py-2 text-stone-500">
                  {k.createdAt ? new Date(k.createdAt * 1000).toLocaleString() : '-'}
                </td>
                <td className="py-2">
                  {k.revokedAt ? (
                    <span className="text-stone-400">已撤销</span>
                  ) : (
                    <span className="text-green-700">有效</span>
                  )}
                </td>
                <td className="py-2 text-right">
                  {!k.revokedAt && (
                    <button
                      onClick={() => {
                        if (confirm(`撤销 Key「${k.name}」?撤销后不可恢复。`)) {
                          revokeM.mutate(k.id);
                        }
                      }}
                      className="text-red-600 hover:underline"
                    >
                      撤销
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
