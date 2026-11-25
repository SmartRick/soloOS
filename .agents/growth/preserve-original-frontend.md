# 保留原前端：删除入口不等于重写界面

适用：修改新工作台、原运营页面或其集成方式。
更新：2026-11-26｜状态：已验证

## 用户明确的边界

原有模板、样式、图表、动画和业务逻辑都必须保留。用户要求删除的是「演示数据 · 独立数据库」工具栏、刷新/完整视图按钮和 `/legacy/*` 独立网页入口。曾把这一要求错误扩大为用 React/Recharts 重写全部运营页面，用户明确反对。以后不得据此重写或删除原 UI。

原页面现在由构建打包 `src/web/board.html`、`pages.html`、`mt.js`、`mt.css`，在 `OriginalOperationsPage` 中复用。只做导航、接口路径及重复顶栏适配。`src/web/tokens.css` 是原样提取的原设计变量。

## 本机开发与调试

- 仓库：`G:\project\02_reference\mdldm-maitian`；执行命令始终显式指定工作目录，桌面上下文 cwd 可能切换。
- `pnpm dev`：前端 5173，API 8790，默认独立演示数据；正式数据/密钥不会用于演示请求。`MAITIAN_DEMO=0` 显式连接正式环境。
- 发布数据桥：`/api/operations/*` → 仅 API 的本机 worker；不是守护进程。禁止为验证 UI 启动实际平台登录/采集/发布。
- Node fetch 会把自定义 Host 替换为内部端口，导致原表单来源校验失败、小组件脚本指向内部端口。桥接使用 `node:http` 保留 Host，Vite 代理 `changeOrigin:false`。
- 画像选择必须在当前数据库的有效列表中校验，演示/正式选择分开保存。不要把旧 localStorage ID 直接用于所有页面请求。Context 独立定义以避免热更新时出现 Provider 与 hook 引用不同 Context。

## 验证

`pnpm typecheck`、`pnpm build`、`pnpm test`。浏览器需实际核对原页面样式及筛选、详情导航、配置表单和小组件，而非只看编译成功。

`pnpm test:legacy` 在 Windows 基线 b4ff727：149 项中 138 通过、11 失败；与本轮一致。既有失败包括 POSIX 路径断言、小红书临时模块和 Windows 文件清理 EPERM，不要报告成全绿。
