# NewVessel — 大型软件 / AI 团队 架构调研集

两份关于"现代软件架构设计"的深度调研报告 + 可交互 HTML + 中文音频概要。
调研方法:[/survey](https://github.com/anthropics/skills)(三方异构搜索:2 Claude + 1 cursor-agent GPT-5.5-medium → Phase 6 终审多轮辩论 → 人类裁决)。

> 调研日期 **2026-05-15**
> 状态 Phase 6 异构终审 全 accept 收敛 · 无人类裁决

---

## 📑 报告 1:大型软件系统架构设计 — 方法论 / 方法 / 标准 / 方案

**适用场景**:0→1 全新设计大型软件,跨软件类型通用 meta 底座。

**一句话结论**:没有单一"架构方法论"——靠 **5 阶段组合工作流**:
EventStorming/DDD 找边界 → C4/arc42 描述 → ADR 留决策 → ATAM/Well-Architected 评质量 → fitness functions 守演进。

| 文件 | 用途 |
|---|---|
| [大型软件架构设计-完整报告.md](大型软件架构设计-完整报告.md) | 11 章完整报告,82 个独立 source |
| [大型软件架构设计-执行摘要.md](大型软件架构设计-执行摘要.md) | 单页摘要(音频脚本来源) |
| [大型软件架构设计-报告.html](大型软件架构设计-报告.html) | 单文件交互式 HTML(粘性目录 + Mermaid + 打印友好) |

---

## 📑 报告 2:3-5 人 AI 团队从 0 到 1 做大型软件 — 完整流程

**适用场景**:3-5 人小团队借助 AI 编程工具,从 0 到 1 交付一个大型软件产品(多服务、≥50K LoC、有付费/活跃用户)。

**一句话结论**:**spec 驱动 + agent loop + 双 review + AI 观测 + 人 own 架构**。AI 杠杆最高的 4 个阶段(spec/开发/review/运维)都有成熟工具链;AI 帮不上的 2 个阶段(构想/架构)恰好是 3-5 人最有优势的"创造性核心"。

| 文件 | 用途 |
|---|---|
| [3-5人AI团队做大型软件-完整流程.md](3-5人AI团队做大型软件-完整流程.md) | 12 章完整报告(8 阶段 + 10 陷阱 + 30 天清单)|
| [3-5人AI团队做大型软件-完整流程.html](3-5人AI团队做大型软件-完整流程.html) | 单文件交互式 HTML |
| [3-5人AI团队做大型软件-音频概要.m4a](3-5人AI团队做大型软件-音频概要.m4a) | 中文音频概要(49 秒) |

---

## 调研方法

每份报告都走完整 `/survey` 流程(7 phase 质量门禁):

```
Phase 1     问题界定
Phase 1.5   Research Brief(north star)
Phase 2     2 Claude + 1 cursor-agent 并行异构搜索
Phase 2.5   Reflection Gate(覆盖度核查)
Phase 3-5   综合 + 对比矩阵 + 报告
Phase 5.5   Citation Health(URL 健康 + claim 抽样验证)
Phase 6     cursor-agent 异构终审 + 最多 3 轮辩论 + 人类裁决
```

**异构核心**:对抗 Claude 单一模型训练数据集体盲区——三方独立 lens(Claude 主流 / Claude 实现 / GPT-5.5-medium 异构)+ 跨模型终审。

---

## License

报告内容采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
HTML 模板基于 Tailwind / Alpine.js / Mermaid CDN,零构建。
