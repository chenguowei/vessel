# Portal SEP · 软件开发平台

`apps/portal/sep/` 是接入平台底座(`apps/api`)里「软件开发 App」的独立入口。
界面参照 Codex 收敛到「项目 + 会话」一条主线,左下角放用户菜单。

复制自 `apps/portal/_template/`,在其上加了:
- **项目(Project)领域** — portal 侧概念,JSON 文件存储
- 会话强制归属项目,左侧栏只显示「项目」一组
- Codex 风暖灰 / 米白主题(`tailwind.config.js` 的 `canvas-*` 调色板)

## 配置

`apps/portal/sep/api/.env`(从 `.env.example` 复制):

| 变量 | 含义 |
|---|---|
| `PLATFORM_URL` | 平台底座地址(不带尾斜杠) |
| `APP_ID` | 平台 admin 创建的「软件开发」App id |
| `APP_API_KEY` | 在 `apps/web` admin → App → API Keys 签发 |
| `PORT` | 本服务端口(默认 4000) |
| `SESSION_SECRET` | cookie 签名密钥,≥ 32 字符 |
| `DEMO_EMAIL` / `DEMO_PASSWORD` | scaffold 单用户;真实接 SSO / 用户表 |
| `PORTAL_DATA_FILE` | 项目 / 会话归属 JSON 文件(默认 `./data/sep-store.json`) |

⚠️ `APP_API_KEY` 只放 portal/api,不下放 portal/web。

## 起服务

```bash
pnpm install                                      # 仓库根
pnpm --filter @newvessel/portal-sep-api dev       # 默认 :4000
pnpm --filter @newvessel/portal-sep-web dev       # 默认 :5174
# 打开 http://localhost:5174 → 登录 → 新建项目 → 输入提示词 → 启动会话
```

## 红线(参见 [ADR-0010](../../../docs/05-adr/0010-portal-pattern.md))

1. portal 不读 / 不写 Skill / Agent / App 配置
2. portal 不能放宽 App 限额
3. portal 不感知 Skill / Agent
4. portal 不在自己侧拼 system prompt
5. `APP_API_KEY` 只存 portal/api
6. SSE 经 portal/api 中转

## 目录

```
apps/portal/sep/
  api/
    src/
      index.ts        # 路由 + 鉴权 + SSE 中转
      store.ts        # 项目 / 会话归属 JSON 文件存储
    .env.example
  web/
    src/
      main.tsx
      api.ts
      pages/
        Login.tsx
        Workspace.tsx       # 侧栏 + 主区
      components/
        ProjectsList.tsx    # 侧栏「项目」
        UserMenu.tsx        # 左下角用户菜单
        ProjectStart.tsx    # 项目空态的「开始任务」面板
        ConversationView.tsx # 会话主区(基于 @newvessel/app-ui ChatShell)
        PromptDialog.tsx
```
