import { useState } from 'react';
import type { Project } from '../api';

interface Props {
  project: Project;
  onStart: (firstMessage: string) => Promise<void>;
  onOpenRepoDialog: () => void;
}

export function ProjectStart({ project, onStart, onOpenRepoDialog }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function go() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      await onStart(t);
      setText('');
    } catch (err) {
      setErrMsg(String((err as Error)?.message ?? err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex-1 flex items-center justify-center bg-canvas-50 px-6">
      <div className="w-full max-w-2xl space-y-6">
        <div className="text-center space-y-2">
          <div className="text-2xl font-medium text-canvas-900">{project.name}</div>
          <div className="text-sm text-canvas-500">
            描述你想做的修改、要分析的代码,或者要解决的问题。
          </div>
        </div>

        <RepoBanner project={project} onOpen={onOpenRepoDialog} />

        <div className="bg-white border border-canvas-200 rounded-2xl p-3 shadow-sm">
          <textarea
            rows={4}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                go();
              }
            }}
            placeholder={
              project.githubRepo
                ? `例如:在 ${project.githubRepo} 里加一个登录限流接口…`
                : '例如:为登录接口加一个 IP 限流,默认 10/分钟…'
            }
            className="w-full text-sm resize-none focus:outline-none placeholder:text-canvas-400"
          />
          <div className="flex items-center justify-between pt-2 border-t border-canvas-100">
            <div className="text-xs text-canvas-500">
              {project.githubRepo
                ? <>仓库 <code className="text-canvas-800">{project.githubRepo}</code> · 会话内可直接 <code>gh</code> / <code>git</code></>
                : <>未绑仓库 · 会话仍可正常使用,只是没有 <code>GH_TOKEN</code></>}
            </div>
            <button
              onClick={go}
              disabled={busy || !text.trim()}
              className="bg-canvas-800 text-canvas-50 text-sm px-4 py-1.5 rounded-lg hover:bg-canvas-900 disabled:bg-canvas-300"
            >
              {busy ? '启动中…' : '开始会话'}
            </button>
          </div>
        </div>

        {errMsg && (
          <div className="text-sm text-rose-700 text-center">
            {errMsg}
          </div>
        )}

        <div className="text-center text-xs text-canvas-400">
          Cmd / Ctrl + Enter 提交
        </div>
      </div>
    </div>
  );
}

function RepoBanner({ project, onOpen }: { project: Project; onOpen: () => void }) {
  if (!project.githubRepo) {
    return (
      <div className="rounded-xl border border-canvas-200 bg-white px-4 py-3 flex items-center gap-3">
        <div className="flex-1 text-sm text-canvas-700">
          可选:绑定一个 GitHub 仓库,会话内 agent 即可直接执行 <code>gh</code> / <code>git</code> 操作。
        </div>
        <button
          onClick={onOpen}
          className="text-xs px-3 py-1.5 rounded border border-canvas-300 text-canvas-800 hover:bg-canvas-100"
        >
          绑定 / 创建仓库
        </button>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-canvas-200 bg-white px-4 py-3 flex items-center gap-3">
      <div className="flex-1 text-sm text-canvas-700">
        当前绑定:
        <a className="text-blue-700 hover:underline ml-1" href={project.githubRepoUrl ?? '#'} target="_blank" rel="noreferrer">
          {project.githubRepo} ↗
        </a>
      </div>
      <button
        onClick={onOpen}
        className="text-xs px-3 py-1.5 rounded border border-canvas-300 text-canvas-800 hover:bg-canvas-100"
      >
        更换 / 解绑
      </button>
    </div>
  );
}
