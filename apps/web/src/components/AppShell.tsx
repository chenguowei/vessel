import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { logout, useAuth } from '../hooks/useAuth';
import { api, type AppRow, type SessionRow } from '../api/client';
import { fmtTime } from '../lib/time';

// ── Codex 风格调色板 ────────────────────────────────────────
//  bg:  #f7f6f3 整体米白底
//  side: #ffffff sidebar 背景(略低饱和的白)
//  text-strong: #2a2926
//  text-muted:  #908a82
//  accent active: #efece6 选中态浅米
// 用 Tailwind: stone-* 与 neutral-* 混搭

const STATUS_DOT: Record<string, string> = {
  running:   'bg-emerald-500',
  pending:   'bg-amber-500',
  completed: 'bg-stone-400',
  failed:    'bg-rose-500',
  paused:    'bg-sky-500',
};

const navCls = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2.5 px-3 py-1.5 rounded-md text-[13px] transition ${
    isActive
      ? 'bg-stone-200/60 text-stone-900 font-medium'
      : 'text-stone-600 hover:bg-stone-200/40 hover:text-stone-900'
  }`;

// 简约线性 icon(stroke 1.5)
function Icon({ d, className = 'w-[15px] h-[15px]' }: { d: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  home:     'M3 11l9-8 9 8M5 10v10a1 1 0 0 0 1 1h4v-7h4v7h4a1 1 0 0 0 1-1V10',
  chat:     'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  skill:    'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
  agent:    'M12 8V4H8M4 8h16v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM2 14h2M20 14h2M15 13v2M9 13v2',
  team:     'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0 8 4 4 0 0 0 0-8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  history:  'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  logout:   'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};

export function AppShell() {
  const { user } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const loc = useLocation();

  async function onLogout() {
    await logout();
    await qc.invalidateQueries({ queryKey: ['auth', 'me'] });
    nav('/login');
  }

  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api.get<SessionRow[]>('/sessions'),
    refetchInterval: 5000,
  });
  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<AppRow[]>('/apps'),
  });

  const appName = (id: string) => apps.data?.find(a => a.id === id)?.name ?? id.slice(0, 8);
  const recent = (sessions.data ?? []).slice(0, 10);

  return (
    <div className="h-screen flex bg-stone-50 text-stone-900">
      {/* ── Sidebar ───────────────────────────────────────── */}
      <aside className="w-60 flex-shrink-0 bg-stone-100/80 border-r border-stone-200/80 flex flex-col">
        <div className="px-4 pt-4 pb-3 flex items-center gap-2">
          <div className="w-7 h-7 rounded-md bg-stone-900 flex items-center justify-center text-white text-xs font-bold">
            N
          </div>
          <Link to="/" className="font-medium text-stone-900 text-sm">NewVessel</Link>
        </div>

        {/* Group 1: 主入口 */}
        <nav className="px-2 pt-2 space-y-px">
          <NavLink to="/" end className={navCls}>
            <Icon d={ICONS.home} /> Home
          </NavLink>
          <NavLink to="/sessions" className={navCls}>
            <Icon d={ICONS.chat} /> Chats
          </NavLink>
        </nav>

        {/* Group 2: 资源管理 */}
        <div className="px-2 pt-5">
          <div className="text-[10px] font-medium text-stone-400 uppercase tracking-wider px-3 py-1">资源</div>
          <div className="space-y-px">
            <NavLink to="/skills" className={navCls}>
              <Icon d={ICONS.skill} /> Skills
            </NavLink>
            <NavLink to="/agents" className={navCls}>
              <Icon d={ICONS.agent} /> Agents
            </NavLink>
            <NavLink to="/apps" className={navCls}>
              <Icon d={ICONS.team} /> Apps & Teams
            </NavLink>
          </div>
        </div>

        {/* Group 3: 最近会话 */}
        <div className="px-2 pt-5 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between px-3 py-1">
            <span className="text-[10px] font-medium text-stone-400 uppercase tracking-wider">最近会话</span>
            <NavLink to="/sessions"
              className={({ isActive }) => `text-[10px] ${isActive ? 'text-stone-700' : 'text-stone-400 hover:text-stone-600'}`}>
              全部
            </NavLink>
          </div>
          <div className="flex-1 overflow-y-auto space-y-px">
            {recent.length === 0 ? (
              <div className="text-[12px] text-stone-400 px-3 py-1">暂无</div>
            ) : (
              recent.map(s => (
                <NavLink key={s.id} to={`/sessions/${s.id}`}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-3 py-1.5 rounded-md text-[12px] transition ${
                      isActive ? 'bg-stone-200/60 text-stone-900' : 'text-stone-600 hover:bg-stone-200/40'
                    }`}>
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${STATUS_DOT[s.status] ?? 'bg-stone-400'}`} />
                  <span className="truncate flex-1 min-w-0">{appName(s.appId)}</span>
                  <span className="text-[10px] text-stone-400 flex-shrink-0">{fmtTime(s.startedAt)}</span>
                </NavLink>
              ))
            )}
          </div>
        </div>

        {/* User block */}
        <div className="border-t border-stone-200/80 px-2 py-2">
          <div className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-stone-200/40">
            <div className="w-7 h-7 rounded-full bg-stone-300 flex items-center justify-center text-[10px] font-semibold text-stone-700">
              {user?.uid?.slice(0, 2).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[12px] text-stone-800 truncate font-medium">{user?.uid?.slice(0, 14)}</div>
              <div className="text-[10px] text-stone-500">{user?.role}</div>
            </div>
            <button onClick={onLogout}
              title="登出"
              className="text-stone-400 hover:text-stone-700 p-1 rounded">
              <Icon d={ICONS.logout} />
            </button>
          </div>
        </div>
      </aside>

      {/* ── Main ──────────────────────────────────────────── */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header className="border-b border-stone-200/80 bg-white/80 backdrop-blur px-6 py-3 flex items-center gap-3">
          <BreadcrumbForPath path={loc.pathname} />
        </header>
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-4xl mx-auto px-8 py-8 w-full">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  );
}

function BreadcrumbForPath({ path }: { path: string }) {
  let title = 'Home';
  if (path === '/') title = 'Home';
  else if (path.startsWith('/skills')) title = 'Skills';
  else if (path.startsWith('/agents/new')) title = '新建 Agent';
  else if (path.startsWith('/agents/')) title = '编辑 Agent';
  else if (path.startsWith('/agents')) title = 'Agents';
  else if (path.startsWith('/apps/new')) title = '新建 App';
  else if (path.startsWith('/apps/')) title = '编辑 App';
  else if (path.startsWith('/apps')) title = 'Apps & Teams';
  else if (path.startsWith('/sessions/')) title = '会话';
  else if (path.startsWith('/sessions')) title = '历史会话';
  return <h1 className="text-[13px] font-medium text-stone-700">{title}</h1>;
}
