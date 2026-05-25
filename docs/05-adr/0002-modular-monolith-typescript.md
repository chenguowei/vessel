# ADR-0002 — 平台架构风格:Modular Monolith / TS 单进程

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台后端架构风格选择,主流选项:
1. Microservices(从 day-1 拆服务)
2. Modular Monolith(单进程,内部模块化)
3. Serverless(FaaS)

来自项目仓库内的架构调研报告(`大型软件架构设计-完整报告.md`)的明确结论:**0→1 全新设计的默认起点是 Modular Monolith**。Martin Fowler 2015 也强调不应该用微服务启动新项目。

## Decision

**Modular Monolith,Node TypeScript 单进程**。

- `apps/api` 是唯一的后端进程
- 内部按 Bounded Context 切模块(`src/modules/{auth,skill,agent,app,session,runtime,skill-executor,trace,billing}`)
- 模块间通过 Service / Repository 接口通信,不直接读对方的 DB 表
- 领域事件用 EventEmitter

具体见 [docs/01-architecture/01-high-level-architecture.md](../01-architecture/01-high-level-architecture.md)。

## Consequences

正面:
- MVP 部署极简(一个 systemd / pm2 进程)
- 跨模块调用是函数调用,无网络开销
- 调试容易,事务保证强(SQLite 单连接事务)
- 团队 < 5 人,沟通成本低,单仓单进程合适

负面:
- 单进程崩溃 = 全平台不可用(MVP 可接受;v2 多机部署时缓解)
- 模块边界是软约束,需要 review 维护;迁移到微服务时存在腐化风险
- Skill Executor 与主 API 共享 Node 进程的 CPU / 内存

拆服务的触发条件(任一):
- 团队 ≥ 4 个,部署节奏不一致
- 单进程 CPU / 内存撑不住
- 某个模块的扩展形状显著不同(典型:Skill 沙箱)
- 业务边界完全稳定(BC 几年不变)

## Alternatives Considered

### 1. Microservices from day-1(拒绝)
工程量翻倍(rpc 框架、服务发现、分布式追踪、事务最终一致性),团队规模不支撑;且在 BC 还没稳定前拆服务是过早优化。

### 2. Serverless / FaaS(拒绝)
平台核心是**长生命周期 session**(Claude Code 子进程持续几分钟到几十分钟)+ **本地文件系统操作**(.claude/ 物化、workspace),与 FaaS 的短暂无状态模型不匹配。

### 3. Go / Rust 单进程(拒绝)
讨论后用户明确选 TypeScript。理由:Skill SDK 给作者用 TS 体验更好;平台与 Skill 同语言生态减少跨边界成本;团队 TS 熟练。
