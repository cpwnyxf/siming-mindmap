# 思明（Siming）

本地优先、默认零外联、XMind 风格交互的 macOS Apple Silicon（arm64）思维导图桌面应用。

基于 MIT 开源的 [`wanglin2/mind-map`](https://github.com/wanglin2/mind-map)（`simple-mind-map`）核心构建，彻底剥离远程配置、会员授权、设备追踪、外部 CDN 与统计脚本，使用现代 Electron + TypeScript 重写桌面壳与同步/AI 能力。

## 核心特性

- **纯离线 · 零外联保护**：渲染进程全局拦截所有外部 `http/https/ws` 请求，未启用 AI 与 WebDAV 时严格 0 外联；所有字体、公式（KaTeX）、高亮与图标全部本地打包。
- **XMind 风格 macOS 桌面体验**：
  - 原生红绿灯一体顶栏、居中插入栏、多标签页文档（`⌘T` / `⌘W`）。
  - 右侧停靠式五合一格式面板（样式 / 画布 / 主题 / 结构 / 偏好，`⌘\` 开关）。
  - 左下角「导图｜大纲」双视图切换、专注模式（`Esc` 退出）、全套深浅色主题联动（顶栏/画布/弹窗同步切换）。
  - XMind 快捷键：`Enter` 同级、`Tab` 子主题、`Space` 编辑、`⌘/` 折叠展开、`⌘F` 搜索、`⌘0` 适应画布、`⌘+`/`⌘-` 缩放。
- **完整格式兼容与防丢**：
  - 双向兼容 `.smm` 导图文件，完整保留原版扩展字段与 `config`；写入采用临时文件 + `fsync` + 原子替换。
  - 支持 XMind、Markdown 导入导出，以及 PNG、SVG、PDF、JSON 导出。
  - 自动保存 + 本地历史版本快照一键恢复。
- **云盘同步（推荐）与可选 WebDAV**：
  - 自动识别本机 iCloud Drive / Google Drive / OneDrive / Dropbox，也支持自定义云盘目录；双边修改保留冲突副本，删除不跨设备传播。
  - 可选 WebDAV 手动同步，强制远程 HTTPS，凭据经 macOS 钥匙串（`safeStorage`）加密存储。
- **可选 AI 助手（默认关闭）**：
  - 支持任意 OpenAI 兼容接口（远程强制 HTTPS），API Key 存入 macOS 钥匙串。
  - 发送前展示将提交的内容，生成后先预览再确认应用；「生成新导图」自动在新标签页打开，不覆盖原导图；续写/整理前自动留存历史快照。

## 本地开发与打包

```bash
npm install
cd web && npm install --legacy-peer-deps && cd ..
npm run build
npm run pack:mac
```

## 开源许可

本项目遵循 [MIT License](./LICENSE)，思维导图核心与界面底座复用自 MIT 授权的 [`wanglin2/mind-map`](https://github.com/wanglin2/mind-map)。
