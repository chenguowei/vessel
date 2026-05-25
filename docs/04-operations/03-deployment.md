# 04-operations / 03 — 部署形态

## 部署目标(MVP)

- **单机部署**(1 台 Linux / macOS 服务器即可)
- **裸进程**(systemd 或 pm2 管理)
- **不引入 Docker / K8s**
- 假设并发 session ≤ 50

---

## 一台机器上的进程

```
host: newvessel.example.com

systemd ─┬─ newvessel-api    Node 主进程,Fastify + Skill Executor MCP + Hooks 接收
         └─ nginx            (可选)反代 + 静态前端

按需 spawn ─ claude (per session)   每个用户会话一个,生命周期跟着 session
```

**整个后端 = 1 个 Node 进程**;数据库是同进程内的 better-sqlite3(没有独立 DB 进程)。

---

## systemd 单元(主推)

```ini
# /etc/systemd/system/newvessel-api.service
[Unit]
Description=NewVessel API
After=network.target

[Service]
Type=simple
User=newvessel
Group=newvessel
WorkingDirectory=/opt/newvessel
EnvironmentFile=/opt/newvessel/.env
ExecStart=/usr/bin/node apps/api/dist/index.js
Restart=always
RestartSec=5
StandardOutput=append:/var/log/newvessel/api.log
StandardError=append:/var/log/newvessel/api.err
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

```bash
# 启停
sudo systemctl enable --now newvessel-api
sudo systemctl status newvessel-api
sudo journalctl -u newvessel-api -f
```

---

## pm2(开发 / 简易部署)

```javascript
// ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'newvessel-api',
      script: './apps/api/dist/index.js',
      instances: 1,                       // 单进程!不开 cluster
      env: { NODE_ENV: 'production', PORT: 3000 },
      max_memory_restart: '2G',
      out_file: './data/logs/pm2-out.log',
      error_file: './data/logs/pm2-err.log',
      time: true,
    },
  ],
};
```

```bash
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup     # 生成开机自启脚本
```

---

## 前端部署

两种模式选其一:

### A:Vite preview(简易)

```bash
pnpm --filter web build
pnpm --filter web preview --host 0.0.0.0 --port 5173
```

外接 nginx 反代。

### B:nginx 直接托静态文件(主推)

```nginx
server {
    listen 80;
    server_name newvessel.example.com;

    # 前端静态文件
    root /opt/newvessel/apps/web/dist;
    index index.html;

    location / {
        try_files $uri /index.html;
    }

    # 后端 API — strip /api 前缀(后端路由是 /sessions/...,不是 /api/sessions/...)
    location /api/ {
        proxy_pass http://127.0.0.1:3000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    # SSE 流式 — 关键:关 buffering;末尾斜杠保证 strip 前缀生效
    location /api/sessions/ {
        proxy_pass http://127.0.0.1:3000/sessions/;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        gzip off;                                       # SSE 千万不能 gzip
        proxy_read_timeout 30m;
    }
}
```

⚠️ **后端路由命名约定**:Fastify 里所有路由都不带 `/api` 前缀(`/sessions/:id/stream` 而非 `/api/sessions/:id/stream`)。`/api` 前缀**只在 nginx 层加**,proxy_pass 末尾斜杠负责 strip 掉。如果后端路由表想带 `/api`,要么把 nginx `proxy_pass` 改成不带斜杠的 `http://127.0.0.1:3000`,要么 Fastify 端 `prefix: '/api'`。**全文档统一选 nginx strip 这条路径**。

---

## 目录结构(部署后)

```
/opt/newvessel/
├── apps/
│   ├── api/dist/                    # 构建产物
│   └── web/dist/                    # 静态前端
├── packages/                        # 已 bundle 进 api/dist
├── runtime-fs/                      # session 工作目录(可定期清理)
│   └── <tenant>/<sid>/
├── data/
│   ├── newvessel.db                 # SQLite
│   ├── newvessel.db-wal             # WAL
│   ├── newvessel.db-shm
│   └── logs/
│       ├── api.log
│       ├── pm2-out.log
│       └── sessions/
│           └── <sid>.jsonl
├── .env                             # 环境变量
└── ecosystem.config.cjs
```

---

## 部署流程

### 本地构建

```bash
pnpm install --frozen-lockfile
pnpm build                # turbo 并行:packages/* → api → web
```

### rsync 上传(简易)

```bash
rsync -avz --delete \
  --exclude node_modules \
  --exclude .git \
  --exclude data \
  --exclude runtime-fs \
  ./ user@host:/opt/newvessel/
```

或更稳妥:**在服务器上 git pull + pnpm install + pnpm build**(避免本地 / 服务器 Node 版本差异)。

### 重启

```bash
ssh user@host '
  cd /opt/newvessel &&
  pnpm --filter api db:migrate &&
  systemctl restart newvessel-api
'
```

---

## 备份

```bash
# 每天 03:00 备份 SQLite(WAL 模式下用 .backup,非阻塞)
0 3 * * * sqlite3 /opt/newvessel/data/newvessel.db ".backup '/var/backups/newvessel/newvessel-$(date +\%F).db'"

# 保留 30 天
find /var/backups/newvessel -name 'newvessel-*.db' -mtime +30 -delete
```

session 工作目录可选备份;通常不需要(产物已在 DB / S3)。

---

## 资源建议(MVP)

| 项目 | 估算 |
|---|---|
| CPU | 4 vCore(主进程 1 核 + 50 个 claude 子进程占 < 3 核) |
| 内存 | 8 GB(主进程 1G + 每 session ~ 100MB × 50 = 5G + 余量) |
| 磁盘 | 20 GB(SQLite + 日志 + session 工作目录) |
| 网络 | 100 Mbps |

监控指标(日常巡检):

```bash
# session 工作目录占用
du -sh /opt/newvessel/runtime-fs/

# 当前 claude 子进程数
pgrep -c claude

# DB 大小
ls -lh /opt/newvessel/data/newvessel.db*
```

超阈值时告警(MVP 用 cron + 简单脚本即可)。

---

## 多机扩展(v2 信号)

什么时候需要?
- 单机 CPU/内存撑不住(并发 session > 50)
- 容灾需求
- 多团队隔离

那时候才上:
- 多台机器跑 newvessel-api
- 加一个 router(nginx / Traefik)按 session 一致性哈希分发
- 引入 Redis 做 session 注册表
- 数据库切 Postgres
- 考虑 K8s

**MVP 阶段不要预先做。**
