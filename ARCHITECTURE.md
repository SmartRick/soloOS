# 麦田架构

从 `feat/engineering-refactor` 起，项目使用「工作台 + 发布中控」一套 TypeScript 体系：

- `apps/server`：Fastify API、画像/对标/推荐/存档/Agent 路由、发布执行与守护进程；
- `apps/web`：React 19 + Vite + assistant-ui 工作台；
- `packages/shared`：共享类型与 Zod schema；
- `packages/db`：SQLite schema、迁移、仓储（含 `publish_*`）；
- `packages/publish`：发布 driver、检查、校验、复盘、守护进程、小鹅通同步；
- `packages/datax`：DataXAPI 原生 REST 客户端、缓存、预算、调用与媒体存档；
- `packages/core`：画像、账号、对标、发现/推荐；
- `packages/agent`：pi-agent 运行时、工具目录与 system prompt；
- `apps/server` 同时暴露 `/mcp`（HTTP MCP）和 `mcp-stdio`，工具目录与内置 Agent 共用；`jobs.ts` 负责后台任务执行、重试、取消和重启恢复；
- `tools/`：`maitian.mjs`、`make-publish.mjs`、`validate.mjs` 命令行；旧 `src/` 已删除。

**发布运营迁移红线：** 旧页面最终要在新版用 React 1:1 重写，视觉、字体、圆角、间距、图表和交互必须与旧页面一致；旧页面是验收基线，不是灵感来源。旧后端 `src/*.mjs` 逻辑已迁到 `packages/publish` / `apps/server` 后删除，业务分支没有删改。完整规范见 [docs/operations-migration.md](docs/operations-migration.md)。

完整说明见 [docs/engineering-architecture.md](docs/engineering-architecture.md)。
需求与产品规划见 [docs/persona-intel-upgrade-plan.md](docs/persona-intel-upgrade-plan.md)。

## 快速启动

```bash
pnpm install
cp .env.example .env   # 填 DATAXAPI_API_KEY / AGENT_API_KEY
pnpm db:migrate
pnpm dev               # API :8790 + Web :5173
```

在 VS Code 中打开仓库后，按 `Ctrl+Shift+B` 运行默认任务「麦田：一键启动开发环境」：Windows 下会调用 `scripts/dev.ps1`，先检查 Node/pnpm、依赖和 8790/5173 端口，再启动 API + Web。也可以在「终端 → 运行任务」里只启动 API、Web、MCP，或运行类型检查、测试和构建；F5 提供 API、Web 及组合调试配置。
