import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { portalApi } from '../api';
import { ProjectsList } from '../components/ProjectsList';
import { UserMenu } from '../components/UserMenu';
import { PromptDialog } from '../components/PromptDialog';
import { ConversationView } from '../components/ConversationView';
import { ProjectStart } from '../components/ProjectStart';
import { GithubSettingsDialog } from '../components/GithubSettingsDialog';
import { ProjectGithubRepoDialog } from '../components/ProjectGithubRepoDialog';

type Selection =
  | { kind: 'none' }
  | { kind: 'project'; projectId: string }
  | { kind: 'conversation'; projectId: string; conversationId: string };

export function WorkspacePage() {
  const qc = useQueryClient();
  const [selection, setSelection] = useState<Selection>({ kind: 'none' });
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [ghSettingsOpen, setGhSettingsOpen] = useState(false);
  const [ghRepoOpen, setGhRepoOpen] = useState(false);

  const meQ = useQuery({ queryKey: ['me'], queryFn: () => portalApi.me() });
  const manifestQ = useQuery({ queryKey: ['manifest'], queryFn: () => portalApi.manifest() });
  const projectsQ = useQuery({ queryKey: ['projects'], queryFn: () => portalApi.listProjects() });

  const activeProject = useMemo(() => {
    const pid = selection.kind === 'none' ? null
      : selection.kind === 'project' ? selection.projectId
      : selection.projectId;
    return projectsQ.data?.find(p => p.id === pid) ?? null;
  }, [selection, projectsQ.data]);

  async function handleCreateProject(name: string) {
    const p = await portalApi.createProject(name);
    await qc.invalidateQueries({ queryKey: ['projects'] });
    setSelection({ kind: 'project', projectId: p.id });
  }

  async function handleStartConversation(firstMessage: string) {
    if (!activeProject) return;
    const { sessionId } = await portalApi.startConversation({
      projectId: activeProject.id,
      message: firstMessage,
      title: firstMessage.slice(0, 40),
    });
    await qc.invalidateQueries({ queryKey: ['conversations', activeProject.id] });
    setSelection({ kind: 'conversation', projectId: activeProject.id, conversationId: sessionId });
  }

  const email = meQ.data?.email ?? '加载中…';
  const appName = manifestQ.data?.name ?? 'SEP · 软件开发平台';

  return (
    <div className="flex h-screen bg-canvas-50">
      <aside className="w-64 flex-shrink-0 bg-canvas-100 border-r border-canvas-200 flex flex-col">
        <div className="px-4 py-3 border-b border-canvas-200">
          <div className="text-sm font-semibold text-canvas-900 truncate" title={appName}>{appName}</div>
        </div>

        <ProjectsList
          activeProjectId={selection.kind === 'none' ? null : selection.projectId}
          activeConversationId={selection.kind === 'conversation' ? selection.conversationId : null}
          onSelectProject={(pid) => setSelection({ kind: 'project', projectId: pid })}
          onSelectConversation={(pid, cid) => setSelection({ kind: 'conversation', projectId: pid, conversationId: cid })}
          onCreateProject={() => setNewProjectOpen(true)}
        />

        <UserMenu email={email} />
      </aside>

      <main className="flex-1 flex flex-col overflow-hidden">
        {selection.kind === 'conversation' && (
          <ConversationView
            conversationId={selection.conversationId}
            projectId={selection.projectId}
            onNewConversation={() => setSelection({ kind: 'project', projectId: selection.projectId })}
          />
        )}
        {selection.kind === 'project' && activeProject && (
          <ProjectStart
            project={activeProject}
            onStart={handleStartConversation}
            onOpenRepoDialog={() => setGhRepoOpen(true)}
          />
        )}
        {selection.kind === 'none' && (
          <EmptyState onCreate={() => setNewProjectOpen(true)} hasProjects={!!projectsQ.data?.length} />
        )}
      </main>

      <PromptDialog
        open={newProjectOpen}
        title="新建项目"
        placeholder="例如 NewVessel-后端"
        confirmText="创建"
        onConfirm={handleCreateProject}
        onClose={() => setNewProjectOpen(false)}
      />

      <GithubSettingsDialog open={ghSettingsOpen} onClose={() => setGhSettingsOpen(false)} />

      {activeProject && (
        <ProjectGithubRepoDialog
          project={activeProject}
          open={ghRepoOpen}
          onClose={() => setGhRepoOpen(false)}
          onMissingCredential={() => { setGhRepoOpen(false); setGhSettingsOpen(true); }}
        />
      )}
    </div>
  );
}

function EmptyState({ onCreate, hasProjects }: { onCreate: () => void; hasProjects: boolean }) {
  return (
    <div className="flex-1 flex items-center justify-center bg-canvas-50">
      <div className="text-center space-y-4 max-w-md">
        <div className="text-2xl font-medium text-canvas-900">
          {hasProjects ? '从左侧选择一个项目' : '从一个项目开始'}
        </div>
        <div className="text-sm text-canvas-500">
          {hasProjects
            ? '点击项目可以查看会话,或者新建一次会话。'
            : '一个项目对应一类工作上下文,会话归属在它下面。'}
        </div>
        {!hasProjects && (
          <button
            onClick={onCreate}
            className="bg-canvas-800 text-canvas-50 text-sm px-4 py-2 rounded-lg hover:bg-canvas-900"
          >
            新建第一个项目
          </button>
        )}
      </div>
    </div>
  );
}
