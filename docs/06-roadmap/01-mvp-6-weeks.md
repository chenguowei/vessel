# 06-roadmap / 01 — MVP 6 周路线图

## 总览

```
W1 ── W2a ── W2b ── W3 ── W4 ── W5 ── W6
脚手架 Spike  Runtime Skill  编排  前端  多租户
+ DB   实测   + 单    + MCP  + App + UI  + 计费
+ JWT  CC     Agent   + 内置 集成  + SSE + 内测
+ CRUD       Skill         流式
```

> 由文档审查得出:Claude Code 集成有多个易错点(MCP 路径、Hook 协议、subagent MCP 继承等),W2 拆成 W2a(spike 实测)+ W2b(实现)更稳。每周末**必须可演示**一个明确产出。

---

## W1 — 脚手架 + 数据模型 + JWT + CRUD

**目标**:Postman 能跑通所有 CRUD,能登录拿 JWT。

| 任务 | 验收 |
|---|---|
| pnpm + Turbo 初始化 monorepo(参考 [01-architecture/04](../01-architecture/04-monorepo-structure.md)) | `pnpm dev` 起 api + web |
| Drizzle schema 完整定义(W1 表集合)+ `drizzle-kit migrate` 通过 | `data/newvessel.db` 生成,所有表存在 |
| W1 表清单:`tenants`(含 slug)、`users`(含 displayName/lastLoginAt/isDisabled)、`skills`(含 source/sourcePath/sourceRevision/cached*/invocationKind)、`agents`、`agent_skills`(含 createdAt + config.env Zod schema)、`apps`、`app_agents`、`tenant_quotas`、`audit_logs`(空表) | drizzle-kit 通过 |
| `db/client.ts` 注册 schema 到 drizzle | `db.query.users.findFirst()` 类型推断正常 |
| **`SKILLS_ROOT` 配置**(`./data/skills`)+ `.gitignore` 含 `data/skills/.git-cache` | 启动时如不存在自动创建 |
| Fastify 入口 + Zod 配置 + pino 日志 + `@fastify/cookie` | `GET /health` 返回 200 |
| Auth 模块:`/auth/login` `/auth/me` + JWT 中间件 | 登录返回 token,`/auth/me` 用 token 能查 |
| `bootstrap.ts` CLI 脚本 | 空 DB 上 `pnpm bootstrap --...` 一键建首个 tenant + admin |
| **Skill 注册路由(local 源)**:`POST /skills`(给 `source + sourcePath`)+ 解析 `$SKILLS_ROOT/<sourcePath>/SKILL.md` frontmatter + 校验 | 能注册一个本地 Skill 目录 |
| Skill 预览路由:`GET /skills/:id/skill-md`、`/files`、`/files/*path` | 商店预览能读源目录文件 |
| Agent / App 的 CRUD(REST + Zod 校验)| Postman 集合可演示;路由完全对齐 [01-architecture/05](../01-architecture/05-api-routes.md) |
| `agent_skills` / `app_agents` 关系操作 | 能给 Agent 绑 Skill(带 versionSpec + config.env),能给 App 加成员 |
| `repoFor(tenantId)` 强制租户隔离封装 | 单测覆盖跨租户读写返回 404 |
| AgentConfigSchema / AppConfigSchema(Zod 锁定 JSON 结构) | API 入口 400 校验 |
| seed 脚本:1 个租户、3 个 bundle Skill 目录(放在 `data/skills/`)、4 个 Agent、1 个 App | `pnpm seed` 一键灌入,Skill 目录含 SKILL.md |

**风险**:Drizzle migrate 配置坑;`drizzle(client, { schema })` 容易漏。预留半天。

---

## W2a — Claude Code 联通性 Spike(关键)

**目标**:用真实 `claude` CLI 跑通最小例子,**实测**所有易错点,把假设变成事实。

不写平台代码;只写 spike 脚本。这是 MVP 最高风险段,跑通才能保 W2b。

### Spike 任务清单

| Spike | 验证什么 | 通过标准 |
|---|---|---|
| S1. MCP 路径 | `.mcp.json` 在项目根 vs `.claude/mcp.json` vs `.claude/settings.json.mcpServers` 哪种生效? | `tools/list` 能拿到工具 |
| S2. Subagent MCP 继承 | 父 `.mcp.json` 的 server,subagent frontmatter 不写 `mcpServers:` 时能不能用? | 实测两种情况看 subagent 是否能调到工具 |
| S3. Subagent `tools:` 字段 | `tools: Read, mcp__server__tool` 直接列 MCP 工具名 work 吗? | 看是否报"工具不存在" |
| S4. 派子 Agent 的工具名 | 是 `Agent` 还是 `Task`? | 主管成功 spawn subagent |
| S5. Hook deny 协议 | `{decision:"block"}` JSON / exit 2 / 其他 — 哪种真能 deny? | tool_call 真被拦截 |
| S6. stream-json IO 的消息格式 | stdin 用 `{type:"user",message:"x"}` 还是嵌套对象? | claude 不报 protocol error |
| S7. SDK 包名版本 | `@anthropic-ai/claude-agent-sdk` 当前 stable 版 | `pnpm add` 装得上 |
| S8. Permission 语法 | `Bash(rm:*)` `Bash(rm *)` `Bash(rm)` 哪个对? | 测真能 deny |

### Spike 产物

`spikes/claude-code/` 目录:
- 一个最小 `.mcp.json` + `.claude/CLAUDE.md` + 4 个 subagent + 一个真返回 deny 的 hook wrapper
- 一份 `findings.md`:每个 spike 的实测结果与官方文档链接
- 把发现回写到 docs/(主要是 03-runtime/02、03-runtime/03、03-runtime/04)

### 验收

- 跑 `claude -p` 启动主 session,主管派 subagent,subagent 调 MCP 工具,工具被 PreToolUse hook 阻止一次,session 自然结束 — 全链路 work
- `findings.md` 完整,所有 8 个 spike 有结论

如果 W2a 末仍有 spike 卡住,**优先延期 W2b 而不是带病推进**。

---

## W2b — AgentRuntime + ClaudeCodeRuntime + 单 Agent 跑通

**目标**:命令行能起一个**单 Agent App** session,流式输出文本到 stdout。

| 任务 | 验收 |
|---|---|
| `packages/runtime-types` 定义 `AgentRuntime` + `RuntimeEvent` | TS 编译过 |
| `ClaudeCodeRuntime` 实现(SDK 路径主推)+ `StreamJsonDecoder` | 单元测试: mock SDK / spawn 输出能解析 |
| **新增表**:`sessions`(含 finishReason/triggerKind/initialPrompt)、`messages`(含 parentMessageId/turnSeq) | drizzle migrate |
| `Composer.materializeApp(workingDir, app, sid, sessionToken)` 物化 `.mcp.json` + `.claude/`(主管 + 1 个 subagent) | 物化产物用真实 `claude` CLI 能跑 |
| Hook wrapper 脚本部署 + `HOOK_WRAPPER_PATH` 配置 | hook 能 deny 一次工具 |
| `SessionManager.start / sendMessageAsync / subscribe / stop` | 命令行调用 API 能跑通会话 |
| Session 表落库 + 状态流转 + finishReason 正确写入 | DB 查询能看见 `running` → `completed (natural)` |
| 集成测试:启动一个最简 App,发一句话,能流式收到 text_delta | E2E 通过 |

W2a 的实测结果直接落地到这些组件。

---

## W3 — Skill 物化 + Skill Executor + Hooks 治理

**目标**:Subagent 能用 bundle Skill,也能调 platform_callable Skill;平台能拦能记 trace。

| 任务 | 验收 |
|---|---|
| **`source-resolver.ts`**(local / git / builtin → 物理路径) | 单测:路径遍历攻击被拦截 |
| **Composer 物化 bundle Skill**:`copyDir($SKILLS_ROOT/<sourcePath>, .agents/skills/<name>/)` | 多个 subagent 绑同一 Skill 只拷贝一次 |
| **Subagent frontmatter `skills:` 字段**(bundle 名列表)+ `mcpServers:`(platform_callable alias) | 同 subagent 可同时含两类 |
| `packages/skill-sdk` 的 `defineSkill` + `ExecutionContext`(含 `env` 字段) | 类型完整 |
| 3 个内置 platform_callable Skill:`web-search` / `fetch-url` / `notion-writer` | 单元测试通过;入库 `source='builtin'` |
| Skill Registry + `skill-executor/mcp-server.ts` 路由 | `POST /mcp/<alias>` 实现 `tools/list` `tools/call`,**只列 platform_callable** |
| **新增表**:`tool_calls`(含 deniedBy/deniedReason/toolUseMessageId)、`usage_records`、`secrets`(AES-GCM 加密) | drizzle migrate |
| **`env-resolver.ts`**:解析 SKILL.md `metadata.env` defaults + `agent_skills.config.env` + `secret://` → 最终 env | bundle 路径写入 `.claude/settings.json env`(含 `NV_<SKILL>_` 前缀);platform_callable 路径写入 `ctx.env` |
| `.mcp.json` 物化(项目根)+ Session Token 签发 | Claude Code 子进程能 list 到 platform_callable 工具并调用 |
| Hooks 接收路由 `/internal/hooks/*` + 落 trace | `tool_calls` 表能看到调用记录 |
| `/internal/hooks/pretooluse` 真返回 `{decision:"block"}` 拦截工具 | 工具被拦截,wrapper exit 0 但 stdout JSON 让 Claude Code 拒绝;`deniedBy` 字段写入 |
| Token 用量明细落 `usage_records`,session 总量是聚合 | `sessions.total_cost_usd` 正确 |
| Secrets CRUD(set / list 不返 value / delete)+ `secret://` 解析 | 同 tenant 不同 Agent 能用不同 secret |
| LRU 缓存 `agentPlatformCallableSkillsBySession` + session 结束清缓存 | 命中率 > 90% |
| **Skill 商店预览**:Web Console 能看 SKILL.md 和文件树(只读) | 用户可挑选 Skill 后再绑 Agent |

**风险**:W2a spike 的 Hook 协议假设若有偏差,本周第一天就要回炉验证。

---

## W4 — App 编排 + 多 Subagent + 真实场景测试

**目标**:跑通"软件架构设计团队" — 4 subagent 协作,主管调度,Skill 私有化(bundle + platform_callable 混合)。

| 任务 | 验收 |
|---|---|
| Composer 完善:多 subagent 物化 + `.agents/skills/<name>/` 拷贝 + `.mcp.json`(每 alias 一个 server) | 4 个 subagent,有的用 bundle Skill 有的用 platform_callable |
| 主管 prompt 模板渲染(列出 alias + 编排准则) | 主管 CLAUDE.md 看不见任何 Skill |
| Subagent 渲染:`tools:` 列基础工具 + `skills:` 引用 bundle + `mcpServers:` 引用 platform_callable + "环境变量"段落 | 每个 subagent 只看到自己的 Skill |
| Resource limits:maxTurns / maxCostUSD / timeout 触发 | 超限 SIGTERM,session 标 failed,finishReason 正确 |
| **Git 来源 Skill**:`POST /skills { source:'git', sourcePath: '<owner>/<repo>@<ref>:<subpath>' }` + 后端 shallow clone + 缓存目录 | 能从 `anthropics/skills` 注册一个 Skill |
| **新增表**:`app_triggers`(webhook path 反查) | drizzle migrate;一个 webhook 能触发 session |
| 审计日志开始写入(W1 已建空表):login / agent.create / session.start / session.stop | `audit_logs` 有数据 |
| 跑一个真实例子:`software-design-team` App,发"为多 Agent 平台做架构设计" | 4 个 subagent 按 supervisor 模式协作,产出 Markdown 报告 |
| 写一份 e2e 测试用例 | CI 能跑 |
| Session token 安全:hooks / MCP 用 session token,普通 API 用 user JWT,token 通过 env 传给 wrapper | 单元测试覆盖混用场景拒绝 |

**验收 Demo**:

```bash
# 启动 session
curl -X POST http://localhost:3000/sessions \
  -H 'Authorization: Bearer <user-jwt>' \
  -d '{"appId": "software-design-team", "message": "为多 Agent 平台做架构设计"}'

# 流式订阅
curl -N http://localhost:3000/sessions/<sid>/stream \
  -H 'Authorization: Bearer <user-jwt>'
# → 看到主管派 researcher / architect / scribe / reviewer 的事件流
```

---

## W5 — Web Console 4 页 + SSE 流

**目标**:截图风格 UI 可用,所有操作通过浏览器完成。
**详细页面设计**:[07-frontend/01-pages.md](../07-frontend/01-pages.md)

| 任务 | 验收 |
|---|---|
| Vite + React + Tailwind + shadcn/ui 初始化 + Vite proxy `/api/*` 到 3000 | `pnpm --filter web dev` 能起 |
| 登录页 + 登录态(Cookie withCredentials) | 登录后跳转主页 |
| **Skills 页**:列表(Marketplace 网格)+ 详情 + 创建 placeholder | 截图风格的 Marketplace |
| **Agents 页**:列表 + Composer(选 Skills + 写 system prompt + versionSpec) | 能创建 & 编辑 Agent |
| **Apps 页**:列表 + Composer(拖入 Agent + 指定主管 + 写编排准则) | 能创建 App;UI 上不显示 Skill |
| **Chat 页**:启动 session + EventSource SSE 接收事件(按 event type 分发)+ 渲染流式文本 | 真实跑 W4 的 4-Agent App,UI 流式刷新 |
| 显示每个 subagent 的工具调用(可折叠) | trace 展示清晰 |
| 显示 token 用量与累计成本 | session 末尾汇总 |

---

## W6 — 多租户完善 + 配额 + 简化计费 + 内测

**目标**:邀请 5-10 人试用,无重大事故。

| 任务 | 验收 |
|---|---|
| 多租户全链路验证(repoFor 强约束 review) | 单测覆盖跨租户读写场景 |
| 租户配额(并发 session、月度成本)| 超额拒绝启动 session |
| 月度成本 / token 用量聚合查询 + 日志 dashboard 文档 | 运维 SOP |
| 部署文档(systemd / pm2 / nginx)+ rsync 上线脚本 | 一台空机器 30 分钟内能部署起来 |
| 备份 cron + 7 天滚动保留 | 备份脚本验证 |
| 安全检查:JWT 密钥强度、SQL 注入、XSS、CSRF、Session token 不出现在日志 | OWASP top 10 自检通过 |
| 简单运行手册:常见故障 + 排查步骤 + 紧急联系 | `docs/runbook.md`(可选) |
| 邀请 5-10 人内测 + 收集反馈 | 至少跑 50 个真实 session |

**Exit Criteria**:
- 完成所有 W1-W6 任务
- 至少有 3 个真实 App 在内测中持续被用户主动启动
- 无 P0 / P1 缺陷
- 部署 SOP 与运维手册完成

---

## 跨周原则

1. **每周一定要可演示**;周末做 demo,不要等到最后才整合
2. **测试与代码并行**:重点路径(Composer、Runtime、Hooks 接收、MCP server)必须有 e2e 测试
3. **Code review 重点**:
   - 所有 DB 查询必须带 `tenantId`(走 `repoFor`)
   - 跨模块调用走 Service,不直查对方的表
   - Claude Code 相关代码只在 `runtime/claude-code.ts` 出现
4. **遇到 Claude Code 协议问题**:锁版本 + 在适配器层补丁;不要让 protocol 细节漏到业务模块
5. **范围控制**:任何"顺手做一下"的需求都先过 ADR 决定要不要进 MVP

---

## 时间风险池

每周保留**半天**作为 buffer。如果 buffer 用完仍延误,**先延期非关键功能**(配额、计费、Skill 创建表单),保住核心路径(W2a-W4)。

---

## 关键依赖

- W2a 完成时锁定 Claude Code CLI / SDK 具体版本(回填到 ADR-0000、03-runtime/02)
- Anthropic API 配额充足
- 至少一台 Linux/macOS 测试服务器(W6 之前到位)
