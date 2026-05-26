import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Agent, type AppRow } from '../api/client';
import { ApiKeysPanel } from '../components/ApiKeysPanel';

interface Form {
  name: string;
  description: string;
  orchestrationRules: string;
  config: { maxTurns: number; maxCostUsd: number; timeoutSeconds: number };
  agents: Array<{ agentId: string; alias: string; isOrchestrator: boolean }>;
}

export function AppEditor() {
  const { id } = useParams<{ id?: string }>();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const qc = useQueryClient();

  const agentsQuery = useQuery({
    queryKey: ['agents'],
    queryFn: () => api.get<Agent[]>('/agents'),
  });
  const appQuery = useQuery({
    queryKey: ['apps', id],
    queryFn: () => api.get<AppRow>(`/apps/${id}`),
    enabled: !isNew,
  });

  const [form, setForm] = useState<Form>({
    name: '',
    description: '',
    orchestrationRules: '',
    config: { maxTurns: 30, maxCostUsd: 5, timeoutSeconds: 1800 },
    agents: [],
  });
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'basics' | 'apiKeys'>('basics');

  useEffect(() => {
    if (appQuery.data) {
      const a = appQuery.data;
      setForm({
        name: a.name,
        description: a.description ?? '',
        orchestrationRules: a.orchestrationRules ?? '',
        config: {
          maxTurns: a.config?.maxTurns ?? 30,
          maxCostUsd: a.config?.maxCostUsd ?? 5,
          timeoutSeconds: a.config?.timeoutSeconds ?? 1800,
        },
        agents: a.agents.map(g => ({ agentId: g.agentId, alias: g.alias, isOrchestrator: g.isOrchestrator })),
      });
    }
  }, [appQuery.data]);

  const save = useMutation({
    mutationFn: async () => {
      if (isNew) return api.post<AppRow>('/apps', form);
      const { name: _name, ...rest } = form;
      return api.put<AppRow>(`/apps/${id}`, rest);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['apps'] });
      nav('/apps');
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) setError(`${err.errorCode}: ${err.message}`);
      else setError(String(err));
    },
  });

  const allAgents = agentsQuery.data ?? [];

  function addAgent() {
    setForm(f => ({
      ...f,
      agents: [...f.agents, {
        agentId: allAgents[0]?.id ?? '',
        alias: '',
        isOrchestrator: f.agents.length === 0,
      }],
    }));
  }

  function updateMember(idx: number, patch: Partial<Form['agents'][number]>) {
    setForm(f => ({
      ...f,
      agents: f.agents.map((m, i) => i === idx ? { ...m, ...patch } : m),
    }));
  }

  function removeMember(idx: number) {
    setForm(f => ({ ...f, agents: f.agents.filter((_, i) => i !== idx) }));
  }

  function setOrchestrator(idx: number) {
    setForm(f => ({
      ...f,
      agents: f.agents.map((m, i) => ({ ...m, isOrchestrator: i === idx })),
    }));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{isNew ? '新建 App' : `编辑 App: ${form.name}`}</h1>
        <Link to="/apps" className="text-sm text-stone-500">取消</Link>
      </div>

      {!isNew && (
        <div className="flex gap-1 border-b">
          <TabButton active={tab === 'basics'} onClick={() => setTab('basics')}>基础</TabButton>
          <TabButton active={tab === 'apiKeys'} onClick={() => setTab('apiKeys')}>API Keys</TabButton>
        </div>
      )}

      {tab === 'apiKeys' && !isNew && id ? (
        <ApiKeysPanel appId={id} />
      ) : (
        <div className="space-y-4 bg-white border rounded-lg p-4">
        <Field label="Name(创建后不可改)">
          <input disabled={!isNew} value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            className="w-full px-3 py-2 border rounded disabled:bg-stone-50 disabled:text-stone-500"
            placeholder="software_design_team" />
        </Field>
        <Field label="描述">
          <input value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            className="w-full px-3 py-2 border rounded" />
        </Field>

        <Field label="Members(必须 1 个 orchestrator;alias 唯一)">
          <div className="space-y-2">
            {form.agents.map((m, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <button type="button" onClick={() => setOrchestrator(idx)}
                  className={`text-xl ${m.isOrchestrator ? 'opacity-100' : 'opacity-30'}`}>👑</button>
                <select value={m.agentId}
                  onChange={e => updateMember(idx, { agentId: e.target.value })}
                  className="px-2 py-1 border rounded text-sm flex-1">
                  {allAgents.map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
                <span className="text-xs text-stone-400">alias</span>
                <input value={m.alias}
                  onChange={e => updateMember(idx, { alias: e.target.value })}
                  className="px-2 py-1 border rounded text-sm font-mono w-32" />
                <button type="button" onClick={() => removeMember(idx)}
                  className="text-sm text-stone-400 hover:text-red-600">移除</button>
              </div>
            ))}
            <button type="button" onClick={addAgent}
              className="text-sm text-stone-600 hover:text-stone-900">+ 添加成员</button>
          </div>
        </Field>

        <Field label="Orchestration Rules(主管的工作流程)">
          <textarea rows={6} value={form.orchestrationRules}
            onChange={e => setForm(f => ({ ...f, orchestrationRules: e.target.value }))}
            className="w-full px-3 py-2 border rounded font-mono text-sm" />
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="maxTurns">
            <input type="number" min={1} value={form.config.maxTurns}
              onChange={e => setForm(f => ({ ...f, config: { ...f.config, maxTurns: Number(e.target.value) } }))}
              className="w-full px-3 py-2 border rounded" />
          </Field>
          <Field label="maxCostUsd">
            <input type="number" min={0} step={0.5} value={form.config.maxCostUsd}
              onChange={e => setForm(f => ({ ...f, config: { ...f.config, maxCostUsd: Number(e.target.value) } }))}
              className="w-full px-3 py-2 border rounded" />
          </Field>
          <Field label="timeoutSeconds">
            <input type="number" min={1} value={form.config.timeoutSeconds}
              onChange={e => setForm(f => ({ ...f, config: { ...f.config, timeoutSeconds: Number(e.target.value) } }))}
              className="w-full px-3 py-2 border rounded" />
          </Field>
        </div>

        <p className="text-xs text-stone-500">
          ⚠ App 不直接选 Skill。Skill 是 Agent 私产 — 在 Agent 编辑器里给每个 Agent 配工具箱。
        </p>

        {error && <div className="text-red-600 text-sm">{error}</div>}

        <div className="flex gap-2">
          <button onClick={() => save.mutate()} disabled={save.isPending}
            className="bg-stone-900 text-white text-sm px-4 py-2 rounded hover:bg-stone-700 disabled:bg-stone-400">
            {save.isPending ? '保存中...' : '保存'}
          </button>
          <Link to="/apps" className="text-sm text-stone-500 px-4 py-2">取消</Link>
        </div>
      </div>
      )}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-4 py-2 text-sm -mb-px border-b-2 ${
        active
          ? 'border-stone-900 text-stone-900 font-medium'
          : 'border-transparent text-stone-500 hover:text-stone-700'
      }`}
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm text-stone-600 mb-1">{label}</label>
      {children}
    </div>
  );
}
