# Portal Template

`apps/portal/_template/` 是 portal scaffold。复制后改 appId / API Key / 领域 UI 即可上线。

## 复制开新 portal

```bash
cp -r apps/portal/_template apps/portal/<name>
# 改两份 package.json 的 name:
#   @newvessel/portal-template-api → @newvessel/portal-<name>-api
#   @newvessel/portal-template-web → @newvessel/portal-<name>-web
# 改 web/index.html <title>
```

## 配置

### portal/api(`<name>/api/.env`,从 .env.example 复制)
| 变量 | 含义 |
|---|---|
| `PLATFORM_URL` | 平台底座地址(不带尾斜杠) |
| `APP_ID` | 平台 admin 创建的 App id |
| `APP_API_KEY` | 在 `apps/web` admin → App → API Keys 签发 |
| `PORT` | 本服务端口(默认 4000) |
| `SESSION_SECRET` | cookie 签名密钥,>= 32 字符随机串 |
| `DEMO_EMAIL` / `DEMO_PASSWORD` | scaffold 用,生产请接 SSO / 自有用户表 |

⚠️ `APP_API_KEY` 只放 portal/api,**不要**放 portal/web。

### portal/web(`<name>/web/.env`,可选)
`VITE_PORTAL_API_BASE` 留空时浏览器请求走 vite dev proxy → portal/api;部署时建议同源反代。

## 起服务

```bash
pnpm install                                        # 在仓库根
pnpm --filter @newvessel/portal-<name>-api dev      # 默认 :4000
pnpm --filter @newvessel/portal-<name>-web dev      # 默认 :5174
# 浏览器访问 http://localhost:5174 → 登录(.env 里的 DEMO_*)→ 新建会话 → 发消息
```

## 红线

参见 [docs/05-adr/0010-portal-pattern.md](../../../docs/05-adr/0010-portal-pattern.md)。

1. portal 不读 / 不写 Skill / Agent / App 配置
2. portal 不能放宽 App 限额
3. portal 不感知 Skill / Agent
4. portal 不在自己侧拼 system prompt
5. APP_API_KEY 只存 portal/api,不下放 portal/web
6. SSE 经 portal/api 中转,portal/web 不直连平台
