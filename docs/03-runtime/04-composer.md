# 03-runtime / 04 — Composer:物化工作目录

## 任务

把数据库里的 `App + Agents + per-Agent Skills` 渲染成一个**完整的 Claude Code 工作目录**:

```
<workingDir>/
├── .mcp.json                       # 项目级 MCP servers(只为 platform_callable Skill;有则建)
├── .agents/
│   └── skills/                     # 标准 Skill 目录(bundle 形态)
│       ├── pdf-processing/         # 从 $SKILLS_ROOT/pdf-processing/ 拷贝来
│       │   ├── SKILL.md
│       │   └── scripts/extract.py
│       └── data-analysis/
│           └── SKILL.md
├── .claude/
│   ├── CLAUDE.md                   # 主管 system prompt
│   ├── settings.json               # 主管 model + permissions + hooks + env(session token + skill envs)
│   └── agents/
│       ├── researcher.md           # 含 skills: + mcpServers: 引用 + tools 白名单
│       ├── architect.md
│       ├── scribe.md
│       └── reviewer.md
└── workspace/                      # Agent 工作区
```

---

## ⚠️ Claude Code 关键事实(必读)

经实测确认:

1. **MCP 配置位置**:Claude Code 读项目根的 `.mcp.json`(项目作用域),**不是** `.claude/mcp.json`
2. **Subagent 不自动继承父会话 MCP**:子 Agent 必须在 frontmatter `mcpServers:` 里**显式引用**父配置的 server,或内联定义
3. **Subagent `tools:` 字段不能直接列 MCP 工具名**:基础工具(Read/Write 等)写 `tools:`,MCP 工具走 `mcpServers:` 字段(自动暴露 server 全部 tools)
4. **`.agents/skills/` 是跨客户端约定**:Claude Code、Cursor、Goose、OpenCode 等都扫这个路径(详见 [agentskills.io 实现指南](https://agentskills.io/client-implementation/adding-skills-support));**Subagent frontmatter `skills:` 字段引用要激活的 Skill**

> 这几条共同保证 Skill 私有化:每个 subagent 在 `mcpServers:` / `skills:` 里只引用**自己**的那个,看不到也调不到别人的。

---

## 两种 Skill 形态的物化路径

| invocationKind | 物化方式 | subagent frontmatter |
|---|---|---|
| **`bundle`** | 从 `$SKILLS_ROOT/<sourcePath>/` 拷贝到 `<workingDir>/.agents/skills/<name>/` | `skills: [<name>]` |
| **`platform_callable`** | 在 `<workingDir>/.mcp.json` 加一项 `platform-skills-<alias>` server | `mcpServers: [platform-skills-<alias>]` |

一个 subagent 可同时绑两种 Skill,frontmatter 同时出现 `skills:` 和 `mcpServers:`。

---

## 完整 Composer 实现

```typescript
// apps/api/src/modules/session/composer.ts
import { writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { config as appConfig } from '../../config';
import { resolveSourcePath } from '../skill/source-resolver.js';
import { copyDir } from '../../lib/fs.js';
import { hashContent } from '../../lib/hash.js';
import { resolveSkillEnv } from '../skill/env-resolver.js';

export async function materializeApp(
  workingDir: string,
  app: AppWithAgents,
  sessionId: string,
  sessionToken: string,
) {
  const claudeDir = path.join(workingDir, '.claude');
  const agentsSkillsDir = path.join(workingDir, '.agents', 'skills');

  await mkdir(path.join(claudeDir, 'agents'), { recursive: true });
  await mkdir(agentsSkillsDir, { recursive: true });
  await mkdir(path.join(workingDir, 'workspace'), { recursive: true });

  const orchestrator = app.agents.find(a => a.isOrchestrator)!;
  const members      = app.agents.filter(a => !a.isOrchestrator);

  // 1. 物化 bundle Skill 到 .agents/skills/<name>/
  //    多个 subagent 绑同一 Skill 只拷贝一次(共享目录,frontmatter 引用)
  const bundleSkillsByName = new Map<string, BundleSkillContext>();
  for (const m of members) {
    for (const skill of m.agent.skills) {
      if (skill.invocationKind !== 'bundle') continue;
      if (!bundleSkillsByName.has(skill.name)) {
        const src = resolveSourcePath(skill);                 // $SKILLS_ROOT 或 .git-cache
        const dest = path.join(agentsSkillsDir, skill.name);
        await copyDir(src, dest);                              // 硬拷贝,不污染源
        bundleSkillsByName.set(skill.name, { skill, dest });
      }
    }
  }

  // 2. 收集所有 Skill 的环境变量(bundle 与 platform_callable 路径不同)
  //    bundle:写到 .claude/settings.json env,带 NV_<SKILL>_ 前缀
  //    platform_callable:Composer 不处理,运行时由 Skill Executor 注入 ctx.env
  const sessionEnv: Record<string, string> = {
    NV_SESSION_ID:    sessionId,
    NV_SESSION_TOKEN: sessionToken,
    NV_API_URL:       `http://127.0.0.1:${appConfig.PORT}`,
  };
  for (const m of members) {
    for (const skill of m.agent.skills) {
      if (skill.invocationKind !== 'bundle') continue;
      const merged = await resolveSkillEnv(skill, m.agent.id);
      const prefix = `NV_${skill.name.toUpperCase().replace(/-/g, '_')}_`;
      for (const [k, v] of Object.entries(merged)) {
        sessionEnv[prefix + k] = v;
      }
    }
  }

  // 3. .mcp.json — 列所有需要 platform_callable 的 alias
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const m of members) {
    const hasPlatformCallable = m.agent.skills.some(s => s.invocationKind === 'platform_callable');
    if (!hasPlatformCallable) continue;
    mcpServers[`platform-skills-${m.alias}`] = {
      type: 'http',
      url: `http://127.0.0.1:${appConfig.PORT}/mcp/${m.alias}`,
      headers: {
        'X-Session': sessionId,
        'X-Agent-Alias': m.alias,
        'Authorization': `Bearer ${sessionToken}`,
      },
    };
  }
  if (Object.keys(mcpServers).length > 0) {
    await writeFile(
      path.join(workingDir, '.mcp.json'),
      JSON.stringify({ mcpServers }, null, 2),
    );
  }

  // 4. 主管 CLAUDE.md
  await writeFile(
    path.join(claudeDir, 'CLAUDE.md'),
    renderOrchestrator(orchestrator, members, app),
  );

  // 5. 主管 settings.json(含 sessionEnv)
  await writeFile(
    path.join(claudeDir, 'settings.json'),
    JSON.stringify(renderSettings(orchestrator, sessionEnv), null, 2),
  );

  // 6. 每个 subagent 一份 .md
  for (const m of members) {
    await writeFile(
      path.join(claudeDir, 'agents', `${m.alias}.md`),
      renderSubagent(m),
    );
  }
}
```

---

## Skill 来源解析

```typescript
// apps/api/src/modules/skill/source-resolver.ts
import path from 'node:path';
import { config } from '../../config.js';

export function resolveSourcePath(skill: SkillRow): string {
  switch (skill.source) {
    case 'local': {
      const target = path.resolve(config.SKILLS_ROOT, skill.sourcePath);
      // 路径遍历防护
      if (!target.startsWith(path.resolve(config.SKILLS_ROOT) + path.sep)) {
        throw new Error(`skill ${skill.id} sourcePath escapes SKILLS_ROOT`);
      }
      return target;
    }
    case 'git': {
      const { owner, repo, subpath } = parseGitRef(skill.sourcePath);
      return path.join(
        config.SKILLS_ROOT,
        '.git-cache',
        `${owner}__${repo}__${skill.sourceRevision}`,
        subpath,
      );
    }
    case 'builtin':
      throw new Error('builtin skills 没有源目录(走 platform_callable,不在此处理)');
  }
}

// "anthropics/skills@v1.0.0:pdf-processing" → { owner, repo, ref, subpath }
export function parseGitRef(s: string) {
  const m = s.match(/^([^/]+)\/([^@]+)@([^:]+)(?::(.+))?$/);
  if (!m) throw new Error(`invalid git sourcePath: ${s}`);
  return { owner: m[1], repo: m[2], ref: m[3], subpath: m[4] ?? '' };
}
```

---

## 主管 prompt 渲染

```typescript
const ORCHESTRATOR_TPL = `
你是「{{appName}}」主管。

# 团队成员(用 Agent 工具调度)
{{#members}}
- {{alias}} : {{description}}
{{/members}}

# 编排准则
- 你**没有**调研/写作/外部访问工具,所有具体工作交给 subagent
- 能并发的子任务请同一轮派多个

{{orchestrationRules}}

# 限制
- 总轮次 ≤ {{maxTurns}}
- 总成本 ≤ ${{maxCostUsd}}
`;

export function renderOrchestrator(
  orch: AppAgent,
  members: AppAgent[],
  app: AppWithAgents,
): string {
  return mustacheLike(ORCHESTRATOR_TPL, {
    appName: app.name,
    members: members.map(m => ({ alias: m.alias, description: m.agent.description })),
    orchestrationRules: app.orchestrationRules || '',
    maxTurns: app.config?.maxTurns ?? 30,
    maxCostUsd: app.config?.maxCostUsd ?? 5,
  });
}
```

---

## Subagent 渲染

```typescript
function renderSubagent(m: AppAgent): string {
  const bundleSkills        = m.agent.skills.filter(s => s.invocationKind === 'bundle');
  const hasPlatformCallable = m.agent.skills.some(s => s.invocationKind === 'platform_callable');

  // ── 构造 frontmatter(只放有值的字段;省略字段意味着 Claude Code 用默认)──
  const fm: Record<string, unknown> = {
    name:        m.alias,
    description: m.agent.description,
    model:       m.agent.model,
  };

  // ① Claude Code 内置工具 — comma-separated 字符串(YAML 字符串,不是数组)
  if (m.agent.allowedTools?.length) {
    fm.tools = m.agent.allowedTools.join(', ');
  }
  if (m.agent.disallowedTools?.length) {
    fm.disallowedTools = m.agent.disallowedTools.join(', ');
  }

  // ② Bundle Skill 引用(Claude Code 预加载完整 SKILL.md body 进 subagent)
  if (bundleSkills.length > 0) {
    fm.skills = bundleSkills.map(s => s.name);   // YAML 数组
  }

  // ③ Platform-callable Skill 通过 MCP server 暴露
  if (hasPlatformCallable) {
    fm.mcpServers = [`platform-skills-${m.alias}`];
  }

  // ④ Claude Code 行为透传字段(都是可选)
  if (m.agent.permissionMode) fm.permissionMode = m.agent.permissionMode;
  if (m.agent.maxTurns)       fm.maxTurns       = m.agent.maxTurns;
  if (m.agent.memory)         fm.memory         = m.agent.memory;
  if (m.agent.effort)         fm.effort         = m.agent.effort;
  if (m.agent.background)     fm.background     = true;     // false 时省略,用 CC 默认
  if (m.agent.color)          fm.color          = m.agent.color;

  const yaml = renderYamlFrontmatter(fm);

  const systemPrompt = renderTemplate(m.agent.systemPrompt, {
    role_context: m.agent.config?.promptVariables?.role_context ?? '',
  });

  // ⑤ memory 启用时,初始化空 MEMORY.md 文件(若已存在不覆盖)
  //    详见 materializeApp 中的 ensureMemoryDir 调用

  // ⑥ 在 SKILL.md body 自动追加 env 前缀说明(让 LLM 知道如何读环境变量)
  const envHints = renderBundleEnvHints(m.agent.skills);

  return `---\n${yaml}---\n\n${systemPrompt}\n\n${envHints}`;
}
```

### YAML frontmatter 渲染细节

⚠️ **`tools` / `disallowedTools` 必须是 comma-separated 字符串**,不是 YAML array。Claude Code 解析逻辑只接受字符串形式:

```yaml
# ✅ 正确
tools: Read, Write, Edit, WebFetch
disallowedTools: Bash, NotebookEdit

# ❌ 错(Claude Code 不识别)
tools: [Read, Write, Edit]
```

`skills` 与 `mcpServers` 仍然是 YAML array(它们字段约定本就是数组)。

### `memory` 字段的副作用

启用 `memory: project` 时,Composer **必须**额外在工作目录建空 `MEMORY.md`:

```typescript
async function ensureMemoryDir(workingDir: string, m: AppAgent) {
  if (!m.agent.memory) return;
  let memDir: string;
  switch (m.agent.memory) {
    case 'user':    memDir = path.join(os.homedir(), '.claude', 'agent-memory', m.alias); break;
    case 'project': memDir = path.join(workingDir, '.claude', 'agent-memory', m.alias); break;
    case 'local':   memDir = path.join(workingDir, '.claude', 'agent-memory-local', m.alias); break;
  }
  await mkdir(memDir, { recursive: true });
  const memFile = path.join(memDir, 'MEMORY.md');
  if (!existsSync(memFile)) await writeFile(memFile, '# Memory\n\n');
}
```

`materializeApp` 在创建 subagent 文件之前调用 `ensureMemoryDir`。

function renderBundleEnvHints(skills: SkillWithBinding[]): string {
  const bundleSkills = skills.filter(s => s.invocationKind === 'bundle');
  if (bundleSkills.length === 0) return '';

  const lines = ['## 环境变量(平台自动管理)', ''];
  for (const skill of bundleSkills) {
    const envSpec = skill.metadata?.env;
    if (!envSpec || Object.keys(envSpec).length === 0) continue;
    const prefix = `NV_${skill.name.toUpperCase().replace(/-/g, '_')}_`;
    lines.push(`### ${skill.name}`);
    for (const [k, def] of Object.entries(envSpec)) {
      const flags = [
        def.required && 'required',
        def.secret && 'secret',
        def.default !== undefined && `default: "${def.default}"`,
      ].filter(Boolean).join(', ');
      lines.push(`- \`${prefix}${k}\`${flags ? ` (${flags})` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
```

**渲染产物示例**(`.claude/agents/researcher.md`):

```markdown
---
name: researcher
description: 调研、找 source、总结现状
model: claude-sonnet-4-6
tools: Read, Write, Edit, WebFetch
disallowedTools: Bash
permissionMode: default
maxTurns: 20
memory: project
effort: medium
color: blue
skills:
  - pdf-processing
  - data-analysis
mcpServers:
  - platform-skills-researcher
---

你是研究员。聚焦 AI 基础设施领域。

工作准则:
- 任何事实声明必须给出引用
- 不确定时使用 web_search 验证

## 环境变量(平台自动管理)

### pdf-processing
- `NV_PDF_PROCESSING_PDF_DPI` (default: "150")
- `NV_PDF_PROCESSING_LICENSE_KEY` (required, secret)

### data-analysis
- `NV_DATA_ANALYSIS_DEFAULT_TIMEOUT` (default: "30")
```

> Claude Code 看到:
> - `tools:` (字符串):内置工具白名单
> - `skills:` (数组):**预加载完整 SKILL.md body** 到 subagent 上下文(注意是预加载,不是渐进式)
> - `mcpServers:` (数组):从 `.mcp.json` 取该 server 连接,把所有 tools 暴露给 subagent
> - `memory: project`:启用持久内存,自动启用 Read/Write/Edit + 注入读写说明 + 加载 MEMORY.md 前 200 行

---

## settings.json 渲染(主管 + 全 session 共享 env)

```typescript
function renderSettings(
  orch: AppAgent,
  sessionEnv: Record<string, string>,
) {
  const hookCmd = (event: string) => `${appConfig.HOOK_WRAPPER_PATH} ${event}`;

  return {
    model: orch.agent.model,
    permissions: {
      allow: orch.agent.allowedTools,                  // 通常含 Agent / Read / Write / TodoWrite
      // 不写 deny — allow 已是白名单
    },
    env: sessionEnv,                                    // 含 NV_SESSION_* + 所有 bundle Skill 的 NV_<SKILL>_<KEY>
    hooks: {
      PreToolUse:  [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd('pretooluse') }] }],
      PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: hookCmd('posttooluse') }] }],
      Stop:        [{ hooks: [{ type: 'command', command: hookCmd('stop') }] }],
      SessionStart:[{ hooks: [{ type: 'command', command: hookCmd('sessionstart') }] }],
    },
  };
}
```

⚠️ **Session token 通过 `env` 传给子进程**(`NV_SESSION_TOKEN`),wrapper 脚本从环境变量读取,**不写进 `command` 字符串**(防 cat 文件泄漏)。

---

## Hook Wrapper 脚本

`apps/api/scripts/hook-wrapper.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
EVENT="$1"
URL="${NV_API_URL}/internal/hooks/${EVENT}"

RESPONSE=$(curl -sS \
  -H "Authorization: Bearer ${NV_SESSION_TOKEN}" \
  -H "X-Session: ${NV_SESSION_ID}" \
  -H "Content-Type: application/json" \
  --data-binary @- \
  "$URL" || echo '')

if echo "$RESPONSE" | grep -q '"decision":"block"'; then
  REASON=$(echo "$RESPONSE" | jq -r '.reason // ""')
  cat <<EOF
{"hookSpecificOutput":{"hookEventName":"${EVENT}","permissionDecision":"deny","permissionDecisionReason":"${REASON}"}}
EOF
  exit 0
fi
exit 0
```

详见 [03-session-lifecycle.md](03-session-lifecycle.md) 的"Hook 协议"段。

---

## 模板引擎

MVP 不引入 Mustache / Handlebars,自写 50 行简单替换。**约束**:Agent description 不允许出现 `{{`、`}}`(API 创建时拒绝)。

```typescript
export function mustacheLike(tpl: string, vars: Record<string, unknown>): string {
  let out = tpl.replace(
    /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_, k, body) => {
      const items = vars[k] as Record<string, unknown>[] | undefined;
      if (!items) return '';
      return items.map(item => mustacheLike(body, item)).join('');
    },
  );
  out = out.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? ''));
  return out;
}
```

---

## 完整产物示例

输入:

```yaml
App:
  name: 软件架构设计团队
  agents: [supervisor (orch), researcher, architect, scribe, reviewer]
researcher.skills:
  - pdf-processing       (bundle, source=local)
  - data-analysis        (bundle, source=git)
  - web-search           (platform_callable, source=builtin)
architect.skills:
  - mermaid-render       (bundle)
scribe.skills:
  - notion-writer        (platform_callable)
reviewer.skills: []
```

输出:

```
runtime-fs/<tenant>/<sid>/
├── .mcp.json                              # 2 个 MCP server(researcher / scribe)
├── .agents/
│   └── skills/
│       ├── pdf-processing/                # 从 $SKILLS_ROOT/pdf-processing 拷贝
│       │   ├── SKILL.md
│       │   └── scripts/
│       ├── data-analysis/                 # 从 $SKILLS_ROOT/.git-cache/.../data-analysis 拷贝
│       │   └── SKILL.md
│       └── mermaid-render/
│           └── SKILL.md
├── .claude/
│   ├── CLAUDE.md                          # 主管 prompt
│   ├── settings.json                      # 含 NV_SESSION_* + 所有 bundle env
│   └── agents/
│       ├── researcher.md                  # skills: [pdf-processing, data-analysis] + mcpServers
│       ├── architect.md                   # skills: [mermaid-render]
│       ├── scribe.md                      # mcpServers only
│       └── reviewer.md                    # 没有 skills/mcpServers(只有 tools 白名单)
└── workspace/
```

---

## materializeApp 调用方

签名 4 参数,Session Manager 在调用前签发 session token:

```typescript
// apps/api/src/modules/session/manager.ts(关键片段)
import { signSessionToken } from '../auth/session-token';

const sessionToken = await signSessionToken(sid, opts.tenantId);
await materializeApp(workingDir, app, sid, sessionToken);
```
