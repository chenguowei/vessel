# 02-core-concepts / 01 — Skill

## Skill 是什么

> **一个 Skill 是一个目录,目录里放一个 `SKILL.md`(以及可选的 scripts / references / assets)。**
> 平台**只索引这个目录的位置**,不存储内容。运行时把目录拷贝到 session 的 `.agents/skills/<name>/`,Claude Code 自己读 SKILL.md、按需跑里面的脚本。

完全对齐 [agentskills.io 标准](https://agentskills.io/specification),与 Claude Code、Cursor、Goose、OpenCode、Codex 等 30+ 客户端互通。

```
my-skill/
├── SKILL.md          # 必需:YAML frontmatter + Markdown 指令
├── scripts/          # 可选:可执行代码,LLM 用 Bash 调用
├── references/       # 可选:补充文档,LLM 按需读
└── assets/           # 可选:模板、配置、数据文件
```

---

## SKILL.md 格式(标准)

```markdown
---
name: pdf-processing
description: Extract PDF text, fill forms, merge files. Use when handling PDFs.
license: Apache-2.0
compatibility: Requires Python 3.11+ and pdfplumber
metadata:
  author: example-org
  version: "1.0"
  env:
    PDF_DPI:
      default: "150"
      description: "渲染 DPI"
    LICENSE_KEY:
      required: true
      secret: true
allowed-tools: Bash(jq:*) Read
---

# PDF Processing

## When to use
当用户提到 PDF、表单提取、文档合并时使用。

## How to use
1. 用 `scripts/extract.py <input.pdf>` 提取文本
2. 大文件先看 `references/PERFORMANCE.md`
...
```

**Frontmatter 字段**(完全采用标准):

| 字段 | 必填 | 说明 |
|---|---|---|
| `name` | ✅ | 1-64 字符,小写字母数字加单连字符,与目录名一致 |
| `description` | ✅ | 1-1024 字符,描述「做什么 + 何时用」 |
| `license` | ❌ | 许可证 |
| `compatibility` | ❌ | 环境要求(系统包、网络、Python 版本等) |
| `metadata` | ❌ | 自由 key-value;**平台用 `metadata.env` 描述环境变量** |
| `allowed-tools` | ❌ | 实验性,空格分隔的 Claude Code 工具白名单 |

**平台扩展只放在 `metadata` 里**(不破坏标准):
- `metadata.env`:声明该 Skill 期望哪些环境变量(详见下文)
- `metadata.version`:版本号(MVP 用作 Skill 版本展示)
- 其他自定义字段:`metadata.<your-key>`

---

## 平台只存索引,不存内容

`skills` 表里**没有 manifest JSON、没有 skill_files 表**。每行只是「指向 SKILL.md 所在目录的引用 + 解析出的元数据缓存」:

```
skills (
  id, tenantId, name, version, description,
  category, visibility, allowedTools, envSpec,
  invocationKind: 'bundle' | 'platform_callable',

  -- 内容寻址 ----
  source:         'local' | 'git' | 'builtin',
  sourcePath:     text,           -- 含义因 source 而异
  sourceRevision: text,           -- git: commit sha;local: 目录内容 sha;builtin: 版本号

  -- frontmatter 缓存(避免每次启动 session 重读) ----
  cachedSha256, cachedAt,

  archived, authorId, createdAt
)
```

`source` 三态语义:

| source | sourcePath 例 | 物理位置 |
|---|---|---|
| `local` | `pdf-processing` | `$SKILLS_ROOT/pdf-processing/` |
| `git` | `anthropics/skills@v1.0.0:pdf-processing` | `$SKILLS_ROOT/.git-cache/anthropics__skills__<sha>/pdf-processing/` |
| `builtin` | `web-search` | 平台进程内注册名(无文件,只走 `platform_callable`) |

**`SKILLS_ROOT` 是配置**(`.env`):MVP 单机指向 `/var/newvessel/skills`(prod)或 `./data/skills`(dev)。

---

## 两种 invocationKind

| kind | 适用 | 实现方式 |
|---|---|---|
| **`bundle`** | 大多数 Skill — 含脚本/文档/资源,LLM 自己用 Bash 跑 | 物化目录到 `.agents/skills/<name>/`;Claude Code 原生支持 |
| **`platform_callable`** | 需要平台密钥/审计/RPC 的 Skill | Skill 实现是 Node 函数,通过 MCP server 暴露 |

**决策树**:

| 场景 | invocationKind |
|---|---|
| `web_search`(需 API key) | `platform_callable` — 密钥不下放 |
| `pdf_extractor`(纯函数) | `bundle` — 给 LLM 一个 Python 脚本即可 |
| `notion_writer`(OAuth) | `platform_callable` — token 不下放 |
| `c4_lint`(本地校验) | `bundle` |
| `code_review`(纯指令,无脚本) | `bundle`(只有 SKILL.md) |

经验值:**60-70% 的 Skill 是 `bundle`**(参考 `anthropics/skills` 仓库);只有需要服务端密钥/审计的少数走 `platform_callable`。

---

## 注册流程

### 来源 1:Local

运维者 / 平台管理员把 Skill 目录放进 `SKILLS_ROOT`:

```bash
# 在服务器上
$ ls /var/newvessel/skills/
pdf-processing/    data-analysis/    code-review/

# Web Console 或 API 注册
POST /skills
{
  "source": "local",
  "sourcePath": "pdf-processing",
  "category": "research",
  "visibility": "tenant"
}
```

平台后端:
1. 校验 `$SKILLS_ROOT/pdf-processing/SKILL.md` 存在
2. 解析 frontmatter(name / description / license / compatibility / metadata / allowed-tools)
3. 校验 `name` 与目录名一致
4. 算目录内容 sha 落 `sourceRevision / cachedSha256`
5. 写 `skills` 行

### 来源 2:Git(MVP 后期 / v1.5)

```http
POST /skills
{
  "source": "git",
  "sourcePath": "anthropics/skills@v1.0.0:pdf-processing"
}
```

后端:
1. 解析 `<owner>/<repo>@<ref>:<subpath>`
2. shallow clone `<owner>/<repo>` 到 `$SKILLS_ROOT/.git-cache/<owner>__<repo>__<sha>/`
3. 解析 `<subpath>/SKILL.md`,与 local 同流程
4. `sourceRevision` 存解析出的 commit sha(不可变)

后续运行时,`sourcePath` 保持 git URI 形式;Composer 解析时按 sha 找缓存目录。

### 来源 3:Builtin

平台代码内的 Node 函数(`platform_callable` 形态):

```typescript
// apps/api/src/modules/skill-executor/builtin/web-search.ts
export const webSearch = defineSkill({
  id: 'web-search',
  version: '1.0.0',
  description: 'Search the web',
  ...
  async invoke({ input, ctx }) { /* 平台代码内执行 */ }
});
```

`skills` 行:

```
{ source: 'builtin', sourcePath: 'web-search', invocationKind: 'platform_callable', ... }
```

无需文件,启动时 seed 入库即可。

---

## 运行时物化

session 启动时,Composer 把每个 `bundle` Skill **拷贝**到工作目录:

```typescript
async function materializeSkillsForAgent(workingDir, skills) {
  for (const skill of skills) {
    if (skill.invocationKind !== 'bundle') continue;

    const src = resolveSourcePath(skill);    // SKILLS_ROOT/<sourcePath>
    const dest = path.join(workingDir, '.agents', 'skills', skill.name);
    await copyDir(src, dest);                // 硬拷贝,session 修改不污染源
  }
}
```

物理布局:

```
runtime-fs/<tenant>/<sid>/
├── .agents/
│   └── skills/                      ← 跨客户端标准约定路径
│       ├── pdf-processing/
│       │   ├── SKILL.md
│       │   └── scripts/extract.py
│       └── data-analysis/
│           └── SKILL.md
├── .claude/
│   ├── CLAUDE.md
│   ├── settings.json                ← env 在这里(见下文)
│   └── agents/
│       └── researcher.md            ← frontmatter 引用 skills
└── workspace/                       ← Agent 工作区
```

**关键**:用 `.agents/skills/`(标准约定)而非 `.claude/skills/`,跨客户端互通,Claude Code 也支持扫这个路径。

**为什么硬拷贝而非 symlink**:
- session 内 LLM 可能临时改文件调试 → 不污染源
- session 工作目录可独立删除清理
- `Bash rm -rf` 不会真删源
- Skill 通常 < 100 KB,几个小文件,拷贝 < 10ms

---

## Subagent frontmatter 引用

物化后,在 subagent 定义里**显式引用**它要用的 Skill:

```yaml
---
name: researcher
tools: Read, Write, Edit, Bash
skills:
  - pdf-processing
  - data-analysis
---

你是研究员...
```

Claude Code 看到 `skills:` 字段,会把这些 Skill 在该 subagent 上下文里"激活"(读取它们的 name + description 进入 catalog,渐进式加载)。**主管 Agent 不写 `skills:`**,因此看不到任何 Skill — 维持 Skill 私有化原则。

---

## 环境变量(三层覆盖)

Skill 通常需要环境变量(API key / 配置参数)。三层来源,从低到高叠加:

| 优先级 | 来源 | 谁配 |
|---|---|---|
| 1 | SKILL.md 的 `metadata.env.<KEY>.default` | Skill 作者 |
| 2 | `agent_skills.config.env.<KEY>: "<literal>"` | Agent 绑定者 |
| 3 | `agent_skills.config.env.<KEY>: "secret://<name>"` → 解密 `secrets` 表 | 租户管理员 |

### Skill 声明(SKILL.md)

```yaml
metadata:
  env:
    SEARCH_REGION:
      default: "us-en"
      description: "搜索结果地区"
    SEARCH_API_KEY:
      required: true
      secret: true                   # 必须用 secret:// 引用,不能明文
      description: "Search API key"
```

### Agent 绑定时覆盖

```yaml
agent_skills:
  - skillId: web-search
    versionSpec: "1.0"
    config:
      env:
        SEARCH_REGION: "zh-cn"
        SEARCH_API_KEY: "secret://acme-search-key"
```

### 运行时注入(bundle 形态)

Composer 把合并结果写到 `.claude/settings.json` 的 `env` 字段(整 session 共享),**自动加 Skill 名前缀防止跨 Skill 撞名**:

```json
{
  "env": {
    "NV_PDF_PROCESSING_PDF_DPI": "150",
    "NV_PDF_PROCESSING_LICENSE_KEY": "<decrypted>",
    "NV_WEB_SEARCH_SEARCH_REGION": "zh-cn",
    "NV_WEB_SEARCH_SEARCH_API_KEY": "<decrypted>"
  }
}
```

Skill 脚本读取时直接用前缀:

```python
# scripts/extract.py
import os
DPI = os.environ['NV_PDF_PROCESSING_PDF_DPI']
```

物化时 Composer 在 SKILL.md body 自动追加一段说明(让 LLM 知道前缀约定):

```markdown
## Environment(平台自动管理)

通过下列前缀访问环境变量:
- `NV_PDF_PROCESSING_PDF_DPI` (default: "150")
- `NV_PDF_PROCESSING_LICENSE_KEY` (required, secret)
```

### 运行时注入(platform_callable 形态)

不进真实环境变量,直接放到 `ExecutionContext.env`(进程内,无前缀):

```typescript
async invoke({ input, ctx }) {
  const region = ctx.env.SEARCH_REGION;
  const apiKey = ctx.env.SEARCH_API_KEY;
}
```

详见 [03-runtime/05-skill-executor.md](../03-runtime/05-skill-executor.md)。

---

## 版本与不可变

**`agent_skills.versionSpec`** 锁定该 Agent 用的 Skill 版本:

| 值 | 含义 |
|---|---|
| `latest` | 总用 `skills.sourceRevision` 当前值 |
| `=<sha>` | 锁定到具体 sha(`local` 是目录 sha;`git` 是 commit sha) |
| `metadata-version: "1.0"` | 锁定到 SKILL.md 的 `metadata.version` 字段 |

**Skill 内容修改的语义**:
- `local`:目录改了,sha 变,`POST /skills/:id/refresh` 后 `sourceRevision` 更新
- `git`:同 ref 解析到不同 sha,refresh 后更新
- `versionSpec='latest'` 的 Agent 自动用新内容;锁定 sha 的 Agent 不受影响

平台**不强制**版本不可变(标准也没有)。Skill 作者自行约定通过 `metadata.version` + git tag 来发布稳定版。

---

## API 概览

```http
POST   /skills                  # body: { source, sourcePath, category?, visibility? }
GET    /skills                  # 列表(元数据)
GET    /skills/:id              # 详情
GET    /skills/:id/skill-md     # 实时读 SKILL.md(预览用,从源目录读)
GET    /skills/:id/files        # 列源目录文件树(预览用)
GET    /skills/:id/files/*path  # 读单个文件(预览,只读)
POST   /skills/:id/refresh      # 重新读 SKILL.md 更新 cache(local 改了 / git 上了新 commit)
DELETE /skills/:id              # 删除 skills 行(不删源目录)
```

**没有写文件的路由**。改 Skill 内容的工作流在外部:
- `local`:SSH / git pull
- `git`:GitHub PR 流程
- v2:Web 编辑器(对 local 源)

详见 [01-architecture/05-api-routes.md](../01-architecture/05-api-routes.md)。

---

## ExecutionContext(只对 platform_callable)

```typescript
interface ExecutionContext {
  tenantId: string;
  sessionId: string;
  agentAlias: string;
  skillId: string;
  binding?: Record<string, unknown>;    // agent_skills.config
  env: Readonly<Record<string, string>>; // 已解析的最终 env(含 secrets 解密值)
  secrets: SecretsResolver;
  logger: Logger;
  signal: AbortSignal;
}
```

`platform_callable` Skill 通过 `ctx.env.<KEY>` 读环境变量(无前缀,因为隔离在 ctx 对象里);`bundle` Skill 不接触 ExecutionContext(它跑在 Claude Code 子进程里)。

---

## 安全要点

1. **路径遍历防护**:`sourcePath` 严格校验,不能含 `..`、不能绝对路径,resolve 后必须落在 `SKILLS_ROOT` 下
2. **MVP 不沙箱执行**:Skill scripts 在 Claude Code 进程上下文跑,假设 Skill 都可信(平台运维者放进 `SKILLS_ROOT` 或租户管理员注册的 git 源)
3. **secrets 不进 SKILL.md**:`metadata.env` 只声明结构,实际值在 `secrets` 表
4. **trust check**:project-level skill(若 v2 引入用户自己 push 到 SKILLS_ROOT 的子目录)需要租户管理员 approval 后才能被该租户的 Agent 绑定
5. **Skill 内容变化告警**:cron 每天扫 `local` 源,sha 变了发通知给绑定该 Skill 的 Agent owner

---

## 与官方 anthropics/skills 仓库的兼容

```bash
# 直接克隆官方仓库到 SKILLS_ROOT
$ cd /var/newvessel/skills
$ git clone https://github.com/anthropics/skills .anthropic-official
$ ls .anthropic-official/
docx/  pdf/  pptx/  xlsx/  ...

# 注册其中一个
POST /skills { "source": "local", "sourcePath": ".anthropic-official/pdf" }
```

或更优雅地走 `git` 来源(v1.5):

```http
POST /skills { "source": "git", "sourcePath": "anthropics/skills@main:pdf" }
```

---

## 总结

- **Skill = 一个目录,SKILL.md 必备,scripts/references/assets 可选** — 标准
- **平台只存索引(skills 表)+ frontmatter cache** — 不重复造内容管理系统
- **`source: local | git | builtin`** 三种来源,统一寻址协议
- **运行时拷贝到 `.agents/skills/<name>/`** — 与 Claude Code、Cursor、Goose 等共用约定
- **subagent frontmatter 用 `skills:` 引用** — 实现 Skill 私有化
- **环境变量三层覆盖 + secret://** — 灵活又安全
- **bundle 与 platform_callable 双轨** — 70/30 比例,各取所需
