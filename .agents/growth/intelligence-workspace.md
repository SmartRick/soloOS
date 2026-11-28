# 情报页面迭代边界与验证

2026-11-26 用户明确授权重做「新增情报页」的专业 UI 和易用性，要求更密集的情报卡片、弹窗表单、更丰富的对标资料、统一灵感/选题心智、Agent 图标操作。该授权仅覆盖新 React 情报页面；原运营视图继续直接复用原模板与样式。此前禁止擅自重写原样式的纠正继续有效。

- 新样式位于 apps/web/src/styles/workspace.css；AppShell 的 app-intelligence 类限定布局。旧 `src/web/`、`OriginalOperationsPage`、operations-document 已随迁移删除，运营页 1:1 基线改在 `apps/web/src/styles/legacy/`。
- 内容库统一保存来源与用户草稿。重复收藏不能重置草稿、阶段或归档状态。推荐重新计算必须保留已有 ID 与收藏/忽略反馈，并清理未处理的过期候选。
- 对标与内容详情 API、新内容库读写 API 按 persona 校验归属。原全局数据存档应明确标为共享，不可假装随画像隔离。
- 侧栏在中等窗口可收起，手机是抽屉；Agent 历史列表默认在手机收起。检查页面根滚动宽高，不能只看截图。
- 新增 lazy 依赖后 Vite 热更新可能触发长时间优化。Agent 的 assistant-ui/react、react-markdown、remark-gfm 已显式加入 optimizeDeps.include；按官方文档配置，不要用去掉 Markdown 功能来掩盖加载问题。
- Agent 停止要调用底层 agent.abort()；仅断开浏览器读取不足以取消模型任务。SDK 中工具的外部网络请求还没有全部串联该信号，不应承诺所有第三方请求立即取消。
- 当前新增工作区测试 24 项通过；旧原生测试 Windows 基线仍见 preserve-original-frontend.md。本轮浏览器检查 1440 / 774 / 390px，临时 viewport 测试结束必须 reset。
- 尚待实现的转录、结构分析、改写编辑器、Agent 回写草稿、真实发布工程创建、定时任务，不应在 UI 或交付说明中宣称已经完成。

2026-11-26 用户再次明确：新页面的布局可以延续，但视觉语言必须服从原页面，不能以描边小圆角卡片替代原圆角阴影卡片；「查看画像」等详情统一中心弹窗，禁止继续使用右侧滑出详情。已引入官方 shadcn/ui 源码并映射原 tokens，Tailwind 不启用 Preflight。--accent 是品牌蓝、--sidebar 是宽度，不能用 shadcn 默认主题覆盖这两个变量。后续功能顺序见 docs/next-development-plan.md。

开发依赖变化后若浏览器卡白屏且模块请求返回 `504 (Outdated Optimize Dep)`，先确认 Vite 缓存问题。仅重启已验证属于本项目的 Vite 进程，再运行 `pnpm --filter @maitian/web dev --force`；不要改业务组件掩盖问题。构建后的页面可经现有 API 服务 `http://127.0.0.1:8790/` 进行验收，原运营进程与 API 不需要随前端重启。

- 2026-11-26 内容库进入“稿件”阶段：v3 迁移加 body/revision/folder/versions/cover，v4 修复历史条目的封面和旧状态；阶段只保留 saved/scripting/used/archived。改内容必须带 expectedRevision；自动保存 900ms，版本最多保留 50 个。所有内容作品卡片封面统一 3:4。
- 每日情报不再提供收藏动作；内容只能通过详情“加入内容库”或 Agent 的 content_import/library_save 进入内容库。不要重新引入“已收藏”筛选。
- Agent 工具与 MCP 共用 packages/agent/src/tools.ts：25 个工具，含 content_import、library_get/update、folder CRUD、agent_ask。MCP HTTP 在 /mcp，stdio 为 pnpm mcp；默认只允许本机，MAITIAN_MCP_TOKEN 控制远程。
- DeepSeek 默认模型改为 deepseek-flash（支持 image）；Agent 的图片从 assistant-ui message.attachments[].content 读取，不在 message.content 里。附件通过 useAui().composer.addAttachment(file) 添加。
- 约束型任务只靠提示词不可靠：library_update 已支持 maxChars 硬校验，Agent 超限会收到工具错误并重写；要求保留的 notes/folder/status 不要传给更新工具。验收和实跑记录在 docs/agent-evaluation.md。
- 会话图片附件写入 ConversationMessage.images，加载时映射为 assistant-ui attachments；发送时只把最后一条用户消息的图片发给模型。StrictMode 下会话 revision 必须用 ref 跨 effect 复用，否则 cleanup 保存会导致 409。
- 真实链接导入已用抖音作品验证：douyin.videos.get 拿作品，douyin.users.get 补作者，douyin.videos.media.get 补封面；会员/大号粉丝数会与作品 author 里的字段不同，必须以 users.get 为准。

- 2026-11-26 后台任务基础版：packages/db/src/jobs.ts + apps/server/src/jobs.ts，v5 迁移给 jobs 加 persona_id/result_json/cancel_requested/finished_at。JobRunner 在 API 的 index.ts 和 mcp-stdio 启动，测试不能自动 start 否则会跑外部采集。已注册 persona.discover / persona.benchmarks.refresh / benchmark.sync / content.import。
- 会话图片持久化：ConversationMessage.images 存 data URL；加载时转成 assistant-ui attachments，发送时只取最后一条用户消息的图片，避免历史图片重复上传。StrictMode 下会话 revision 必须用 ref，不要用 effect 内局部变量，否则 cleanup 保存会 409。
- 情报总览已改成仪表盘：KPI、平台资产分布、创作漏斗、对标 Top、推荐质量、花费、最近更新、数据新鲜度；不要重新放每日情报内容卡片。内容库卡片支持 HTML5 拖到文件夹，文件夹右侧计数必须与“全部/未分组”对齐，操作按钮绝对定位悬浮，不占宽度。

- 2026-11-26 资产与调度：v6 迁移加 author_snapshots/chat_attachments/post_authors.avatar_url；v7 加 persona_schedules/review_snapshots。会话附件写 data/attachments/<persona>/<conversation>/，会话消息只存 /api/personas/.../attachments/<id>/file 的 URL；媒体存档下载封面/作者头像，注意 Windows 文件名不能带冒号（头像 postId 用 avatar_<id> 而不是 avatar:<id>）。
- 任务页不只是 jobs：定时情报/复盘由 Scheduler 在 API 进程每 30 秒检查 persona_schedules，enqueue 后立即 mark day 防重复；JobRunner 处理 persona.intel_scheduled/persona.review_scheduled。tasks.test 可直接 start scheduler + jobRunner 验证。
- 指标口径统一在 packages/shared/src/metrics.ts：互动 = 赞 + 2评 + 2藏 + 3转；有播放用播放作分母，否则用作者粉丝，并显示口径；缺播放不要算成 0。对标趋势用 author_snapshots + post_snapshots，demo 会补 14 天历史。

- 2026-11-26 转写基础版：AnalysisService 调 xhs/douyin transcript.get（view full），done 时写 content_analysis（全文+segments+SRT+确定性特征），长视频 pending 时 JobRunner 建 content.transcript_poll 并 runAfter。UI 在 ContentDetail 显示开头类型/字数/句段/时长/全文/SRT 下载；图文内容不显示转写按钮。演示库会为所有 demo posts 生成 content_analysis。

- 2026-11-28 Agent 建议式修改：v8 library_proposals 存 base_revision + patch_json；Agent 默认走 library_propose，只有用户明确要求直接写入才用 library_update。应用建议用 library.update(expectedRevision=当前 revision) 生成 agent-proposal 版本，并 discardOthers；陈旧建议默认 409，UI 确认后可 force 应用到当前版本，diff 始终以当前稿件为基准。ProposalDiff 用行级 LCS，超过 25 万格降级为前后缀 diff；内容库卡片用 pending 建议数显示小红点。
- 2026-11-28 发布与运营仍是旧链路：新版情报库是 `data/maitian.db`，旧版发布中控是 `config.json` + `data/hub.db`，两套数据不要混。真实模式没有 config 时 `/api/operations/status` 返回 `code=not_configured`，页面应显示接入引导，不要把 503 直接塞进 `.operations-connect.error-box`（它会在 flex 内容区被拉成全屏红框）。演示模式由 `demo/config.json` + `demo/hub.db` 提供运营数据。
