import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { portalApi, PortalApiError } from '../api';

export function LoginPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState('demo@example.com');
  const [password, setPassword] = useState('demopwd1234');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit() {
    setLoading(true); setErr(null);
    try {
      await portalApi.login(email, password);
      nav('/');
    } catch (e) {
      setErr(e instanceof PortalApiError ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-stone-50">
      <div className="bg-white border rounded-lg p-6 w-80 space-y-3">
        <h1 className="text-xl font-semibold">Portal 登录</h1>
        <div className="text-xs text-stone-500">scaffold 内置 demo 账户;接 SSO/自有用户请改 portal/api。</div>
        <input value={email} onChange={e => setEmail(e.target.value)}
          className="w-full px-3 py-2 border rounded text-sm" placeholder="Email" />
        <input value={password} type="password" onChange={e => setPassword(e.target.value)}
          className="w-full px-3 py-2 border rounded text-sm" placeholder="Password" />
        {err && <div className="text-sm text-rose-600">{err}</div>}
        <button onClick={submit} disabled={loading}
          className="w-full bg-stone-900 text-white py-2 rounded text-sm hover:bg-stone-700 disabled:bg-stone-400">
          {loading ? '...' : '登录'}
        </button>
      </div>
    </div>
  );
}
