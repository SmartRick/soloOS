# 情报页面迭代边界与验证

2026-11-26 用户明确授权重做「新增情报页」的专业 UI 和易用性，要求更密集的情报卡片、弹窗表单、更丰富的对标资料、统一灵感/选题心智、Agent 图标操作。该授权仅覆盖新 React 情报页面；原运营视图继续直接复用原模板与样式。此前禁止擅自重写原样式的纠正继续有效。

- 新样式位于 apps/web/src/styles/workspace.css；AppShell 的 app-intelligence 类限定布局。原 src/web/、OriginalOperationsPage、operations-document 本轮没有修改。
- 内容库统一保存来源与用户草稿。重复收藏不能重置草稿、阶段或归档状态。推荐重新计算必须保留已有 ID 与收藏/忽略反馈，并清理未处理的过期候选。
- 对标与内容详情 API、新内容库读写 API 按 persona 校验归属。原全局数据存档应明确标为共享，不可假装随画像隔离。
- 侧栏在中等窗口可收起，手机是抽屉；Agent 历史列表默认在手机收起。检查页面根滚动宽高，不能只看截图。
- 新增 lazy 依赖后 Vite 热更新可能触发长时间优化。Agent 的 assistant-ui/react、react-markdown、remark-gfm 已显式加入 optimizeDeps.include；按官方文档配置，不要用去掉 Markdown 功能来掩盖加载问题。
- Agent 停止要调用底层 agent.abort()；仅断开浏览器读取不足以取消模型任务。SDK 中工具的外部网络请求还没有全部串联该信号，不应承诺所有第三方请求立即取消。
- 当前新增工作区测试 24 项通过；旧原生测试 Windows 基线仍见 preserve-original-frontend.md。本轮浏览器检查 1440 / 774 / 390px，临时 viewport 测试结束必须 reset。
- 尚待实现的转录、结构分析、改写编辑器、Agent 回写草稿、真实发布工程创建、定时任务，不应在 UI 或交付说明中宣称已经完成。

2026-11-26 用户再次明确：新页面的布局可以延续，但视觉语言必须服从原页面，不能以描边小圆角卡片替代原圆角阴影卡片；「查看画像」等详情统一中心弹窗，禁止继续使用右侧滑出详情。已引入官方 shadcn/ui 源码并映射原 tokens，Tailwind 不启用 Preflight。--accent 是品牌蓝、--sidebar 是宽度，不能用 shadcn 默认主题覆盖这两个变量。后续功能顺序见 docs/next-development-plan.md。

开发依赖变化后若浏览器卡白屏且模块请求返回 `504 (Outdated Optimize Dep)`，先确认 Vite 缓存问题。仅重启已验证属于本项目的 Vite 进程，再运行 `pnpm --filter @maitian/web dev --force`；不要改业务组件掩盖问题。构建后的页面可经现有 API 服务 `http://127.0.0.1:8790/` 进行验收，原运营进程与 API 不需要随前端重启。
