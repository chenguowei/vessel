/**
 * 项目仓库面板 — 链接已有 repo,或新建 repo。
 *
 * 形态:
 *   - tab1「选择现有」:列已绑用户能看见的 repo,点击 → PUT /projects/:pid/github-repo
 *   - tab2「新建仓库」:填名字 / 描述 / 私有,提交 → 平台调 GH 创建,返回后立即绑给项目
 *
 * 未连 GitHub → 提示去设置页连接(由父组件处理)。
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { portalApi, PortalApiError, type GithubRepo, type Project } from '../api';

interface Props {
  project: Project;
  open: boolean;
  onClose: () => void;
  onMissingCredential: () => void;
}

export function ProjectGithubRepoDialog({ project, open, onClose, onMissingCredential }: Props) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'pick' | 'create'>(project.githubRepo ? 'pick' : 'create');
  const [filter, setFilter] = useState('');
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const reposQ = useQuery({
    queryKey: ['github-repos'],
    queryFn: () => portalApi.listGithubRepos(),
    enabled: open && tab === 'pick',
    retry: false,
  });

  const filtered = useMemo(() => {
    if (!reposQ.data) return [];
    const f = filter.trim().toLowerCase();
    if (!f) return reposQ.data;
    return reposQ.data.filter(r => r.fullName.toLowerCase().includes(f));
  }, [reposQ.data, filter]);

  const link = useMutation({
    mutationFn: (repo: GithubRepo) =>
      portalApi.setProjectGithubRepo(project.id, { fullName: repo.fullName, htmlUrl: repo.htmlUrl }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['projects'] });
      onClose();
    },
  });

  const unlink = useMutation({
    mutationFn: () => portalApi.setProjectGithubRepo(project.id, null),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const [newName, setNewName] = useState(project.name.replace(/\s+/g, '-').toLowerCase());
  const [newDesc, setNewDesc] = useState('');
  const [newPrivate, setNewPrivate] = useState(true);
  const [newOwner, setNewOwner] = useState('');

  const create = useMutation({
    mutationFn: async () => {
      const repo = await portalApi.createGithubRepo({
        name: newName.trim(),
        description: newDesc.trim() || undefined,
        private: newPrivate,
        owner: newOwner.trim() || undefined,
      });
      await portalApi.setProjectGithubRepo(project.id, { fullName: repo.fullName, htmlUrl: repo.htmlUrl });
      return repo;
    },
    onSuccess: async () => {
      setErrMsg(null);
      await qc.invalidateQueries({ queryKey: ['projects'] });
      await qc.invalidateQueries({ queryKey: ['github-repos'] });
      onClose();
    },
    onError: (e: unknown) => {
      const code = e instanceof PortalApiError ? e.errorCode : 'unknown';
      const msg = e instanceof PortalApiError ? e.message : String((e as Error)?.message ?? e);
      if (code === 'not_connected') { onMissingCredential(); return; }
      setErrMsg(`${code}: ${msg}`);
    },
  });

  // 如果列表请求 412(没绑凭据),让父组件去开设置弹窗
  if (open && reposQ.error instanceof PortalApiError && reposQ.error.errorCode === 'not_connected') {
    queueMicrotask(onMissingCredential);
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-[640px] max-w-[95vw] flex flex-col max-h-[80vh]">
        <header className="px-5 py-3 border-b border-canvas-200 flex items-center gap-3">
          <div className="text-sm font-semibold text-canvas-900">项目仓库 · {project.name}</div>
          <div className="flex-1" />
          {project.githubRepo && (
            <a
              href={project.githubRepoUrl ?? '#'}
              target="_blank" rel="noreferrer"
              className="text-xs text-blue-700 hover:underline"
            >
              {project.githubRepo} ↗
            </a>
          )}
          <button onClick={onClose} className="text-canvas-500 hover:text-canvas-800 text-xl leading-none">×</button>
        </header>

        <div className="px-5 pt-3 flex gap-1 text-sm">
          <TabButton active={tab === 'pick'} onClick={() => setTab('pick')}>选择已有</TabButton>
          <TabButton active={tab === 'create'} onClick={() => setTab('create')}>新建仓库</TabButton>
          {project.githubRepo && (
            <button
              onClick={() => unlink.mutate()}
              className="ml-auto text-xs text-rose-700 hover:underline"
            >
              解除当前绑定
            </button>
          )}
        </div>

        {tab === 'pick' && (
          <div className="flex-1 overflow-hidden flex flex-col">
            <div className="px-5 py-3">
              <input
                type="search"
                placeholder="过滤 owner/repo…"
                value={filter}
                onChange={e => setFilter(e.target.value)}
                className="w-full text-sm px-3 py-2 rounded border border-canvas-300 focus:outline-none focus:border-canvas-500"
              />
            </div>
            <div className="flex-1 overflow-y-auto px-5 pb-4">
              {reposQ.isLoading && <div className="text-xs text-canvas-500">读取仓库列表…</div>}
              {reposQ.error && !(reposQ.error instanceof PortalApiError && reposQ.error.errorCode === 'not_connected') && (
                <div className="text-xs text-rose-700">读取失败:{(reposQ.error as Error).message}</div>
              )}
              {filtered.length === 0 && reposQ.data && (
                <div className="text-xs text-canvas-500">没有匹配的仓库。</div>
              )}
              <ul className="divide-y divide-canvas-100">
                {filtered.map(r => (
                  <li key={r.id} className="py-2 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-canvas-900 truncate flex items-center gap-2">
                        {r.fullName}
                        {r.private && <span className="text-[10px] uppercase tracking-wide text-canvas-500">private</span>}
                        {project.githubRepo === r.fullName && <span className="text-[10px] uppercase tracking-wide text-emerald-600">当前</span>}
                      </div>
                      {r.description && <div className="text-xs text-canvas-500 truncate">{r.description}</div>}
                    </div>
                    <button
                      onClick={() => link.mutate(r)}
                      disabled={link.isPending || project.githubRepo === r.fullName}
                      className="text-xs px-3 py-1 rounded bg-canvas-800 text-canvas-50 hover:bg-canvas-900 disabled:bg-canvas-300"
                    >
                      {project.githubRepo === r.fullName ? '已绑定' : '绑定'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {tab === 'create' && (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-sm">
            <Field label="仓库名">
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="my-new-app"
                className="w-full text-sm font-mono px-3 py-2 rounded border border-canvas-300 focus:outline-none focus:border-canvas-500"
              />
            </Field>
            <Field label="描述(可选)">
              <input
                value={newDesc}
                onChange={e => setNewDesc(e.target.value)}
                className="w-full text-sm px-3 py-2 rounded border border-canvas-300 focus:outline-none focus:border-canvas-500"
              />
            </Field>
            <Field label="组织 owner(可选,留空 = 个人)">
              <input
                value={newOwner}
                onChange={e => setNewOwner(e.target.value)}
                placeholder="例如 my-org;留空就建到个人 namespace"
                className="w-full text-sm font-mono px-3 py-2 rounded border border-canvas-300 focus:outline-none focus:border-canvas-500"
              />
            </Field>
            <label className="flex items-center gap-2 text-canvas-700">
              <input type="checkbox" checked={newPrivate} onChange={e => setNewPrivate(e.target.checked)} />
              私有仓库
            </label>
            <div className="text-[11px] text-canvas-500">
              将自动初始化一个空 README,以便 agent clone 后立刻有可 commit 的分支。
            </div>
            {errMsg && <div className="text-xs text-rose-700">{errMsg}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={onClose} className="text-sm px-3 py-1.5 rounded text-canvas-700 hover:bg-canvas-100">取消</button>
              <button
                onClick={() => create.mutate()}
                disabled={!newName.trim() || create.isPending}
                className="text-sm px-3 py-1.5 rounded bg-canvas-800 text-canvas-50 hover:bg-canvas-900 disabled:bg-canvas-300"
              >
                {create.isPending ? '创建中…' : '创建并绑定'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-canvas-500">{label}</div>
      {children}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={
        'px-3 py-1.5 text-sm rounded ' +
        (active ? 'bg-canvas-800 text-canvas-50' : 'text-canvas-700 hover:bg-canvas-100')
      }
    >
      {children}
    </button>
  );
}
