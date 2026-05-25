# ADR-0009 — 前端:React + Vite + shadcn/ui + TanStack Query

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台 Web Console 4 个核心页面:Skills(商店)、Agents(组装)、Apps(编排)、Chat(运行)。需要 SSE 流式渲染。

候选:
- 框架:Next.js / Vite + React / SvelteKit / Solid
- UI:Ant Design / Material UI / shadcn/ui / Mantine / Chakra
- 数据获取:TanStack Query / SWR / RTK Query / 原生 fetch

约束:
- 团队 React 熟练
- 与产品定位的 Marketplace 风格匹配
- 不需要 SSR(平台是登录后内部使用)

## Decision

- **框架**:**React 19 + Vite**(SPA,不要 Next.js 的 SSR)
- **UI**:**shadcn/ui + Tailwind CSS**
- **数据获取**:**TanStack Query** + Zod 类型解析
- **路由**:**TanStack Router** 或 React Router(择一)
- **包管理**:pnpm(monorepo)+ Turborepo

具体见 [docs/01-architecture/04-monorepo-structure.md](../01-architecture/04-monorepo-structure.md)。

## Consequences

正面:
- Vite 启动毫秒级,开发体验好
- shadcn/ui 是"复制即拥有",定制无门槛,与 Marketplace 风格契合
- TanStack Query 缓存 + 失效逻辑成熟,SSE 与 query 配合也直接
- 团队上手快

负面:
- shadcn/ui 不是传统的 npm 包,组件代码进 repo,升级靠手工拉
- TanStack Router(若选)较新,学习曲线略陡
- 不上 SSR,SEO 不友好(MVP 不需要)

## Alternatives Considered

### 1. Next.js + App Router(拒绝)
SSR / RSC 对内部 SaaS 没价值,且 App Router 复杂度高;Vite SPA 更简单。

### 2. Ant Design / Material UI(拒绝)
开箱即用但定制重,与产品 Marketplace 视觉风格不匹配;shadcn/ui 的 Tailwind 原生方式更灵活。

### 3. SWR / RTK Query(拒绝)
都可,但 TanStack Query 生态更成熟,功能集合更全(无限滚动、suspense、optimistic update)。

### 4. SvelteKit / Solid(拒绝)
团队不熟悉,新框架对 MVP 速度不利。
