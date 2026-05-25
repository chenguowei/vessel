/**
 * Composer:把 App + Agents + Skills 物化成 Claude Code 工作目录。
 *
 * 产物布局:
 *   <workingDir>/
 *   ├── .mcp.json                 # 项目级 MCP servers(每个非主管 alias 一个)
 *   ├── .claude/
 *   │   ├── CLAUDE.md             # 主管 system prompt
 *   │   ├── settings.json         # 主管 model + permissions + hooks + env
 *   │   └── agents/
 *   │       └── <alias>.md        # 含 mcpServers + tools 的 subagent 定义
 *   └── workspace/                # Agent 工作区
 */
import { mkdir, writeFile, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import type { AgentWithSkills } from '../agent/service.js';

export interface AppForCompose {
  id: string;
  name: string;
  description: string | null;
  orchestrationRules: string | null;
  config: { maxTurns?: number; maxCostUsd?: number; timeoutSeconds?: number } | null;
  members: Array<{
    alias: string;
    isOrchestrator: boolean;
    agent: AgentWithSkills;
  }>;
}

export interface ComposeOptions {
  workingDir: string;
  app: AppForCompose;
  sessionId: string;
  sessionToken: string;
  apiUrl: string;       // 'http://127.0.0.1:3000'
  hookWrapperPath: string;
}

export async function materializeApp(opts: ComposeOptions): Promise<void> {
  const { workingDir, app, sessionId, sessionToken, apiUrl, hookWrapperPath } = opts;

  const claudeDir = path.join(workingDir, '.claude');
  const agentsDir = path.join(claudeDir, 'agents');
  const workspaceDir = path.join(workingDir, 'workspace');

  await mkdir(agentsDir, { recursive: true });
  await mkdir(workspaceDir, { recursive: true });

  const orchestrator = app.members.find(m => m.isOrchestrator);
  const subagents = app.members.filter(m => !m.isOrchestrator);
  if (!orchestrator) throw new Error('App 没有主管 Agent');

  // 1. .mcp.json — 每个 subagent 一个 MCP server
  if (subagents.length > 0) {
    const mcpServers: Record<string, McpServerConfig> = {};
    for (const m of subagents) {
      // 只为有 skill 绑定的 alias 生成 MCP server
      if (m.agent.skills.length === 0) continue;
      mcpServers[`platform-skills-${m.alias}`] = {
        type: 'http',
        url: `${apiUrl}/mcp/${m.alias}`,
        headers: {
          'Authorization': `Bearer ${sessionToken}`,
          'X-Session': sessionId,
          'X-Agent-Alias': m.alias,
        },
      };
    }
    if (Object.keys(mcpServers).length > 0) {
      await writeFile(
        path.join(workingDir, '.mcp.json'),
        JSON.stringify({ mcpServers }, null, 2),
        'utf8',
      );
    }
  }

  // 2. .claude/CLAUDE.md(主管 prompt)
  await writeFile(
    path.join(claudeDir, 'CLAUDE.md'),
    renderOrchestratorPrompt(app, orchestrator, subagents),
    'utf8',
  );

  // 3. .claude/settings.json(主管 model + permissions + hooks + env)
  await writeFile(
    path.join(claudeDir, 'settings.json'),
    JSON.stringify(renderSettings({
      orchestrator,
      sessionId,
      sessionToken,
      apiUrl,
      hookWrapperPath,
    }), null, 2),
    'utf8',
  );

  // 4. .claude/agents/<alias>.md(每个 subagent)
  for (const m of subagents) {
    await writeFile(
      path.join(agentsDir, `${m.alias}.md`),
      renderSubagentDefinition(m),
      'utf8',
    );
  }

  // 5. 确保 hook wrapper 可执行
  await ensureExecutable(hookWrapperPath);
}

interface McpServerConfig {
  type: 'http';
  url: string;
  headers: Record<string, string>;
}

function renderOrchestratorPrompt(
  app: AppForCompose,
  orch: { alias: string; agent: AgentWithSkills },
  subagents: Array<{ alias: string; agent: AgentWithSkills }>,
): string {
  const memberLines = subagents
    .map(m => `- **${m.alias}** : ${m.agent.description ?? '(无描述)'}`)
    .join('\n');

  const lines: string[] = [
    `# 你是「${app.name}」主管(alias: ${orch.alias})`,
    '',
    orch.agent.systemPrompt.trim(),
    '',
    '## 团队成员(用 Agent 工具调度)',
    memberLines || '(本团队没有可派遣的 subagent)',
    '',
    '## 编排准则',
    '- 你**没有**调研/写作/外部访问工具,所有具体工作交给 subagent',
    '- 能并发的子任务请同一轮派多个',
  ];
  if (app.orchestrationRules?.trim()) {
    lines.push('', app.orchestrationRules.trim());
  }
  const cfg = app.config ?? {};
  lines.push(
    '',
    '## 限制',
    `- 总轮次 ≤ ${cfg.maxTurns ?? 30}`,
    `- 总成本 ≤ $${cfg.maxCostUsd ?? 5}`,
    `- 总时长 ≤ ${cfg.timeoutSeconds ?? 1800}s`,
  );
  return lines.join('\n') + '\n';
}

function renderSettings(opts: {
  orchestrator: { alias: string; agent: AgentWithSkills };
  sessionId: string;
  sessionToken: string;
  apiUrl: string;
  hookWrapperPath: string;
}) {
  const { orchestrator, sessionId, sessionToken, apiUrl, hookWrapperPath } = opts;

  const env: Record<string, string> = {
    NV_SESSION_ID: sessionId,
    NV_SESSION_TOKEN: sessionToken,
    NV_API_URL: apiUrl,
  };
  const apiKey = config.ANTHROPIC_API_KEY?.trim();
  if (apiKey && apiKey.startsWith('sk-ant-') && apiKey.length > 30) {
    env.ANTHROPIC_API_KEY = apiKey;
  }

  const hookCmd = (event: string) => `bash ${hookWrapperPath} ${event}`;

  return {
    model: orchestrator.agent.model,
    permissions: {
      allow: orchestrator.agent.allowedTools,
    },
    env,
    hooks: {
      PreToolUse:  [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd('pretooluse') }] }],
      PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd('posttooluse') }] }],
      Stop:        [{ hooks: [{ type: 'command', command: hookCmd('stop') }] }],
      SessionStart:[{ hooks: [{ type: 'command', command: hookCmd('sessionstart') }] }],
    },
  };
}

function renderSubagentDefinition(m: {
  alias: string;
  agent: AgentWithSkills;
}): string {
  const fm: Record<string, unknown> = {
    name: m.alias,
    description: m.agent.description ?? m.agent.name,
    model: m.agent.model,
  };

  if (m.agent.allowedTools.length > 0) {
    fm.tools = m.agent.allowedTools.join(', ');
  }
  if (m.agent.skills.length > 0) {
    fm.mcpServers = [`platform-skills-${m.alias}`];
  }

  const yaml = renderYamlFrontmatter(fm);

  const skillHints = m.agent.skills.length > 0
    ? '\n\n## 你可以使用的 Skill(通过 MCP server 暴露)\n' +
      m.agent.skills.map(s => `- **${s.name}@${s.versionSpec}** — 调用名 \`mcp__platform-skills-${m.alias}__${s.name}\``).join('\n')
    : '';

  return `---\n${yaml}---\n\n${m.agent.systemPrompt.trim()}${skillHints}\n`;
}

function renderYamlFrontmatter(fm: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(fm)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      lines.push(`${k}:`);
      for (const item of v) lines.push(`  - ${yamlScalar(item)}`);
    } else if (typeof v === 'object') {
      // 不期望出现,fallback JSON
      lines.push(`${k}: ${JSON.stringify(v)}`);
    } else {
      lines.push(`${k}: ${yamlScalar(v)}`);
    }
  }
  return lines.join('\n') + '\n';
}

function yamlScalar(v: unknown): string {
  if (typeof v === 'string') {
    // 含 :, #, 多行 等需要引号
    if (/[:#\n]|^\s|\s$/.test(v)) return JSON.stringify(v);
    return v;
  }
  return String(v);
}

async function ensureExecutable(p: string) {
  try {
    const s = await stat(p);
    // 如果已经可执行就别动它(避免触发 fs notify 风暴)
    if ((s.mode & 0o111) === 0o111) return;
    await chmod(p, 0o755);
  } catch {
    // 文件不存在等 — 让上层校验
  }
}
