# 00-overview / 02 — MVP 范围

## 一句话目标

> **6 周内**,出一个能让用户在 Web 上配 Skill / Agent / App,然后启动一个由多个 Claude Code subagent 协作的会话,流式看产出的最小可用版本。

---

## 在 MVP 范围内

✅ Skill 商店(平台内置 + 上传)
✅ Agent Composer(Skill 私有绑定到 Agent)
✅ App Composer(主管 + 成员 Agent + 编排准则)
✅ Session 生命周期(启停 Claude Code 子进程,流式输出)
✅ Web Console(4 个核心页:Skills / Agents / Apps / Chat)
✅ JWT 登录与多租户基础隔离
✅ 结构化日志 + 简单的 token / 成本累加
✅ AgentRuntime 抽象接口(实现只 Claude Code 一份)

---

## 不在 MVP 范围内(进 v2)

❌ Codex / Hermes 等其他 Runtime
❌ Temporal / 工作流引擎
❌ Kubernetes / Docker 编排
❌ Redis / 分布式缓存
❌ OpenTelemetry / ClickHouse / Grafana 看板
❌ gVisor / Firecracker microVM 沙箱
❌ OIDC / Authentik / SAML
❌ 评估系统(自动 eval / regression gate)
❌ Skill 签名 + 供应链安全
❌ Human-in-the-loop 中断与恢复

---

## MVP 关键假设

1. **Skill 都是可信的**(平台内置或可信作者上传)→ 不需要沙箱
2. **单机部署**(MVP 阶段:1 台机器,< 50 并发 session)
3. **使用方为团队内部用户**(< 50 人),不开放给陌生用户
4. **触发方式以 Web Chat 为主**,API/Webhook 是次要触发方式
5. **平台运行环境为 Linux / macOS**(Claude Code 支持的 OS)

如果任何一个假设不成立,需要回头评估架构是否仍然合适。
