# 麦田架构

从 `feat/engineering-refactor` 起，项目采用「旧链路保留 + 新体系并行」的绞杀者架构：

- `apps/server`：Fastify API、画像/对标/推荐/存档/Agent 路由；
- `apps/web`：React 19 + Vite + assistant-ui 工作台；
- `packages/shared`：共享类型与 Zod schema；
- `packages/db`：SQLite schema、迁移、仓储；
- `packages/datax`：DataXAPI 原生 REST 客户端、缓存、预算、调用与媒体存档；
- `packages/core`：画像、账号、对标、发现/推荐；
- `packages/agent`：pi-agent 运行时与工具；
- `src/`：旧发布链路，仍可运行，后续逐步迁移。

完整说明见 [docs/engineering-architecture.md](docs/engineering-architecture.md)。
需求与产品规划见 [docs/persona-intel-upgrade-plan.md](docs/persona-intel-upgrade-plan.md)。

## 快速启动

```bash
pnpm install
cp .env.example .env   # 填 DATAXAPI_API_KEY / AGENT_API_KEY
pnpm db:migrate
pnpm dev               # API :8790 + Web :5173
```
