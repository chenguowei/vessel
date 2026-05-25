# 02-core-concepts / 02 — Agent

## Agent 是什么

**Skill 集合 + System Prompt + Model + Claude Code subagent 行为配置 = 一个有人格的执行单元**。

Agent 在 Claude Code 体系下物化为 `.claude/agents/<alias>.md`:YAML frontmatter + Markdown 系统提示。

平台 `agents` 表的字段与 Claude Code 官方 [subagent frontmatter spec](https://code.claude.com/docs/zh-CN/sub-agents#supported-frontmatter-fields) **1:1 对应**(除平台扩展字段外)。

---

## Agent Spec(完整)

```yaml
apiVersion: agents.platform/v1
kind: Agent
metadata:
  id: research-analyst
  name: 研究分析师
  description: 调研、找 source、总结现状

spec:
  # ── 必填 ──────────────────────────
  model: claude-sonnet-4-6                  # 或 sonnet / opus / haiku / inherit
  systemPrompt: |
    你是研究员。{{role_context}}
    工作准则:
    - 任何事实声明必须给出引用
    - 不确定时使用 web_search 验证

  # ── Claude Code frontmatter 直传(全部可选)──────────
  allowedTools:                             # → frontmatter `tools`(comma-separated)
    - Read
    - Write
    - Edit
    - WebFetch

  disallowedTools:                          # → frontmatter `disallowedTools`
    - Bash                                  # 即使继承全工具,也禁掉 Bash

  permissionMode: default                   # default | acceptEdits | auto | dontAsk | bypassPermissions | plan

  maxTurns: 20                              # 该 subagent 单独的轮次上限

  memory: project                           # user | project | local — 启用持久内存

  effort: medium                            # low | medium | high | xhigh | max

  background: false                         # 强制后台运行

  color: blue                               # red | blue | green | yellow | purple | orange | pink | cyan

  # ── 平台扩展(不进 frontmatter)──────────
  config:
    temperature: 0.3                        # → Claude Code SDK options
    maxTokens: 8000
    topP: 0.95
    promptVariables:                        # → Composer 渲染 {{var}} 用
      role_context: "聚焦 AI 基础设施领域"

  # ── 平台 Skill(渲染时派生 frontmatter `skills:` 或 `mcpServers:`)──────────
  skills:
    - skillId: pdf-processing               # bundle 形态
      versionSpec: latest
      config:
        env:
          PDF_DPI: "150"
          LICENSE_KEY: "secret://acme-pdf-key"
    - skillId: web-search                   # platform_callable 形态
      versionSpec: latest
      config:
        env:
          SEARCH_REGION: "zh-cn"
          SEARCH_API_KEY: "secret://acme-search-key"
```

---

## 字段对照表(Claude Code spec ↔ 平台)

| 平台字段 | Claude Code frontmatter | 必填 | 说明 |
|---|---|---|---|
| `name`(用 `app_agents.alias` 覆盖) | `name` | ✅ | |
| `description` | `description` | ✅ | |
| `systemPrompt`(渲染后是 markdown body) | (body) | ✅ | |
| `model` | `model` | ❌ | 默认 `inherit`(随主管) |
| `allowedTools` | `tools` | ❌ | YAML comma-separated;只列内置工具 |
| `disallowedTools` | `disallowedTools` | ❌ | 同上;先于 `tools` 应用 |
| `permissionMode` | `permissionMode` | ❌ | 父级 `bypassPermissions/acceptEdits` 时被覆盖忽略 |
| `maxTurns` | `maxTurns` | ❌ | |
| `memory` | `memory` | ❌ | 启用后 `Read/Write/Edit` 自动添加 |
| `effort` | `effort` | ❌ | 可用值取决于 model |
| `background` | `background` | ❌ | |
| `color` | `color` | ❌ | UI 增强 |
| (派生)`skills[]` 中 `bundle` 项 | `skills` | ❌ | Composer 派生:列出 bundle 形态 Skill 名 |
| (派生)`skills[]` 中 `platform_callable` 项 | `mcpServers` | ❌ | Composer 派生:`platform-skills-<alias>` |

> 可选字段省略时,平台**不写入** frontmatter — 让 Claude Code 用默认值。

---

## 物化产物示例

输入:上面那份 Spec,绑定到 App 内 alias=`researcher`。

输出 `.claude/agents/researcher.md`:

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
```

---

## 关键字段深入

### `allowedTools` & `disallowedTools`

只列 Claude Code **内置工具**(Read / Write / Edit / Bash / Glob / Grep / WebFetch / Agent / TodoWrite / NotebookEdit / Skill 等)。**MCP 工具不能直接列在这里**,通过 `mcpServers` 引用整个 server。

两者同时存在时:Claude Code **先应用 `disallowedTools`,再用 `tools` 在剩余池里筛选**。同时列在两边的工具被删除。

省略 `tools` 时,subagent 继承主对话所有工具。

### `permissionMode`

不同模式的语义:
- `default` — 标准权限检查,带提示
- `acceptEdits` — 自动接受工作目录的文件编辑
- `auto` — 后台分类器审查,块级 / 路径级允许或拒绝
- `dontAsk` — 自动拒绝任何会触发提示的工具(显式允许的工具仍工作)
- `bypassPermissions` — 跳过所有权限提示(谨慎)
- `plan` — 只读规划模式

⚠️ **父子级冲突规则**(Claude Code 内置):若父会话已是 `bypassPermissions` 或 `acceptEdits`,子 Agent 的 `permissionMode` 被忽略。父级若是 `auto`,子 Agent 也强制继承 `auto`。

### `memory`

启用后 Claude Code 自动:
1. 在 subagent 系统 prompt 注入读写内存目录的说明
2. 注入该目录下 `MEMORY.md` 前 200 行
3. 自动启用 `Read / Write / Edit` 工具(无视 `allowedTools` 是否包含)

| scope | 物理位置 | 用途 |
|---|---|---|
| `user` | `~/.claude/agent-memory/<alias>/` | Agent 跨项目积累知识 |
| `project` | `.claude/agent-memory/<alias>/` | 知识随仓库,可入版本控制(推荐) |
| `local` | `.claude/agent-memory-local/<alias>/` | 知识随仓库但不入版本控制 |

**MVP 推荐**:对内部团队的核心 Agent 启用 `memory: project`,让 Agent 跨 session 累积代码库洞察。Composer 渲染时记得也建好对应目录(`.claude/agent-memory/<alias>/MEMORY.md`,初始为空文件)。

> **v2.10 演进**:除上述 Claude Code 原生 memory 外,平台层将引入 **tenant 级共享 memory**(跨 Agent / 跨 session 的 patterns 库,详见 [06-roadmap/02-v2-evolution.md](../06-roadmap/02-v2-evolution.md) "v2.10 Memory & Learning")。Agent spec 将增加可选字段:
>
> ```yaml
> spec:
>   memory: project                  # v1 已有(Claude Code 原生)
>   memorySources:                   # v2.10 新增
>     - kind: claude-native
>       scope: project
>     - kind: platform-tenant
>       namespaces: [patterns, solutions]
>       topK: 5
> ```
>
> v1 不实现 `memorySources`,但数据库 schema 已为 `memories` 表留位。

### `skills` 字段(关键 — 是预加载,不是渐进式)

Claude Code 官方文档原话:

> 注入完整的技能内容,而不仅仅是描述。

这意味着 subagent 启动时,`skills:` 列出的每个 Skill 的 SKILL.md **完整 body** 都进上下文。**Token 消耗在启动时已发生**。

| 场景 | 启动时 token |
|---|---|
| Subagent 不绑 skills | ~ 0 |
| Subagent 绑 1 个 Skill(SKILL.md ~ 3K tokens) | ~ 3K |
| Subagent 绑 5 个 Skill | ~ 15K |
| 主管不绑 skills(MVP 设计) | 0(主管干净) |

**给 subagent 绑 Skill 时,SKILL.md 越精简越好**。相关:开源 Skill 通常含 references/ 子目录,LLM 按需读 — 不会进预加载,只有 SKILL.md body 进。

### `effort`

覆盖 session 默认努力级别。

| level | 用途 |
|---|---|
| `low` | 简单任务、快速响应 |
| `medium` | 默认 |
| `high` | 需要深思熟虑 |
| `xhigh` / `max` | 仅高端模型支持(部分需要订阅) |

### `background`

设为 `true` 强制后台运行。日常用途:不阻塞主对话的辅助 Agent(如 `lint-watcher`、`test-runner`)。

后台 Agent 的限制:任何会触发权限提示的工具调用**自动拒绝**(因为后台无法响应交互)。需要交互的工具一律标 `disallowedTools` 或不要后台跑。

---

## Prompt 模板

支持简单变量替换:

```
{{role_context}}                  # 来自 promptVariables
{{tenant.name}}                   # 系统变量(MVP 实现)
{{user.email}}                    # 系统变量(MVP 实现)
{{date}}                          # 当前日期
```

include / 条件渲染留 v2。

---

## Model 选择

| model | 用途 |
|---|---|
| `claude-opus-4-7` | 主管 / 复杂推理 |
| `claude-sonnet-4-6` | 一般工作 Agent |
| `claude-haiku-4-5` | 轻量任务(摘要、分类、格式化) |
| `inherit` | 随主对话(默认值) |

也支持完整 model ID(如 `claude-opus-4-7-20250101`)。

---

## Agent 与 Skill 的关系

- **多对多**:`agent_skills` 表
- **Skill 是 Agent 私产**:不同 Agent 同名 Skill 可不同版本 / 不同 config
- **App 不直接持有 Skill**:通过 Agent 间接持有
- **主管不绑 Skill**:Skill 私有化原则,详见 [04-skill-per-agent.md](04-skill-per-agent.md)

---

## 不在 MVP 实现的 frontmatter 字段

| 字段 | 触发时机 |
|---|---|
| `isolation: worktree` | 用户需要每个 subagent 独立的 git worktree(团队协作场景) |
| `initialPrompt` | 把 Agent 当主会话用(`claude --agent <name>` 模式)而非作为 subagent |
| `tools: Agent(<allowed-subagent-types>)` 细粒度 | 多层主管嵌套场景 |

---

## Agent 的可测试性

每个 Agent 是可独立测试的单元:

```typescript
test('researcher 收到 query 应该调 web_search', async () => {
  const session = await runtime.startTestSession({ agent: researcher });
  const events = collect(await session.send("研究 LangGraph"));
  expect(events).toContainToolCall({
    name: 'mcp__platform-skills-researcher__web_search',
    inputMatching: { query: stringContaining('LangGraph') }
  });
});
```

MVP 不强制 100% 单测,但**关键 Agent 至少要有 1 个 happy path 测试**。
