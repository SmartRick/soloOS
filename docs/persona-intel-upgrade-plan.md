# 麦田升级方案：画像 × 对标监控 × 爆款情报 × Agent

> 版本：v0.1（规划稿）  
> 日期：2026-11-25  
> 目标仓库：`CzzzzzzJ/mdldm-maitian`  
> 定位：在现有「发布 + 自有账号数据」工作台上，增量长出「创作情报台」能力，不推倒重来、不替代现有发布链路。

---

## 0. 一页结论

**麦田现在是什么：** 一个「成片之后」的工作台——多平台发布、排期、取链接、采自己账号的数据、复盘、转化。它明确只读自己账号的创作者后台，不碰别人的账号，也没有选题/发现/爆款分析模块。

**你要加的是什么：** 在它前面补一段「创作前」的能力——多画像、对标账号监控、按赛道挖掘爆款、给出推荐理由、拆解爆款、沉淀灵感和选题、改写成本账号的脚本/文案，最后由 Agent 把这些能力串起来。

**判断：值得改，但不建议重写。**

- 现有底座可复用：`node:sqlite`、常驻 daemon、Chrome/CDP 驱动、飞书通知、发布工程/校验、单期复盘。
- 缺的是数据层和业务层：画像、对标账号、内容库、推荐评分、解析、记忆、Agent 工具层。
- DataXAPI 的能力刚好覆盖最难的部分：小红书/抖音的账号资料、账号作品、关键词搜索、热榜、播放量、文案提取、无水印素材、相似博主、达人商业数据。
- 最大的隐性改造不是 AI，而是**多账号隔离**：麦田目前一个平台基本只有一份登录态，只有 B 站支持主/副号；「一个画像挂一个小红书号 + 一个抖音号」要先把账号维度从 `platform` 升级成 `account_key`。

**建议的 MVP（4–6 周，单人可以跑起来）：**

1. 画像 CRUD + 全局画像切换，现有大屏/日历/复盘按画像过滤；
2. 对标账号添加（主页链接/ID）+ 每日采集 + 账号基线；
3. 小红书 + 抖音关键词/热榜采集 + 每日 10 条推荐 + 推荐理由；
4. 灵感库/选题库 + 一键爆款拆解（文案提取 + 结构化分析）；
5. 飞书日报 + iPhone 小组件显示今日 Top 3；
6. Agent 先做只读工具 + 对话解释，写操作和发布必须人工确认。

**先做小红书 + 抖音。** B 站/快手/视频号放到 P3，避免第一版摊子铺太大。

---

## 1. 背景与目标

### 1.1 现状

麦田的主链路是：

```
成片 → AI 写各平台文案 → 发布素材.md → publish.json → hub plan
→ 专用 Chrome + 发布助手插件分批填表 → 国内平台人工点发布
→ 到点取链接 → 每日采自己账号数据 → 大屏 / 复盘 / 飞书
```

它的强项是「发得出去、看得清楚、算得出钱」，弱项是「做什么、为什么做、跟谁学」。

### 1.2 你的真实工作流

你同时运营多个垂直方向，例如：

- 画像 A：**小说写作技巧**（网文开篇、黄金三章、人物弧光、签约、爽点、扑街复盘）
- 画像 B：**知识管理**（第二大脑、PARA、卡片笔记、Obsidian/Notion、知识图谱）

每个画像有：

- 自己的平台账号（小红书、抖音，后续 B 站/视频号）；
- 自己的定位、受众、创作动机、文风、红线；
- 关注的对标博主；
- 想跟踪的领域关键词；
- 自己的历史作品与数据。

现在这些信息散落在人脑、收藏夹、Excel/Notion 和平台后台里，麦田无法按画像切换，也无法回答「这个号该做什么」。

### 1.3 改造目标

让麦田具备四条「符合赛道」的逻辑：

1. **推荐逻辑**：每天知道该看什么、为什么值得看；
2. **解析逻辑**：一条爆款为什么爆，哪些部分可复用；
3. **改写逻辑**：把别人的结构，变成你的文风和你的作品形式；
4. **归因逻辑**：你自己的作品为什么好/差，下一步怎么调整。

最终形成闭环：

```
画像 → 对标账号/关键词 → 每日发现 → 推荐理由 → 收藏/选题
→ 爆款拆解 → 改写包 → 现有发布链路 → 自有数据复盘 → 沉淀回画像记忆
```

### 1.4 非目标

- **不在工作台里做成片**：剪辑、拍摄、配音仍在外部；工作台只产出脚本、文案、分镜、封面文案等「创作包」。
- **不做平台互动自动化**：不自动关注、点赞、评论、私信、搬运。
- **不替代现有发布链路**：仍走 `maitian-publish` skill → `publish.json` → `hub plan/run`。
- **不碰私域/私信/非公开数据**：只采公开内容与公开账号资料。
- **不做「全自动日更」**：推荐和改写是决策辅助，发布前必须人工确认。

---

## 2. 需求整理

### 2.1 角色与场景

| 角色 | 场景 | 期望 |
|---|---|---|
| 创作者（你） | 早上打开麦田 | 先看「今天这个画像有什么值得看/值得写」 |
| 创作者 | 切换画像 | 大屏、日历、对标、推荐、复盘全部切到该画像 |
| 创作者 | 看到一条推荐 | 知道推荐原因、数据证据、是否适合自己的体量 |
| 创作者 | 点开原内容 | 跳转平台原帖，或看工作台内的解析 |
| 创作者 | 收藏 | 加入灵感库；再升级为选题 |
| 创作者 | 拆解爆款 | 提取文案/字幕，分析钩子、结构、画面、情绪、CTA |
| 创作者 | 改写 | 按自己的文风/形式生成脚本、文案、分镜 |
| 创作者 | 复盘 | 对比自己的历史与同量级对标，得到归因和建议 |
| Agent | 对话/自动任务 | 能调用上述能力，带证据回答，不编数据 |

### 2.2 画像系统（Persona）

**一个创作者可以有多个画像；一个画像可以挂多个平台账号。**

画像字段建议：

| 字段 | 说明 | 示例 |
|---|---|---|
| `name` | 画像名称 | 小说写作技巧 |
| `vertical` | 赛道 | 网文写作 / 知识管理 |
| `positioning` | 一句话定位 | 帮新人作者写出能签约的开篇 |
| `audience` | 目标受众 | 18–30 岁，首次写网文，卡在开篇 |
| `goal` | 做这个号的目的 | 涨粉→卖写作课/咨询 |
| `motivation` | 创作动机 | 自己扑街过，想系统复盘 |
| `tone` | 文风 | 直接、案例多、少术语、带一点毒舌 |
| `taboos` | 红线 | 不教洗稿、不承诺必爆、不卖焦虑 |
| `formats` | 形式 | 口播、图文卡片、屏幕录制、对比图 |
| `target_followers` | 目标体量 | 0.5w–3w |
| `cadence` | 更新频率 | 每周 3 条 |
| `platforms` | 平台 | 小红书、抖音 |
| `keywords_include` | 要跟踪的词 | 黄金三章、开篇钩子、签约、爽点 |
| `keywords_exclude` | 排除词 | 招聘、代写、广告 |
| `benchmark_accounts` | 对标博主 | 主页链接/ID |
| `own_accounts` | 归属账号 | 小红书号、抖音号 |

**交互要求：**

- 顶部全局画像切换器（头像 + 名称 + 平台 badge）；
- 切换后，大屏、日历、单期、账号作品、复盘、推荐、灵感/选题全部按画像过滤；
- 新建发布工程时选择画像；已有历史数据迁移到「默认画像」；
- 画像可以归档，不物理删除（历史数据要保留）。

**给 AI 的画像上下文：**

画像不只是 UI 配置，而是 Agent 的 system context 一部分。建议生成一份可读的 `persona brief`：

```md
# 画像：小说写作技巧
- 定位：帮新人作者写出能签约的开篇
- 受众：首次写网文、卡在开篇的 18–30 岁作者
- 目标：涨粉 → 写作课
- 文风：直接、案例多、少术语、允许毒舌
- 红线：不教洗稿、不承诺必爆
- 对标：@xxx（1.2w 粉）、@yyy（3.4w 粉）
- 关键词：黄金三章 / 开篇钩子 / 签约 / 爽点 / 人物弧光
```

### 2.3 对标账号与数据监控

**必须支持：**

- 通过主页链接、分享文本、平台 ID 添加对标账号；
- 自动解析平台、账号 ID、昵称、粉丝数、作品数；
- 给对标账号打标签（同量级/头部/新锐/同赛道/跨赛道参考）；
- 每日/每几日采集：资料、最近作品、作品指标、粉丝变化；
- 计算账号基线：近 20 条作品中位互动、粉丝量级、更新频率、内容形式；
- 识别「低粉爆款」：粉丝量级不高但单条互动远超自身基线；
- 按画像展示：对标动态、涨粉榜、爆款榜、掉队/停更提醒。

**不做：**

- 不登录对方账号；
- 不抓私信/非公开数据；
- 不自动互动。

### 2.4 每日推荐

**输入：**

- 画像（定位、关键词、目标体量、形式偏好、红线）；
- 对标账号的新作品；
- 关键词搜索结果；
- 平台热榜/趋势/相似博主；
- 自己历史作品的表现（用于判断「适合你」而不是「全网最火」）。

**输出：**

- 每天 10–20 条候选，按匹配度排序；
- 每条带 2–4 个推荐理由 + 数据证据；
- 支持「不感兴趣/换一批/收藏/加入选题/拆解」；
- 飞书日报推送 Top 3–5；iPhone 小组件显示 Top 3。

**推荐理由必须专业，不能只说「很火」。** 典型理由：

- 互动率高：互动率 8.4%，同量级均值 3.2 倍；
- 低粉爆款：1.2 万粉做出 18.6 万赞，爆款倍数 6.3；
- 体量接近：作者 1.2 万粉，落在你的目标区间 0.5–3 万；
- 题材命中：命中画像关键词「开篇钩子」「黄金三章」；
- 增长快：发布 6 小时赞数已达作者近 20 篇中位数的 2.1 倍；
- 趋势词：关键词「短篇小说投稿」搜索指数一周上涨 42%；
- 形式可复刻：口播 + 三张对比图，与你现有形式一致；
- 评论需求：评论区大量「求模板/求书单」，适合做下一期。

### 2.5 爆款解析

对一条内容做结构化拆解：

- **文案/字幕**：视频转文字，保留时间轴和 SRT；
- **钩子**：前 3 秒/第一句是什么类型（好奇、利益、反差、身份、恐惧、数字、提问）；
- **结构**：钩子 → 背景 → 冲突 → 证据 → 反转/收益 → CTA；
- **情绪**：好奇、焦虑、向往、共鸣、爽感、优越感；
- **画面**：口播/剧情/录屏/图文、镜头节奏、字幕样式、封面信息密度；
- **可信度**：数据、案例、亲身经历、权威引用；
- **可复刻性**：需要什么资源、你的账号能不能做；
- **改编建议**：换到你的画像，应该保留什么、替换什么；
- **风险**：是否接近洗稿、是否需要标注来源。

### 2.6 灵感库与选题库

**状态机：**

```
推荐 → 已看 → 灵感库 → 选题库 → 创作中 → 已发布 → 已复盘
```

- 灵感库：先存下来，不承诺做；
- 选题库：已经决定做，补充角度、标题、目标平台、排期；
- 创作中：关联改写包/脚本/文案；
- 已发布：关联 `episode_id`，进入复盘；
- 已复盘：把结论写回画像记忆。

**每条记录保留：**

- 来源平台/作者/原链接；
- 推荐理由与证据快照；
- 你的备注、标签、优先级；
- 关联的解析、改写包、发布工程。

### 2.7 改写与生成

**定位：** 借鉴结构，不复制内容；产出「可拍的创作包」。

输入：

- 1–3 条参考内容（含解析、字幕、指标）；
- 画像 brief；
- 你过去 5–10 条作品的文案/脚本（学习你的文风）；
- 目标平台、时长、形式、必须包含/不能出现的点。

输出：

- 3 个标题 + 3 个开头钩子；
- 口播/图文脚本（带时间轴/beat）；
- 分镜/画面建议；
- 封面文案；
- 各平台版本（小红书/抖音）；
- 原创性自检报告（与参考内容的 n-gram 重合度、逐句相似风险）。

**边界：** 生成物只是草稿；后续仍走 `maitian-publish` 的发布素材格式与人工确认。

### 2.8 复盘归因

**自己的数据：**

- 每期在各平台的播放/互动/涨粉；
- 发布后 1/3/7 天曲线；
- 同期对比（第 N 天对第 N 天）；
- 内容特征（钩子、题材、时长、形式、发布时间）。

**对标数据：**

- 同量级账号的中位数/分位数；
- 同赛道爆款的互动率、留存代理指标；
- 关键词/题材的热度变化。

**输出：**

- 3–5 条归因假设（带证据，不装作因果定论）；
- 哪条做对了、哪条拖后腿；
- 下一期可执行的 3 条建议；
- 写回画像记忆，供下次推荐/改写使用。

### 2.9 Agent

**目标：** 把工作台能力做成工具，让 Agent 能：

- 回答「今天为什么推这条」；
- 执行「找 5 条低粉爆款 → 拆解 → 存选题 → 生成脚本」；
- 查询历史数据并归因；
- 在人工确认后调用发布链路。

**原则：**

- 推荐/打分/采集是确定性流水线，Agent 不负责「算分」；
- Agent 负责探索、解释、串联、生成；
- 所有数字必须来自工具结果，不能编；
- 发布类工具必须二次确认；
- Agent 运行时可替换（pi-agent 是候选，不是硬依赖）。

### 2.10 iPhone 与通知

- 复用现有 `/api/widget` + Scriptable 小组件；
- 新增「今日 Top 3 推荐」：封面、标题、平台、推荐理由一句话、点击打开详情；
- 飞书日报：Top 5 + 每条一句理由 + 链接；
- 可选：iOS 快捷指令调用 `/api/intel/digest?persona=...`，生成通知/播报。

### 2.11 非功能需求

| 项 | 要求 |
|---|---|
| 成本 | 默认 ≤ $2/画像/天，可配置硬上限 |
| 延迟 | 每日任务 10 分钟内完成；单条解析 < 60 秒（不含长视频转写） |
| 可靠性 | DataXAPI 失败保留上次数据；任务可重试、可断点续跑 |
| 可解释 | 每条推荐至少 2 条证据；每个数字可追溯到 API 响应 |
| 隐私 | 只存公开数据；不存平台密码；不碰私信 |
| 可维护 | 新平台通过 adapter 接入；能力清单集中配置 |
| 可关闭 | 不配 DataXAPI/LLM 时，原有发布/数据功能不受影响 |

---

## 3. 现状与差距

### 3.1 现有架构

```
src/hub.mjs        CLI + 常驻 daemon + 发布/同步/采集调度
src/web.mjs        HTTP 服务 + 服务端渲染页面 + JSON API
src/db.mjs         node:sqlite，建表与迁移
src/driver.mjs     CDP 驱动专用 Chrome
src/account-*.mjs  自有账号作品采集（B站/抖音/小红书）
src/metrics.mjs    单期流量采集
src/followers.mjs  各平台粉丝采集
src/review.mjs     1/3/7 天复盘、周报
src/feishu.mjs     飞书卡片
skills/maitian-publish  发布素材 → publish.json
src/web/*.html/js  大屏/页面/样式
```

### 3.2 现有数据表

`episodes`、`tasks`、`metrics`、`samples`、`followers`、`account_videos`、`account_traffic_*`、`site_*`、`snapshots`、`meta`、`logs`。

特点：

- 以「期（episode）」和「平台（platform）」为主键维度；
- 没有画像、没有对标账号、没有外部内容库、没有推荐、没有分析、没有记忆；
- 自有账号作品只覆盖 B站/抖音/小红书，且默认一个平台一个登录态（B 站支持主/副号）。

### 3.3 差距表

| 能力 | 现状 | 差距 |
|---|---|---|
| 多画像 | 无 | 需要新表、迁移、全局上下文、页面过滤 |
| 画像↔平台账号 | 只有平台级登录态 | 需要 `account_key` + 多 Chrome profile/端口 |
| 对标账号 | 无 | 需要添加/解析/存储/每日采集 |
| 外部内容库 | 无 | 需要 `posts` / `post_metrics` / `post_snapshots` |
| 关键词/热榜发现 | 无 | 需要 DataXAPI 搜索/趋势任务 |
| 推荐评分/理由 | 无 | 需要评分器、原因码、去重/多样性 |
| 爆款解析 | 无 | 需要转写 + 结构化分析 + LLM |
| 灵感/选题库 | 无 | 需要状态机与 UI |
| 改写生成 | 无 | 需要参考包、风格样本、原创性检查 |
| 复盘归因 | 只有自有期对比 | 需要加入对标分布与归因 |
| Agent | 无 | 需要工具层、上下文、记忆、权限 |
| iPhone | 有粉丝/最新一期小组件 | 需要加推荐卡片 |

### 3.4 可复用资产

- SQLite + `node:sqlite`（已确认支持 FTS5，可用于记忆检索）；
- daemon 的 `every(key, ms)` 调度模式；
- 飞书卡片；
- 现有 `episodes/metrics/samples` 数据；
- Chrome/CDP 与发布插件；
- `maitian-publish` 的 `publish.json` 校验；
- 现有大屏/日历/复盘页面。

---

## 4. 总体架构

### 4.1 分层

```
┌──────────────────────────────────────────────────────────────┐
│ UI / 通知层                                                   │
│ 画像切换 · 情报页 · 灵感/选题 · 解析详情 · Agent 对话 · 小组件  │
├──────────────────────────────────────────────────────────────┤
│ Agent 层（可替换运行时）                                       │
│ 工具注册 · 上下文构建 · 记忆检索 · 权限/确认 · 运行日志         │
├──────────────────────────────────────────────────────────────┤
│ 业务层                                                        │
│ 推荐评分 · 爆款解析 · 改写包 · 复盘归因 · 日报/周报             │
├──────────────────────────────────────────────────────────────┤
│ 数据层                                                        │
│ 画像 · 账号 · 对标 · 内容库 · 指标快照 · 推荐 · 灵感/选题 · 记忆 │
├──────────────────────────────────────────────────────────────┤
│ 采集层                                                        │
│ DataXAPI 客户端（REST/MCP）· 缓存 · 预算 · 重试 · 规范化         │
├──────────────────────────────────────────────────────────────┤
│ 现有麦田能力                                                   │
│ 发布 · 排期 · 自有账号采集 · 粉丝 · 单期复盘 · 飞书 · 转化       │
└──────────────────────────────────────────────────────────────┘
```

### 4.2 每日数据流

```
07:30  刷新对标账号资料（低频）
07:40  拉取对标账号最近作品
07:50  关键词搜索 + 平台热榜 + 相似博主
08:10  规范化/去重/入库
08:20  计算作者基线、爆款倍数、互动率、趋势
08:30  候选打分 + 推荐理由 + 多样性
08:40  LLM 写日报摘要（可选）
09:00  写 recommendations；飞书日报；小组件可读
10:00  原有单期流量/粉丝采集（保持不变）
```

### 4.3 模块清单

| 模块 | 文件建议 | 职责 |
|---|---|---|
| 画像 | `src/persona.mjs` | CRUD、切换、上下文 brief |
| 账号 | `src/accounts.mjs` | 平台账号、Chrome 隔离、归属 |
| DataX 客户端 | `src/datax/client.mjs` | REST/MCP、缓存、预算、重试 |
| DataX 适配 | `src/datax/normalize.mjs` | 平台字段 → 内部 `posts/accounts` |
| 对标 | `src/benchmark.mjs` | 添加、同步、基线、爆款判定 |
| 发现 | `src/discover.mjs` | 搜索、热榜、趋势、候选池 |
| 评分 | `src/recommend.mjs` | 打分、原因码、去重、多样性 |
| 解析 | `src/analyze.mjs` | 转写、特征、LLM 结构化分析 |
| 灵感/选题 | `src/library.mjs` | 状态机、去重、关联 |
| 改写 | `src/draft.mjs` | 参考包、脚本/文案、原创性检查 |
| 复盘 | `src/attribution.mjs` | 自有 vs 对标、归因、建议 |
| 记忆 | `src/memory.mjs` | FTS5、洞察、检索 |
| Agent | `src/agent/*` | 工具、循环、上下文、权限 |
| 调度 | `src/jobs.mjs` | 任务表、重试、每日计划 |
| Web/API | `src/web.mjs` + `src/web/intel.*` | 新页面与接口 |

---

## 5. 数据模型

### 5.1 关系概览

```
personas 1─N persona_keywords
personas 1─N own_accounts
personas 1─N benchmark_accounts
benchmark_accounts N─1 post_authors
posts 1─N post_metrics
posts 1─N post_snapshots
posts 1─N content_analysis
personas 1─N recommendations N─1 posts
personas 1─N library_items
personas 1─N insights
personas 1─N episodes（新增列）
```

### 5.2 新表 DDL（建议）

```sql
-- 画像
CREATE TABLE IF NOT EXISTS personas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  vertical TEXT,
  positioning TEXT,
  audience TEXT,
  goal TEXT,
  motivation TEXT,
  tone TEXT,
  taboos TEXT,
  formats TEXT,              -- JSON 数组
  target_followers_min INTEGER,
  target_followers_max INTEGER,
  cadence TEXT,
  status TEXT NOT NULL DEFAULT 'active',  -- active/archived
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS persona_keywords (
  persona_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  kind TEXT NOT NULL,        -- include/exclude/search
  weight REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  PRIMARY KEY (persona_id, keyword, kind)
);

-- 自有账号（把现有 B 站主/副号机制推广到所有平台）
CREATE TABLE IF NOT EXISTS own_accounts (
  id TEXT PRIMARY KEY,       -- account_key，如 xhs / xhs@second
  platform TEXT NOT NULL,    -- xhs/douyin/bilibili/channels/...
  display_name TEXT,
  uid TEXT,                  -- 平台账号 ID
  persona_id TEXT,           -- 归属画像；MVP 一个账号只归一个画像
  chrome_port INTEGER,
  chrome_profile TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS own_accounts_uid ON own_accounts(platform, uid);

-- 对标账号
CREATE TABLE IF NOT EXISTS benchmark_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  platform TEXT NOT NULL,    -- xiaohongshu/douyin/...
  author_id TEXT NOT NULL,   -- DataXAPI 的账号 ID
  name TEXT,
  url TEXT,
  followers INTEGER,
  tier TEXT,                 -- nano/micro/mid/macro
  tags TEXT,                 -- JSON 数组
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  last_profile_at TEXT,
  last_posts_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (persona_id, platform, author_id)
);

-- 外部/自有内容统一库（按平台内容 ID 全局唯一）
CREATE TABLE IF NOT EXISTS posts (
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,  -- own/benchmark
  author_id TEXT,
  author_name TEXT,
  title TEXT,
  text TEXT,
  url TEXT,
  type TEXT,                 -- video/image/article
  published_at TEXT,
  duration REAL,
  cover_url TEXT,
  hashtags TEXT,             -- JSON
  raw_json TEXT,             -- 原始响应，便于追溯
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (platform, post_id)
);

CREATE TABLE IF NOT EXISTS post_authors (
  platform TEXT NOT NULL,
  author_id TEXT NOT NULL,
  name TEXT,
  handle TEXT,
  bio TEXT,
  followers INTEGER,
  following INTEGER,
  posts_count INTEGER,
  tier TEXT,
  url TEXT,
  raw_json TEXT,
  last_synced_at TEXT,
  PRIMARY KEY (platform, author_id)
);

CREATE TABLE IF NOT EXISTS post_metrics (
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  collected_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  extra TEXT,
  PRIMARY KEY (platform, post_id, collected_at)
);

CREATE TABLE IF NOT EXISTS post_snapshots (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  favorites INTEGER,
  shares INTEGER,
  PRIMARY KEY (day, platform, post_id)
);

-- 推荐
CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  day TEXT NOT NULL,         -- YYYY-MM-DD
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  score REAL NOT NULL,
  reasons_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new', -- new/seen/saved/ignored
  created_at TEXT NOT NULL,
  UNIQUE (persona_id, day, platform, post_id)
);

-- 解析
CREATE TABLE IF NOT EXISTS content_analysis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  version TEXT NOT NULL,
  model TEXT,
  transcript TEXT,
  srt TEXT,
  features_json TEXT NOT NULL,  -- 确定性特征
  analysis_json TEXT NOT NULL,  -- LLM 结构化分析
  confidence REAL,
  created_at TEXT NOT NULL,
  UNIQUE (platform, post_id, version)
);

-- 灵感/选题
CREATE TABLE IF NOT EXISTS library_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  kind TEXT NOT NULL,        -- inspiration/topic
  status TEXT NOT NULL,      -- inbox/saved/selected/scripting/used/archived
  title TEXT,
  angle TEXT,
  notes TEXT,
  tags TEXT,
  platform TEXT,
  post_id TEXT,
  episode_id TEXT,           -- 关联发布工程
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 长期记忆
CREATE TABLE IF NOT EXISTS insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  persona_id TEXT NOT NULL,
  kind TEXT NOT NULL,        -- hook/structure/topic/timing/format/audience
  statement TEXT NOT NULL,
  evidence_json TEXT,
  confidence REAL,
  source TEXT,               -- analysis/review/agent
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS insights_fts USING fts5(
  statement, content='insights', content_rowid='id'
);

-- Agent 运行
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  persona_id TEXT,
  goal TEXT,
  messages_json TEXT,
  tool_calls_json TEXT,
  result TEXT,
  status TEXT,               -- running/done/failed/cancelled
  created_at TEXT,
  finished_at TEXT
);

-- DataX 缓存/花费
CREATE TABLE IF NOT EXISTS datax_cache (
  capability TEXT NOT NULL,
  params_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (capability, params_hash)
);
CREATE TABLE IF NOT EXISTS datax_spend (
  day TEXT NOT NULL,
  capability TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  usd REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, capability)
);
```

### 5.3 现有表迁移

```sql
ALTER TABLE episodes ADD COLUMN persona_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE account_videos ADD COLUMN persona_id TEXT DEFAULT 'default';
ALTER TABLE account_videos ADD COLUMN account_key TEXT;
```

迁移步骤：

1. 新建 `personas`，插入「默认画像」；
2. 把所有已有 `episodes` 归到默认画像；
3. 把现有平台账号映射成 `own_accounts`（B 站主/副号逐个生成 `account_key`）；
4. 新数据写入时带 `persona_id` / `account_key`；
5. 页面默认显示当前画像，切换时带 `persona_id` 查询。

### 5.4 存储与保留

| 数据 | 保留 |
|---|---|
| 原始 API 响应 `raw_json` | 30 天（可配置） |
| 规范化 posts | 365 天 |
| 指标快照 | 180 天 |
| 转写/解析 | 1 年（灵感库引用永久） |
| Agent 运行记录 | 90 天 |
| DataX 花费 | 365 天 |

---

## 6. 画像与多账号

### 6.1 画像上下文

画像不仅仅是筛选器，必须进入 Agent/推荐/解析的上下文。建议每次构建一个 `PersonaContext`：

```json
{
  "persona": {"id":"novel","name":"小说写作技巧","positioning":"...","goal":"..."},
  "audience": "...",
  "tone": "...",
  "taboos": ["洗稿","必爆承诺"],
  "targetFollowers": [5000, 30000],
  "formats": ["口播","图文卡片","对比图"],
  "keywords": ["黄金三章","开篇钩子","签约","爽点"],
  "benchmarks": [{"platform":"xiaohongshu","authorId":"...","tier":"micro"}],
  "ownAccounts": [{"platform":"xiaohongshu","accountKey":"xhs"},{"platform":"douyin","accountKey":"douyin"}],
  "recentInsights": ["前 3 秒给冲突，完播率更高", "..."]
}
```

### 6.2 账号归属规则

- **MVP：一个平台账号只属于一个画像。** 避免同一份数据被两个画像重复计算。
- 一个画像可以有多个平台账号；一个平台也可以有多个账号（通过 `account_key` 区分）。
- 发布时必须选画像 + 账号；`episode.persona_id` 决定复盘归属。
- 对标账号不属于「自有账号」，不参与发布，只参与发现。

### 6.3 多账号隔离（关键改造）

麦田当前只有 B 站支持主/副号，其他平台是全局一份 Chrome profile。要支持「小说号 + 知识管理号」各有一个小红书/抖音登录态，需要把 B 站的做法推广：

- `own_accounts` 增加 `chrome_port` / `chrome_profile`；
- 账号级 CDP 连接，而不是全局 `chromePort`；
- 发布时按账号启动/复用对应 Chrome；
- 采集自有数据时按 `account_key` 选择 profile；
- UI 的「平台登录」按账号展示，而不是按平台。

**建议优先级：** P0 先做「逻辑归属 + 单账号/平台」，让画像切换和数据归属跑通；P1 再做「同平台多账号隔离」，避免一上来改发布链路太大。

---

## 7. DataXAPI 接入

### 7.1 接入方式

DataXAPI 有两种可用形态，客户端要抽象：

```js
// src/datax/client.mjs
export class DataXClient {
  constructor({ mode, baseUrl, apiKey, mcpCommand, mcpArgs, dailyBudgetUsd }) {}
  async find(query, platform) {}
  async describe(ids) {}
  async call(capability, params, { cacheTtl, maxPrice, priority } = {}) {}
}
```

- `mode: "rest"`：`DATAXAPI_BASE_URL` + `DATAXAPI_API_KEY`，走 HTTPS；
- `mode: "mcp"`：启动本地 MCP server（stdio JSON-RPC），把 `tools/call` 包成 `call()`；
- 本地安装的 DataXAPI 如果是 MCP，优先用 `mcp`；如果是 REST/key，用 `rest`。业务层不关心。

### 7.2 能力映射（小红书 / 抖音）

> 价格按 2026-11-25 的 `describe` 结果，单位美元；实际以 DataXAPI 为准。

| 需求 | 小红书 | 抖音 |
|---|---|---|
| 账号资料 | `xiaohongshu.users.get` $0.02 | `douyin.users.get` $0.002 |
| 账号作品列表 | `xiaohongshu.users.notes.list` $0.02 | `douyin.users.videos.list` $0.002 |
| 内容详情 | `xiaohongshu.notes.get` $0.02 | `douyin.videos.get` $0.002 |
| 关键词搜索 | `xiaohongshu.notes.search` $0.02 | `douyin.videos.search` $0.02 |
| 平台热门/趋势 | `xiaohongshu.pgy.notes.trending` $0.04；`xiaohongshu.trends.list` | `douyin.videos.trending`；`douyin.index.videos.search` $0.002 |
| 播放量 | 平台不提供，使用互动代理 | `douyin.videos.metrics` $0.002 |
| 文案/字幕 | `xiaohongshu.videos.transcript.get` $0.02 + $0.0038/分钟 | `douyin.videos.transcript.get` $0.002 + $0.0038/分钟 |
| 无水印素材 | `xiaohongshu.notes.media.get` / `xiaohongshu.videos.media.get` $0.02 | `douyin.videos.media.get` $0.002 |
| 相似博主 | `xiaohongshu.pgy.creators.related` $0.04 | `douyin.users.search` / 巨量达人 |
| 关键词联想/指数 | `xiaohongshu.keywords.related` $0.02 | `douyin.index.keywords.related` $0.002；`douyin.index.creators.metrics` $0.002 |
| 评论 | `xiaohongshu.notes.comments.list` / `comments.replies.list` | `douyin.videos.comments.list` / `comments.replies.list` |

可选扩展：

- B 站：`bilibili.users.videos.list`、`bilibili.videos.search`、`bilibili.videos.trending`、`bilibili.videos.transcript.get`；
- 快手：`kuaishou.users.videos.list`、`kuaishou.videos.search`；
- 视频号：`wechat_channels.users.videos.list`、`wechat_channels.videos.search`。

### 7.3 客户端策略

**缓存（必须）：**

| 能力 | TTL |
|---|---|
| 账号资料 | 3–7 天 |
| 账号作品列表 | 6–12 小时 |
| 内容详情 | 7 天 |
| 关键词搜索 | 6–12 小时 |
| 热榜 | 1–3 小时 |
| 播放量 | 6 小时 |
| 转写 | 永久（按 post_id） |
| 无水印地址 | 不缓存，按需取（URL 会过期） |

**预算：**

- `datax_spend` 按天/能力累计；
- 默认 `dailyBudgetUsd = 2.0 / 画像`；
- 低优先级任务（批量补历史、非候选详情）在预算 80% 时停止；
- 每次 `call` 传 `max_price`，防止异常大单。

**重试：**

- 429/5xx 指数退避（1s/2s/4s，最多 3 次）；
- 4xx 不重试，记录错误；
- 长视频转写返回 job 时，按 `retry_after_seconds` 再取，不重复计费。

**请求参数：**

- 列表用 `view=compact`，详情用 `standard`，只对 Top 候选取 `full`；
- 用 `fields` 只取需要的字段，降低体积和 token；
- 传 `idempotency_key` 防止重试重复扣费。

### 7.4 采集任务

| 任务 | 频率 | 说明 |
|---|---|---|
| 对标账号资料 | 每 3 天 | 粉丝数/作品数/简介，算 tier |
| 对标账号作品 | 每天 | 最近 1–2 页，增量入库 |
| 关键词搜索 | 每天 | 每个关键词 1 页，`popular`/`latest` 组合 |
| 平台热榜 | 每天 | 小红书 PGY 热门、抖音热榜/巨量 |
| 相似博主 | 每周 | 从已有对标账号扩展候选 |
| 关键词联想 | 每周 | 扩展画像关键词，写入候选词 |
| 内容详情 | 按需/候选 | 只补齐 Top N，避免全量 |
| 播放量 | 每天/候选 | 抖音只对候选调用 |
| 转写 | 按需 | 用户点「拆解」或 Top 3 自动 |
| 无水印素材 | 按需 | 仅用于分析/参考，不重新发布 |

### 7.5 成本估算

以单个画像、10 个对标账号、5 个关键词、每天 20 条候选为例：

| 项 | 估算 |
|---|---|
| 对标资料（10 个，3 天一次） | ~$0.07–0.2/天 |
| 对标作品（10 个 × 1 页） | ~$0.02–0.2/天 |
| 关键词搜索（5 词 × 2 平台） | ~$0.2/天 |
| 热榜/PGY（5 词） | ~$0.2/天 |
| Top 20 作者补齐 | ~$0.4/天（小红书为主） |
| Top 5 转写 | ~$0.1–0.3/天 |
| **合计** | **约 $1–1.5/画像/天** |

建议默认上限 $2/画像/天；3 个画像约 $6/天，可按需降到 $1。

### 7.6 失败与降级

- DataXAPI 不可用：使用缓存 + 上次推荐；日报标注「数据延迟」；
- 某能力 4xx：记录能力名/参数，跳过，不阻塞整批；
- 转写失败：保留原帖 + 详情，解析标记「无字幕」；
- 预算超限：只保留对标账号同步，暂停关键词搜索和转写；
- 平台字段变化：原始 `raw_json` 保留，规范化失败可回放修复。

---

## 8. 对标监控

### 8.1 添加对标账号

支持三种输入：

1. 主页链接（小红书/抖音）；
2. 分享文本（含短链）；
3. 平台 ID（小红书 user_id / 抖音 sec_uid）。

流程：

```
输入 → DataXAPI users.get → 规范化 → 查重 → 选画像/标签
→ 入库 benchmark_accounts + post_authors
→ 异步拉最近 20 条作品建立基线
```

UI 显示：昵称、粉丝、作品数、最近更新时间、基线互动、tier、标签。

### 8.2 账号基线

对每个对标账号：

- 取最近 20 条非置顶/非广告作品；
- 计算中位互动 `median(eng)`、均值、P90；
- 计算发布频率、内容形式分布、平均时长；
- 计算 `tier`：

```text
nano  < 1k
micro 1k–10k
mid   10k–100k
macro 100k–1M
mega  > 1M
```

- 每次同步更新基线；历史基线保留，用于看「账号是在涨还是在掉」。

### 8.3 爆款判定

```text
eng = likes + 2*comments + 2*favorites + 3*shares
outlier = eng / max(author_median, 1)
低粉爆款 = outlier >= 3 且 author.followers <= persona.targetFollowers.max * 1.5
同量级爆款 = outlier >= 2 且 author.tier == persona.targetTier
高互动 = engagement_rate >= tier_p75
```

> 小红书没有公开播放量，用互动代理；抖音有 `videos.metrics` 时优先用播放量。

### 8.4 每日任务

1. 刷新到期账号资料；
2. 拉每个账号最近作品（cursor 1 页，必要时 2 页）；
3. 新作品入库；旧作品更新指标；
4. 更新作者基线；
5. 标记「新爆款」「持续上涨」「掉队/停更」；
6. 产出 `benchmark_daily` 摘要，供推荐页/日报使用。

### 8.5 展示

- 对标账号卡片：粉丝、近 7 天涨粉、近 7 天爆款数、平均互动；
- 对标动态：按时间倒序，标出 outlier；
- 爆款榜：按 outlier / 互动率 / 涨速排序；
- 账号对比：你的账号 vs 对标账号（同量级、同赛道）。

---

## 9. 推荐引擎

### 9.1 候选池

每天为每个画像生成候选：

1. 对标账号新作品（必选）；
2. 关键词搜索结果（`popular` + `latest`）；
3. 平台热榜/趋势（小红书 PGY、抖音热榜/巨量）；
4. 相似博主推荐（每周扩展）；
5. 你收藏过的作者的其它作品（可选）。

去重：`platform + post_id`；同一作者每天最多 2 条；同一主题每天最多 3 条。

### 9.2 打分

建议先用可解释的加权模型，不要一上来上学习排序。

```text
eng = likes + 2*comments + 2*favorites + 3*shares
eng_rate = views ? eng / views : eng / max(followers, 1)
outlier = eng / max(author_median, 1)
tier_distance = |log10(followers+10) - log10(persona_followers+10)|
tier_fit = max(0, 1 - tier_distance / 2)
topic_fit = 关键词命中/权重 + 标签重合 + LLM 分类（0–1）
format_fit = 形式/时长/图文或视频与画像匹配（0–1）
freshness = exp(-age_days / 7)
trend_fit = 关键词指数变化/热榜排名（0–1）
quality = 评论率、收藏率、转发率的综合（0–1）

score = 100 * (
  0.28 * norm(log1p(eng)) +
  0.22 * norm(outlier) +
  0.16 * tier_fit +
  0.16 * topic_fit +
  0.08 * format_fit +
  0.06 * freshness +
  0.04 * trend_fit
) * quality_gate
```

规则：

- `topic_fit < 0.2` 直接丢弃；
- `outlier < 1` 且 `eng_rate` 低于同 tier 中位数 → 降权；
- 作者粉丝量与画像目标体量差 > 5 倍 → 降权（除非是「头部参考」标签）；
- 已推荐过（14 天内）→ 丢弃；
- 已收藏/已选题 → 不再推荐。

权重存在 `persona_config`（JSON），可按画像调整；默认值如上。

### 9.3 推荐理由

每个候选生成 2–4 条理由，原因是**打分项的证据化**，不是 LLM 自由发挥。

```json
{
  "score": 86.4,
  "reasons": [
    {
      "code": "low_follower_breakout",
      "label": "1.2 万粉做出 18.6 万赞，爆款倍数 6.3",
      "weight": 0.28,
      "evidence": {"followers": 12000, "likes": 186000, "authorMedian": 29500, "outlier": 6.3}
    },
    {
      "code": "topic_match",
      "label": "命中画像关键词「开篇钩子」「黄金三章」",
      "weight": 0.22,
      "evidence": {"keywords": ["开篇钩子", "黄金三章"], "topicFit": 0.86}
    },
    {
      "code": "high_engagement",
      "label": "互动率 8.4%，同量级 P90 为 4.1%",
      "weight": 0.16,
      "evidence": {"engagementRate": 0.084, "tierP90": 0.041}
    },
    {
      "code": "author_fit",
      "label": "作者 1.2 万粉，落在你的目标区间 0.5–3 万",
      "weight": 0.14,
      "evidence": {"followers": 12000, "target": [5000, 30000], "tierFit": 0.92}
    }
  ]
}
```

LLM 只负责把 `label` 改写得更自然，不能改数字；数字必须来自 `evidence`。

### 9.4 去重与多样性

- 同一作者每天最多 2 条；
- 同一主题/关键词每天最多 3 条；
- 视频/图文至少各 1 条（如果画像两种都做）；
- 新作者 ≥ 30%（避免天天同一批）；
- 头部参考 ≤ 20%（避免只推大号）。

### 9.5 冷启动

新画像没有历史数据时：

1. 用画像关键词搜索 + 平台热榜；
2. 用对标账号的相似博主扩展；
3. 用「同 tier + 同关键词」的内容做初始推荐；
4. 前 3 天每天多给 5 条，快速收集「不感兴趣」反馈；
5. 7 天后用保存率/打开率校准权重。

### 9.6 反馈学习

记录：

- 是否打开原帖；
- 是否收藏/选题；
- 是否「不感兴趣」；
- 是否真的用于创作（关联 episode）；
- 发布后的表现。

用途：

- 调整关键词权重（保存率高的词加权）；
- 调整作者权重（连续被忽略的作者降权）；
- 校准打分（推荐高分但从不使用的来源降权）；
- 生成画像洞察（「你更偏好案例型开头」）。

---

## 10. 爆款解析

### 10.1 流水线

```
post 详情
→ 视频转写（DataXAPI transcript）
→ 确定性特征（长度/钩子/结构/标签/时长/发布时间）
→ LLM 结构化分析（钩子/结构/情绪/画面/可信度/可复刻性）
→ 原创性/风险检查
→ 入库 content_analysis
→ 写入 insights（可选）
```

图片笔记：

- 正文全文 + 图片 OCR（可选视觉模型）；
- 封面信息密度、标题样式、图片数量；
- 无字幕，跳过转写。

### 10.2 结构化输出

```json
{
  "hook": {
    "type": "curiosity+benefit",
    "firstLine": "写了 30 万字还在扑街？先看你第一章有没有这三个问题",
    "why": "用失败场景制造共鸣，再用数字给出可执行承诺"
  },
  "structure": [
    {"part": "hook", "range": "0-3s", "summary": "..."},
    {"part": "context", "range": "3-8s", "summary": "..."},
    {"part": "proof", "range": "8-25s", "summary": "..."},
    {"part": "payoff", "range": "25-40s", "summary": "..."},
    {"part": "cta", "range": "40-45s", "summary": "..."}
  ],
  "emotion": ["共鸣", "焦虑", "获得感"],
  "visual": {"format": "口播+字幕", "pacing": "快", "cover": "大字报+对比"},
  "proof": ["亲身案例", "后台截图"],
  "replicability": "high",
  "adaptation": ["换成知识管理：用 '笔记 1000 条还在找不到' 开场"],
  "risks": ["案例需本人经历，不能照搬"],
  "confidence": 0.82
}
```

### 10.3 文案提取

- 视频：`videos.transcript.get`，保存全文 + 分段 + SRT；
- 图文：正文 + 图片 OCR（可选）；
- 长视频（>5 分钟）：DataXAPI 返回 job，轮询取结果；
- 转写成本按分钟计，只对候选/Top 3/用户点选的内容做。

### 10.4 画面分析

MVP 先做确定性特征：

- 视频/图文、时长、封面尺寸、图片数量；
- 标题字数、emoji、数字、问号、感叹号；
- 字幕/口播（有转写后）；
- 发布时间、标签。

可选视觉模型（P2）：

- 封面 OCR + 版式分类；
- 镜头切换频率（需视频文件，成本高）；
- 画面类型（口播/剧情/录屏/素材混剪）用少量帧分类。

### 10.5 长期记忆

把解析结论写成 `insights`：

- 「这个赛道，前 3 秒用失败场景 + 数字承诺，完播更高」；
- 「图文笔记标题 12–16 字 + 一个 emoji，收藏率更高」；
- 「你的受众更吃案例，不吃纯理论」。

记忆检索：

- SQLite FTS5（已确认可用）；
- 按画像过滤；
- 结合最近 30 天/全部时间；
- Agent 回答时引用 insight + 证据来源。

---

## 11. 灵感库与选题库

### 11.1 状态机

```
new → seen → saved(灵感) → selected(选题) → scripting(创作中) → used(已发布) → reviewed(已复盘)
                     ↘ ignored
```

### 11.2 操作

| 操作 | 结果 |
|---|---|
| 收藏 | `library_items.kind=inspiration, status=saved` |
| 加入选题 | `kind=topic, status=selected`，补角度/标题/平台 |
| 拆解 | 生成/读取 `content_analysis` |
| 生成改写包 | 生成 `draft`，状态 `scripting` |
| 关联发布 | 填 `episode_id`，状态 `used` |
| 复盘 | 写 `insights`，状态 `reviewed` |

### 11.3 去重

- 同一 `platform+post_id` 只能有一条；
- 同一画像下，标题/角度相似度 > 0.85 提示重复；
- 已被别人用过的选题不禁止，但标注「已有类似内容」。

---

## 12. 改写与生成

### 12.1 输入包

```json
{
  "persona": {...},
  "references": [
    {"platform":"xiaohongshu","postId":"...","analysis":{...},"transcript":"..."}
  ],
  "ownStyleSamples": [
    {"title":"...","script":"...","metrics":{...}}
  ],
  "target": {"platform":"douyin","duration":60,"format":"口播","goal":"涨粉"}
}
```

`ownStyleSamples` 从历史 `episodes` + 发布素材里取 5–10 条表现最好的，作为 few-shot。

### 12.2 输出

```json
{
  "titles": ["...", "...", "..."],
  "hooks": ["...", "...", "..."],
  "outline": ["..."],
  "script": [{"t":"0-3s","text":"..."}],
  "shots": ["..."],
  "coverCopy": ["..."],
  "platformVariants": {"xiaohongshu": "...", "douyin": "..."},
  "originality": {"maxNgramOverlap": 0.08, "risk": "low", "notes": "..."}
}
```

### 12.3 原创性保护

- 与参考转写做 8-gram 重合检测，> 15% 阻断/重写；
- 禁止逐句复述参考文案；
- 引用观点/数据时要求标注来源；
- UI 显示「参考来源」和「相似度」；
- 生成物默认标记为草稿，需人工确认。

### 12.4 与发布链路对接

生成「创作包」后：

1. 写入 `发布素材.md`（沿用 `maitian-publish` 的格式）；
2. `node tools/make-publish.mjs` 生成 `publish.json`；
3. `node tools/validate.mjs` 校验；
4. `node tools/maitian.mjs plan` 进分发计划；
5. 后续走原有插件填表/人工发布/取链接/采集。

**工作台不直接发布**，只把创作包交给现有链路。

---

## 13. 复盘归因

### 13.1 自有 vs 对标

对每一期、每个平台：

- 自有：第 1/3/7 天播放、互动、涨粉、转化；
- 同年龄对比：第 N 天对第 N 天；
- 同量级对标：同 tier 的 P50/P75/P90；
- 同赛道爆款：同关键词/同形式的中位数。

### 13.2 归因输出

```json
{
  "episodeId": "...",
  "personaId": "novel",
  "summary": "这条在小红书表现好于抖音，主要差在开头和封面",
  "factors": [
    {"factor":"hook","direction":"positive","evidence":"前 3 秒提问，完播率高于账号均值 18%","confidence":0.72},
    {"factor":"cover","direction":"negative","evidence":"封面文字 28 字，信息密度高于同量级 P90","confidence":0.61},
    {"factor":"topic","direction":"positive","evidence":"命中「黄金三章」，搜索指数一周 +42%","confidence":0.68}
  ],
  "actions": ["下期封面压到 12 字以内", "继续用失败场景开头"],
  "benchmark": {"tier":"micro","p50EngagementRate":0.031,"p90EngagementRate":0.052}
}
```

### 13.3 周报与记忆

- 每周一生成画像周报：发布数、各平台表现、涨粉、最佳/最差、下周建议；
- 把高置信结论写入 `insights`；
- Agent 回答「为什么这篇差」时，先检索 insights，再结合本期数据。

---

## 14. Agent 设计

### 14.1 两层设计

1. **确定性流水线**：采集、打分、理由、日报。保证稳定、可解释、可预算。
2. **Agent 层**：对话、探索、串联、生成。保证灵活，但不承担关键计算。

### 14.2 工具清单

| 工具 | 作用 | 读/写 |
|---|---|---|
| `persona.list/get/create/update/switch` | 画像管理 | 读/写 |
| `account.list/add/update` | 自有账号归属 | 读/写 |
| `benchmark.add/list/remove/sync` | 对标账号 | 读/写 |
| `discover.search` | 关键词搜索 | 读 |
| `discover.trending` | 热榜/趋势 | 读 |
| `discover.recommend` | 今日推荐 | 读 |
| `content.get` | 内容详情 | 读 |
| `content.transcript` | 文案提取 | 读（可能计费） |
| `content.analyze` | 爆款解析 | 读/写 |
| `content.media` | 无水印素材地址 | 读（可能计费） |
| `library.save_idea` | 加入灵感 | 写 |
| `library.promote_topic` | 升级选题 | 写 |
| `library.list` | 列表 | 读 |
| `review.episode` | 单期复盘 | 读 |
| `review.persona` | 画像周报 | 读 |
| `metrics.overview` | 数据概览 | 读 |
| `memory.search` | 检索洞察 | 读 |
| `memory.write` | 写洞察 | 写 |
| `draft.brief` | 生成创作 brief | 写 |
| `draft.script` | 生成脚本 | 写 |
| `draft.copy` | 生成平台文案 | 写 |
| `publish.plan/status/run` | 发布链路 | 写（需确认） |
| `report.daily/weekly` | 日报/周报 | 读 |

### 14.3 运行时与 pi-agent

建议把 Agent 做成可替换运行时：

```js
export class AgentRuntime {
  async run({ personaId, goal, context, tools, onEvent }) {}
}
```

候选：

- **pi-agent**：如果你验证过它的工具调用、流式、取消、权限、token 统计，就用它做前端对话层；
- **OpenAI-compatible tool calling**：最通用，DeepSeek/OpenAI/本地模型都能接；
- **内置 300 行 tool loop**：MVP 足够，依赖最少。

评估 pi-agent 的清单：

- 是否支持 Node/TypeScript 与本地工具；
- 是否支持 JSON Schema 工具定义；
- 是否支持流式输出/取消；
- 是否支持工具权限/人工确认；
- 是否支持 token/成本统计；
- 是否支持多轮上下文裁剪；
- 是否支持运行日志/可观测性。

**结论：先定义工具契约和上下文，不把业务逻辑写进任何 Agent 框架。** 框架只做「模型 ↔ 工具」的循环。

### 14.4 上下文与记忆

Agent 每次运行构建：

```
System: 你是麦田的创作情报助手，只基于工具结果回答，不编数字。
Persona brief: 画像/受众/目标/文风/红线/关键词/对标。
Recent memory: 最近 30 天 insights（FTS5 检索 + 时间衰减）。
Current state: 今日推荐 Top N、灵感/选题、最近发布。
Tools: 上述工具。
```

输出要求：

- 每个结论带来源（post_id/insight_id）；
- 不确定就说「数据不足」；
- 建议分「可执行/需验证/风险」。

### 14.5 权限与安全

- 只读工具自动执行；
- 写工具（收藏/选题/写记忆）可自动，但 UI 可撤销；
- 发布/改配置/删数据必须人工确认；
- 不暴露 API key、Cookie、平台密码；
- 工具参数做白名单/长度限制；
- 记录 `agent_runs` 与 `tool_calls`，可审计。

---

## 15. UI / 交互

### 15.1 信息架构

```text
顶部：画像切换器 | 搜索 | Agent
左侧：大屏 / 情报 / 日历 / 复盘 / 账号 / 灵感 / 选题 / 设置
```

### 15.2 关键页面

**1）情报页（新）**

- Tab：今日推荐 / 对标动态 / 关键词热点 / 灵感库 / 选题库；
- 推荐卡片：封面、标题、平台、作者、粉丝、核心指标、理由 chips；
- 操作：打开原帖 / 收藏 / 加入选题 / 拆解 / 不感兴趣；
- 详情抽屉：作者基线、指标曲线、转写、解析、相似内容、改写入口。

**2）画像设置（新）**

- 基础信息、目标、受众、文风、红线；
- 关键词（包含/排除/搜索）；
- 对标账号（添加/标签/权重）；
- 自有账号（平台/账号/登录态/归属）；
- 目标体量、形式、频率；
- 推荐权重（高级）。

**3）对标页（新）**

- 账号卡片、涨粉、爆款数、平均互动；
- 爆款榜、掉队/停更提醒；
- 与自己的对比。

**4）解析页（新）**

- 转写全文 + 时间轴；
- 钩子/结构/情绪/画面/可信度/可复刻性；
- 改写建议；
- 加入灵感/选题。

**5）复盘页（增强）**

- 画像过滤；
- 自有 vs 同量级对标；
- 归因卡 + 行动建议；
- 周报。

**6）Agent 对话（新）**

- 侧边栏/独立页；
- 快捷指令：「今天有什么值得写」「拆解这条」「生成脚本」；
- 工具调用可视化；
- 发布类操作弹确认。

**7）设置（增强）**

- DataXAPI：模式（REST/MCP）、地址/命令、Key、日预算；
- 模型：provider/baseURL/model/key；
- 调度：采集时间、推荐数量、保留天数；
- 集成：飞书 webhook、iPhone token。

### 15.3 iPhone

- 复用现有 Scriptable 小组件；
- `/api/intel/widget` 返回 Top 3：封面、标题、平台、理由、详情链接；
- 点击打开 `/intel?persona=...&post=...`；
- 可选：飞书日报 + iOS 快捷指令播报。

### 15.4 通知

- 每日 09:00：Top 5 推荐卡片；
- 每周一：画像周报；
- 爆款警报：对标账号出现 outlier ≥ 3 的内容，实时/每小时；
- 预算警报：DataXAPI 日预算 80%/100%；
- 采集失败：连续 2 次失败才通知，避免噪音。

---

## 16. 实施路线图

> 按 1 名全栈、熟悉现有代码估算；可在每阶段末调整。

### P0（1–2 周）：画像 + DataXAPI + 对标底座

- DB 迁移：`personas`、`persona_keywords`、`own_accounts`、`benchmark_accounts`、`posts`、`post_metrics`、`datax_*`；
- 画像 CRUD + 顶部切换器 + 现有页面过滤；
- 现有 episodes 迁移到默认画像；
- DataXAPI 客户端（REST 优先，MCP 适配）；
- 对标账号添加（链接/ID）+ 资料解析 + 最近作品；
- 每日对标同步任务；
- 基础对标列表页。

**验收：** 切换画像，大屏/复盘只显示该画像；添加 5 个对标账号，能看到最近作品与粉丝。

### P1（2–3 周）：发现 + 推荐 + 灵感/选题

- 关键词搜索（小红书/抖音）+ 热榜/PGY + 相似博主；
- 候选池、评分、原因码、去重/多样性；
- 今日推荐页 + 详情抽屉；
- 收藏到灵感、升级选题；
- 飞书日报 + iPhone Top 3；
- DataX 预算/缓存/重试。

**验收：** 每个画像每天 ≥10 条推荐，每条 ≥2 条证据；收藏/选题可用；成本 ≤ $2/画像/天。

### P2（3–4 周）：解析 + 记忆 + 归因

- 视频转写（抖音/小红书）+ 图文解析；
- 确定性特征 + LLM 结构化分析；
- 解析详情页；
- `insights` 记忆 + FTS5 检索；
- 自有 vs 对标复盘、归因、周报；
- 原创性检查。

**验收：** 一键拆解 Top 内容；复盘给出 3 条带证据的归因；Agent 能检索历史洞察。

### P3（4–6 周）：Agent + 改写 + 发布对接

- 工具注册表 + Agent 运行时适配（pi-agent 或内置 loop）；
- Agent 对话页 + 工具调用可视化；
- 创作包生成（标题/钩子/脚本/分镜/文案）；
- 原创性保护 + 人工确认；
- 写入 `发布素材.md`，对接 `make-publish`/`hub plan`；
- 反馈学习（保存率/使用率/表现）。

**验收：** Agent 能完成「找 5 条低粉爆款 → 拆解 → 存选题 → 生成 60 秒脚本 → 生成发布素材（草稿）」，发布仍需人工。

### P4（持续）：扩展与优化

- B 站/快手/视频号；
- 视觉分析（封面/镜头）；
- 排序权重自动校准；
- 多账号隔离（同平台多账号）；
- 团队/多用户（可选）。

---

## 17. 成本与容量

### 17.1 DataXAPI

- 单价见 7.2；按调用/条/分钟计费；
- 默认日预算 $2/画像，硬上限；
- 缓存 + `view=compact` + 只补 Top N；
- 转写只对候选/用户点选内容做。

### 17.2 LLM

- 每日推荐理由：可用小模型/规则模板，成本极低；
- 爆款解析：每条 1 次，按 2k–8k token 估算；
- 改写：每次 1 次，按 4k–12k token；
- 建议 providers 支持 OpenAI-compatible，按量计费；
- 给每个画像设 token/日上限。

### 17.3 存储

- posts + metrics 增长可控（每天几十到几百条）；
- 转写文本较大（长视频），按需存；
- 原始 JSON 30 天清理；
- SQLite 单文件，建议每月 `VACUUM`。

---

## 18. 风险与合规

| 风险 | 影响 | 缓解 |
|---|---|---|
| DataXAPI 不可用/涨价 | 推荐断供 | 缓存 + 降级 + 预算；保留上次结果 |
| 平台字段变化 | 解析失败 | 原始 JSON 保留；能力适配集中在 `datax/normalize` |
| 小红书无播放量 | 指标不完整 | 用互动率/收藏率/评论率代理；标注口径 |
| 抖音作品列表无播放量 | 同上 | 只对候选调 `videos.metrics` |
| 搜索结果缺粉丝数 | 体量判断不准 | Top N 补齐 `users.get` |
| 转写质量/口音 | 解析偏差 | 保存 SRT；LLM 标注置信度；人工可改 |
| LLM 编数字 | 误导 | 数字只来自工具；理由模板化；证据可追溯 |
| 洗稿/版权 | 平台风险/法律风险 | 原创性检查；禁止逐句复制；标注来源；只做结构借鉴 |
| 平台 ToS | 账号风险 | 只采公开数据；不自动互动；不发布他人内容 |
| 成本失控 | 账单 | 日预算、缓存、Top N、`max_price` |
| 多账号登录冲突 | 发布/采集错号 | 账号级 Chrome profile；UID 校验；发布前确认 |
| Agent 误操作 | 误发布/误删 | 发布/删除/改配置必须人工确认；工具白名单 |

---

## 19. 验收指标

**推荐质量：**

- 每日每画像 ≥10 条候选；
- 推荐打开率 ≥ 25%；
- 收藏率 ≥ 15%；
- 选题转化率 ≥ 20%；
- 「理由有用」反馈 ≥ 70%。

**创作效率：**

- 从推荐到生成脚本 ≤ 10 分钟；
- 改写包人工修改比例 ≤ 30%；
- 选题→发布转化率 ≥ 25%。

**复盘质量：**

- 每期 ≥3 条带证据的归因；
- 建议被采纳率 ≥ 40%；
- 周报阅读率 ≥ 60%。

**成本/稳定性：**

- DataXAPI ≤ $2/画像/天；
- 每日任务成功率 ≥ 95%；
- 采集失败 2 次内自动恢复；
- 不配置 DataXAPI/LLM 时，原有功能零回归。

---

## 20. 待确认问题

1. **平台优先级**：先小红书 + 抖音，还是也要 B 站/视频号？
2. **画像↔账号**：一个平台账号是否只属于一个画像？是否近期就要同平台多账号？
3. **DataXAPI 形态**：你本地装的是 REST 服务、MCP server，还是两者都有？Key/预算怎么管？
4. **模型**：用哪家 LLM？是否统一走 OpenAI-compatible？是否确定用 pi-agent？
5. **iPhone**：只要小组件，还是要推送/通知/快捷指令？
6. **对标数量**：每个画像先支持多少个对标账号？（建议 10–30）
7. **数据保留**：转写/原帖保留多久？是否要导出？
8. **合规**：参考内容是否允许保存无水印素材？还是只存链接+转写？
9. **发布确认**：改写包生成后，是否必须人工点「确认进入发布」？
10. **多用户**：未来是否多人共用一台麦田？这会影响权限和任务隔离。

---

## 附录 A：推荐理由 JSON 示例

```json
{
  "personaId": "novel",
  "platform": "xiaohongshu",
  "postId": "6ac76250000000000a021233",
  "score": 86.4,
  "reasons": [
    {"code":"low_follower_breakout","label":"1.2 万粉做出 18.6 万赞，爆款倍数 6.3","weight":0.28,
     "evidence":{"followers":12000,"likes":186000,"authorMedian":29500,"outlier":6.3}},
    {"code":"topic_match","label":"命中画像关键词「开篇钩子」「黄金三章」","weight":0.22,
     "evidence":{"keywords":["开篇钩子","黄金三章"],"topicFit":0.86}},
    {"code":"high_engagement","label":"互动率 8.4%，同量级 P90 为 4.1%","weight":0.16,
     "evidence":{"engagementRate":0.084,"tierP90":0.041}},
    {"code":"author_fit","label":"作者 1.2 万粉，落在你的目标区间 0.5–3 万","weight":0.14,
     "evidence":{"followers":12000,"target":[5000,30000],"tierFit":0.92}}
  ]
}
```

## 附录 B：解析输出 Schema（节选）

```json
{
  "hook": {"type":"string","firstLine":"string","why":"string"},
  "structure": [{"part":"hook|context|conflict|proof|payoff|cta","range":"string","summary":"string"}],
  "emotion": ["string"],
  "visual": {"format":"string","pacing":"string","cover":"string"},
  "proof": ["string"],
  "replicability": "high|medium|low",
  "adaptation": ["string"],
  "risks": ["string"],
  "confidence": 0.0
}
```

## 附录 C：DataXAPI 能力速查（小红书/抖音）

| 用途 | 小红书 | 抖音 |
|---|---|---|
| 用户资料 | `xiaohongshu.users.get` | `douyin.users.get` |
| 用户作品 | `xiaohongshu.users.notes.list` | `douyin.users.videos.list` |
| 内容详情 | `xiaohongshu.notes.get` | `douyin.videos.get` |
| 搜索 | `xiaohongshu.notes.search` | `douyin.videos.search` |
| 热榜/趋势 | `xiaohongshu.pgy.notes.trending`、`xiaohongshu.trends.list` | `douyin.videos.trending`、`douyin.index.videos.search` |
| 播放量 | —（用互动代理） | `douyin.videos.metrics` |
| 转写 | `xiaohongshu.videos.transcript.get` | `douyin.videos.transcript.get` |
| 无水印素材 | `xiaohongshu.notes.media.get`、`xiaohongshu.videos.media.get` | `douyin.videos.media.get` |
| 相似博主 | `xiaohongshu.pgy.creators.related` | `douyin.users.search`、巨量达人 |
| 关键词 | `xiaohongshu.keywords.related` | `douyin.index.keywords.related` |
| 评论 | `xiaohongshu.notes.comments.list` | `douyin.videos.comments.list` |

> 具体参数/价格以 DataXAPI `describe` 实时结果为准；调用前用 `find`/`describe` 校验。
