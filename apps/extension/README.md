# @maitian/extension（麦田发布助手 · 自研扩展）

Manifest V3 浏览器扩展，支持 **Chrome** 与 **Microsoft Edge**，同时可被 `@maitian/publish` 的 `direct` 模式直接加载 `lib/publish.js` / `lib/cdp.js` / `lib/bundle.js` 执行自动化填表、登录预检与数据采集。

> 原则：**国内平台永远只填写、不自动点最终发布**，最后一步由创作者亲自确认。

## 目录结构

```text
apps/extension/
├── LICENSE                # Apache License 2.0
├── NOTICE                 # 来源与修改声明
├── package.json           # pnpm workspace 包配置
├── scripts/
│   ├── build.mjs          # 校验并构建产物到 dist/（支持 --watch）
│   └── check.mjs          # manifest 完整性与全量 JS 语法校验
├── src/                   # 扩展源码（直接修改此处）
│   ├── manifest.json      # MV3 清单（已去除商店 key / update_url）
│   ├── background.js      # Service Worker 入口
│   ├── sidepanel.*        # 侧边栏 UI
│   ├── video.js           # 视频素材处理
│   ├── icons/             # 16 / 48 / 128 图标
│   └── lib/
│       ├── publish.js     # 分发主流程（ADAPTERS / preflight / collectLinks）
│       ├── bundle.js      # 平台规则 PLATFORMS 与 publish.json 校验
│       ├── cdp.js         # chrome.debugger / CDP 封装
│       ├── devbridge.js   # 本地开发桥客户端（plugin 模式）
│       ├── engine.js      # 填表执行引擎
│       ├── aicopy.js      # 侧边栏 AI 文案辅助
│       ├── md.js          # Markdown 解析
│       ├── vault.js       # 本地存储封装
│       └── platforms/     # 各平台上传页适配器（bilibili/douyin/xhs/channels/youtube/x/instagram/extra）
├── test/                  # Vitest 单元测试
└── dist/                  # 构建输出（git 忽略，可直接加载到浏览器）
```

## 常用命令

```bash
# 构建 dist/（会被根目录 pnpm build 自动调用）
pnpm --filter @maitian/extension build

# 监听 src/ 变更自动同步到 dist/
pnpm --filter @maitian/extension dev

# 校验 manifest 与 JS 语法（会被根目录 pnpm typecheck 自动调用）
pnpm --filter @maitian/extension typecheck

# 运行扩展单元测试（会被根目录 pnpm test 自动调用）
pnpm --filter @maitian/extension test
```

## 接入麦田中控（推荐）

1. 先执行 `pnpm --filter @maitian/extension build` 生成 `apps/extension/dist/`；
2. 打开麦田网页 **「系统与集成 → 浏览器与发布助手」**，点击 **「一键启用内置插件」**；
3. 或在环境变量设置 `MAITIAN_PLUGIN_DIR=<仓库路径>/apps/extension/dist`。

## 在 Chrome / Edge 手动加载调试

1. 打开 `chrome://extensions` 或 `edge://extensions`；
2. 打开右上角 **「开发人员模式」**；
3. 点击 **「加载解压缩的扩展」**，选择 `apps/extension/dist` 目录；
4. 修改 `src/` 代码后（或开启 `dev` 监听），在扩展页点击刷新即可生效。

## 后续自研扩展平台

可在 `src/lib/platforms/` 新增适配器并在 `src/lib/platforms/extra.js` 与 `src/lib/platforms/extra-specs.js` 注册（例如补齐 `kuaishou`、`zhihu`、`wechat`、`threads` 填表适配）。修改时请同时对齐 `tools/make-publish.mjs` 与 `skills/maitian-publish/SKILL.md`。
