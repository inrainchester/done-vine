# 时光藤（Done Vine）AI 部署与协同指南

本文档面向帮助用户部署与使用 **done-vine** 的 AI 助手。请严格按以下原则完成跨平台安装与日常记录写入，不要修改仓库源码中的默认路径。

---

## 1. 先确认用户的两个信息

在动手复制或配置前，先用一句简短的话向用户确认：
1. **数据文件存放在哪里**：你希望把 `每日Done_List.md`（以及配套的 `Done_List_Assets/` 照片目录）放在哪个文件夹？（若用户用 Obsidian，推荐放到 Obsidian Vault 下的日常目录，例如 `<ObsidianVault>/Daily/每日Done_List.md`；没有偏好时，用默认路径 `~/Documents/DoneVine/每日Done_List.md`。）
2. **使用方式**：用户是否使用 Antigravity IDE，还是直接在浏览器独立打开？

---

## 2. 按运行环境安装

### 场景 A：Antigravity 用户（macOS / Windows）

将整个仓库目录放到 Antigravity 插件目录（推荐克隆或移动后保留目录名为 `done-vine`）：

- **macOS**：`~/.gemini/config/plugins/done-vine`
- **Windows**：`%USERPROFILE%\.gemini\config\plugins\done-vine`（PowerShell: `$env:USERPROFILE\.gemini\config\plugins\done-vine`）

**写入用户独立的数据路径配置**（不要写进仓库代码里，避免日后 `git pull` 冲突）：
- **macOS**：`~/.gemini/config/done_vine_config.json`
- **Windows**：`%USERPROFILE%\.gemini\config\done_vine_config.json`

文件内容（Windows JSON 中的反斜杠请转义为 `\\` 或直接使用正斜杠 `/`）：
```json
{
  "doneListPath": "/Users/你的用户名/Documents/ObsidianVault/每日Done_List.md"
}
```
Windows 示例：
```json
{
  "doneListPath": "D:/ObsidianVault/每日Done_List.md"
}
```

> 启用提示：Antigravity 会自动发现 `plugins/done-vine/plugin.json` 与 `sidecars/done_vine/sidecar.json`。可在插件管理页开启“时光藤”，点击侧边栏或辅助栏入口打开。若从旧版本升级，需在插件管理页关闭再重新打开一次以重启后台 `server.mjs`。

---

### 场景 B：非 Antigravity 用户（macOS / Windows / Linux 独立浏览器运行）

前置要求：已安装 **Node.js 18+**（无需 `npm install`，本项目零第三方依赖）。

1. 将仓库放在任意本地目录（如 `~/Apps/done-vine` 或 `D:\Tools\done-vine`）。
2. **写入用户独立的数据路径配置**（如希望使用自定义路径，例如 Obsidian Vault）：
   - **macOS / Linux**：`~/.done-vine/config.json`
   - **Windows**：`%USERPROFILE%\.done-vine\config.json`
   内容同上：`{"doneListPath": "..."}`。
   （用户也可以启动后直接在页面右下角日历抽屉底部点击「迁移/更换」热切换路径。）
3. 启动方式：
   - **macOS**：双击 `start-mac.command`（首次若提示权限，先执行 `chmod +x start-mac.command`），或在终端运行 `node start.mjs`。
   - **Windows**：双击 `start-windows.bat`，或在终端运行 `node start.mjs`。
   - 启动后会自动寻找可用端口（默认 `3842`）并在默认浏览器打开界面。

---

## 3. 初始化空数据文件（如果目标 `.md` 还不存在）

如果用户指定的 `每日Done_List.md` 尚不存在，可复制 `examples/每日Done_List.example.md` 或新建如下极简模板：

```markdown
# 每日 Done List

记录每天实际完成的事情，对抗“忙了一天好像什么都没做成”的感觉。

---

```

---

## 4. 以后在对话里帮用户追加记录与照片的规范

`done-vine` 会每 2.5 秒检查本地 Markdown 文件变化并自动刷新时间轴。AI 在后台代写记录时，请遵守以下格式：

1. **日期分组标题**（按日期顺序或倒序均可，前端会自动按时间从上到下排序）：
   ```markdown
   ## 2026-11-26（周四）
   ```
2. **普通已完成条目**：
   ```markdown
   - 完成了实验数据处理（耗时约两小时，括号内备注会在卡片中自动淡化显示）
   ```
3. **高光时刻条目**（行首加 `★ `，藤枝和卡片会呈现暖杏色高光）：
   ```markdown
   - ★ 论文初稿全部定稿
   ```
4. **附带照片的条目**：
   - 将原图复制到 `每日Done_List.md` 同级的 `Done_List_Assets/` 目录下（注意文件名不要包含 `..` 或路径分隔符）。
   - 图文同行：`- 傍晚沿江慢跑 5 公里 ![[Done_List_Assets/2026-11-26_run.jpg]]`
   - 纯照片分支：`- ![[Done_List_Assets/2026-11-26_sunset.jpg]]`
   - 也兼容标准 Markdown 语法 `![描述](Done_List_Assets/xxx.jpg)`。
5. **非完成项保留**：若某天底下有 `- **明日待办**：...` 这类待办行，请保留在当天末尾；时间轴会自动过滤它，且在前端增删改时原样保留不会丢失。
6. **缩略图缓存分离**：缩略图缓存存在软件侧（Antigravity 在 `~/.gemini/antigravity/sidecar_data/...`，独立模式在 `~/.done-vine/cache/thumbs/`），**不要**把缓存塞进用户的 `Done_List_Assets/` 里，保持用户数据目录纯净便于迁移。
