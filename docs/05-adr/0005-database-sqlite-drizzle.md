# ADR-0005 — 数据库:SQLite + Drizzle ORM

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台需要持久化:租户、用户、Skill、Agent、App、AppAgent、AgentSkill、Session、Message、ToolCall。

候选:
1. PostgreSQL(成熟,生产标配)
2. MySQL / MariaDB
3. **SQLite**(单文件,嵌入式)
4. NoSQL(Mongo / DynamoDB)

约束:
- MVP 单机部署(< 50 并发 session)
- 团队希望快速跑通,避免独立 DB 进程的运维
- 长期可能需要切到 Postgres(多机 / 强并发)

## Decision

**MVP 用 SQLite + Drizzle ORM(`better-sqlite3` driver)**。所有 schema 设计兼顾 SQLite ↔ Postgres 切换。

关键约定:
- JSON 字段用 `text({ mode: 'json' })`(SQLite),切 PG 时改 `jsonb`,Drizzle 自动序列化两边一致
- 时间戳用 unix epoch integer,跨 SQLite / PG 都直接用
- `boolean` 用 integer 0/1,Drizzle 自动转
- WAL 模式提升并发读

详细 schema 见 [docs/01-architecture/03-database-schema.md](../01-architecture/03-database-schema.md)。

## Consequences

正面:
- 零运维成本(单文件 + WAL + 备份用 `sqlite3 .backup`)
- 同进程驱动延迟极���
- 测试用 in-memory SQLite 实例,极快
- Drizzle 抽象保证后期切 PG 时业务代码几乎不动

负面:
- 写并发上限低(SQLite 单写锁)
- 不支持高级特性(LISTEN/NOTIFY、JSONB GIN 索引、CTE 优化等)
- 多机部署需要切 PG(MVP 范围外)
- 复杂查询性能不如 PG(MVP 不出现)

切到 Postgres 的触发条件(任一):
- 出现写并发瓶颈(写多到 SQLite 锁住)
- 多机部署
- 需要 PG 特有功能(向量、全文搜索、地理空间)
- 数据量超过 SQLite 舒适区(> 10GB)

切换工作量:
- 改 `dialect: 'sqlite'` → `'postgresql'`
- `text({ mode: 'json' })` → `jsonb`
- 时间函数微调
- driver:`better-sqlite3` → `postgres-js` / `pg`
- 重新生成迁移
- **业务代码几乎不变**

## Alternatives Considered

### 1. 直接上 Postgres(拒绝)
增加一个独立进程(本地 docker / brew install),备份与运维多一层;MVP 不需要 PG 的高级特性。

### 2. Prisma 替代 Drizzle(拒绝)
Prisma 运行时较重,SQLite ↔ Postgres 切换需要改 schema 文件;Drizzle 的 TS 推断和 SQL 透明度更好。

### 3. node:sqlite 内置驱动(拒绝)
Node 22+ 内置但 API 还在演进;`better-sqlite3` 成熟稳定,选稳妥。
