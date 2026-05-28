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
    <div className="min-h-screen flex items-center justify-center bg-canvas-50 px-4">
      <div className="w-full max-w-sm bg-white border border-canvas-200 rounded-2xl p-7 space-y-4 shadow-sm">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-canvas-900">SEP · 软件开发平台</h1>
          <div className="text-xs text-canvas-500">scaffold demo 账户;真实部署请接 SSO / 自有用户。</div>
        </div>
        <div className="space-y-2">
          <input
            value={email}
            onChange={e => setEmail(e.target.value)}
            className="w-full px-3 py-2 border border-canvas-300 rounded-lg text-sm focus:outline-none focus:border-canvas-500"
            placeholder="Email"
          />
          <input
            value={password}
            type="password"
            onChange={e => setPassword(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submit(); }}
            className="w-full px-3 py-2 border border-canvas-300 rounded-lg text-sm focus:outline-none focus:border-canvas-500"
            placeholder="Password"
          />
        </div>
        {err && <div className="text-sm text-rose-600">{err}</div>}
        <button
          onClick={submit}
          disabled={loading}
          className="w-full bg-canvas-800 text-canvas-50 py-2 rounded-lg text-sm hover:bg-canvas-900 disabled:bg-canvas-300"
        >
          {loading ? '...' : '登录'}
        </button>
      </div>
    </div>
  );
}
