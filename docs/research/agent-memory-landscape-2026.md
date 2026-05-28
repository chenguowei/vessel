# Agent Memory 发展现状调研报告（2026）

> 调研日期：2026-05-26  
> 调研范围：2023–2026 主要论文、框架文档、官方博客  
> 目标：为多 Agent 管理平台（Skill→Agent→App/Team）的 Memory 能力引入做背景铺垫

---

## 目录

1. [概念分层](#1-概念分层)
2. [主流实现路线](#2-主流实现路线)
3. [代表性框架对比](#3-代表性框架对比)
4. [关键论文与里程碑](#4-关键论文与里程碑)
5. [现存问题与开放方向](#5-现存问题与开放方向)
6. [对我们平台的启示](#6-对我们平台的启示)
7. [TL;DR](#7-tldr)

---

## 1. 概念分层

### 1.1 认知科学来源

Agent Memory 的分类借鉴自认知科学与传统 AI 对人类记忆的建模。CoALA 论文（Sumers et al., 2023/2024）系统地将这套框架迁移到 LLM Agent 工程实践中。

**核心引用**：CoALA: Cognitive Architectures for Language Agents  
- 论文：[arXiv:2309.02427](https://arxiv.org/abs/2309.02427)（TMLR 2024 camera-ready）  
- 提出将 Agent 的记忆拆分为四个模块：Working Memory、Episodic Memory、Semantic Memory、Procedural Memory，并定义了 Agent 与这四类记忆的交互 Action Space。

### 1.2 四类记忆在工程中的映射

| 记忆类型 | 认知科学定义 | Agent 工程对应 | 典型存储介质 |
|---|---|---|---|
| **Working Memory（工作记忆/上下文）** | 当前任务的短期活跃信息 | LLM 的 context window；系统 prompt；当前 tool call 链 | 内存（Tokens） |
| **Episodic Memory（情景记忆）** | 带时间戳的具体事件记录 | 对话历史、任务执行日志、session 记录 | 向量数据库、KV Store |
| **Semantic Memory（语义/声明记忆）** | 事实性、概念性知识 | 用户偏好、世界知识、实体属性 | 知识图谱、向量 DB、文档 |
| **Procedural Memory（程序性记忆）** | 如何执行任务的隐性规则 | CLAUDE.md 指令、Agent Skill 定义、Tool 调用规范 | 文件（Markdown）、数据库 |

### 1.3 Short-term vs Long-term 的工程视角

- **Short-term / In-context memory**：存在于单次 LLM 调用的 context window 内，会话结束即消失。受限于 token 窗口大小，通常 8K–200K tokens。  
- **Long-term / External memory**：存在于 context window 之外的持久化存储（向量库、图数据库、文件），跨 session 保留，需要主动写入和检索机制。  

> 这一区别是 MemGPT 论文的核心出发点——通过虚拟内存管理机制让 Agent 突破上下文窗口限制（[arXiv:2310.08560](https://arxiv.org/abs/2310.08560)）。

---

## 2. 主流实现路线

### 2.1 上下文窗口扩展类

**方式**：直接增大 context window 或压缩历史 tokens。  
**代表**：GPT-4o (128K)、Gemini 1.5 Pro (1M)、Claude 3.x (200K)。

**优点**：零架构成本，全量历史信息，Agent 无需学习检索。  
**缺点**：
- 成本与 token 数成线性甚至超线性增长。  
- "Lost in the Middle"效应：中间位置信息的注意力权重衰减，长上下文下准确率下降（LongMemEval 研究显示商业 chat assistant 在跨 session 记忆任务上准确率下降 30%，[arXiv:2410.10813](https://arxiv.org/abs/2410.10813)）。  
- Mem0 的 token-efficient 算法研究表明：全上下文方法平均每次检索消耗 25,000+ tokens，而结构化记忆方案可降至 7,000 以下，性能相当甚至更优（[mem0.ai/research](https://mem0.ai/research)）。

**上下文压缩（Context Compression）**：在 Letta 中称为 "Compaction"，将超出窗口的历史对话做 LLM 摘要后写入档案存储，再按需检索回来。

### 2.2 向量检索类（RAG-as-Memory）

**方式**：将记忆条目 embed 后存入向量数据库，检索时做语义相似度查询。  
**代表框架**：LangChain VectorStore Memory、LlamaIndex Chat Store、Mem0 (OSS 版核心)。

**优点**：语义泛化强，适合模糊/相关性查询。  
**缺点**：
- 缺乏时间维度：向量相似度无法表达"最近更新"或"已过期"。  
- 冲突检测弱：两条矛盾的 facts 都会被检索出来，LLM 自行裁决。  
- 写入时机不明确：何时将对话内容"蒸馏"为记忆条目缺乏统一标准。

RAG-as-Memory 是当前最普遍的实践，RAG Survey（Gao et al., 2024, [arXiv:2312.10997](https://arxiv.org/abs/2312.10997)）系统综述了各种检索增强策略。

### 2.3 结构化记忆类（知识图谱 / Entity Store）

**方式**：将实体和关系提取后存入知识图谱，支持结构化查询和时序推理。  
**代表**：Zep / Graphiti、Mem0 Graph Memory（可选启用）、Microsoft GraphRAG（面向静态文档）。

**Graphiti 核心特性**（[官方文档](https://help.getzep.com/graphiti/graphiti/overview)）：
- **Bi-temporal tracking**：每条关系边记录"生效时间"和"失效时间"，支持 point-in-time 查询。  
- **Hybrid search**：语义 + BM25 全文 + 图算法三路融合。  
- **增量更新**：以 Episode 为粒度处理新信息，更新实体和关系，遇到矛盾通过时序失效处理（不直接覆盖）。

**Zep 论文**（Rasmussen et al., Jan 2025, [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)）：在 DMR 基准上 94.8% vs MemGPT 的 93.4%；LongMemEval 上准确率提升 18.5%，延迟降低 90%。

**适用场景**：企业级场景中跨会话、跨来源（CRM + 对话）的知识集成；需要处理实体状态变更（如用户的偏好从 A 更新为 B）。

### 2.4 文件 / 笔记类

**方式**：将记忆以人类可读的 Markdown 或结构化文件保存，Agent 按需读写。  
**代表**：

- **Claude Code 的 CLAUDE.md + Auto Memory**（[官方文档](https://docs.anthropic.com/en/docs/claude-code/memory)）：
  - `CLAUDE.md`：人工编写的持久指令文件，分 org/user/project/local 四级作用域。  
  - Auto Memory：Claude 自动将用户纠错和偏好写入 per-repo 的记忆文件，每次 session 加载前 200 行或 25KB，Subagent 也可维护独立的 Auto Memory。
  
- **Letta/MemGPT 的分层文件存储**（[Letta Docs](https://docs.letta.com)）：
  - **Memory Blocks**：固定槽位的 in-context 结构化文本（human_block、persona_block），Agent 通过工具调用主动 read/write。  
  - **Archival Memory**：无限容量的外部向量归档存储，Agent 通过 `archival_memory_search` 工具检索。  
  - **MemFS**：文件系统级别的记忆持久化（Letta 新功能）。

- **Cursor Rules（`.cursorrules` / `.cursor/rules/`）**：类似 CLAUDE.md，Markdown 规则文件按路径 scope 按需加载。

**优点**：人类可审计、可版本控制（git）、无基础设施依赖。  
**缺点**：随内容增长检索效率下降；结构非结构化，依赖 LLM 理解文档格式。

### 2.5 学习型 / 自我更新类

**方式**：Agent 主动反思并更新自身记忆网络，形成"记忆演化"。

**Generative Agents（Park et al., 2023, [arXiv:2304.03442](https://arxiv.org/abs/2304.03442)）**：
提出 Observation → Memory Stream → Reflection → Planning 的经典四层架构。Reflection 机制周期性地将低层记忆提炼为高层总结，模拟人类的"睡眠整合"效果。这是情景记忆自动演化的开山之作。

**A-MEM（Xu et al., NeurIPS 2025, [arXiv:2502.12110](https://arxiv.org/abs/2502.12110)）**：
受 Zettelkasten 笔记方法启发，每条新记忆在写入时自动：(1) 生成多属性结构化 note（关键词、标签、上下文描述）；(2) 分析历史记忆建立语义链接；(3) 触发历史记忆的上下文属性更新（Memory Evolution）。在 6 个 base model 上超越现有 SOTA。

**RMM（Tan et al., ACL 2025, [arXiv:2503.08026](https://arxiv.org/abs/2503.08026)）**：
Prospective Reflection（跨粒度动态摘要：utterance/turn/session）+ Retrospective Reflection（在线 RL 迭代优化检索策略），LongMemEval 提升 10%+。

---

## 3. 代表性框架对比

| 框架 | 存储模型 | 写入时机 | 检索方式 | 遗忘机制 | 自我更新 | 开源 |
|---|---|---|---|---|---|---|
| **MemGPT / Letta** | Memory Blocks (in-context) + Archival (向量) | Agent 自主 tool call | 向量相似 + 关键词 | 主动 archival（人工 or 自动压缩） | 有（Reflection） | 是 |
| **Mem0** | 向量 DB（OSS）+ 向量+图（Platform） | 对话后异步提取 facts | 语义相似 + 关键词 + 实体三路融合 | 可 update/delete（LLM 判断） | 有（LLM merge） | 核心是 |
| **Zep / Graphiti** | 时序知识图谱（Neo4j / FalkorDB） | 流式 episode 写入 | 混合：语义+BM25+图算法 | 时序失效（旧边标记无效，不删除） | 有（图演化） | 是 |
| **LangGraph Memory** | Checkpointer（SQLite/Postgres/Redis）+ Store | 节点执行后自动 checkpoint | 全量历史 or 自定义摘要节点 | 无原生遗忘，依赖 trim_messages | 无原生 | 是 |
| **LlamaIndex Chat Store** | KV Store + Vector Store | 显式 put_messages | 向量相似 | 无原生 | 无 | 是 |
| **OpenAI Assistants** | 平台托管向量 File Search + Thread | Thread 对话自动保留 | 向量检索（File Search） | Thread 过期策略 | 无 | 否 |
| **Claude Code (Auto Memory)** | Markdown 文件（per-repo） | 用户纠正触发，Claude 自主写入 | 全量加载（前 200 行/25KB） | 无自动遗忘（手动 /memory 编辑） | 有（用户纠错触发） | 否 |
| **Cursor Rules** | Markdown 文件（.cursor/rules/） | 人工维护 | 按路径 scope 按需加载 | 无 | 无 | 否 |
| **A-MEM** | 带属性+链接的 Note 网络 | 每次新交互写入时 | 图遍历 + 语义 | 无（但关联度低的 note 自然边缘化） | 有（写入时触发历史更新） | 是（GitHub） |

> OpenAI Memory（ChatGPT 端 Memory 功能）：用户级 key-value 偏好存储，Assistants API 层尚未提供完全对等的 API 接口（截至 2026 年 5 月）。

---

## 4. 关键论文与里程碑

| 时间 | 论文 / 事件 | 核心贡献 |
|---|---|---|
| Apr 2023 | **Generative Agents** (Park et al., [arXiv:2304.03442](https://arxiv.org/abs/2304.03442)) | 情景记忆+Reflection+Planning 三层架构；25 个 agent 的社会模拟 |
| Sep 2023 | **CoALA** (Sumers et al., [arXiv:2309.02427](https://arxiv.org/abs/2309.02427)) | Agent 认知架构系统化框架；Working/Episodic/Semantic/Procedural 四分法 |
| Oct 2023 | **MemGPT** (Packer et al., [arXiv:2310.08560](https://arxiv.org/abs/2310.08560)) | OS 虚拟内存类比；Memory Blocks + Archival；Agent 主动内存管理 |
| Dec 2023 | **RAG Survey** (Gao et al., [arXiv:2312.10997](https://arxiv.org/abs/2312.10997)) | 系统化 Naive/Advanced/Modular RAG 框架，奠定向量检索记忆基础 |
| Oct 2024 | **LongMemEval** (Wu et al., [arXiv:2410.10813](https://arxiv.org/abs/2410.10813), ICLR 2025) | 首个专注长期交互记忆的评测基准，500 题；揭示商业系统 30% 准确率差距 |
| Jan 2025 | **Zep 论文** (Rasmussen et al., [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)) | 时序知识图谱 Graphiti 架构；DMR 94.8%，LongMemEval 提升 18.5% |
| Feb 2025 | **A-MEM** (Xu et al., NeurIPS 2025, [arXiv:2502.12110](https://arxiv.org/abs/2502.12110)) | Zettelkasten + Agentic 动态索引；写入时触发历史记忆属性更新 |
| Mar 2025 | **RMM** (Tan et al., ACL 2025, [arXiv:2503.08026](https://arxiv.org/abs/2503.08026)) | 前瞻+回顾双向反思；RL 在线优化检索策略；LongMemEval +10% |
| 2025 持续 | **Mem0 token-efficient 算法** ([mem0.ai/research](https://mem0.ai/research)) | 三路检索融合（语义+关键词+实体）；平均 7K tokens，BEAM/LongMemEval SOTA |
| 2025 持续 | **LoCoMo 基准** | 多轮对话长期记忆评测，覆盖 Single-hop/Multi-hop/Temporal 等 5 类 |

---

## 5. 现存问题与开放方向

### 5.1 写入策略（When & What to Write）

当前没有统一标准来决定"何时将对话内容转化为持久记忆"以及"提取哪些 facts"：
- **Event-driven**（Mem0）：对话轮次结束后异步提取，LLM 判断哪些信息值得记忆。
- **Agent-initiated**（MemGPT/Letta）：Agent 在 context 接近上限或主动判断"重要性"时调用 tool 写入。
- **Reflection-triggered**（Generative Agents / A-MEM）：周期性或新记忆写入时触发反思和历史更新。

A-MEM 的 NeurIPS 2025 结果表明：agent-driven 的动态组织优于静态 RAG，但计算成本高（每次写入要分析历史图结构）。

### 5.2 冲突合并（Conflict Resolution）

当新信息与旧记忆矛盾时（如用户偏好更新）：
- **Graphiti / Zep**：旧关系边标记"失效"，新关系边生效，历史可查询——这是目前最完整的方案。
- **Mem0**：LLM 判断 update/keep/delete，存在误判风险。
- **向量 RAG**：两条矛盾记忆同时存在，检索后由 LLM 自行裁决，不稳定。

LongMemEval 的 Knowledge Update 子任务专门测试这个能力，大多数系统表现不佳。

### 5.3 遗忘与老化

- 大多数框架**没有**自动遗忘机制：记忆只增不减，长期运行后检索精度下降。
- 受认知科学"记忆曲线"启发，有研究提出基于访问频率和时间衰减的权重调整，但工程级实现尚少见。
- Letta 的 compaction 是一种近似遗忘（摘要替代原文），但语义损失不可控。

### 5.4 跨 Agent 共享记忆

- **完全私有**（Claude Code Auto Memory）：每个 subagent 维护独立的 memory 文件，无法共享。
- **共享 Store**（Letta Shared Memory Blocks）：多个 agent 挂载同一个 memory block，并发写入存在竞争。
- **平台级记忆层**（Mem0 Platform、Zep）：以 user_id/agent_id/session_id 为命名空间，支持跨 agent 按需读写；但需要明确的隔离策略，防止 agent A 覆盖 agent B 的记忆。

**iAgents（Liu et al., NeurIPS 2024, [arXiv:2406.14928](https://arxiv.org/abs/2406.14928)）** 探索了信息不对称场景下多 agent 通过混合记忆（mixed memory）协作的可行性，是跨 agent 记忆共享的前沿探索。

### 5.5 隐私与审计

- Auto-written 记忆的透明度问题：用户难以知晓 agent 存储了什么、为什么存储。
- 企业场景中涉及 PII（Personally Identifiable Information）的记忆条目需要显式标注和清除接口。
- Mem0 Platform 和 Zep 企业版均内置 audit log；开源方案基本无此能力。

### 5.6 评测基准

| 基准 | 关注点 | 状态 |
|---|---|---|
| **LongMemEval** ([arXiv:2410.10813](https://arxiv.org/abs/2410.10813)) | 500 题，5 类长期记忆能力；聊天助手场景 | 公开，ICLR 2025 |
| **LoCoMo** | 多轮长对话，5 类（Single/Multi-hop/Temporal/Open-domain） | Mem0 自评使用，细节尚未完整公开 |
| **BEAM** (1M / 10M) | 大规模真实会话；跨 session 推理、时序、抽象能力 | Mem0 最新基准，10M 规模仍是前沿挑战 |
| **DMR (Deep Memory Retrieval)** | MemGPT 团队建立；单一检索精度 | Zep 94.8% 已达到较高水位，不再是主要瓶颈 |

---

## 6. 对我们平台的启示

以下为方向性建议，不含具体方案设计（留给 architect）。

### v1（现阶段：Claude Code 单底座，单进程 MVP）

- **CLAUDE.md 即 Procedural Memory**：当前平台已通过 CLAUDE.md 和 skills 文件实现过程性记忆，这是零成本的起点，应在 v1 充分利用、规范化。  
- **Auto Memory 已是情景记忆雏形**：Claude Code 的 Auto Memory 机制可捕捉用户纠错和偏好，适合作为 per-agent 的轻量记忆层。无需外部依赖，v1 可直接基于此建立每个 subagent 的个性化上下文。  
- **建立评测意识**：从 v1 起收集 agent 的任务执行日志，为后续引入 LongMemEval / LoCoMo 类评测做数据基础。

### v2（引入外部持久记忆层）

- **优先向量检索记忆（RAG-as-Memory）**：技术成熟、开源生态丰富（LlamaIndex、LangChain），适合快速落地。重点关注写入时机和 fact 提取质量，而非存储引擎本身。  
- **以 agent_id + user_id 为命名空间**：及早设计跨 agent 记忆的隔离与共享边界，避免 agent 间记忆污染。  
- **处理遗忘问题**：引入简单的 recency + importance 双维度写入策略，防止记忆库无限膨胀导致检索退化。

### v3（走向结构化与自我更新记忆）

- **知识图谱记忆适合有明确实体模型的场景**（如 CRM、用户画像），可参考 Zep/Graphiti 的时序 KG 设计，重点在"冲突合并"和"时序追踪"能力，这是向量 RAG 的根本性短板。  
- **反思机制（Reflection）作为长期演化引擎**：可借鉴 Generative Agents 的 Reflection + A-MEM 的 Zettelkasten 风格，让高频 agent 的记忆自动演化、精炼，而不是无差别堆积。  
- **跨 Agent 记忆共享的治理层**：需要明确哪些记忆可跨 agent 共享、哪些私有，以及共享记忆的冲突仲裁机制（参考 Letta Shared Memory Blocks 设计）。

---

## 7. TL;DR

Agent Memory 已从"把历史对话塞进 context window"进化为多层次的持久化知识管理体系：以 CoALA 为理论框架，工程上形成了文件型（Claude Code CLAUDE.md/Auto Memory）、向量检索型（Mem0、LangGraph）、时序知识图谱型（Zep/Graphiti）、动态自更新型（A-MEM、RMM）四条主流路线。当前最主要的开放问题是写入策略的不确定性、记忆冲突合并、跨 agent 共享治理和可审计性。对我们的平台而言，v1 可直接基于 Claude Code 的 CLAUDE.md + Auto Memory 机制建立低成本的 procedural 和 episodic 记忆雏形，v2 引入向量检索层强化 long-term 能力，v3 再考虑知识图谱和反思机制——按需分阶段演进，而非一次性重设计。
