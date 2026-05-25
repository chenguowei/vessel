import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Agent, type Skill, CLAUDE_BUILTIN_TOOLS } from '../api/client';
import { ApiError } from '../api/client';

interface Form {
  name: string;
  description: string;
  model: string;
  systemPrompt: string;
  allowedTools: string[];
  skills: Array<{ skillId: string; versionSpec: string }>;
}

const MODELS = [
  'claude-opus-4-7',
  'claude-sonnet-4-6',
  'claude-haiku-4-5',
  'inherit',
];

export function AgentEditor() {
  const { id } = useParams<{ id?: string }>();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const qc = useQueryClient();

  const skillsQuery = useQuery({
    queryKey: ['skills'],
    queryFn: () => api.get<Skill[]>('/skills'),
  });

  const agentQuery = useQuery({
    queryKey: ['agents', id],
    queryFn: () => api.get<Agent>(`/agents/${id}`),
    enabled: !isNew,
  });

  const [form, setForm] = useState<Form>({
    name: '',
    description: '',
    model: 'claude-sonnet-4-6',
    systemPrompt: '',
    allowedTools: ['Read', 'Write', 'Edit'],
    skills: [],
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (agentQuery.data) {
      const a = agentQuery.data;
      setForm({
        name: a.name,
        description: a.description ?? '',
        model: a.model,
        systemPrompt: a.systemPrompt,
        allowedTools: a.allowedTools,
        skills: a.skills.map(s => ({ skillId: s.skillId, versionSpec: s.versionSpec })),
      });
    }
  }, [agentQuery.data]);

  const save = useMutation({
    mutationFn: async () => {
      if (isNew) {
        return api.post<Agent>('/agents', form);
      }
      // 更新接口不接受 name
      const { name: _name, ...rest } = form;
      return api.put<Agent>(`/agents/${id}`, rest);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['agents'] });
      nav('/agents');
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) setError(`${err.errorCode}: ${err.message}`);
      else setError(String(err));
    },
  });

  function toggleTool(t: string) {
    setForm(f => ({
      ...f,
      allowedTools: f.allowedTools.includes(t)
        ? f.allowedTools.filter(x => x !== t)
        : [...f.allowedTools, t],
    }));
  }

  function toggleSkill(skillId: string) {
    setForm(f => ({
      ...f,
      skills: f.skills.find(s => s.skillId === skillId)
        ? f.skills.filter(s => s.skillId !== skillId)
        : [...f.skills, { skillId, versionSpec: 'latest' }],
    }));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{isNew ? '新建 Agent' : `编辑 Agent: ${form.name}`}</h1>
        <button onClick={() => nav('/agents')} className="text-sm text-stone-500">取消</button>
      </div>

      <div className="space-y-4 bg-white border rounded-lg p-4">
        <Field label="Name(创建后不可改)">
          <input disabled={!isNew} value={form.name}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            className="w-full px-3 py-2 border rounded disabled:bg-stone-50 disabled:text-stone-500"
            placeholder="researcher" />
        </Field>
        <Field label="描述">
          <input value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            className="w-full px-3 py-2 border rounded" />
        </Field>
        <Field label="Model">
          <select value={form.model}
            onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
            className="w-full px-3 py-2 border rounded">
            {MODELS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="System Prompt">
          <textarea rows={8} value={form.systemPrompt}
            onChange={e => setForm(f => ({ ...f, systemPrompt: e.target.value }))}
            className="w-full px-3 py-2 border rounded font-mono text-sm" />
        </Field>

        <Field label="允许的内置工具">
          <div className="flex flex-wrap gap-2">
            {CLAUDE_BUILTIN_TOOLS.map(t => (
              <label key={t} className="inline-flex items-center gap-1 text-xs px-2 py-1 border rounded cursor-pointer hover:bg-stone-50">
                <input type="checkbox" checked={form.allowedTools.includes(t)}
                  onChange={() => toggleTool(t)} />
                {t}
              </label>
            ))}
          </div>
        </Field>

        <Field label="绑定 Skill(私有)">
          <div className="space-y-1">
            {(skillsQuery.data ?? []).map(s => {
              const checked = !!form.skills.find(x => x.skillId === s.id);
              return (
                <label key={s.id} className="flex items-center gap-2 text-sm py-1 cursor-pointer hover:bg-stone-50 px-2 rounded">
                  <input type="checkbox" checked={checked}
                    onChange={() => toggleSkill(s.id)} />
                  <span className="font-medium">{s.name}</span>
                  <span className="text-xs text-stone-400">v{s.version}</span>
                  <span className="text-xs text-stone-500 truncate flex-1">{s.description}</span>
                </label>
              );
            })}
            {(skillsQuery.data ?? []).length === 0 && (
              <div className="text-xs text-stone-400">没有可用 Skill。</div>
            )}
          </div>
        </Field>

        {error && <div className="text-red-600 text-sm">{error}</div>}

        <div className="flex gap-2">
          <button onClick={() => save.mutate()} disabled={save.isPending}
            className="bg-stone-900 text-white text-sm px-4 py-2 rounded hover:bg-stone-700 disabled:bg-stone-400">
            {save.isPending ? '保存中...' : '保存'}
          </button>
          <button onClick={() => nav('/agents')} className="text-sm text-stone-500 px-4 py-2">取消</button>
        </div>
      </div>
    </div>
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
