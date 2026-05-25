import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import { useQueryClient } from '@tanstack/react-query';

/** 仅当 users 表为空时可访问;否则 backend 会 403,我们跳到 /login。 */
export function RegisterBootstrapPage() {
  const [tenantName, setTenantName] = useState('Acme');
  const [email, setEmail] = useState('admin@example.com');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const nav = useNavigate();
  const qc = useQueryClient();

  useEffect(() => {
    // 试探性 ping:如果已经 bootstrap 过,/auth/register 会返回 403
    api.post('/auth/register', {}).catch(err => {
      if (err instanceof ApiError && err.status === 400) return;   // 字段缺失,正常
      if (err instanceof ApiError && err.status === 403) setNeedLogin(true);
    });
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.post('/auth/register', { tenantName, email, password });
      // 自动登录
      await api.post('/auth/login', { email, password });
      await qc.invalidateQueries({ queryKey: ['auth', 'me'] });
      nav('/');
    } catch (err) {
      if (err instanceof ApiError) setError(`${err.errorCode}: ${err.message}`);
      else setError(String(err));
    } finally {
      setLoading(false);
    }
  }

  if (needLogin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-stone-50">
        <div className="bg-white p-8 rounded-lg shadow-sm w-96 space-y-3">
          <h1 className="text-xl font-semibold">系统已初始化</h1>
          <p className="text-sm text-stone-600">已经创建过首个 admin。请直接登录。</p>
          <button onClick={() => nav('/login')}
            className="w-full bg-stone-900 text-white py-2 rounded hover:bg-stone-700">去登录</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-stone-50">
      <form onSubmit={onSubmit} className="bg-white p-8 rounded-lg shadow-sm w-96 space-y-4">
        <h1 className="text-2xl font-semibold text-stone-800">首次部署:创建租户与 admin</h1>
        <p className="text-xs text-stone-500">仅在首次部署、users 表为空时可用。</p>
        <div>
          <label className="block text-sm text-stone-600 mb-1">租户名</label>
          <input value={tenantName} onChange={e => setTenantName(e.target.value)}
            className="w-full px-3 py-2 border rounded" />
        </div>
        <div>
          <label className="block text-sm text-stone-600 mb-1">管理员邮箱</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)}
            className="w-full px-3 py-2 border rounded" />
        </div>
        <div>
          <label className="block text-sm text-stone-600 mb-1">密码(8+ 字符)</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)}
            className="w-full px-3 py-2 border rounded" />
        </div>
        {error && <div className="text-red-600 text-sm">{error}</div>}
        <button type="submit" disabled={loading}
          className="w-full bg-stone-900 text-white py-2 rounded hover:bg-stone-700 disabled:bg-stone-400">
          {loading ? '创建中...' : '创建并登录'}
        </button>
      </form>
    </div>
  );
}
