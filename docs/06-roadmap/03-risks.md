# 06-roadmap / 03 — 风险清单

按"影响 × 发生概率"评估,标注**对策**与**触发预警的信号**。

---

## P0 — 阻断级风险

### R1. Claude Code SDK / CLI 协议变化

| 项 | 内容 |
|---|---|
| 影响 | 适配器层频繁返工,session 启动 / 事件流失败 |
| 概率 | 中 — Claude Code 处于活跃迭代期 |
| 信号 | npm 升级 SDK 后启动报错;事件类型 mismatch;CI smoke 失败 |
| 对策 | (1) `package.json` 锁 minor 版本;(2) CI 跑启停 + Skill 调用 smoke;(3) 适配器层 `mapEvent` 集中,坏点单点修复;(4) 启动时探测版本写日志 |
| 缓解时间 | 半天到 1 天 |

### R2. 多租户数据串扰

| 项 | 内容 |
|---|---|
| 影响 | 严重数据泄漏 |
| 概率 | 中 — Repository 是软约束 |
| 信号 | 任意 list/get/update/delete 缺 `tenantId` 过滤 |
| 对策 | (1) 强制走 `repoFor(tenantId)`;(2) Code review check item;(3) 自动化测试覆盖跨租户读写场景;(4) v2 切 PG 后用 RLS 兜底 |
| 缓解时间 | review 严控成本;事故发生立刻全链路审计 |

### R3. JWT 密钥泄漏 / Session token 泄漏

| 项 | 内容 |
|---|---|
| 影响 | 所有 token 失效,需要轮换 + 用户重新登录;Session token 泄漏可能让攻击者伪造 hook / MCP 调用 |
| 概率 | 低 — 但社工 / 仓库泄漏 / 调试日志不可忽视 |
| 信号 | `.env` 误提交 / 备份泄漏 / Session token 出现在日志中 |
| 对策 | (1) `.env` 入 `.gitignore`;(2) 生产用 secret manager;(3) `JWT_SECRET` 定期轮换 SOP;(4) `git secrets` / `gitleaks` pre-commit hook;(5) **Session token 通过 env 传给 hook wrapper,不写入 `settings.json` `command` 字段**(避免被 cat / 备份脚本读到);(6) Session token 24h 短 TTL |
| 缓解时间 | 立刻轮换 + 失效全部 token |

---

## P1 — 高影响风险

### R4. 单机 OOM / CPU 打满

| 项 | 内容 |
|---|---|
| 影响 | 平台不可用 |
| 概率 | 中 — 高并发 session × 子进程 × 大上下文 |
| 信号 | RSS 接近物理内存;子进程数 > 50;响应延迟激增 |
| 对策 | (1) `max_memory_restart: 2G`(pm2);(2) 单租户并发 session 配额;(3) session 工作目录大小限制;(4) session 超时强杀;(5) 每分钟扫一遍 zombie claude 进程 |
| 缓解时间 | systemd / pm2 自动重启;切多机部署 1-2 周 |

### R5. SSE 在代理 / CDN 中被缓冲

| 项 | 内容 |
|---|---|
| 影响 | 用户看不到流式输出,体验极差 |
| 概率 | 中 — 默认配置容易踩坑 |
| 信号 | 浏览器 SSE 长时间无事件;curl -N 可见但浏览器不见 |
| 对策 | (1) nginx `proxy_buffering off` + `gzip off`;(2) Fastify 端发送 `X-Accel-Buffering: no` header;(3) 后端每 30s 写 `:heartbeat\n\n` 注释行;(4) 前端 EventSource 自带 reconnect,Last-Event-ID 自动带;(5) dev 环境用 Vite proxy `withCredentials: true` |
| 缓解时间 | 1-2 小时 |

### R6. SQLite 写并发瓶颈

| 项 | 内容 |
|---|---|
| 影响 | API 写延迟激增;trace 落库丢数据 |
| 概率 | 低-中 — 取决于 trace 写入频率 |
| 信号 | `database is locked` 报错;写延迟 P99 > 100ms |
| 对策 | (1) WAL 模式;(2) trace 批量写入(buffer 50 条 / 100ms);(3) 触发即切 Postgres |
| 缓解时间 | 调优 1 天;切 PG 3-5 天 |

### R7. Hooks 上报丢数据 / Hook 协议错误

| 项 | 内容 |
|---|---|
| 影响 | trace 缺失;白名单失效;严重时 Skill 调用全被 deny |
| 概率 | 中 — Hook 协议有微妙陷阱(curl exit code、stdout 格式等) |
| 信号 | tool_calls 数 < 实际调用数;所有工具调用都被拒;hook stderr 报错 |
| 对策 | (1) **不要用裸 `curl -sf`**(吞响应、错处理 exit code);用 wrapper 脚本(`hook-wrapper.sh`)读响应转译 Claude Code 期望格式;(2) PreToolUse 是阻塞同步,失败 deny + 写日志;(3) PostToolUse / Stop 异步,失败仅日志;(4) 平台 endpoint 健康检查;(5) Hook 协议:正确 deny 是 stdout JSON `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}` 或 exit code 2 + stderr |
| 缓解时间 | wrapper 脚本调通后稳定 |

### R8. Skill 内部网络 / API 配额耗尽

| 项 | 内容 |
|---|---|
| 影响 | Skill 大范围失败;用户 session 卡死 |
| 概率 | 中 — 第三方 API rate limit 不可控 |
| 信号 | 某 Skill 错误率突增;429 返回 |
| 对策 | (1) Skill 内部捕获错误返回结构化 error 而非抛;(2) Skill timeout(默认 30s);(3) Skill 失败 Claude Code 自己决定下一步,不影响主进程;(4) 监控告警 |
| 缓解时间 | 调整 API 套餐;增加重试 / 降级 |

---

## P2 — 中等风险

### R9. Skill 同进程崩溃

| 项 | 内容 |
|---|---|
| 影响 | Node 主进程崩 → 所有 session 中断 |
| 概率 | 中 — 不沙箱 |
| 信号 | uncaughtException;主进程 PID 变化 |
| 对策 | (1) Skill `invoke` 必须 try/catch;(2) MCP server 调用层面再包一层 try;(3) `process.on('uncaughtException')` 全局兜底,不退出而是记 fatal;(4) 内部审 Skill 代码不允许 `eval` / 动态 require |
| 缓解时间 | 修复异常 Skill,系统级保护已有 |

### R10. 子进程僵尸进程堆积

| 项 | 内容 |
|---|---|
| 影响 | PID 耗尽;资源浪费 |
| 概率 | 低 — 但启动后未清理就重启平台会留下 |
| 信号 | `pgrep claude` 持续上升;ps 中 stat=Z |
| 对策 | (1) Session Manager 启动时扫 `runtime-fs`,kill 失联 PID;(2) 每分钟扫 pid 不存在但 status=running 的 session,清理 DB;(3) systemd 配 `KillMode=control-group` 主进程退出连同子进程一起 |
| 缓解时间 | 启动期清理脚本 |

### R11. 主管 Agent 死循环

| 项 | 内容 |
|---|---|
| 影响 | 单 session 烧光预算 / 占用资源 |
| 概率 | 中 — LLM 决策不稳定 |
| 信号 | turn 数无限增加 / 成本飙升 |
| 对策 | (1) `maxTurns` 强制上限;(2) `maxCostUSD` 强制上限;(3) 主管 prompt 明确"达到 X 条件即终止" |
| 缓解时间 | 立刻 kill session |

### R12. Prompt Injection

| 项 | 内容 |
|---|---|
| 影响 | 主管 / subagent 被恶意输入劫持 |
| 概率 | 低 — 内部使用 |
| 信号 | 工具调用偏离任务;输出包含可疑指令 |
| 对策 | (1) 用户输入与系统 prompt 物理隔离(Claude Code 已隔离);(2) 工具白名单(主管不可调外部 Skill);(3) v2 加输入分类器 |
| 缓解时间 | v1 接受残余风险 |

---

## P3 — 低影响 / 已知限制

### R13. 单机故障 = 全部不可用

接受。MVP 不要求高可用;切多机是 v2.7。

### R14. Skill 升级不自动同步到所有 binding

接受。Agent 绑定锁版本是有意设计。提供 UI 工具批量升级。

### R15. JWT 无 token 撤销列表

接受。MVP 用短 TTL 缓解。v2 接 OIDC 时支持 introspection。

### R16. 没有图形化看板

接受。MVP 用 jq 排查;v2.8 上 Grafana。

### R17. Subagent 能力天花板

接受。Subagent 满足 80% supervisor 模型。需要复杂编排时进 v2.3 Temporal。

### R18. Memory 学习管线放大成本与隐私问题(v2.10 上线后)

| 项 | 内容 |
|---|---|
| 影响 | post-task LLM-as-judge 在每个 session 后跑一次 → 成本翻倍;Memory 中可能落入 PII / secrets |
| 概率 | 中 — 上线后默认开启容易出问题 |
| 信号 | 月度 token 成本翻倍但用户感受不到收益;memory 里能 grep 到邮箱/手机号/API key |
| 对策 | (1) v2.10.3 默认关闭,tenant 级开关;(2) DISTILL 前过 PII detector(参考 Ruflo aidefence,但只做正则版,先盖邮箱/手机号/常见 token 前缀);(3) 配额: 每 tenant 每月最多 N 次 distillation;(4) `tenant_quotas.max_memories_per_tenant` 兜底(默认 10000 条);(5) Memory 检索注入主管 CLAUDE.md 时用 token 上限(默认 2K)避免上下文炸裂 |
| 缓解时间 | 关闭开关即止血 |

---

## 风险演练 SOP

每两周一次,从 R1-R17 中抽 3 个做演练:
- 故意升级 SDK 到不兼容版本(R1)
- 注入跨租户访问代码并 review 是否被拦截(R2)
- 模拟 Skill 抛异常(R9)
- 关掉某 hooks endpoint(R7)
- ...

每次演练记录:发现问题 / 缓解时间 / 修复动作 → 更新本文档。
