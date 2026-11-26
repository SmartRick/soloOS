# 麦田 shadcn/ui 组件

本目录的组件由官方 shadcn CLI 引入，配置见 [components.json](../../../components.json)。采用 new-york / Radix 源码，统一使用现有 Phosphor 图标和 @/lib/utils 的 cn。

- 语义颜色、圆角、阴影在 src/styles/shadcn.css 映射到原麦田 tokens；--accent 仍表示品牌蓝，--sidebar 仍表示侧栏宽度。
- Tailwind 只加载 theme 和 utilities，不加载全局 Preflight。
- 卡片采用原 --r / --shadow / --shadow-h，按钮为胶囊形态。通过共享组件或主题修改外观，避免每页新增另一套颜色与阴影。
- 弹窗使用 Dialog。业务层统一经 WorkspaceUi.Panel 打开中心弹窗，长内容在内部滚动。请勿重新引入侧边 Sheet / Drawer 详情。
- components/ui.tsx 是旧调用接口的兼容适配；新组件导入使用明确路径，如 @/components/ui/card。
- 新增组件前查看已安装文件。更新已有组件先在 apps/web 下运行 pnpm dlx shadcn@latest add dialog --diff，检查差异后合并，不覆盖本项目主题与中文可访问名称。

参考：[shadcn/ui 手动安装](https://ui.shadcn.com/docs/installation/manual)、[Dialog](https://ui.shadcn.com/docs/components/radix/dialog)、[Tailwind Preflight](https://tailwindcss.com/docs/preflight)。
