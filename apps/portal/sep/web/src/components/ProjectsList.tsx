import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { portalApi, type Project } from '../api';

interface Props {
  activeProjectId: string | null;
  activeConversationId: string | null;
  onSelectProject: (pid: string) => void;
  onSelectConversation: (pid: string, cid: string) => void;
  onCreateProject: () => void;
}

export function ProjectsList({
  activeProjectId,
  activeConversationId,
  onSelectProject,
  onSelectConversation,
  onCreateProject,
}: Props) {
  const projectsQ = useQuery({
    queryKey: ['projects'],
    queryFn: () => portalApi.listProjects(),
  });

  return (
    <div className="flex-1 overflow-y-auto px-2 py-3">
      <div className="px-2 mb-1.5 flex items-center justify-between">
        <div className="text-xs font-medium text-canvas-500 uppercase tracking-wide">项目</div>
        <button
          onClick={onCreateProject}
          title="新建项目"
          className="text-canvas-500 hover:text-canvas-800 hover:bg-canvas-200 w-6 h-6 rounded flex items-center justify-center transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </div>

      {projectsQ.isLoading && (
        <div className="px-2 py-1 text-xs text-canvas-400">加载中…</div>
      )}
      {projectsQ.data?.length === 0 && (
        <div className="px-2 py-2 text-xs text-canvas-400">还没有项目,点 + 新建一个</div>
      )}
      {projectsQ.data?.map(p => (
        <ProjectRow
          key={p.id}
          project={p}
          isActive={p.id === activeProjectId}
          activeConversationId={p.id === activeProjectId ? activeConversationId : null}
          onSelect={() => onSelectProject(p.id)}
          onSelectConversation={(cid) => onSelectConversation(p.id, cid)}
        />
      ))}
    </div>
  );
}

function ProjectRow({
  project,
  isActive,
  activeConversationId,
  onSelect,
  onSelectConversation,
}: {
  project: Project;
  isActive: boolean;
  activeConversationId: string | null;
  onSelect: () => void;
  onSelectConversation: (cid: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (isActive) setExpanded(true);
  }, [isActive]);

  const convsQ = useQuery({
    queryKey: ['conversations', project.id],
    queryFn: () => portalApi.listConversations(project.id),
    enabled: expanded || isActive,
    refetchInterval: isActive ? 8_000 : false,
  });

  return (
    <div>
      <button
        onClick={() => {
          onSelect();
          setExpanded(true);
        }}
        className={
          'w-full flex items-center gap-2 px-2 py-1.5 text-sm rounded transition-colors ' +
          (isActive
            ? 'bg-canvas-200 text-canvas-900 font-medium'
            : 'text-canvas-700 hover:bg-canvas-200/60')
        }
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0">
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
        </svg>
        <span className="truncate text-left flex-1">{project.name}</span>
      </button>

      {(expanded || isActive) && convsQ.data?.map(c => (
        <button
          key={c.id}
          onClick={() => onSelectConversation(c.id)}
          className={
            'w-full flex items-center gap-2 pl-8 pr-2 py-1 text-xs rounded transition-colors ' +
            (c.id === activeConversationId
              ? 'bg-canvas-200 text-canvas-900'
              : 'text-canvas-700 hover:bg-canvas-200/60')
          }
        >
          <span className="truncate text-left flex-1">{c.title}</span>
          <span className="text-canvas-400 flex-shrink-0">{formatAge(c.updatedAt)}</span>
        </button>
      ))}
    </div>
  );
}

function formatAge(ts: number): string {
  const diff = Date.now() - ts;
  const min = 60 * 1000;
  const hr = 60 * min;
  const day = 24 * hr;
  const week = 7 * day;
  if (diff < min) return '刚刚';
  if (diff < hr) return `${Math.floor(diff / min)}分`;
  if (diff < day) return `${Math.floor(diff / hr)}时`;
  if (diff < week) return `${Math.floor(diff / day)}天`;
  return `${Math.floor(diff / week)}周`;
}
