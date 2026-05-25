import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { login } from '../hooks/useAuth';
import { ApiError } from '../api/client';

export function LoginPage() {
  const [email, setEmail] = useState('admin@example.com');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const nav = useNavigate();
  const qc = useQueryClient();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      await qc.invalidateQueries({ queryKey: ['auth', 'me'] });
      nav('/');
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError('登录失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-stone-50">
      <form onSubmit={onSubmit} className="bg-white p-8 rounded-lg shadow-sm w-96 space-y-4">
        <h1 className="text-2xl font-semibold text-stone-800">NewVessel 登录</h1>
        <div>
          <label className="block text-sm text-stone-600 mb-1">邮箱</label>
          <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
            className="w-full px-3 py-2 border border-stone-300 rounded focus:outline-none focus:border-stone-500" />
        </div>
        <div>
          <label className="block text-sm text-stone-600 mb-1">密码</label>
          <input type="password" required value={password} onChange={e => setPassword(e.target.value)}
            className="w-full px-3 py-2 border border-stone-300 rounded focus:outline-none focus:border-stone-500" />
        </div>
        {error && <div className="text-red-600 text-sm">{error}</div>}
        <button type="submit" disabled={loading}
          className="w-full bg-stone-900 text-white py-2 rounded hover:bg-stone-700 disabled:bg-stone-400">
          {loading ? '登录中...' : '登录'}
        </button>
      </form>
    </div>
  );
}
