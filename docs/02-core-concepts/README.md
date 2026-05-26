# 02-core-concepts

平台核心概念:Skill / Agent / App 三层组装模型。

**关键设计**:Skill 是 Agent 私产,主管 Agent 不加载任何 Skill。

| 文档 | 内容 |
|---|---|
| [01-skill.md](01-skill.md) | Skill manifest、两种 MVP 实现、ExecutionContext、版本管理 |
| [02-agent.md](02-agent.md) | Agent Spec、物化为 Subagent、Prompt 模板、Model 选择 |
| [03-app-team.md](03-app-team.md) | App Spec、主管角色、三种编排模式、触发器、终止条件 |
| [04-skill-per-agent.md](04-skill-per-agent.md) | **关键**:Skill 私有化原则,三层贯通,token 占用对比 |
| [05-portal.md](05-portal.md) | Portal(独立应用入口):apps/portal/<name>/{api,web},Outer API,App API Key,红线与端到端数据流 |
