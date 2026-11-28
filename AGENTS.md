# AGENTS.md

麦田（`mdldm-maitian`）：跑在常开电脑上的自媒体多平台发布中控。pnpm workspace，Node.js ≥ 22.5，TypeScript + React。

| 部分 | 位置 | 做什么 |
|---|---|---|
| 发布 skill | `skills/maitian-publish/` | 看片、按平台规则写「发布素材.md」、生成并校验 `publish.json` |
| API / 守护进程 | `apps/server/` | Fastify、SQLite、发布执行、72 小时采样、保活、小鹅通同步、飞书通知 |
| 网页 | `apps/web/` | React 1:1 迁移旧运营页；旧视觉基线在 `apps/web/src/styles/legacy/` |
| 发布领域 | `packages/publish/` | driver（direct + plugin 桥）、checks、validate、review、daemon、xiaoe |
| 数据 | `packages/db/` | `publish_*` 表、迁移 v9、仓储 |
| 命令行 | `tools/` | `maitian.mjs`（调 API）、`make-publish.mjs`、`validate.mjs` |
| 麦田发布助手 | 独立仓库 / Chrome 商店 `eaaipbilkhibicihiollecmbpneikpnj` | 各平台上传页填写适配器；本仓库**不包含**填写逻辑 |

链路：成片 → skill 写发布素材 → `node tools/make-publish.mjs` 生成 `publish.json` → `node tools/validate.mjs` 校验 → `node tools/maitian.mjs plan` 登记 → `run` 分批填写 → 国内平台停在「待你点发布」→ 守护进程到点取链接 → 每天采流量和粉丝 → React 大屏 + 飞书卡片。

旧的 `src/*.mjs`、`tests/*.mjs`、`config.json`、`data/hub.db` 已删除；新应用不导入旧运行时。

## 命令

```bash
pnpm install
pnpm dev          # API :8790 + Vite :5173（默认演示数据）
pnpm build        # 构建所有包 + 网页 + 服务端
pnpm start        # 生产：node apps/server/dist/index.js，直接托管 apps/web/dist
pnpm typecheck
pnpm test         # 所有包的 vitest

pnpm --filter @maitian/publish test
pnpm --filter @maitian/server test
pnpm --filter @maitian/db migrate
pnpm migrate:publish                 # 一次性从旧 data/hub.db 导入 publish_*
```

`tools/maitian.mjs` 常用（服务需先启动）：

```bash
node tools/maitian.mjs status [id]
node tools/maitian.mjs plan [工程目录]
node tools/maitian.mjs run <工程目录> [--only x,zsz] [--force] [--now]
node tools/maitian.mjs adopt <工程目录>
node tools/maitian.mjs submit <id> <instagram|threads|youtube|x>
node tools/maitian.mjs sync <id> [--only a,b]
node tools/maitian.mjs metrics [id]
node tools/maitian.mjs followers
node tools/maitian.mjs metrics-accounts [--skip a,b]
node tools/maitian.mjs metrics-login bilibili@账号
node tools/maitian.mjs doctor [--only a,b]
node tools/maitian.mjs login [--only a,b]
node tools/maitian.mjs site | sales
```

## 架构

- 配置在 SQLite 的 `publish_settings`，由 `PublishConfigService` 读写；首次启动会一次性导入根目录 `config.json`（如果还存在）并记录 `legacyConfigImportedAt`。网页「系统」改的就是这份配置，守护进程不用重启。
- 发布状态在 `publish_episodes` / `publish_tasks`；流量 `publish_metrics` + `publish_samples`；粉丝 `publish_followers`；站点 `publish_site_*`；截图快照 `publish_snapshots`；日志 `publish_logs`；meta 在 `publish_meta`。数据库默认 `data/maitian.db`，`MAITIAN_DB` 可换。
- `PublishDriver` 默认 `driver: direct`：用 `chrome-shim` 在 Node 里模拟插件要的 `chrome.tabs` / `chrome.debugger`，再加载专用 Chrome 资料目录里商店版发布助手的 `lib/publish.js`。`driver: plugin` 走 `tools/bridge-server.mjs` 开发桥（`PublishBridge`）。本地调试可设 `MAITIAN_PLUGIN_DIR` 指向插件目录，优先于设置里的 `pluginDir`。
- `PublishActions`：发布批次、登录检查、20 分钟扫码补跑、取链接、采流量/粉丝/账号作品、体检、保活、站点和小鹅通同步、手动补交。`PublishDaemon` 每 5 分钟跑：扫描新计划、等发布提醒、到点取链接、知识站定时前 30 分钟建课、头 72 小时加密采样、保活、每日流量/粉丝/复盘、晚间登录预检、每日体检、小鹅通 10 分钟同步、普通知识站每日同步。
- `PublishReviewService`：第 1/3/7 天复盘和周一成周报；守护进程采完流量后按 `review:<id>:<age>` / `weekly:<day>` meta 去重发送。
- 发布执行前会 `validateProject`（字段字数、禁词、封面、fastfile），再做 X/YouTube/Instagram/Threads/知识站查重。国内四家只填写、不点最终发布。X 的 `article+quote` 长文模式需要 `plugin: local` 且本地插件目录有 `tools/x-article-quote.mjs`：`run` 只登记为已定时，守护进程在定时前 25 分钟启动该脚本；环境不满足时明确拒绝，不按普通帖发。
- 网页路由与旧页：`apps/web/src/pages/Operations*.tsx` 用 `LegacyShadow` + 原 `tokens.css` / `mt.css` 做 1:1；不要为了“更好看”改数值、class 或 DOM 结构。迁移规则和对照记录在 `docs/operations-migration.md`。

## 改代码时注意

- 一个改动只做一件事。平台规则要同时对上三处：发布助手的 `PLATFORMS`、`tools/make-publish.mjs` 的字段提取、`skills/maitian-publish/SKILL.md` 的写法。
- 国内平台只填写、不点最终发布。小红书只读已渲染内容，不在页面里直接调它的接口。
- 平台 id：`bilibili`、`douyin`、`xhs`、`channels`、`wechat`（需在 `batches` 里显式加入）、`youtube`、`x`、`instagram`、`threads`，自有站点 `zsz`。账号作品流量是独立数据，不创建待发布任务。
- 测试用 `vitest`。会碰真实配置/数据库的用例必须把 `MAITIAN_DB` / `MAITIAN_CONFIG` 指到临时文件；不要为了验证代码去跑 `maitian run/login/metrics`，除非用户明确要求。
- `.env`、`data/`、`chrome-profile/`、`config.json` 都不提交。
- 提交前跑 `pnpm typecheck && pnpm test && pnpm build`。
