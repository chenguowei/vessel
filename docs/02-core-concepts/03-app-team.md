# 02-core-concepts / 03 — App / Team

## App 是什么

**一个主管 Agent + 一组工作 Agent + 一段编排准则 = 一个 App / Team**。

物理上,一个 App 实例 = 一个 Claude Code 子进程 + 一个独立工作目录。主进程的角色是**主管**,通过 Claude Code 原生的 `Agent` 工具调度子 Agent。

---

## App Spec

```yaml
apiVersion: apps.platform/v1
kind: App
metadata:
  id: software-design-team
  name: 大型软件架构设计团队

spec:
  agents:
    - agentId: supervisor
      alias: supervisor
      isOrchestrator: true
    - agentId: research-analyst
      alias: researcher
    - agentId: ddd-architect
      alias: architect
    - agentId: adr-writer
      alias: scribe
    - agentId: critic-reviewer
      alias: reviewer

  orchestrationRules: |
    工作流程:
    1. researcher 收集背景
    2. architect 出方案(可能多轮)
    3. scribe 落 ADR(MADR 模板)
    4. reviewer 终审 — 通过则结束;不通过返回 step 2,带反馈,最多 3 轮

    并行规则:
    - 同阶段子任务请并发派(同一轮 Agent tool 多次调用)

  config:
    maxTurns: 30
    maxCostUsd: 5
    timeoutSeconds: 1800
    permissionMode: default          # default | acceptEdits | bypassPermissions | plan
    triggers:
      - type: web-chat
      - type: webhook
        label: "external CI hook"
```

---

## 主管(Orchestrator)

主管是**唯一直接面向用户**的 Agent。它:
- 拿用户消息
- 决定派给哪个 subagent
- 收集 subagent 产出
- 决定是否继续 / 重派 / 终止

主管 Agent 的 system prompt 由 **App.orchestrationRules** + **平台模板** + **成员清单** 拼成,渲染成 `.claude/CLAUDE.md`(主 session 加载):

```markdown
你是「软件架构设计团队」的主管。

# 团队成员(用 Agent tool 调度)
- researcher : 调研、找 source、总结现状
- architect  : 出设计方案、画 C4 图
- scribe     : 写 ADR(MADR 模板)
- reviewer   : 终审,可拒绝并要求 architect 返工(≤3 轮)

# 工作流程
1. researcher 收集背景
2. architect 出方案
3. scribe 落 ADR
4. reviewer 终审

# 编排准则
- 你**没有**调研/写作工具,所有具体工作交给 subagent
- 能并发的子任务请同一轮派多个

# 限制
- 总轮次 ≤ 30
- 总成本 ≤ $5
```

---

## 主管的工具白名单

主管 session 的 `settings.json`:

```json
{
  "model": "claude-opus-4-7",
  "permissions": {
    "allow": ["Agent", "Read", "Write", "TodoWrite"],
    "deny":  ["Bash(curl:*)", "Bash(rm:*)", "WebFetch", "WebSearch"]
  }
}
```

主管能用的工具非常有限,**核心就是 `Agent`**(派活)+ Read/Write/TodoWrite(管理产物)。这强制它把活分出去而不是自己干。

---

## 三种编排模式

### Supervisor(MVP 唯一支持)

主管驱动,LLM 决定路由。**适合 80% 场景**。

```
User → Supervisor → researcher → result
                  → architect  → result
                  → scribe     → result
                  → reviewer   → result / 返回 architect
```

### Workflow(v2)

显式 DAG,节点固定。

### Swarm(v2)

平等 Agent 互相 handoff。

---

## App 实例 = Session

```
App (定义,在 DB)
  └── Session 1 (实例,跑起来一份)
  └── Session 2
  └── ...
```

每个 Session:
- 一个独立工作目录 `runtime-fs/<tenant>/<session-id>/`
- 一个 Claude Code 子进程
- 一组 messages / tool_calls 记录

详细生命周期见 [03-runtime/03-session-lifecycle.md](../03-runtime/03-session-lifecycle.md)。

---

## 触发器(Trigger)

| 类型 | MVP | 实现 |
|---|---|---|
| `web-chat` | ✅ | 前端 Chat 页 → 后端 API |
| `webhook` | ✅(W4 起) | 外部 POST 到 `/triggers/<token>`,反查 `app_triggers` 表 |
| `cron` | v2 | node-cron / system cron |
| `event` | v2 | 监听内部事件 |

**重要**:Webhook 路径**不写在 `apps.config.triggers` 里**(那只是 UI 展示),真正的路径反查走 `app_triggers` 表(W4 引入,详见 [01-architecture/03-database-schema.md](../01-architecture/03-database-schema.md))。`apps.config.triggers` 只声明"这个 App 有哪些类型的触发器",每条具体的 URL / cron 表达式都在 `app_triggers` 行里。

---

## 终止条件

App 必须声明终止条件,Session 才会有界:

| 条件 | 默认 | 说明 |
|---|---|---|
| `maxTurns` | 30 | 主管 + subagent 总轮次 |
| `maxCostUsd` | 5.0 | 总 token 成本上限 |
| `timeoutSeconds` | 1800 | wall-clock 上限 |
| `naturalEnd` | — | 主管自然结束(LLM 返回 `stop_reason=end_turn`) |

到达任一条件 → SIGTERM 子进程 → `sessions.status='completed' / 'failed'`,同时 `sessions.finishReason` 写入 `natural / user / limit / timeout / error` 之一。

**permissionMode**(`apps.config.permissionMode`):透传给 Claude Code 的安全级别。
- `default` — 标准:工具调用需要符合 settings.json 的 allow/deny
- `acceptEdits` — 自动接受文件编辑(谨慎)
- `bypassPermissions` — 旁路所有权限(仅可信场景)
- `plan` — 计划模式,先出方案再执行
