# 02-core-concepts / 04 — Skill 私有化(关键设计)

## 一句话原则

> **Skill 是 Agent 的私产,不是 App 的公共货架。主管 Agent 不加载任何 Skill。**

---

## 为什么这么设计

### 上下文 token 占用对比

假设有 5 个 subagent,每个绑定 4 个 Skill。

> ⚠️ **重要事实**:Claude Code 的 subagent `skills:` frontmatter **预加载完整 SKILL.md 内容**(不是只加载 description)。一份典型 SKILL.md body ≈ 2-5K tokens。

| 方案 | 主管启动 token | 每 subagent 启动 token |
|---|---|---|
| Skill 全挂在 App 公共货架(主管 + 所有 subagent 共享) | 5 × 4 × 5K = **100 K** | **100 K**(全部预加载) |
| **Skill 归 subagent 私有(本方案)** | **~ 250 token**(只看 5 个 subagent 一行描述) | 4 × 5K = **~ 20 K** |

主管启动 token 从 100K → 250 token(节省 99.75%);subagent 启动 token 从 100K → 20K(节省 80%)。

**关键设计推论**:
- **主管完全不绑 Skill** — 让主管上下文极致干净,所有 token 用于决策派活
- **subagent 绑的 Skill 数控制在 5 以内**(典型 4 个),每个 SKILL.md body 控制在 5K tokens 以内
- SKILL.md 只放"必要的指令";详细文档放 `references/` 目录,LLM 按需读(不预加载)
- 不该有"全能 subagent"绑 10+ Skill — 拆成多个专精 subagent,主管按需调度

### 命名/职责冲突自然消除

不同 Agent 可绑定**同名不同版本**的 Skill:
- `researcher` 用 `web_search@1.4`
- `reviewer` 用 `web_search@2.0`

互不打架。

### 与 Claude Code 的 `tools:` frontmatter 天然契合

Claude Code 的 subagent 定义本身就支持 `tools:` 白名单,这是平台层"私有化"原则的**天然落点**。

---

## 实现:三层贯通

### 层 1:数据模型

```
agents (id, ...)
skills (id, ...)
agent_skills (agent_id, skill_id, version_spec, config)   ← 多对多
apps (id, ...)
app_agents (app_id, agent_id, alias, isOrchestrator)
                                                         ← App 不与 skills 直接关联
```

### 层 2:物化(Composer)

#### 主管(干净)

```markdown
<!-- .claude/CLAUDE.md -->
你是「<app-name>」主管。

# 团队成员(用 Agent 工具调度)
- researcher : ...
- architect  : ...
- scribe     : ...
- reviewer   : ...

# 编排准则
- 你**没有**具体工作工具,所有事项交给 subagent
- ...
```

```json
// .claude/settings.json
{
  "permissions": {
    "allow": ["Agent", "Read", "Write", "TodoWrite"]
  }
}
```

#### Subagent(各自带工具箱)

```markdown
<!-- .claude/agents/researcher.md -->
---
name: researcher
description: 调研、找 source、总结现状
model: claude-sonnet-4-6
tools: Read, Write, Edit
mcpServers:
  - platform-skills-researcher
---

你是研究员...

# 你的工具(MCP server: platform-skills-researcher)
- web_search(query, top_k): ...
- pdf_reader(path): ...
```

```json
// 项目根 .mcp.json(注意:不在 .claude/ 下)
{
  "mcpServers": {
    "platform-skills-researcher": {
      "type": "http",
      "url": "http://127.0.0.1:3000/mcp/researcher",
      "headers": { "X-Session": "<sid>", "X-Agent-Alias": "researcher", "Authorization": "Bearer <token>" }
    },
    "platform-skills-architect": { "url": "http://127.0.0.1:3000/mcp/architect", ... },
    "platform-skills-scribe":    { "url": "http://127.0.0.1:3000/mcp/scribe", ... },
    "platform-skills-reviewer":  { "url": "http://127.0.0.1:3000/mcp/reviewer", ... }
    // 每个 alias 一个
  }
}
```

⚠️ **关键事实**(经实测验证):
1. `.mcp.json` 在**项目根**,不是 `.claude/mcp.json`
2. Claude Code 的 subagent **不会自动继承父会话的 MCP 服务器**;subagent 必须在 frontmatter 的 `mcpServers:` 字段显式引用
3. `tools:` frontmatter 字段**只接受 Claude Code 内置工具**(Read/Write/Edit/Bash/Agent 等),不能直接列 `mcp__*` 工具名;MCP 工具通过 `mcpServers:` 引用整个 server,自动获得其所有 tools

正是这种"主管 mcpServers 为空 + 每个 subagent mcpServers 只挂自己的 server"的机制,**强制实现了 Skill 私有化**:
- 主管 session 在自己的 frontmatter / settings 没引用任何 MCP server → 看不到任何 Skill
- 每个 subagent 只引用自己 alias 的 server → 只能看见 / 调用自己的 Skill

### 层 3:运行时(MCP Server)

skill-executor 按 `:agentAlias` 路由,每个 alias 只暴露**该 Agent 绑定的 Skill 集合**:

```typescript
// 伪代码
app.post('/mcp/:agentAlias', async (req, reply) => {
  const skills = await loadAgentSkills(session.app.findByAlias(req.params.agentAlias));
  switch (rpc.method) {
    case 'tools/list': return tools(skills);
    case 'tools/call':
      // 校验工具名在该 alias 白名单
      if (!skills.some(s => s.name === rpc.params.name)) return error('not_allowed');
      return await invoke(rpc.params.name, rpc.params.arguments, ctx);
  }
});
```

---

## 命名空间约定

```
MCP server 名:   platform-skills-<subagent-alias>
工具命名(Claude Code 自动生成):
                  mcp__platform-skills-<alias>__<skill-name>
```

例:
- subagent `researcher` 的 MCP server 名 = `platform-skills-researcher`
- 自动呈现为 `mcp__platform-skills-researcher__web_search` 等
- subagent frontmatter 里写 `mcpServers: [platform-skills-researcher]`,**不需要再列具体 tool 名**

这种命名:
- 调用方一目了然
- 同名 Skill 在不同 Agent 互不冲突(server 名带 alias)
- 主管不可能误用别人的工具(主管 frontmatter / settings 不引用任何 mcpServers)

---

## 主管真的"看不见" Skill 吗?

**对,Claude Code 不会向主管 session 暴露 subagent 的 Skill 内容。** 经实测确认的机制链:

1. 主管 session 加载 `.claude/settings.json` 和 `.claude/CLAUDE.md`
2. 主管的 `mcpServers / skills` 列表为空(`settings.json` 不写,主管自己也没 frontmatter) → 主管会话无任何 MCP 工具、无任何 Skill 内容预加载
3. 主管能用的工具 = `permissions.allow` 列出的内置工具(`Agent / Read / Write / TodoWrite`)
4. 主管派 subagent 时只需 `subagent_type: "researcher"` + `prompt: "..."`,**Claude Code 在子会话才加载** `.claude/agents/researcher.md` 的 frontmatter,据此:
   - 连上 `mcpServers:` 列出的 MCP server(如 `platform-skills-researcher`)
   - 预加载 `skills:` 列出的每个 Skill 的完整 SKILL.md body 进 subagent 上下文
5. subagent 完成后只把"结果文本"返回给主管,Skill 内容/工具调用细节不会污染主管上下文

**结果**:
- 主管启动 token ≈ subagent 数量 × 一行描述 ≈ 250 tokens
- 不是所有 Skill SKILL.md 总和 ≈ 100K tokens
- 主管的 token 全用于"决策派给谁、怎么协作",不浪费在工具描述

---

## 副作用与注意事项

1. **同 Skill 多绑定**:不同 Agent 可有不同版本/不同 config。同一份代码,多份配置实例。
2. **Skill 升级**:Agent 绑定锁定版本(`^1.4` / `2.x` / 精确)。Skill 改 breaking 不影响已绑定 Agent。
3. **审计**:trace 同时带 `agent_alias + skill_id + skill_version + app_id`,追责清晰。
4. **测试**:Agent 是可独立测试单元;App 测试是更高层 e2e。
5. **平台 Skill 商店**:仍然有"全局商店",但**安装即绑定到某 Agent**,而不是装到 App。
6. **共享 Skill 的"复制"语义**:虽然 DB 上是引用 skillId,但每次绑定都是一份独立的 binding(带自己的 config)。Skill 本身是 immutable,不会被某个 Agent 改变。

---

## UI 呈现

| 页面 | 显示什么 | 不显示什么 |
|---|---|---|
| **Skills 页** | 全平台 Skill 列表 + 详情 | — |
| **Agents 页** | 每个 Agent 的卡片显示「绑定的 Skills 列表」(可视化能力面) | App 关联(不重要) |
| **Apps 页** | 每个 App 卡片显示「成员 Agent + 编排关系」 | **不显示 Skill** ← 故意 |

UI 把"Skill 是 Agent 私产"这件事直接画出来,用户心智自然对齐。
