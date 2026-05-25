# ADR-0007 — Skill 归属:Skill 是 Agent 私产

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台中 Skill / Agent / App 三层组装关系如何建模:

候选:
1. **Skill 挂在 App 上**(全局货架,所有 Agent 共享)
2. **Skill 挂在 Agent 上**(Agent 私有,App 不感知 Skill)
3. **Skill 双挂**(可挂 Agent 也可挂 App)

观察:
- Claude Code subagent 定义本身就支持 `tools:` frontmatter 白名单
- 如果 Skill 挂 App,主管 Agent 上下文会塞入大量工具描述(token 浪费)
- 同一 App 内不同 subagent 用同名工具的不同版本是合理需求

## Decision

**Skill 是 Agent 的私有工具箱**。
- 数据模型:`agents ↔ skills` 多对多(`agent_skills`)
- App 与 Skill **没有直接关系**;通过 Agent 间接持有
- 主管 Agent 工具白名单只有 `Agent / Read / Write / TodoWrite`,**完全看不到 Skill**
- 工具命名空间挂 alias:`mcp__platform-skills-<alias>__<skill-name>`

具体见 [docs/02-core-concepts/04-skill-per-agent.md](../02-core-concepts/04-skill-per-agent.md)。

## Consequences

正面:
- 主管上下文 token 占用从 ~10K 降到 ~200(只看 alias + description)
- 每个 subagent 上下文也只看见自己的 4-10 个 Skill
- 同名 Skill 在不同 Agent 互不冲突
- 与 Claude Code subagent 的 `tools:` 白名单天然契合
- Agent 是可独立测试单元

负面:
- 用户在 UI 配 Agent 时要选 Skill;App 配置时只选 Agent — 学习曲线略陡
- 同一 Skill 被多个 Agent 重复绑定,DB 行数增加(可接受)
- Agent 升级 Skill 版本不会自动同步到所有 binding(需要逐个改)

## Alternatives Considered

### 1. Skill 挂 App(全局货架)(拒绝)
看似简单,但每个 subagent 上下文都要塞入全部 Skill 描述,token 浪费严重;且不同 subagent 同名工具版本冲突无解。

### 2. Skill 双挂(Agent + App)(拒绝)
看似灵活,但语义混乱:同一 Agent 在不同 App 的能力面不同?这违反 "Agent 是可复用单元" 的设计。

### 3. Skill 挂 App 但运行时按 Agent 过滤(rejected)
通过 hooks 拦截 + per-call 校验来实现"看起来 Skill 在 App,实际只允许 Agent 自己用"。复杂度高,token 浪费没解决,死路一条。
