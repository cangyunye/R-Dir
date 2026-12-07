# R-Dir 功能演示任务设计（素材：F:\pantheon\gitstar）

> 目标：为 R-Dir 做对外演示素材（截图 / 后续可剪视频），**全程本地、不提交 git**。
> 截图产物：`e2e-shots/demo/`；执行脚本：`e2e-shots/demo-shots.mjs`（需 vite dev @1420）。

## ✅ 第一批已完成（2026-10-25，19/19 全部通过并逐张人工核验）

`01-main-light` 主界面 · `02-view-icons` 图标墙 · `03-quickjump` 快速定位 ·
`04-preview-drawer` 预览抽屉 · `05-browse-mode` 图文浏览 · `06-tabs-colored` 彩色标签 ·
`07-split-row` 左右分屏 · `08-split-col` 递归分割 · `09-search-panel` 文件名搜索 ·
`10-search-content` 内容搜索 · `11/12` 文件/空白右键菜单 · `13-command-palette` 命令面板 ·
`14-favorites-panel` 收藏夹(v0.33) · `15/16` 设置-外观/快捷键 · `17-properties-dialog` 属性统计 ·
`18-delete-confirm` 删除确认 · `19-dark-main` 深色主题。
全部 1600×1000 @2x，浏览器 mock + 真实 FS（gitstar 直读），写操作仅限 `demo-sandbox/`。

## 素材盘点（为什么选 gitstar）

- 158 个开源仓库目录 + 3 个 zip 压缩包，天然覆盖：大目录（虚拟滚动）、深层路径（面包屑）、
  `.gitignore`（fd 检索）、图片（缩略图 / 预览 / 图文浏览）、代码文件（内容搜索 / 文本比较）。
- 内容真实可辨识（PaddleOCR、ClaudeCode、TheAlgorithms 系列等），比伪造文件名更有说服力。
- 演示中的**写操作一律走沙箱** `e2e-shots/demo-sandbox/`（脚本自动创建），绝不改动 gitstar 里的真实仓库。

## 截图方案

| 方案 | 说明 | 适用 |
| --- | --- | --- |
| A. 浏览器 + 真实 FS mock | Playwright(msedge) 注入 Tauri IPC mock，但 `list_dir`/`thumb`/`sizestat`/搜索等由 Node 直读真实磁盘；1600×1000 @2x，可重复、可控、不误伤真机 | 第一、二批绝大多数场景 |
| B. 真机窗口（dts_shot 全屏） | `pnpm tauri dev` 后对真窗口截屏 | 拖出、系统终端、系统剪贴板互操作、真进度条 |

## 功能清单 → 演示任务映射

### A. 浏览与导航（第一批 ✅）

| # | 场景 | 步骤 / 素材 | 截图 |
| --- | --- | --- | --- |
| A1 | 主界面总览（三栏布局 + 状态栏 + 详情列表） | 打开即主目录=gitstar | `01-main-light` |
| A2 | 大图标视图 | Alt+2，158 个仓库图标墙 | `02-view-icons` |
| A3 | QuickJump 键入定位 | 列表聚焦键入 `paddle` → fzf 浮层高亮 | `03-quickjump` |
| A3b | ✅ 地址栏补全下拉（检索 `py`：路径候选+PATH 命令候选，2026-10-26） | 铅笔聚焦→键入→↑↓ 高亮 | `42-addressbar-suggest-py` |
| A4 | 预览抽屉（原图） | ClaudeCode 选 preview.png 按 Space | `04-preview-drawer` |
| A5 | 图文浏览模式 | ClaudeCode 内 mod+shift+e（底部缩略图条） | `05-browse-mode` |
| A6 | 多标签页彩色色块 | 依次开 Python / Rust / PaddleOCR 标签 | `06-tabs-colored` |
| A7 | 窗格头路径条 + 面包屑 | 分屏后每窗格顶部独立路径条（07/08 同图可见） | — |
| A8 | 隐藏文件开关 | mod+shift+. 切换（列表内 .git 显隐） | 批二补充 |

### B. 分屏（第一批 ✅）

| # | 场景 | 步骤 | 截图 |
| --- | --- | --- | --- |
| B1 | 左右分屏 | mod+\，右窗格进 Rust | `07-split-row` |
| B2 | 递归分割（L 形三窗格→四宫格） | 右窗格 mod+j 再分 | `08-split-col` |
| B3 | 跨窗格拖拽悬停提示 | Playwright 拖拽悬停拍「复制到此处」气泡 | 批二 |
| B4 | 拖出到资源管理器 / 上传 | 真机 | 批三（B 方案） |

### C. 搜索（第一批 ✅）

| # | 场景 | 步骤 / 素材 | 截图 |
| --- | --- | --- | --- |
| C1 | 文件名搜索（当前层） | PaddleOCR 内 mod+f 输 `readme` | `09-search-panel` |
| C2 | fd 递归检索 | 勾递归，正则 `\.md$`；尊重 .gitignore | `10-search-find`（批二） |
| C3 | 内容搜索（行号+高亮） | 内容页签输 `OCR` 递归，mock 直读真实文件 | `10-search-content` |

### D. 右键菜单 / 面板 / 设置（第一批 ✅）

| # | 场景 | 步骤 | 截图 |
| --- | --- | --- | --- |
| D1 | 文件右键全套菜单（打开方式/压缩/解压/终端/属性…） | 右键 README.md | `11-context-menu-file` |
| D2 | 空白右键（新建/粘贴/属性(当前目录)…） | 空白处右键 | `12-context-menu-blank` |
| D3 | 命令面板 | mod+k | `13-command-palette` |
| D4 | 收藏夹面板（v0.33 新功能，预置 3 条收藏） | mod+b | `14-favorites-panel` |
| D5 | 设置对话框（外观分区） | mod+, | `15-settings` |
| D6 | 设置-快捷键一览 | 设置内切「快捷键」 | `16-settings-shortcuts` |
| D7 | 属性对话框（递归统计老虎机） | PaddleOCR 右键属性，mock 真实 walk | `17-properties-dialog` |
| D8 | 删除确认（目录递归统计） | 沙箱内选「示例项目」按 Delete | `18-delete-confirm` |
| D9 | 深色主题全貌（累积状态：多标签+分屏） | mod+alt+t | `19-dark-main` |
| D10 | ✅ 标签页右键菜单（关闭/收藏/重命名/移到最右，2026-10-26） | 右键标签 | `25-tab-context-menu` |
| D11 | ✅ 收藏此标签页 + 中央轻提示「已收藏」 | TabBar 菜单 | `26-favorite-tip` |
| D12 | ✅ 收藏夹面板含新收藏（4 项） | mod+b | `27-favorites-panel-saved` |
| D13 | ✅ 右键目录「添加到快捷访问」（自定义快捷项 ClaudeCode） | 条目右键 | `28-quick-access-added` |
| D14 | ✅ 新增标签对话框（13 色圈 + 命名） | 标签组悬停 + | `29-add-tag-dialog` |
| D15 | ✅ 重命名标签对话框（全部标签色圈对照） | 标签右键重命名 | `30-tag-rename-dialog` |
| D16 | ✅ 侧边栏整理全景（快捷访问+标签+磁盘+SFTP 分组） | 收尾全景 | `31-sidebar-organized` |

### E. 文件操作（批二；写操作限沙箱）

| # | 场景 | 说明 | 截图 |
| --- | --- | --- | --- |
| E1 | 复制/粘贴 + 进度条 + 取消 | mock 发 transfer-progress 事件 | `20-copy-progress` |
| E2 | 同名冲突裁决对话框 | 沙箱内同名文件粘贴 | `21-conflict-dialog` |
| E3 | 撤销/重做 | 粘贴后 mod+z 回退 | `22-undo` |
| E4 | 压缩/解压菜单与结果 | 右键 zip；LearnRustEasy-main.zip 解压 | `23-archive` |
| E5 | 新建文件夹 / 文本文件 / 重命名 | 沙箱 | `24-new-items` |

### F. 比较与同步（批二）

| # | 场景 | 说明 | 截图 |
| --- | --- | --- | --- |
| F1 | 目录差异比对窗口 | 左=LearnRustEasy 右=同名 -main 解压版，三层比对 | `30-dir-diff` |
| F2 | 同步浏览（联动导航+琥珀提示） | 双标签对侧无同名目录时的琥珀状态栏与一键对齐 | `31-sync-browse` |
| F3 | ✅ 文本比较（本地 ↔ SFTP 远程，行级 diff+折叠，2026-10-26） | go-owl 双端对照 README.md，+1/-1 | `39-41-compare-*` |
| F4 | Git Diff 打开 | 菜单粘贴 unified diff / .patch 右键 | `33-git-diff` |

### G. 远程与网络

| # | 场景 | 说明 | 截图 |
| --- | --- | --- | --- |
| G1 | ✅ SFTP + 按钮添加（kali@192.168.31.100，2026-10-26） | ConnectDialog 填单截图 | `20-sftp-add-dialog` |
| G2 | ✅ SFTP 连接成功浏览（/home/kali 远程列表+绿点） | mock 远端虚拟树 | `21-sftp-kali-connected` |
| G3 | ✅ SFTP 地址栏输入 sftp://kube@ubuntu2604/（2026-10-26） | 地址栏编辑态 | `22-sftp-addressbar-input` |
| G4 | ✅ 未知服务器预填连接框（host/user 按 URL 带入） | 补显示名/分组 | `23-sftp-prefilled-dialog` |
| G5 | ✅ ubuntu2604 连接成功（双分组侧边栏） | mock 远端虚拟树 | `24-sftp-kube-connected` |
| G6 | ✅ 常用工具条（右键菜单第一行横排芯片，2026-10-26） | 本机实装 VS Code/Zed | `32-quicktools-file-menu` |
| G7 | ✅ 打开方式扩展名关联（py→VSCode / html→Edge / md→Zed） | MenuGroup 手风琴展开 | `33-35-opener-submenu-*` |
| G8 | ✅ 空白右键工具条开当前目录 | 空白菜单 | `36-blank-quicktools` |
| G9 | ✅ 设置-常用工具 / 打开方式管理页（detected 探测） | 设置分区 | `37/38-settings-*` |
| G10 | HTTP autoindex | 地址栏 http(s):// （可指向 tools/upload_server.py 本地服务） | 批三 `41-http` |
| G7 | 目录分享（token/二维码/IP 日志） | 分享面板 | 批三 `42-share` |
| G8 | 插件启停（设置→插件） | 设置内截图（需伪造 list_plugins 条目） | 批三 `43-plugins` |

### H. 必须真机的场景（批三，B 方案）

- 原生拖出到资源管理器 / 浏览器上传区（CF_HDROP）
- 「在此处打开终端」真开 PowerShell
- 系统剪贴板互操作（资源管理器 ↔ R-Dir 复制粘贴）
- 真实传输进度条与取消（大文件 copy）
- 无边框窗口拖动 / 双击最大化 / Win 控件
- 应用内更新检查（帮助菜单）

## 执行

```bash
corepack pnpm dev            # vite @1420（终端 A）
node e2e-shots/demo-shots.mjs  # 终端 B；产物 e2e-shots/demo/NN-*.png
node e2e-shots/demo-shots.mjs 03 09   # 只重跑指定场景
```

注意：dev 环境用 corepack pnpm（pnpm shim 损坏）；playwright 走 msedge channel。
