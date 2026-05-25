# 04-operations / 02 — 日志与可观测(Logging-only)

## 设计原则

> **MVP 只打日志,不上看板。** 用结构化 JSONL 落文件 + stdout,排查时 `tail -f` / `jq` 处理。

不引入:
- ❌ OpenTelemetry / OTel Collector
- ❌ ClickHouse / Loki / Elasticsearch
- ❌ Grafana / Kibana
- ❌ APM(Datadog / New Relic)

v2 用户量起来后再接,届时只需把 pino transport 切到 OTel 即可。

---

## 日志库:pino

```typescript
// apps/api/src/lib/logger.ts
import pino from 'pino';
import { config } from '../config';

const isProd = config.NODE_ENV === 'production';

export const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'newvessel-api', env: config.NODE_ENV },
  formatters: { level: (label) => ({ level: label }) },
  timestamp: pino.stdTimeFunctions.isoTime,
  transport: isProd
    ? undefined                                    // stdout JSONL,由 systemd / pm2 收
    : { target: 'pino-pretty', options: { singleLine: true } },
});
```

启动时打开 `/var/log/newvessel/api.log`(由 pm2 / systemd 重定向),保持 stdout 干净的 JSONL。

---

## 结构化日志规约

每条 log 必须有 `msg` + 上下文字段。**避免裸字符串**。

```typescript
// 好
logger.info({ msg: 'session started', sid, appId, pid });
logger.warn({ msg: 'session limit breached', sid, breach: 'max_cost' });
logger.error({ err, msg: 'spawn failed', sid });

// 差
logger.info(`session ${sid} started`);
```

字段名约定:

| 字段 | 含义 |
|---|---|
| `msg` | 事件名(snake_case 或简短英文) |
| `sid` / `sessionId` | session ID |
| `tid` / `tenantId` | tenant ID |
| `uid` / `userId` | user ID |
| `appId / agentId / skillId` | 业务 ID |
| `agentAlias` | subagent alias |
| `err` | Error 对象(pino 自动展开 stack) |
| `durationMs` | 耗时 |
| `costUsd` | 单次 LLM/Skill 成本 |

---

## Session 级日志(分文件)

每个 session 一个文件,便于回溯整个会话:

```typescript
import pino from 'pino';

export function sessionLogger(sessionId: string) {
  return pino(
    { level: 'debug', base: { sessionId, service: 'newvessel-api' } },
    pino.destination({
      dest: `./data/logs/sessions/${sessionId}.jsonl`,
      mkdir: true,
      sync: false,
    })
  );
}
```

session 结束时关闭流(避免 fd 泄漏)。

---

## 关键事件清单

| 事件 | 级别 | 字段 |
|---|---|---|
| `session_started` | info | sid, appId, pid, agentCount |
| `session_stopped` | info | sid, reason, durationMs, totalTokens, totalCostUsd |
| `subagent_spawn` | info | sid, alias, prompt(截断) |
| `subagent_end` | info | sid, alias, resultPreview |
| `tool_call` | info | sid, alias, toolName, durationMs, status |
| `tool_denied` | warn | sid, alias, toolName, reason |
| `hook_fired` | debug | sid, event |
| `runtime_error` | error | sid, err |
| `limit_breached` | warn | sid, breach |
| `spawn_failed` | error | sid, err |
| `mcp_call` | debug | sid, alias, method |
| `auth_failed` | warn | uid?, ip, route |

---

## 日常排查工具

```bash
# 跟看实时日志
tail -f data/logs/api.log | jq '.'

# 找某个 session 的所有事件
jq 'select(.sid == "<sid>")' data/logs/sessions/<sid>.jsonl

# 统计每个 Skill 的失败率
jq -s '
  map(select(.msg == "tool_call")) |
  group_by(.toolName) |
  map({tool: .[0].toolName,
       total: length,
       errors: (map(select(.status == "error")) | length)})
' data/logs/api.log

# 最慢的 10 次工具调用
jq -s '
  map(select(.msg == "tool_call")) |
  sort_by(-.durationMs) | .[:10] |
  .[] | {sid, alias: .agentAlias, tool: .toolName, durationMs}
' data/logs/api.log
```

---

## 错误监控

```typescript
// 全局异常处理
process.on('unhandledRejection', (err) => {
  logger.fatal({ err, msg: 'unhandled_rejection' });
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err, msg: 'uncaught_exception' });
  process.exit(1);
});

// Fastify 错误 hook
app.setErrorHandler((err, req, reply) => {
  logger.error({ err, msg: 'http_error', route: req.routerPath, sid: (req as any).sid });
  reply.code(err.statusCode || 500).send({ error: err.message });
});
```

v2 接 Sentry / GlitchTip 时,在这两个 hook 加 `Sentry.captureException(err)` 即可。

---

## v2 观测演进

| 项目 | 切换方式 |
|---|---|
| 日志收集 | systemd / pm2 stdout → Vector / Fluentbit 推 Loki |
| 指标 | 加 `prom-client` 暴露 `/metrics`,Prometheus 拉 |
| Trace | pino transport 加 OTel exporter,自动注入 traceId |
| 看板 | Grafana 一份 dashboard,接 Loki + Prometheus |

整个迁移**不需要改业务代码**,只换 transport / 加 middleware。
