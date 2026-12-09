# 前端演进边界：统一 React 架构与 Apple 浅色卡片基线

适用：修改工作台与运营页面（`Operations*.tsx`）、导航、调度与样式体系。
更新：2026-12-06｜状态：已验证

## 用户明确的边界

- **2026-12-06 决策更新**：用户明确授权将全部 `Operations*.tsx` 页面迁出 `LegacyShadow`（移除 `LegacyShadow.tsx`、`LegacyColumnChart.tsx` 与 `apps/web/src/styles/legacy/`），统一使用 React + 工作台组件样式（`apps/web/src/styles/operations.css`），同时**延续原 Apple 浅色卡片视觉语言**（`#f5f5f7` 背景、白色圆角卡片、柔和阴影、`--accent: #0071e3`）。
- 同步彻底移除「转化与销售」模块（前后端含小鹅通 `xiaoe` 与知识站 `zsz` 同步、API、守护进程循环、`publish_site_*` 表由 migration v12 删除），并将发布档案升级为「发布中心」、把发布守护进程调度统一收拢到「任务与调度」页。
- （历史背景：2026-11-26 曾要求禁止未经授权扩大删除范围而重写原 UI；后续若再做大规模视觉改版仍须先征得用户确认。）

## 本机开发与调试

- 仓库：`G:\project\02_reference\mdldm-maitian`；执行命令始终显式指定工作目录，桌面上下文 cwd 可能切换。
- `pnpm dev`：前端 5173，API 8790，默认独立演示数据；正式数据/密钥不会用于演示请求。`MAITIAN_DEMO=0` 显式连接正式环境。
- 发布数据：`/api/publish/*`（API 进程内执行，不再有 operations worker / iframe 桥）。禁止为验证 UI 启动实际平台登录/采集/发布。
- Node fetch 会把自定义 Host 替换为内部端口，导致原表单来源校验失败、小组件脚本指向内部端口。桥接使用 `node:http` 保留 Host，Vite 代理 `changeOrigin:false`。
- 画像选择必须在当前数据库的有效列表中校验，演示/正式选择分开保存。不要把旧 localStorage ID 直接用于所有页面请求。Context 独立定义以避免热更新时出现 Provider 与 hook 引用不同 Context。

## 验证

`pnpm typecheck`、`pnpm build`、`pnpm test`。浏览器需实际核对原页面样式及筛选、详情导航、配置表单和小组件，而非只看编译成功。旧 `pnpm test:legacy` 已随 `tests/` 删除；新测试在各包 vitest 里。
