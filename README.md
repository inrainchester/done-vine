# 时光藤（Done Vine）

一根向下生长的时间藤：打开自动居中定位在「今天」，往上追溯过去每天完成的有意义的事。支持纯文字、`★` 高光枝条、照片独立分支与图文同行，数据完全以本地纯文本 Markdown 存储，可直接与 Obsidian 互通。

<p align="center">
  <img src="docs/preview-wide.png" alt="时光藤宽屏视图" width="68%" />
  <img src="docs/preview-narrow.png" alt="时光藤侧边栏窄屏视图" width="28%" />
</p>

## 特点

- **温润纸感植物风**：暖米白纸底配鼠尾草绿曲线藤蔓与贝塞尔侧枝，括号内的补充备注自动降成浅灰小字；跨周、跨月自动呈现轻分界线，断更日子压缩为可点击补录的「间隔 N 天」节点。
- **自适应双视图**：宽屏下主藤居中、左右交替生长；窄侧边栏（< 700 px）自动收拢为左轴右分支。
- **照片分支 + 缩略图分层**：支持拖拽、`Cmd/Ctrl+V` 粘贴或选图上传；单图可与文字并排一行，无文字时以紧凑标本画框单独成枝，点击打开灯箱看原图。缩略图缓存在软件目录，不污染你的笔记文件夹。
- **数据与软件彻底分离**：所有记录保存在单个 `每日Done_List.md`（照片保存在同级 `Done_List_Assets/`，使用 Obsidian 原生 `![[Done_List_Assets/xxx.jpg]]` 语法），零数据库锁死，支持与 AI 对话实时双向同步。
- **大历史量不卡顿**：服务端基于文件 `mtime` 缓存，前端默认只渲染最近 30 天（向上滚动自动无感展开更早历史）。

---

## 快速安装

> **最省事的装法**：如果你平时用 AI 助手（Antigravity / Claude Code / Codex 等），直接把下面这段话发给它，它会自动按你的系统和数据习惯帮你装好：
>
> > 请帮我安装并配置 `https://github.com/inrainchester/done-vine` 这个仓库里的“时光藤”工具。先阅读仓库里的 `INSTALL_FOR_AI.md`，询问我数据文件想放在哪里，再按我的系统环境完成配置。

### 方式一：Antigravity 插件用户（macOS / Windows）

1. 将本仓库克隆或下载到 Antigravity 插件目录：
   - **macOS**：`~/.gemini/config/plugins/done-vine`
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\done-vine`
2. 在插件管理页启用 **时光藤 (每日 Done List)**，即可在侧边栏或右侧辅助栏打开。
3. （可选）绑定你自己的 Markdown 路径：打开页面右下角日历图标抽屉，点击底部的「迁移/更换」填入你的 `.md` 绝对路径即可生效（配置存在 `~/.gemini/config/done_vine_config.json`，不占用仓库文件）。

### 方式二：不用 Antigravity（macOS / Windows 浏览器独立运行）

只需电脑安装 **Node.js 18+**，无需安装任何第三方依赖包：

1. 下载或克隆本仓库到本地任意文件夹。
2. **macOS**：双击 `start-mac.command`（如提示权限问题，在终端执行一次 `chmod +x start-mac.command`）。
   **Windows**：双击 `start-windows.bat`。
   （或直接终端运行 `node start.mjs`）
3. 浏览器会自动打开界面。默认数据路径为 `~/Documents/DoneVine/每日Done_List.md`，同样可在右下角日历抽屉底部点击「迁移/更换」切到你的 Obsidian Vault 或任意路径（独立模式配置存在 `~/.done-vine/config.json`）。

---

## 数据迁移

迁移到新电脑或新的笔记库时，只需拷走两样东西：
1. 你的 `每日Done_List.md`
2. 它同级目录下的 `Done_List_Assets/` 文件夹（如果你存过照片）

在新环境装好 **时光藤** 后，在右下角抽屉点「迁移/更换」指向新路径即可。

## License

MIT
