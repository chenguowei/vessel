# 07-frontend / 01 — Web Console 页面设计

> 截图风格(Skills Marketplace UI)。整个 Web Console 4 个核心页面 + 登录页 + 通用 layout。

---

## 路由表

```
/                         → 重定向到 /skills(已登录)或 /login
/login                    → 登录页(公开)
/register-bootstrap       → 首次部署引导页(仅 users 表为空时可访问)
/skills                   → Skill 商店(列表)
/skills/new               → Skill 创建表单(MVP placeholder)
/skills/:id               → Skill 详情
/agents                   → Agent 列表
/agents/new               → Agent Composer
/agents/:id               → Agent 详情 / 编辑
/apps                     → App 列表
/apps/new                 → App Composer
/apps/:id                 → App 详情 / 编辑
/apps/:id/run             → 启动新 session(自动跳到 /sessions/:sid)
/sessions                 → 我的 sessions 列表
/sessions/:sid            → Chat 页(SSE 流式)
/admin/...                → 平台管理员页(仅 platform_admin 可见)
```

---

## 通用 Layout

```
┌─────────────────────────────────────────────────────────────┐
│ NewVessel  [Skills] [Agents] [Apps] [Sessions]   [User ▾]  │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│                    Page content                             │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

- 顶部导航栏 + 用户头像下拉(切租户 / 登出)
- 路由保护:未登录跳 `/login`;无权限页跳 `/`(403 提示)

---

## Skills 页

参考你给的 Marketplace 截图。

**列表**(`/skills`):

```
┌── Sidebar ──┐  ┌── Main ────────────────────────────────┐
│ All         │  │ Search box                             │
│ Research    │  │                                        │
│ Writing     │  │ ┌──────┐  ┌──────┐  ┌──────┐  ┌──────┐ │
│ Data        │  │ │ web  │  │ pdf  │  │ fetch│  │ format│ │
│ Code        │  │ │search│  │reader│  │_url  │  │ json  │ │
│ ...         │  │ └──────┘  └──────┘  └──────┘  └──────┘ │
│             │  │ ⭐4.8     ⭐4.6     ⭐4.5     ⭐5.0      │
│             │  │                                        │
│             │  │ ┌──────┐  ┌──────┐  ...                │
│             │  └────────────────────────────────────────┘
```

- 左侧分类侧边栏(从 `category` 字段聚合)
- Skill 卡片:icon + 名字 + 简短描述 + 评分(MVP placeholder,占位 4.x 星)
- 点击卡片 → `/skills/:id` 详情 + 调用样例

**创建**(`/skills/new`):MVP 只是注册到内置 handler,UI 是 placeholder 表单(name/description/category)+ "binding to builtin: <select>"。开放第三方上传是 v2.5。

---

## Agents 页

**列表**(`/agents`):

```
┌─ Agent: researcher ──────────────────────┐
│ 调研、找 source、总结现状                 │
│ Model: claude-sonnet-4-6                │
│ Skills:  web_search  pdf_reader  fetch_url│
│ [Edit] [Duplicate] [Delete]              │
└─────────────────────────────────────────┘
```

每张卡片显示绑定的 Skills(可视化 Agent 的能力面)。

**Composer**(`/agents/new` / `/agents/:id`):

```
┌── Form ─────────────────────────────────────────┐
│ Name        [____________________]              │
│ Description [____________________]              │
│ Model       [claude-sonnet-4-6 ▾]              │
│ System Prompt                                    │
│ ┌─────────────────────────────────────────────┐ │
│ │ 你是研究员...                                 │ │
│ │                                             │ │
│ └─────────────────────────────────────────────┘ │
│                                                 │
│ Skills(从 Skill 商店选)                        │
│ ┌─────────────────────────────────────────────┐ │
│ │ ☑ web_search    [^1.4 ▾]  config: {}        │ │
│ │ ☑ pdf_reader    [2.x  ▾]  config: {}        │ │
│ │ ☐ fetch_url     [...]                       │ │
│ │ + Add Skill                                 │ │
│ └─────────────────────────────────────────────┘ │
│                                                 │
│ [Save]  [Cancel]                                │
└─────────────────────────────────────────────────┘
```

---

## Apps 页

**列表**(`/apps`):

```
┌─ App: software-design-team ────────────────────┐
│ 大型软件架构设计团队                              │
│ Members:                                       │
│   👑 supervisor (orchestrator)                 │
│      researcher                                │
│      architect                                 │
│      scribe                                    │
│      reviewer                                  │
│ Sessions: 12 done, 1 running                   │
│ [▶ Run] [Edit] [Duplicate] [Delete]            │
└────────────────────────────────────────────────┘
```

**Composer**(`/apps/new` / `/apps/:id`):

```
┌── App Form ─────────────────────────────────────┐
│ Name [_____________]                            │
│ Description [_____________]                     │
│                                                 │
│ Members                                         │
│ ┌─────────────────────────────────────────────┐ │
│ │ 👑 [supervisor   ▾] alias [supervisor   ]   │ │
│ │    [researcher   ▾] alias [researcher   ]   │ │
│ │    [architect    ▾] alias [architect    ]   │ │
│ │    [scribe       ▾] alias [scribe       ]   │ │
│ │    [reviewer     ▾] alias [reviewer     ]   │ │
│ │ + Add member                                │ │
│ └─────────────────────────────────────────────┘ │
│                                                 │
│ Orchestration Rules                             │
│ ┌─────────────────────────────────────────────┐ │
│ │ 1. researcher 收集背景                        │ │
│ │ 2. architect 出方案                          │ │
│ │ ...                                         │ │
│ └─────────────────────────────────────────────┘ │
│                                                 │
│ Limits                                          │
│   Max turns       [30   ]                       │
│   Max cost USD    [5.00 ]                       │
│   Timeout (sec)   [1800 ]                       │
│                                                 │
│ ⚠ App 不直接选 Skill。Skill 是 Agent 私产 — 在    │
│   Agent Composer 里给每个 Agent 配工具箱。        │
│                                                 │
│ [Save]  [Cancel]                                │
└─────────────────────────────────────────────────┘
```

> UI 上**故意不显示 Skill 选项**,把"Skill 是 Agent 私产"的设计直接画出来,用户心智自然对齐。

---

## Chat 页

`/sessions/:sid`:

```
┌─ App: software-design-team ──────────────────────┐
│ Session ABC123  ⏱ 12m  💰 $1.23  🔄 4 turns      │
├─────────────────────────────────────────────────┤
│                                                 │
│ 👤 User                                         │
│   为多 Agent 平台做架构设计                        │
│                                                 │
│ 👑 supervisor                                   │
│   开始派任务...                                   │
│   ▶ Agent(researcher): 调研多 Agent 平台         │
│                                                 │
│ 🔬 researcher  ⏱ 2m                              │
│   ▶ tool: web_search("multi agent platform")    │
│       → 5 results                               │
│   ▶ tool: fetch_url("...")                      │
│       → ok                                      │
│   📄 输出: ## 调研结果 ...                        │
│                                                 │
│ 🏛 architect  ⏱ 3m                               │
│   📄 输出: ## 设计方案 ...                        │
│                                                 │
│ ... 流式追加 ...                                 │
│                                                 │
├─────────────────────────────────────────────────┤
│ [______________________________]  [Send] [Stop] │
└─────────────────────────────────────────────────┘
```

每个消息块按 `agentAlias` 染色与图标区分。Tool call 折叠展示(点开看 input/output JSON)。

实时性靠 SSE(详见 [03-runtime/03-session-lifecycle.md](../03-runtime/03-session-lifecycle.md))。

---

## SSE 客户端实现

```typescript
// apps/web/src/api/sse.ts
import { config } from '@/config';

export function subscribeSession(
  sid: string,
  onEvent: (ev: RuntimeEvent) => void,
  onError?: (err: Event) => void,
) {
  // 关键:withCredentials 让 cookie 跟随
  const es = new EventSource(`/api/sessions/${sid}/stream`, { withCredentials: true });

  es.addEventListener('message', (e) => {                  // 兜底
    try { onEvent(JSON.parse(e.data)); } catch {}
  });

  // 按事件类型分发(SSE 的 event: 字段)
  ['text_delta', 'tool_use', 'tool_result', 'subagent_start',
   'subagent_end', 'usage', 'done', 'error'].forEach(type => {
    es.addEventListener(type, (e: any) => {
      try { onEvent(JSON.parse(e.data)); } catch {}
    });
  });

  es.onerror = (err) => {
    onError?.(err);
    // EventSource 自带重连,Last-Event-ID 自动带上
  };

  return () => es.close();
}
```

**dev 环境跨 origin** 通过 Vite proxy 转给后端:

```typescript
// apps/web/vite.config.ts
export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
        // SSE 需要禁用 buffer
        bypass: (req) => undefined,
      },
    },
  },
});
```

生产环境通过 nginx,见 [04-operations/03-deployment.md](../04-operations/03-deployment.md)。

---

## TanStack Query 约定

Query key 统一格式:

```typescript
['skills']                            // 列表
['skills', skillId]                   // 详情
['agents']
['agents', agentId]
['apps']
['apps', appId]
['sessions']
['sessions', sessionId]
['sessions', sessionId, 'messages']
```

Mutation 完成后用 `queryClient.invalidateQueries({queryKey: ['skills']})` 刷新。

---

## 状态保护

- 路由级:无 token 跳 `/login`
- 角色级:`viewer` 不能进 `/agents/new` 等编辑路由(前端提示 + 后端 403 兜底)
- 操作级:删除按钮二次确认对话框

---

## MVP 不做(v2)

- ❌ 暗色模式
- ❌ 多语言(只中文)
- ❌ 移动端响应式(桌面优先)
- ❌ Skill 编辑器(代码上传)
- ❌ Workflow 编排可视化(MVP 只 supervisor 模式,文本规则即可)
- ❌ A/B 实验 / 评估看板
- ❌ 用户管理 UI(MVP 命令行)
