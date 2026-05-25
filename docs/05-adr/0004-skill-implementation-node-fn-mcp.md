# ADR-0004 — Skill 实现:Node 内置 + 内置 MCP server,无沙箱

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

Skill 是 Agent 调用的工具。技术形态可选:
1. Container 形态(每个 Skill 一个容器,gVisor / Firecracker 沙箱)
2. WASM 形态(Wasmtime / WasmEdge)
3. HTTP 形态(每个 Skill 一个独立 HTTP 服务)
4. **Node 进程内函数**(Skill 是 Node 模块,平台进程内调用)
5. **MCP server**(暴露给 Claude Code 的协议)

Skill 调用方是 Claude Code,Claude Code 原生支持 MCP 工具。MVP 假设 Skill 都是可信的(平台内置或可信作者),不需要沙箱。

## Decision

**双轨实现**:
- **执行层**:Skill 实现是 Node 进程内函数(`packages/skill-sdk` 的 `defineSkill`)
- **暴露层**:Node 进程内的 HTTP MCP server(per subagent alias 一个 endpoint),Claude Code 通过 `mcp__platform-skills-<alias>__<name>` 调用

不引入沙箱、不拆 Skill Executor 为独立服务。

具体见 [docs/03-runtime/05-skill-executor.md](../03-runtime/05-skill-executor.md)。

## Consequences

正面:
- 调用零开销(无 IPC、无网络)
- 一份 Skill 代码,多个 Agent 复用,内存共享
- 实现简单,无沙箱运维
- MCP 协议天然契合 Claude Code,不需要 bridge bash 脚本

负面:
- Skill 与平台进程共享内存空间;Skill 崩溃可能影响平台(需要 try/catch 兜底)
- Skill 错误不在沙箱里,需要严谨的输入校验(Zod)
- 不可信 Skill 不能部署到 v1(必须沙箱)
- Skill 升级需要 redeploy 平台进程

引入沙箱的触发条件(任一):
- 开放第三方 Skill 上传(MVP 不开放)
- Skill 中出现可执行用户代码(eval / 动态 require)
- 出现明确的资源耗尽攻击(单个 Skill 跑死整台机)

## Alternatives Considered

### 1. Container 形态(拒绝)
冷启动成本高(Skill 是高频调用),沙箱技术(gVisor / Firecracker)运维门槛高,MVP 不需要。

### 2. WASM 形态(拒绝)
对 Skill 作者写代码方式有限制(Rust / AssemblyScript / Go-via-TinyGo),与 TS 生态不一致。MVP 阶段平台和 Skill 都是 TS,WASM 没有显著收益。

### 3. HTTP 形态(每 Skill 独立服务)(拒绝)
拆服务运维成本不值;同一团队的 Skill 没必要跨网络调用。

### 4. Bash 桥脚本(替代 MCP)(拒绝)
最初考虑过用 Claude Code Skill 文件 + bash 脚本调到平台 HTTP。但 MCP 是 Claude Code 一等公民,工具描述自动出现,无需手写 SKILL.md。MVP 直接 MCP 更简单。
