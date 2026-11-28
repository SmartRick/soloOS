# 麦田工程化架构

> 本文描述 `feat/engineering-refactor` 分支的新体系。旧 `src/*.mjs` 发布链路仍保留运行，采用绞杀者模式逐步接管。

## 1. 为什么重构

原项目是「单文件 CLI + 服务端渲染页面 + 大量 `.mjs`」的形态：

- 发布链路很强，但业务逻辑、数据访问、页面逻辑耦合；
- 没有类型边界，新增画像、对标、推荐、Agent 很容易变成更大的泥球；
- 前端是 `pages.html + mt.js`，组件无法复用；
- 所有新能力如果继续塞进 `hub.mjs`，维护成本会指数上升。

新体系的目标：

1. **领域分层**：数据、采集、推荐、Agent、UI 分开；
2. **类型安全**：端到端 TypeScript；
3. **可测试**：DataX 客户端、画像、推荐可以单测；
4. **可替换**：DataX、Agent 运行时、前端都可替换；
5. **不破坏现有发布**：旧链路先保留，稳定后再迁移。

## 2. 技术栈

| 层 | 选型 |
|---|---|
| 运行时 | Node.js ≥ 22.5（当前 24.x） |
| 包管理 | pnpm workspace |
| 语言 | TypeScript（strict） |
| 后端 | Fastify 5 + Zod |
| 数据库 | `node:sqlite`（SQLite，WAL，FTS5） |
| 前端 | React 19 + Vite 8 |
| Agent UI | `@assistant-ui/react`（LocalRuntime + 自定义 SSE adapter） |
| Agent 运行时 | `@earendil-works/pi-agent-core` + `@earendil-works/pi-ai` |
| DataXAPI | 原生 REST 封装（不使用 MCP） |
| 构建 | tsup（server）+ Vite（web）+ tsc（类型检查） |
| 测试 | Vitest |

## 3. 目录结构

```text
mdldm-maitian/
├─ apps/
│  ├─ server/                 Fastify API + 调度 + Agent 路由
│  │  ├─ src/
│  │  │  ├─ config.ts         环境变量
│  │  │  ├─ context.ts        DB / DataX / Core / Agent 组装
│  │  │  ├─ app.ts            Fastify 实例与错误映射
│  │  │  ├─ routes/           personas / benchmarks / intel / archive / library / agent
│  │  │  └─ index.ts          启动入口
│  │  └─ tsup.config.ts
│  └─ web/                    React 工作台
│     ├─ src/
│     │  ├─ api.ts            后端 API 客户端
│     │  ├─ state/persona.tsx 全局画像上下文
│     │  ├─ components/       设计系统组件 + AppShell + PersonaForm
│     │  ├─ pages/            总览 / 每日情报 / 画像账号 / 对标 / 灵感选题 / 存档 / Agent
│     │  └─ styles/           tokens.css（沿用原大屏设计 token）+ app.css
│     └─ vite.config.ts
├─ packages/
│  ├─ shared/                 跨端类型 + Zod schema + 平台常量
│  ├─ db/                     SQLite schema、迁移、仓储
│  ├─ datax/                  原生 DataXAPI 客户端、缓存、预算、存档、媒体下载
│  ├─ core/                   画像、账号、对标、发现/推荐、存档服务
│  └─ agent/                  pi-agent 运行时、工具注册、SSE 事件
├─ docs/
│  ├─ persona-intel-upgrade-plan.md   需求与产品规划
│  └─ engineering-architecture.md     本文
├─ src/                       旧发布链路（保留）
├─ skills/maitian-publish/    旧发布 skill（保留）
└─ package.json               workspace scripts
```

## 4. 运行方式

```bash
# 安装
pnpm install

# 配置
cp .env.example .env
# 填 DATAXAPI_API_KEY / AGENT_API_KEY

# 数据库迁移
pnpm db:migrate

# 同时启动 API（8790）与 Web（5173）
pnpm dev

# 或分开
pnpm dev:server
pnpm dev:web

# 类型检查 / 测试 / 构建
pnpm typecheck
pnpm test
pnpm build
```

打开 `http://127.0.0.1:5173`。

## 5. 环境变量

```dotenv
PORT=8790
HOST=127.0.0.1
MAITIAN_DATA_DIR=./data

DATAXAPI_API_KEY=
DATAXAPI_BASE_URL=https://api.dataxapi.com
DATAXAPI_DAILY_BUDGET_USD=2.0
DATAXAPI_MIN_INTERVAL_MS=250

AGENT_PROVIDER=deepseek
AGENT_MODEL=deepseek-flash
AGENT_API_KEY=
```

`AGENT_PROVIDER` 支持 pi-ai 的 provider（deepseek / opencode-go / openai / anthropic / openrouter 等）。也可以直接设置对应环境变量（`DEEPSEEK_API_KEY` / `OPENCODE_GO_API_KEY` / `OPENAI_API_KEY`）。如果设置 `AGENT_BASE_URL`，会改用该地址作为 OpenAI-compatible 自定义端点（本地 vLLM / Ollama / 代理）。

## 6. 数据与存档

默认数据目录：`<repo>/data/`

```text
data/
├─ maitian.db                 SQLite
└─ archive/
   ├─ datax/YYYY-MM-DD/       DataXAPI 原始响应 JSON（每次调用）
   └─ media/<platform>/<postId>/   下载的视频/图片
```

**原则：每次 DataXAPI 调用都必须可追溯。**

- `datax_calls`：能力名、请求参数、HTTP 状态、request_id、费用、耗时、错误、原始响应路径；
- `datax_spend`：按天/能力统计花费；
- `datax_cache`：按能力+参数哈希缓存，减少重复付费；
- `media_assets`：下载文件路径、mime、大小、sha256、来源 URL；
- Agent 可以通过 `archive_calls` 工具查询历史调用，复用已经买过的数据。

## 7. 数据库

迁移在 `packages/db/src/schema.ts`，用 `PRAGMA user_version` 顺序执行。

核心表：

- 画像：`personas`、`persona_keywords`
- 自有账号：`own_accounts`
- 对标：`benchmark_accounts`、`post_authors`
- 内容：`posts`、`post_metrics`、`post_snapshots`
- 推荐：`recommendations`
- 解析：`content_analysis`
- 灵感/选题：`library_items`
- 记忆：`insights` + `insights_fts`
- Agent：`agent_runs`
- 会话附件：`chat_attachments`（本地文件路径，不存 base64）
- 对标趋势：`author_snapshots`、`post_snapshots`
- 调度/复盘：`persona_schedules`、`review_snapshots`
- DataX：`datax_calls`、`datax_cache`、`datax_spend`、`media_assets`
- 任务：`jobs`

仓储位于 `packages/db/src/*.ts`，不把 SQL 写进路由或 React。

## 8. API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务 / DataX / Agent 状态 |
| GET/POST | `/api/personas` | 画像列表 / 创建 |
| GET/PATCH/DELETE | `/api/personas/:id` | 画像详情 / 更新 / 归档 |
| GET/POST | `/api/personas/:id/accounts` | 画像下的自有平台账号 |
| DELETE | `/api/accounts/:id` | 移除账号 |
| GET/POST | `/api/personas/:id/benchmarks` | 对标账号列表 / 添加 |
| POST | `/api/benchmarks/:id/sync` | 同步资料 + 最近作品 |
| POST | `/api/personas/:id/benchmarks/refresh` | 批量同步 |
| POST | `/api/personas/:id/discover` | 采集今日爆款并生成推荐 |
| GET | `/api/personas/:id/recommendations` | 推荐列表 |
| PATCH | `/api/recommendations/:id` | 标记 new/seen/saved/ignored |
| GET | `/api/personas/:id/posts` | 已采集内容 |
| GET/POST | `/api/personas/:id/library` / `/api/library` | 内容库列表 / 新建 |
| PATCH | `/api/personas/:personaId/library/:id` | 保存稿件，`expectedRevision` 冲突返回 409 |
| GET/POST | `/api/personas/:personaId/library/:id/proposals` | 条目的待确认建议 / 新建建议 |
| GET | `/api/personas/:personaId/library-proposals` | 画像待确认建议 |
| POST | `/api/personas/:personaId/library-proposals/:id/apply` | 应用建议（`force` 可应用到最新版本） |
| POST | `/api/personas/:personaId/library-proposals/:id/discard` | 忽略建议 |
| GET/POST | `/api/personas/:id/insights` / `/api/insights` | 长期记忆 |
| GET | `/api/archive/calls` | DataX 调用记录 |
| GET | `/api/archive/calls/:id/raw` | 原始响应 JSON |
| GET | `/api/archive/media` | 媒体存档 |
| GET | `/api/archive/media/:id/file` | 媒体文件 |
| POST | `/api/media/archive` | 调用 DataX 取无水印地址并下载存档 |
| GET | `/api/archive/spend` | 今日花费 |
| POST | `/api/agent/chat` | Agent SSE 对话 |
| GET | `/api/jobs` | 后台任务列表（可按画像/状态筛选） |
| GET | `/api/jobs/:id` | 后台任务详情 |
| POST | `/api/jobs/:id/cancel` | 取消任务 |
| POST | `/api/jobs/:id/retry` | 重试失败/取消的任务 |
| POST | `/api/personas/:id/jobs/discover` | 排队采集与推荐 |
| POST | `/api/personas/:id/jobs/refresh-benchmarks` | 排队批量刷新对标 |
| POST | `/api/personas/:id/jobs/sync-benchmark` | 排队同步单个对标 |
| POST | `/api/personas/:id/jobs/import` | 排队导入作品/账号链接 |
| GET/PUT | `/api/personas/:id/schedule` | 定时情报/复盘时间与平台 |
| GET | `/api/personas/:id/reviews` | 复盘快照列表 |
| POST | `/api/personas/:id/reviews/run` | 排队生成今日复盘 |
| POST | `/api/personas/:id/conversations/:cid/attachments` | 上传会话图片到本地 |
| GET | `/api/personas/:id/attachments/:aid/file` | 读取本地会话附件 |
| GET | `/api/personas/:id/attachments/usage` | 附件占用与配额 |

错误映射：

- `400` 参数错误（Zod）
- `404` 资源不存在
- `429` DataX 日预算超限
- `502` DataXAPI 返回错误
- `503` DataX/Agent 未配置

## 9. DataXAPI 原生封装

`packages/datax/src/client.ts`：

- capability ID `douyin.videos.search` → `POST/GET /v1/douyin/videos/search`
- GET 参数走 query；带 `ids` / `keywords` 的走 POST JSON
- `Authorization: Bearer`
- `Idempotency-Key`
- `X-Max-Price`
- `X-Source` / `X-End-User`
- 429/5xx 指数退避
- 成功/失败都写 `datax_calls` + 原始 JSON 文件
- 按 `meta.billing.amount` 累计 `datax_spend`
- 默认按能力 TTL 缓存
- `MediaArchive` 负责流式下载、sha256、去重、落盘

**没有依赖外部 MCP。** MCP 只作为我们开发时的能力发现工具。

## 10. 推荐逻辑

`packages/core/src/discovery.ts`：

- 候选：对标账号作品 + 抖音关键词搜索（有画像关键词时）/ 抖音低粉爆款榜（无关键词时）+ 小红书蒲公英热门（带关键词 query）；
- 特征：互动量、互动率、作者基线倍数、粉丝量级匹配、题材关键词、新鲜度、来源权重；
- 输出 0–100 分 + 2–4 条带数字的理由；
- 推荐写入 `recommendations`，按画像/日期隔离。

当前是 v0 可解释加权模型；后续加入反馈学习、保存率校准、向量题材匹配。

## 11. Agent

`packages/agent/`：

- `AgentService` 使用 pi-agent-core，按请求创建 Agent；
- system prompt 注入画像上下文、本轮引用、当前内容库条目、最近对话和工具说明；
- 工具：画像/账号、对标、内容详情、链接导入、推荐/采集、内容库（含正文、版本和待确认建议）、文件夹、洞察、存档、花费；
- 支持图片附件（`agent.prompt(text, images)`），默认模型 `deepseek-flash` 支持视觉；
- SSE 事件：`text` / `tool` / `error` / `done`；
- Agent UI 用 assistant-ui 的 `LocalRuntime` + 自定义 adapter 消费 SSE，支持 @ 引用对标/内容库和图片附件；
- 工具结果进入 `agent_runs`，可审计。

**权限原则：** 读工具自动执行；写内容库默认生成待确认建议，用户在内容库查看 diff 后应用；文件夹、洞察可直接写，但带 persona 归属校验和 `expectedRevision` 防覆盖；发布/删除账号/改配置必须人工确认。当前没有把发布工具暴露给 Agent。

**MCP：** `apps/server/src/mcp.ts` 复用同一套 `createAgentTools`，通过 `/mcp`（Streamable HTTP）和 `mcp-stdio` 暴露给其他 Agent；另有 `agent_ask` 暴露完整 Agent。详见 [mcp.md](mcp.md)。

## 12. 旧链路迁移策略

发布与运营采用「前端 1:1 重写、后端替换、数据迁移、删除旧链路」，当前已完成：

- 旧 `board.html`、`pages.html`、`mt.js`、`mt.css`、`tokens.css` 是视觉/行为基线，现已复制到 `apps/web/src/styles/legacy/` 和 `apps/web/src/components/`。新页面用 React 1:1 还原，不能重新设计，不能改字体、圆角、间距、图表和交互。
- 旧 `hub.mjs`、`web.mjs`、`db.mjs`、`metrics.mjs`、`followers.mjs`、`review.mjs`、`site.mjs`、`sales.mjs`、`feishu.mjs`、`driver.mjs` 的逻辑已迁到 `packages/publish` / `apps/server`，旧 `src/` 已删除。
- 新体系通过 `episode_id` / `persona_id` 与旧数据对接；旧 `data/hub.db` 迁移到 `publish_*` 表，旧 `config.json` 首次启动导入 `publish_settings`。
- 旧 worker、旧配置、旧库读取入口和旧后端已删除；`tools/maitian.mjs` 承接原 CLI 的常用命令。
- 完整规范见 [operations-migration.md](operations-migration.md)。
- 完整规范见 [operations-migration.md](operations-migration.md)。

## 13. 测试

```bash
pnpm test
```

当前覆盖：

- DataX 原生 REST 路径、存档、花费、缓存、预算、错误；
- 画像/账号归属。

后续补：

- 推荐评分与理由；
- 存档检索；
- Agent 工具契约；
- Fastify 路由 `inject` 测试。

## 14. 当前已落地（P0 / P1 切片）

已经可运行：

- 画像 CRUD、画像切换、画像下的自有平台账号；
- 对标账号：主页链接/ID 解析、资料同步、最近作品采集、基线计算；
- DataXAPI 原生 REST：调用、缓存、日预算、Idempotency-Key、错误映射；
- 存档：每次调用写 `datax_calls` + 原始 JSON，媒体可下载到 `archive/media`，UI 可查看原始响应/媒体文件；
- 每日情报：抖音关键词搜索/低粉榜 + 小红书蒲公英热门 → 打分 → 推荐理由 → 加入内容库；
- Agent：pi-agent 工具调用（画像、对标、内容、存档、灵感/选题、洞察、花费），SSE 流式，assistant-ui 对话界面；
- React 工作台：总览、每日情报、画像账号、对标、灵感/选题、数据存档、Agent 七个页面，沿用原大屏设计 token。

已完成（2026-11-26 起）：

- 内容库从“收藏夹”升级为稿件：正文/来源备注分离、自动保存、`revision` + 版本历史/恢复、文件夹分组、卡片视图、3:4 封面；
- 每日情报移除“收藏”动作，内容统一进入内容库；
- Agent 支持链接导入（作品/作者 → 内容库/对标）、内容库读写、@ 引用对标/内容、图片附件；
- Agent 修改稿件默认走 `library_propose`，内容库编辑窗口展示逐行 diff、基线与当前版本，支持应用/强制应用/忽略；
- `deepseek-flash` 视觉模型接入，Agent 系统提示和验收标准见 [agent-evaluation.md](agent-evaluation.md)；
- MCP（HTTP + stdio）暴露 Agent 工具目录，见 [mcp.md](mcp.md)；
- 任务执行器 + 「任务与调度」页面：排队/运行/失败/取消/重试、定时情报/复盘、复盘快照；
- 会话图片本地存储（`chat_attachments` + 配额），封面和作者头像写入媒体存档；
- 指标口径统一、内容详情趋势、对标粉丝/互动趋势。

尚未完成：

- 同平台多账号的发布链路隔离（数据模型/配置已有，Chrome profile 还未接入发布）；
- 账号采集任务尚未接入；转录基础版已落 `content_analysis`，LLM 结构化拆解仍待补；
- LLM 深层结构化拆解、改写包、复盘归因、长期记忆自动沉淀；
- 内容库 → 发布工程创建与状态回流（`library_items.episode_id` 仍为空）；
- 推荐反馈学习与排序校准；
- 发布工具暴露给 Agent（当前刻意不暴露）。

## 15. 下一步

1. 把 LLM 结构化拆解和账号采集任务接入 `jobs`；
2. 接小红书/抖音完整内容与转录，落地 `content_analysis`；
3. 内容库创作包 → `发布素材.md` → `publish.json` → 发布工程，回填 `episode_id`；
4. 用推荐反馈校准排序，补画像周报/归因；
5. 继续用 `pnpm eval:agent` 做回归，重点盯约束执行和判断一致性；
6. 用 Fastify `inject` 和 mock DataX 做路由级测试。

## 16. 原前端集成约束

原运营页面的模板、CSS、图表和业务交互直接复用，只移除独立旧网页入口及指定冗余工具栏。新的 React 工作台负责统一导航、画像菜单与时间显示，原页面通过 API 桥接原业务处理器。集成方式、演示数据、对话持久化和验证说明见 [frontend-integration.md](frontend-integration.md)。后续迭代不能把「删除完整视图按钮 / legacy 地址」理解为重新设计原有页面。
