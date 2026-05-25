# ADR-0003 — 部署:裸进程 + systemd / pm2,不上 K8s

- **Status**: Accepted
- **Date**: 2026-05-19

## Context

平台部署方式选择。可选项:
1. Kubernetes(Helm + Argo CD,配套 Crossplane 等 BACK Stack 组件)
2. Docker + docker-compose
3. **裸进程**(systemd / pm2)

MVP 阶段:
- 单机部署(< 50 并发 session)
- 团队对 K8s 不一定熟练
- 不需要自动扩缩容
- 子进程模型(每个 session 一个 claude 进程)与容器编排不天然契合(每个 session 装在一个 pod 里成本太高)

## Decision

**v1 裸进程部署:systemd 主推,pm2 用于开发与简易场景**。

- 后端 1 个 Node 进程(`newvessel-api`)
- 前端静态文件由 nginx 托管(可选)
- claude 子进程由后端 `child_process.spawn` 按需起,不进容器
- 不引入 Docker / docker-compose / K8s

具体见 [docs/04-operations/03-deployment.md](../04-operations/03-deployment.md)。

## Consequences

正面:
- 一台机器 + 一份 systemd unit + 一份 .env 即可运行
- 调试与日志查看直接(`journalctl -u newvessel-api -f`)
- 子进程开销最小(无容器层)
- 团队上手零门槛

负面:
- 跨机器扩展时需要手工分发(rsync / git pull)
- 没有自动扩缩容
- 单机故障 = 全部不可用
- 资源隔离弱(主 API 与子进程共享系统资源)

引入容器化的触发条件(任一):
- 多机部署,需要统一镜像
- 不可信 Skill 出现(需要严格隔离)
- 多客户独立部署需求(需要镜像分发)
- DevOps 团队就位,有 K8s 运维能力

## Alternatives Considered

### 1. Kubernetes from day-1(拒绝)
K8s 学习曲线、运维成本对 3-5 人团队过高;子进程模型 + per-session 容器(Job / Pod)的冷启动成本和资源开销都不可接受。

### 2. Docker + docker-compose(拒绝)
增加一层抽象但收益有限:开发体验不一定更好(Node 在容器里改动需要 rebuild),且仍是单机方案,迁移到多机时还是要 K8s。

### 3. Serverless 部署(拒绝)
见 [ADR-0002](0002-modular-monolith-typescript.md):session 是长生命周期,FaaS 不匹配。
