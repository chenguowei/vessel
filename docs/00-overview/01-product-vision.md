# 00-overview / 01 — 产品愿景

## 我们要做什么

一个**面向团队的多 Agent 平台**,把"配置 LLM Agent"这件事抽象成三层可复用的资产:

```
┌────────────────────────────────────────────────────────┐
│                       App / Team                       │  编排层(Orchestrator + Members)
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌────────┐  │
│  │ Agent A  │  │ Agent B  │  │ Agent C  │  │ Agent D│  │  组装层(Skill + Prompt + Model)
│  └──────────┘  └──────────┘  └──────────┘  └────────┘  │
│       ▲             ▲             ▲             ▲      │
│  ┌────┴───┐    ┌────┴───┐    ┌────┴───┐    ┌────┴───┐  │
│  │ Skill  │    │ Skill  │    │ Skill  │    │ Skill  │  │  原子层(可复用能力)
│  └────────┘    └────────┘    └────────┘    └────────┘  │
└────────────────────────────────────────────────────────┘
```

- **Skill** — 单一能力的可复用单元(代码 + 工具描述 + 参数 schema)
- **Agent** — Skill 集合 + System Prompt + Model 配置
- **App / Team** — 多 Agent 协作图(主管 + 工作 Agent)

---

## 用户典型路径

1. 在 **Skill 商店** 找一批已有 Skill(Web 搜索、PDF 阅读、Notion 写入...)
2. 在 **Agent Composer** 里挑一些 Skill + 写一段 system prompt → 组成 "researcher"、"architect" 这种角色
3. 在 **App Composer** 里把多个 Agent 拖进来 + 指定一个主管 + 写编排准则 → 一个能干活的"AI 团队"
4. 通过 **Web Chat / API / Webhook** 触发 App,看主管和 subagents 流式协作

---

## 与已有 AI 工具的关系

| 角色 | 我们做 | 我们不做(借用) |
|---|---|---|
| Agent 执行内核(ReAct 循环、Tool use、Subagent) | ❌ | ✅ Claude Code |
| Skill 商店 / Agent 组装 / App 编排 / 多租户 / 计费 / 治理 / Web UI | ✅ | ❌ |

**口诀**:**借 Runtime,自做组装与治理**。

---

## 设计起点(继承自架构调研)

1. 起点架构风格:**Modular Monolith**(Martin Fowler 2015 / Bass 2021)
2. 默认不用 MCP 作主集成层(Thoughtworks 警告);Skill 协议为主,MCP 作可选 binding
3. ADR 留决策;C4 描述;fitness function 守演进(v2)
4. 0→1 阶段不上微服务、不上 K8s

参考仓库根目录的两份调研报告:
- `大型软件架构设计-完整报告.md`
- `3-5人AI团队做大型软件-完整流程.md`
