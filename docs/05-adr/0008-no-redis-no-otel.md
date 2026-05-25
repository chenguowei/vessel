# ADR-0008 — 缓存与可观测:进程内 LRU + pino,无 Redis / OTel

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台需要缓存(session→agent skills 映射等)和可观测(日志、指标、追踪)。

候选:
- 缓存:Redis / Memcached / 进程内 LRU
- 可观测:OpenTelemetry + ClickHouse + Grafana / Loki / Datadog / 仅日志

MVP 单进程单机部署,< 50 并发 session,用户量 < 50。

## Decision

**进程内 LRU 缓存(`lru-cache`)+ pino 结构化日志,无 Redis、无 OTel、无 APM**。

- 缓存抽象 `Cache` 接口,实现是进程内 LRU;v2 切 Redis 只换实现
- 日志 JSONL 落文件 + stdout,排查用 `tail -f` / `jq`
- token / 成本累加直接写 DB,聚合用 SQL 查询

具体见 [docs/04-operations/02-logging.md](../04-operations/02-logging.md)。

## Consequences

正面:
- 零外部依赖,部署极简
- 缓存读写零延迟(进程内)
- 日志体量小,grep / jq 足够
- pino 性能好,不会成为瓶颈

负面:
- 多机部署时进程内缓存不一致(MVP 单机不存在该问题)
- 没有图形化看板,趋势观察不直观
- 错误排查靠 SSH + grep,不够友好

引入触发条件(任一):
- **Redis**:多机部署 / 缓存命中率明显影响 LLM 调用次数
- **OTel + Grafana**:用户量 > 100 / 多团队 / 复杂故障频发
- **APM**:出现性能瓶颈定位困难
- **Sentry**:异常率显著上升,需要主动告警

迁移工作量:
- Redis:实现 `RedisCache implements Cache`,启动时注入即可
- OTel:pino transport 加 OTel exporter;`prom-client` 暴露 `/metrics`
- Sentry:`process.on('uncaughtException')` 钩子加 `Sentry.captureException`

业务代码无感,迁移成本低。

## Alternatives Considered

### 1. Redis from day-1(拒绝)
增加运维复杂度,MVP 不需要分布式缓存。

### 2. OTel + Grafana stack(拒绝)
Loki / Tempo / Grafana 起一套需要时间,且 MVP 用户量很小,看板没人看。

### 3. 用 Sentry 替代日志(拒绝)
Sentry 是错误监控,不替代结构化业务日志。两者并行才合理(MVP 仅日志,v2 加 Sentry)。

### 4. Pure stdout JSON(无 pino)(拒绝)
自己拼 JSON 容易写错;pino 性能好且生态完善,几乎零成本。
