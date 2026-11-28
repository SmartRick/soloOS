# 保留原前端：删除入口不等于重写界面

适用：修改新工作台、原运营页面或其集成方式。
更新：2026-11-26｜状态：已验证

## 用户明确的边界

原有模板、样式、图表、动画和业务逻辑都必须保留。用户要求删除的是「演示数据 · 独立数据库」工具栏、刷新/完整视图按钮和 `/legacy/*` 独立网页入口。曾把这一要求错误扩大为用 React/Recharts 重写全部运营页面，用户明确反对。以后不得据此重写或删除原 UI。

原页面的视觉/行为基线已复制到 `apps/web/src/styles/legacy/`，React 页用 `LegacyShadow` 注入 `tokens.css` / `mt.css` 做 1:1；旧 `src/web`、`OriginalOperationsPage` 和 iframe 已删除。只允许为接口路径和顶栏适配做必要改动，不得改视觉数值、class 或 DOM 结构。

## 本机开发与调试

- 仓库：`G:\project\02_reference\mdldm-maitian`；执行命令始终显式指定工作目录，桌面上下文 cwd 可能切换。
- `pnpm dev`：前端 5173，API 8790，默认独立演示数据；正式数据/密钥不会用于演示请求。`MAITIAN_DEMO=0` 显式连接正式环境。
- 发布数据：`/api/publish/*`（API 进程内执行，不再有 operations worker / iframe 桥）。禁止为验证 UI 启动实际平台登录/采集/发布。
- Node fetch 会把自定义 Host 替换为内部端口，导致原表单来源校验失败、小组件脚本指向内部端口。桥接使用 `node:http` 保留 Host，Vite 代理 `changeOrigin:false`。
- 画像选择必须在当前数据库的有效列表中校验，演示/正式选择分开保存。不要把旧 localStorage ID 直接用于所有页面请求。Context 独立定义以避免热更新时出现 Provider 与 hook 引用不同 Context。

## 验证

`pnpm typecheck`、`pnpm build`、`pnpm test`。浏览器需实际核对原页面样式及筛选、详情导航、配置表单和小组件，而非只看编译成功。旧 `pnpm test:legacy` 已随 `tests/` 删除；新测试在各包 vitest 里。
