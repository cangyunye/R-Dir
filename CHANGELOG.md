# 更新日志

本文件按版本记录变更。发布时 `release.yml` 的 publish 步骤会自动把对应段落写入
GitHub Release 说明（release notes），因此每次发版前请先在这里补一段。

格式：`## vX.Y.Z (YYYY-MM-DD)`，段落之间用下一个 `## ` 标题分隔。


## v0.61.0 (2026-12-09)

> 新特性：YAML / TOML 树形预览（只读）——复用 JSON 预览的逐级折叠、搜索过滤 / 全树高亮、命中跳转、JSONPath 与复制；YAML 支持多文档与锚点，TOML 日期转 ISO；2MB / 50,000 节点护栏。

- **新特性：YAML / TOML 结构树（v0.61）**——本地 .yaml / .yml / .toml 从纯文本升级为只读结构树：对象 / 数组逐级展开，键 / 字符串 / 数字 / 布尔 / null 分色，容器右侧显示子项数；默认展开深度 ≤ 2 且子项 ≤ 40，支持展开全部 / 折叠全部。
- **搜索与复制**——与 JSON 共用搜索：不区分大小写匹配键与叶子值，默认「过滤」模式只显示命中 + 完整祖先链，可切「全树高亮」；n/m 计数、上/下与 Enter/Shift+Enter 跳转；状态栏显示选中 JSONPath，复制路径 / key / 值 / 子树。
- **格式细节**——YAML 支持多文档（根节点变为数组）与锚点 / `<<` merge；TOML 支持 TOML 1.0 表 / 数组表，日期统一显示为 ISO 字符串。解析失败不影响预览栏：回退原文并提示可选的行列号。
- **原文与高亮**——「树形 / 原文」切换；YAML / TOML 原文通过 highlight.js 渐进语法高亮（加载失败回退纯文本），>256KB 截断提示；复制动作改为「复制原文」。
- **前端接入**——previewKindOf 新增 yaml / toml（置于 isTextLike 之前），browseKindOf 归入文本浏览；PreviewBody 2MB 守卫；居中大窗与浏览模式沿用 JSON 的 4:3 / 宽文本白卡布局。
- **依赖**——新增 `yaml`（多文档 / 锚点 / 错误位置）与 `smol-toml`（TOML 1.0）纯 JS 解析器，均按需进入主包。
- **测试**——新增 config-tree 12 项（YAML 对象/多文档/锚点/BOM/错误行/重复 key；TOML 表/数组表/日期/错误行；建树与循环引用）、StructuredView 10 项（YAML 折叠/搜索/多文档/原文复制/解析失败；TOML 表/搜索/日期/错误行）、PreviewBody 与 previewKindOf 路由，e2e P14（YAML/TOML 折叠、过滤、原文）；vitest 1115 绿，tsc + vite build 通过。

## v0.60.0 (2026-12-08)

> 新特性：Windows 默认文件管理器与 Win+E 接管（HKCU，免管理员）——文件夹/驱动器 open 动词指向 R-Dir、DisabledHotkeys 释放 Win+E 并由全局热键接管、登录自启驻留托盘；所有原始注册表值先备份，设置页一键还原，卸载时自动恢复。

- **默认文件管理器（A 层）**——写入 `HKCU\Software\Classes\Directory\shell\open\command` 与 `Drive\shell\open\command`，从「运行」框、其他应用 ShellExecute、右键「打开」等入口打开目录/驱动器时进入 R-Dir（单实例转发为新标签）。不触碰 `Folder`，避免影响「此电脑 / 控制面板」等虚拟文件夹；Explorer 内部双击导航与任务栏图标仍由 Explorer 处理。
- **Win+E 接管（B 层）**——向 `HKCU\...\Explorer\Advanced\DisabledHotkeys` 追加 `E`（保留用户已有字母），由 `tauri-plugin-global-shortcut` 注册 `Super+E`：按下显示并聚焦主窗。同时写 `HKCU\...\Run` 的 `R-Dir` 项（`"<exe>" --background`），登录后隐藏启动并驻留托盘；关闭窗口 = 隐藏到托盘，保证热键随进程常驻。托盘菜单：打开 R-Dir / 退出（文案随界面语言切换）。
- **完整备份与还原**——原注册表值（存在性 + 原始值）存入 `HKCU\Software\R-Dir\ShellMode`；设置页开关可随时逐值还原，`R-Dir.exe --restore-shell` 作为恢复入口（在 Tauri / WebView2 初始化之前执行，WebView2 损坏时也能恢复），NSIS 的 `PREUNINSTALL` 在删除文件前调用同一恢复流程。便携版移动目录后启动时按 AppliedExe 自动修复注册表路径。
- **默认值**——Win+E 接管默认开启（登录自启后以 `--background` 最小化到托盘）；默认文件管理器（文件夹 open 动词）默认关闭。首次启动只应用一次，用户手动关闭后不再自动打开（`HKCU\Software\R-Dir\Defaults` 的 `WinEDecided` 标记；卸载时随 `Software\R-Dir` 一并清理）。
- **设置页（设置 → 系统集成）**——新增「默认文件管理器」卡片：两个开关、状态文案（已接管 / 未启用 / 被其他程序接管 / 旧路径 / 热键未注册）、重试注册热键、刷新，以及二次确认后「重启资源管理器」（释放/收回 Win+E 所需）。
- **错误与权限**——新增错误码 `SHELLMODE_FAILED` / `HOTKEY_CONFLICT` / `EXPLORER_RESTART_FAILED`（按 `terr()` 契约翻译）；capability 增加 `core:window:allow-hide`；网络/平台无关逻辑保持非 Windows 返回「不支持」。
- **依赖**——`tauri` 启用 `tray-icon` feature；新增 `tauri-plugin-global-shortcut = "=2.3.2"`（锁定在兼容 tauri 2.11 的版本，避免整体升级到 2.13 引起无关锁文件变动）。
- **i18n**——`@rdir/l10n` 升至 **v0.6.24**：v0.6.23 补默认文件管理器 / Win+E 的 23 strings + 3 个错误码（`SHELLMODE_FAILED` / `HOTKEY_CONFLICT` / `EXPLORER_RESTART_FAILED`）× 6 语言，v0.6.24 补托盘「打开 R-Dir」；托盘菜单文案随界面语言切换（`LanguageProvider` 同步 Rust 侧菜单）。
- **测试**——新增 `shellmode` 单测：DisabledHotkeys 列表增删/去重/大小写、状态序列化、Windows 下默认文件管理器写入/还原往返；cargo check 通过（默认 feature）。
- **活动窗格提示（A 方案）**——多窗格时活动窗格不再用「列表四边 1px inset ring + 整窗格投影/上移」，改为路径栏底部 2px 强调色下划线（向右渐隐）：围合描边被头部与分割条遮住后只剩左+下两条边、像输入框，且与拖放 / 同步比对的彩色环撞语义；新提示只占头部、不压内容，按素/雅动画级别淡入淡出，单窗格不显示。

## v0.59.0 (2026-12-08)

> 新特性：搜索结果信息密度——结果行展示大小 / 修改时间，支持排序、大小/时间筛选、同目录分组、结果计数与耗时、↑↓/Enter 键盘导航、最近搜索与全屏预览。

- **新特性：结果行元数据（v0.59）**——当前层、fd 递归、全盘索引三种结果统一在文件名右侧展示大小与修改时间：等宽数字右对齐，目录大小不做递归统计（显示 —），时间复用 `formatTime`（今天内 MM-DD HH:mm，跨年 YYYY-MM-DD）。
- **后端：FindEntry 补元数据**——`find_files` 对过滤后的命中项（≤500）补 `size` / `mtime`（Unix 毫秒，目录 size=0）；全盘索引 `IndexHit` 的 size/mtime 此前只进拖影 `FileEntry`，本次正式上屏；修正 IndexHit 注释中 mtime 单位（秒 → 毫秒）。
- **新特性：排序**——工具栏新增排序下拉：路径 / 名称 / 大小 / 修改时间 + 升序 / 降序，目录始终在前，大小/时间未知值恒排最后，同值按路径稳定兜底；当前层在 200 条截断前排序，排序偏好持久化到 `rfm.search-sort`。
- **新特性：键盘导航**——焦点留在搜索框即可 ↑↓ 选择、PageUp/PageDown 翻页、Home/End 首尾、Enter 打开文件/进入目录、Alt+Enter 定位、Ctrl/⌘+C 复制绝对路径；内容 tab 以 path:line 为行键，同一文件多行命中不会一起选中。输入框内有文本选区时 Ctrl+C 让位原生复制。
- **结果计数与耗时**——状态行右侧显示「找到 N 条」（内容 tab「找到 N 处匹配」），fd / 全盘索引附「耗时 X ms」；加载中 / 出错时不显示，避免旧计数误导。
- **新特性：大小 / 时间筛选**——筛选下拉提供大小（空文件 / ≤1 MB / 1–100 MB / >100 MB）与修改时间（今天 / 最近 7 天 / 最近 30 天 / 今年 / 更早）；目录不参与大小筛选。当前层前端过滤，fd 与全盘索引把区间透传到引擎，**在 500 条截断前生效**（`HitFilter` 出口过滤）；状态行同步显示「筛选：…」。
- **新特性：按目录分组**——fd / 全盘索引结果可切换「分组」：同目录结果折叠到 sticky 组头（目录 + 条数），组间按目录升序、组内沿用当前排序键；组内行不再重复目录，键盘导航顺序与渲染顺序一致。分组偏好持久化到 `rfm.search-group`。
- **新特性：最近搜索**——关闭搜索面板时把当前查询写入对应 tab 的历史（去重、忽略大小写、最多 8 条），空态显示「最近搜索」chips，点击回填并聚焦；支持清除。历史落盘 `rfm.search-recent-name/content`。
- **新特性：全屏预览**——全屏模式下选中结果即在右侧复用 `PreviewBody` 预览（图片 / 文本 / 表格 / 文档卡 / 信息卡），标题栏可切换预览开关；关闭预览只取消选中，不影响结果。
- **i18n**——@rdir/l10n 升至 **v0.6.22**：v0.6.21 +9 strings（排序 / 升降序 / 计数 / 耗时 / 键盘提示）+ v0.6.22 +17 strings（筛选 / 大小时间档位 / 分组 / 最近搜索 / 关闭预览），共 26 个新 key × 6 语言；六包 1513/1513 覆盖；英文搜索面板 e2e 新增排序、计数、筛选与最近搜索断言。
- **测试**——新增 `search-sort` 6 项（目录优先 / 自然数字序 / 未知值最后 / 稳定兜底 / 目录分组 / 不修改输入）、`search-filter` 5 项（大小档位 / 目录排除 / 时间边界 / 未知 mtime / 启用判定）、`search-history` 3 项（去重置顶 / 上限 8 / 不改输入）；cargo 新增 `find_meta_size_mtime`、`find_size_time_filters`（Rust fd 截断前过滤）与 rdir-index `query_size_time_filter`（索引出口过滤）；主库 cargo 354 绿；新增 `search-meta` e2e 4 项、`search-tools` e2e 6 项（筛选 / 时间 / 索引过滤 / 分组 / 最近搜索 / 全屏预览）；vitest 1089 绿，search 系列 e2e（含 filetype / default-engine / drag / ole-fallback）全绿。

## v0.58.0 (2026-12-07)

> 新特性：JSON 树形预览（只读）——默认格式化树、键逐级展开、搜索「过滤 / 全树高亮」保留祖先链、命中跳转、路径/值/子树复制；JSONC 注释与尾逗号宽松解析，2MB / 50,000 节点护栏。

- **新特性：JSON 树形预览（v0.58）**——本地 .json / .jsonc 改为只读结构树：对象/数组逐级展开，26px 行高 + 每层 16px 缩进引导线，键/字符串/数字/布尔/null 分色，容器右侧显示子项数徽标；默认展开深度 ≤ 2 且子项 ≤ 40 的容器（原型口径），支持展开全部 / 折叠全部（2,000 节点上限）。
- **新特性：搜索与祖先链**——搜索键与叶子值（不区分大小写子串），默认「过滤」模式只显示命中 + 完整祖先链，命中以琥珀色 mark 高亮，n/m 计数 + 上/下跳转；可切「全树高亮」保留完整结构、仅高亮命中并自动打开当前命中祖先。树内 Enter/Shift+Enter 跳命中、Esc 清搜索、↑↓←→/Home/End/PageUp/PageDown 导航；Ctrl+F 或 / 聚焦 JSON 搜索；空格仍归应用级预览开关。
- **新特性：原文与复制**——「树形 / 原文」切换：原文为格式化 JSON + 即时 .jv-* 语法色（>256KB 截断提示），解析失败回退原始文本 + 错误条（含可用的行列号）；状态栏显示选中 JSONPath，支持复制路径/key/值/子树，右键菜单复制 key/值/路径/格式化子树/在原文中查看。
- **解析与护栏**——前端 JSON.parse + 建树：BOM 剥离，.jsonc 与带注释/尾逗号的 .json 走等长 JSONC 清洗（字符串感知，错误位置不漂移）；2MB 前守卫回信息卡；50,000 节点 / 深度 512 上限，超限展示已索引部分并提示。
- **前端接入**——previewKindOf 新增 json（置于 isTextLike 之前），browseKindOf 归入文本浏览；PreviewBody 2MB 守卫；居中大窗 JSON 用 4:3，浏览模式沿用更宽文本白卡；新增 --json-* 浅/深两套语法与行状态 token，行悬停/选中跟随主题。
- **测试**——新增 json-tree 20 项（严格/JSONC/BOM/错误行/树索引/默认展开/搜索祖先链/下标不参与 key/过滤与高亮/上限/展示复制/原文高亮转义）、JsonView 9 项（默认树/空容器/折叠/搜索多命中跳转/过滤祖先链/全树高亮/原文/解析失败/复制），previewKindOf 与 PreviewBody 各补 JSON 路由；vitest 全量 1075 绿，tsc + vite build 通过；e2e P8/P9 改为 JSON 树断言并新增 P13（树形/过滤祖先链/全树高亮/原文/树内方向键不穿透文件列表）。
- **i18n**——新增「搜索键或值/过滤/全树高亮/展开全部/折叠全部/复制格式化/复制 key/复制子树/没有匹配的键或值/JSON 解析失败/结构较大…」等中文键，翻译随 @rdir/l10n 下一批 extract/coverage 同步。

## v0.57.0 (2026-12-07)

> 新特性：XML 树形预览（只读）——元素/属性/文本片段、搜索、只看节点、源码切换、右键复制；8MB / 20,000 节点上限，畸形 XML 显示部分树与行号。

- **新特性：XML 树形预览（v0.57）**——xml/xsd/xsl/xslt/xaml/plist/csproj/fsproj/vbproj/vcxproj/props/targets/nuspec/resx/rss/atom/opml/wsdl/xib/storyboard/manifest 等本地文件改为只读结构树：root + 一级默认展开，元素行显示 26px 行高/14px 缩进/子节点数/叶子文本片段，属性作为展开后的 `@name="value"` 子行；`.svg` 继续图片、`.html` 继续文本、`.axml`（Android 编译后二进制 XML）不纳入。
- **新特性：XML 交互**——搜索标签名/属性名/属性值/文本，命中琥珀高亮并自动展开祖先（属性命中会展开所属元素），命中计数 + 上下跳转；「只看节点」隐藏属性与文本；「树 | 源码」切换，源码态逐行高亮并定位解析中断行；右键复制标签名/节点路径/文本/属性值/`name=value`/属性名；↑↓←→/Home/End 键盘导航；20,000 节点上限下按 26px 行高做虚拟滚动。
- **后端：xml_outline**——新增 `src-tauri/src/xml_preview.rs`，quick-xml 0.42 流式解析（已在 calamine/plist 依赖树中，直接声明不新增 crate）；复用 `text_diff::read_local_text_display` 的 UTF-8/UTF-16/GBK 解码、二进制拦截与 8MB 上限；不做 DTD 实体展开、不访问网络。上限：20,000 节点 / 深度 128 / 64 属性/节点 / 属性值 1KB / 文本 2KB；超限只标记 truncated。畸形 XML 返回已解析部分树 + `issue {kind,line,message}`，二进制/超大/IO 失败返回带 issue 的空结果。
- **前端接入**——`previewKindOf` 新增 `xml` 类型（放在 `isTextLike` 之前），`browseKindOf` 归入文本浏览；`PreviewBody` 8MB 前守卫回信息卡；居中大窗 XML 用 4:3，浏览模式沿用文本白卡（更宽）；源码态按需 `read_text_file` 懒读，避免 outline 携带整份 XML 放大 IPC；新增 `--xml-tag/attr/value/text/punct/selection/hit/warn/error` 浅深两套主题 token。
- **Web 桥**——`web/bridge.rs` 增加 `xml_outline` 只读分发表项与命令清单锚点，`rdir-web` 与桌面同能力。
- **测试**——Rust `xml_preview` 10 项（嵌套/属性/文本/CDATA/实体/未知实体/畸形部分树/二进制/UTF-16/空白折叠/非绝对路径/序列化 camelCase），合并 v0.56.1 后 cargo 全量 352 绿；vitest 新增 `XmlView` 5 项 + `PreviewBody` XML 2 项 + `previewKindOf` 门控，合并后全量 1043 绿；e2e preview 28 绿（含 X1 manifest 树/属性/源码懒读、X2 畸形 XML 部分树 + 行号）。
- **i18n**——随 @rdir/l10n **v0.6.18** 发布：+47 strings × 6 语言（XML 预览工具栏/状态栏/右键菜单/空态、v0.56 CSV 截断提示、v0.56.1 跨窗格比较提示），1440 strings / 31 errors 全量覆盖；六包 meta 0.1.x +1。
## v0.56.1 (2026-12-07)

> 修复：Ctrl+Shift+D 跨窗格两选；SFTP → 本地粘贴同名冲突确认。

- **修复：Ctrl+Shift+D 支持跨窗格两选**——左右分屏各选一个文件后按 Ctrl+Shift+D，可直接跨窗格打开文本比较；数量不足、选中三个条目或选中文件夹时不再静默，改为提示具体原因。新增 `compare-pick` 纯函数与 `compare-shortcut` e2e 覆盖。
- **修复：SFTP → 本地粘贴同名冲突确认**——粘贴到本地前新增 `sftp_scan_download_conflicts` 扫描远程源与本地目标同名冲突，复用 ConflictDialog 支持覆盖 / 全部覆盖 / 改名 / 停止；`sftp_download_to` 支持显式落点名 `name` 与 `overwrite`，不再静默追加 " (n)" 后缀；自输改名撞本地已有条目提前报错，避免静默覆盖；web 桥同步注册。
- **测试**——vitest 1035 通过；cargo 342 通过（9 ignored）；compare e2e 6 项、preview e2e 9 项通过。

## v0.56.0 (2026-12-07)

> CSV / TSV / Tab 表格预览（默认 UTF-8、GBK 自动回退）+ 数字外观对齐、解析缓存与预览上限；修复表头列与数据列错位。

- **新功能：CSV / TSV / Tab 表格预览**——csv/tsv/tab 不再走纯文本，复用现有表格视图：表头、筛选、行号、选区复制、密度、拖选自动滚动全部可用。单文件 50MB 前端守卫，行窗 500 行懒加载。
- **编码与分隔符**——默认严格 UTF-8（去 BOM），失败自动回退 GBK；兼容 UTF-16 BOM。`.tsv/.tab` 固定 Tab，`.csv` 在前 32 条记录中嗅探逗号 / Tab / 分号 / 竖线。支持引号包裹、字段内换行、`""` 转义与 CRLF，畸形引号容忍。状态栏显示实际编码（如 `CSV · GBK`）。
- **数字外观对齐**——分隔文本中规范整数/小数右对齐 + `tabular-nums`；`00123`、`+1`、`1,000`、`12%`、`1e5` 保持左对齐。仅影响展示，原值/复制/导出不变。
- **解析缓存**——分隔文本按「路径 + mtime + 长度」缓存 4 个文件 / 约 64MB；缓存解码全文、分隔符、行列统计与每 500 行起始偏移，翻窗最多回扫 499 行，文件改动自动失效。
- **预览上限**——窄表最多 5000 行（10 个 500 行窗）；宽表按约 20 万单元格折算（256 列约 1000 行），到顶停止续载并提示「完整内容请用外部应用打开」，避免大表全量进内存。
- **修复：表头列与数据列错位**——`colsTpl` 使用 `ch` 单位，表头 grid 继承 16px 而值行 `text-xs` 为 12px，同一 `Nch` 解析出的列宽不同；表头补 `text-xs` 后列起点/列宽完全对齐。
- **测试**——vitest 1025 通过；cargo 341 通过（表格 8 项：编码/分隔符/引号换行/前导零/块索引/缓存失效）；preview e2e 9 项通过（新增 CSV 表格预览与表头对齐回归）。

## v0.55.1 (2026-12-07)

> 修复：右键二进制 / Office 文件仍出现「用 Visual Studio Code 打开」快捷项。

- **修复：右键 xlsx / docx / zip 等二进制或 Office 文件仍显示「用 Visual Studio Code 打开」**——该快捷项（条目菜单固定行与常用工具条 VSCode 磁贴）此前只看「打开方式」插件开关与路径类型，不看文件类型，任何条目都会出现。现按 `filekind` 分类放行：目录、文本、代码与未知扩展名保留（目录 = 作为工作区），图片 / 音视频 / 压缩包 / PDF / 可执行文件 / Office 文档（doc/docx/xls/xlsx/ppt/pptx…）一律隐藏；CSV / SVG 虽被归到 sheet / image，内容本身是纯文本仍放行。常用条过滤后若无其它工具则整条不渲染，避免只剩「＋」。新增 `canOpenAsText` 纯函数 + `quickToolsForEntry` 过滤函数，单测 8 条覆盖文本/Office/图片/压缩包/大小写/CSV-SVG 例外。

## v0.55.0 (2026-12-06)

> 系统原生文件图标（Word/Excel 等取系统关联应用图标）+ xlsx 表格预览（calamine 只读解析、多工作表、六格式复制）+ 表格预览交互对齐 table_view_demo（搜索/密度/行列选/键盘/状态栏/浅深双配色/胶囊滚动条）+ 浏览模式顶栏按类型分工具条 + 全屏键位统一 mod+Enter + 预览窗口 i18n 补齐。

- **新特性：系统原生文件图标**——文件列表/画廊/预览头/拖影等 15 处消费点改走系统关联图标：docx/xlsx/pptx 等显示 Word/Excel 等真实应用图标（SHGetFileInfoW + 系统图像列表 JUMBO 256px 提取，无原生 256px 图标的类型回退 48px），exe/msi 按文件取真实图标；伪扩展名基线比对识别「系统无关联」并回退内置自绘图标；图标磁盘缓存 7 天 TTL（改文件关联后自动重取）；设置 → 外观新增「文件图标：系统原生/内置」开关（默认原生）。
- **新特性：xlsx 表格预览**——xlsx/xlsm/xlsb/xls/ods 在预览栏/居中大窗/浏览模式内直接出表格（calamine 只读解析，仅表格内容）：多工作表页签（隐藏表标记）、首行作表头开关、500 行窗懒加载 + 虚拟滚动、类型化单元格渲染（数字右对齐 / 日期着色 / 错误值红标）；右键与工具栏「复制为」CSV / TSV / JSON / YAML / Markdown / HTML（CSV 字符串一律双引号、数字/错误裸值、日期 ISO——类型可辨且 Excel 与数据库导入均兼容；JSON/YAML 保类型与表头键）；Ctrl+C 快速复制选区，完成经左下角操作气泡反馈。
- **改进：表格预览交互对齐 demo 原型**——列字母+列名一体 sticky 表头、角格全选 / 列头点选整列 / 行号点选整行（行号列横向冻结）、方向键移动活动格 + Shift 扩展、搜索过滤（已载行子串匹配，过滤态复制 = 选区 ∩ 可见行）、舒适/紧凑行密度、状态栏选区摘要（A2:C4 · N 个单元格）+ 行列数/只读提示、斑马纹与悬停行高亮、活动格 ring。
- **改进：表格浅/深双配色 + 手动切换**——弃主题 token，自带两套固定调色板（对齐 demo：浅色白底玉青 accent / 深色墨底薄荷绿 accent），默认跟随应用深浅主题；工具栏太阳/月亮钮可临时覆盖，覆盖为会话级、应用主题切换即回归跟随（修复「点过一次就再也不跟随」）；透明轨道 + 5px 圆角胶囊滚动条（hover 渐变主题强调色），scrollbar-gutter: stable 防过滤行数变化时左右抖动；Firefox 以 scrollbar-color 兜底。
- **改进：浏览模式顶栏按类型分工具条**——图片（含无扩展名嗅探命中）保留全套旋转/翻转/适配四模式/相册面板；视频/音频预留空槽（未来播放控件）；文本 / Word(PDF/PPT) / Excel / 其他类型不再出现图像按钮（Excel 自身工具条在表格预览内）。图片专属快捷键（Ctrl+←→ 旋转、1/2/3/5/6 适配、H/V 翻转、−/+ 缩放）仅图片类型生效；导航键与 G 相册面板全类型保留。
- **改进：全屏键位统一 mod+Enter**——批量改名 / 比对窗口最大化从 F11 与 mod+shift+F（mac 上 F11 被系统吃掉）统一为 ⌘↩ / Ctrl+↩，与搜索面板全屏键位一致，按钮 title 同步。
- **i18n**：预览窗口补译（DocCard「首页缩略图」说明、表格预览全部新串：搜索/密度/选区摘要/复制反馈/隐藏工作表等）；复制格式名精简为 Markdown / HTML。随 @rdir/l10n **v0.6.17** 同批发布——六语言 1393 strings / 31 errors 全量覆盖（表格预览全部文案、浏览模式分型提示、DocCard 补译），本版安装包即包含全部译文。
- **修复**：web 桥 copy/move 收尾帧缺任务 id（emit_transfer_end 五参签名后 web 桥调用点漏改，web feature 编译破损）；表格预览配色不随应用深浅主题同步。
- 测试：vitest 1009 绿（SheetView 10 + sheet-serialize 18 + NativeFileIcon 5 + browseKindOf 七类等）；cargo 337 绿（sheet_preview 4 + native_icon 3）；preview e2e 24 绿（S1–S7：表格渲染 / 六格式复制 / 搜索过滤 / 类型工具条 / 主题同步）；web 桥覆盖审计过。

## v0.54.0 (2026-12-06)

> 任务面板化（多任务进度卡片）+ 压缩包查看插件（zip/tar 窗口化浏览）+ 快捷键一览弹层 + 预览展示模式二选一（侧边/居中 A4）+ Git 命令输出窗口（流式/可最小化）+ 浏览模式工具条（ImageGlass 式十钮）+ 新建标签页贴标签尾部 + 操作气泡去边框挪左下角。

- **新特性：任务面板**——左下角新增浮动任务卡片（取代旧状态栏单槽传输指示）：标题「任务」+ 任务计数 + 可折叠药丸；每个任务一行，行内「复制/移动/上传/下载 X 到 Y」标题（发起时登记源/目标展示名，任务 id 只随事件帧下发、按 phase+首帧 FIFO 配对，配对失败退化为旧阶段文案）、进度条（文件数 + 当前文件字节折算）、字节/速度行（字节逐帧累积 + EMA 估算速度，后端无总字节契约、多文件任务按已发现字节估算）；多任务并发各自成行（旧单槽会互相覆盖）；逐任务取消（复用 cancel_transfer / cancel_http_download 路由）；完成行 1.5s 自动清除、失败/已取消停留 4s；压缩等无 id 帧并入匿名槽位。**根因修复：传输收尾帧此前均缺任务 id（emit_transfer_end / emit_sftp_transfer_end / extract 收尾）——旧单槽 UI 靠覆盖侥幸显示完成态，面板化后原行永远收不到 done 卡转圈；本期全量补 id + 前端无 id 收尾帧按 phase 兜底配对**。本期仅取消，暂停/继续待后端补暂停标志后接入。状态栏左段回归通知/错误/路径。
- **新特性：压缩包查看插件（内置 id "archive"，默认开启）**——zip/tar 系双击应用内浏览，不再落到系统关联压缩软件：小体积（≤16MB）内嵌预览栏只读浏览器，大体积独立浏览窗口（GitLog 同款最大化模态，内部以 `zip://<压缩包路径>/内部目录` 寻址导航：面包屑/上级/当前目录过滤）。窗口支持**单文件/多选解压**（extract_archive 增 only 条目过滤参数）、**压缩包内删除条目**（目录含后代）与**添加本地文件**（撞名先确认再覆盖）——两者均全量重写 + 原子替换实现，护栏：含非 UTF-8 原始名（GBK 等本地编码包）拒绝编辑（重写会把名字按 UTF-8 重编码）、>512MB 拒绝；重写走任务面板（phase compress）可取消。选中条目 ≤10MB 文本/图片在窗口右栏/内嵌卡底部直接预览。AES 加密包列表即需密码（zip 9 读取器限制，NEED_PASSWORD 契约就地密码行，会话内记忆）；ZipCrypto/WinZip AES 均支持。rar/7z 本期不接入（双击维持现状）；停用插件即回退系统关联。后端新命令 zip_list / zip_read_file / zip_delete_entries / zip_add_files（web 桥接，读/写权限按 `@read` / `@write` 标记分权，插件门禁同 Git 范式）。
- **新特性：快捷键一览**——F1 或 ⋮ 菜单「快捷键一览」打开只读键位表弹层：与命令面板、设置 → 快捷键同源（keymap ACTIONS 注册表 + bindingOf 当前生效键位，含自定义改键，改键后即时刷新）；7 分组按行数贪心均衡拆两列；Esc / 再按 F1 关闭；改键仍在设置 → 快捷键。
- **新特性：预览展示模式二选一**——侧边拉门 / 居中 A4 大窗（210/297 比例，图片按自然宽高比自适应，内容区 clamp 高 88% / 宽 90%，最小宽 320）；设置页可切换，居中态头部一键切回侧边。
- **新特性：Git 命令输出窗口（流式）**——右键拉取仓库 / 推送到远端：确认后窗口**启动即开**，输出经后端 run_git_streaming（stdout/stderr 双线程按行读，字节行防撕裂多字节）逐行经 `git-output` 事件实时流入（SSE 式），启动即回显命令行区分「已启动、远端无响应」；约 10 行可视高度、右侧滚动、自动滚底、一键复制全部输出；**最小化到任务面板**成行可随时重开，完成 6s 自动清除。GUI 命令走流式，web 桥仍一次性填充。
- **改进：浏览模式工具条（ImageGlass 式十钮）+ 专属快捷键**——顶栏三栏网格（左=文件名截断 / 中=工具条恒居中不随文件名长短漂移 / 右=计数+操作）：左转/右转90°、水平/垂直翻转（显示态变换，不写文件）、适配窗口/填满窗口/适配高度/适配宽度（PreviewFitMode 五模式，cover 修正为保持纵横比）、相册面板开关（G）、全屏移除（capability 放行后仍无效，待查机型差异）；数字键 1 实际大小 / 2 适配宽度 / 3 适配高度 / 5 适配窗口 / 6 填满窗口、H/V 翻转、Ctrl+←/→ 旋转、−/+ 缩放、F11 全屏——仅浏览模式生效（capture+弹层栈顶守卫，全局零冲突）。缩略图条横向滚动条隐藏（滚轮横移保留）。
- **改进：操作气泡去边框 + 挪左下角**——提示卡去掉 info 蓝边与 error 红边（保留三层贴边柔和阴影 + 主题阴影垫底），从屏幕中央挪到左下角任务面板上方自适应堆叠（面板实高 ResizeObserver 上报）。
- **改进：新建标签页按钮贴标签尾部**——「+」从右上角常驻区移到最后一个标签右侧（浏览器式）；双通道点击与空白拖拽区保留。
- **修复：复制到盘根目录报错误导**——io_hint 拒绝访问提示区分两大真实来源（目标目录需管理员权限 vs 只读/锁定占用），不再误导为占用；normalize_dest 裸盘符目标 "C:" 规范化为 "C:\\"（Win32 盘相对路径写入位置不可预测），copy/move/plan/scan 六入口统一收口。
- **i18n**：@rdir/l10n v0.6.16——v0.54 全批次 +52 strings × 6 语言（任务面板/压缩包查看/快捷键一览/Git 输出窗口/浏览模式工具条）+2 errors（ARCHIVE_DISABLED / ARCHIVE_TAR_READONLY）；孤儿键清理与多行键字面转真换行归一；keys.txt 1320→1368 strings（extract-keys LITERAL_PROP_FILES 增补 src/components/TaskPanel.tsx）。新增键清单见 docs/l10n-v054-pending-keys.md。
- 测试：cargo 全量 330 绿（archive.rs 9 项 + normalize_dest/提示文案）；vitest 970 绿（TaskPanel 9 + ZipBrowseDialog 8 + GitOutputDialog 7 + BrowseMode 工具条键位 6 + computeImageLayout 6 + PreviewBody archive 分支 4 等）；e2e 全绿（zip-browse 6 含 tar.gz 应用内打开与流式最小化重开、task-panel 6、git-panel 拉取输出窗口断言、preview P4 更新）。

## v0.53.1 (2026-12-05)

> 修复：仓库子目录中文件级 Git diff 的两种空结果误报「Unrecognized diff content」，以及磁盘文件名与 git 追踪名大小写分歧时日志 / 差异静默为空。

- **修复：子目录文件 diff 报「Unrecognized diff content」**——两种合法空结果被当解析失败：①提交内容与比较端一致时 git diff 合法输出空串（文件日志「与当前比较」且工作区未再改动的常见场景）；②二进制文件 diff 只有一行 "Binary files … differ"。现分别渲染「两个文件相同，无差异」空态与二进制提示，其余仍保留解析错误。
- **修复：磁盘文件名与 git 追踪名大小写分歧时日志 / 差异静默为空**——win/mac 大小写不敏感文件系统上磁盘名（readme.md）与追踪名（README.md）常见大小写分歧，git pathspec 树匹配按字节比较整段落空。文件 diff 走 :(icase,literal)（--follow 不支持 icase，文件日志空结果时用 git ls-files 解析追踪拼写重试一次）；文件路径统一在后端剥成相对浏览目录的 pathspec（前缀比较忽略大小写）。
- 测试：vitest 910 绿（TextDiffDialog 增空结果三态 3 条）；用户真实仓库（中文子目录 + 大小写分歧）web 模式探针 6 项 ALL PASS。

## v0.53.0 (2026-12-04)

> 搜索类型过滤贯通三引擎 + Git 集成插件成长为一个完整的操作面（日志 / 提交 / 拉取推送 / 任意提交比较 / 详情列表状态角标）+ SFTP 建连可取消 + 插件更新模块 + 侧栏分组折叠 + 操作气泡 iOS 卡片化 + 六语言补全。

- **新特性：搜索类型过滤**——搜索面板新增「类型」下拉（全部 / 文件夹 / 文件 / 图片 / 视频 / 程序）：当前层前端过滤，fd 递归与全盘索引引擎传参贯通（find_files 增 is_dir/exts 白名单参数；索引查询期 exts 过滤，Contains/Glob/Regex 三路径，500 截断前生效，不动快照 schema）；filekind 契约三引擎共用；状态行类型标注；不持久化（打开重置全部）。
- **新特性：Git 集成插件**——状态栏分支芯片（当前分支 / 未提交改动数 / 领先落后上游）；目录右键查看 / 切换分支（脏工作树先确认，冲突由 git 安全中止）。
- **新特性：Git 操作面补全**——目录右键新增 Git 日志 / 与提交比较… / 拉取仓库 / 推送到远端 / Git 提交…；文件右键新增拉取最新版（fetch + 从上游恢复该文件）/ 恢复 HEAD 版本 / 文件 Git 日志（--follow 跨重命名）/ 与提交比较此文件…（双列选基线与目标 commit，默认 HEAD ⇄ 工作区）；非 git 仓库右键不显示 Git 入口。**Git 日志面板**：左栏提交列表（虚拟滚动 / 过滤 / 加载更多），右栏提交详情 + 「该提交变更 ⇄ 与当前比较」切换 + 变更文件列表，点文件直接进文本比较视图（复用现有 diff 渲染）；文件模式直显该文件在各提交的变更。**提交面板**：已暂存 / 未暂存 / 未跟踪三组变更，勾选即暂存 / 取消暂存，双击预览单文件 diff，填写信息提交。**详情列表状态角标**：每行名字右侧显示 git 状态字母（M 修改 / A 新增 / R 重命名 / ? 未跟踪，配色区分），子目录内改动聚合标注到目录行，随刷新与 Git 操作即时更新。危险操作（恢复 HEAD / 覆盖式拉取）一律先弹确认；全部命令走 web 桥（桌面 / 浏览器双模式可用，read-only 服务端拦写）。
- **新特性：插件更新模块**——官方注册表清单（plugin-registry.json）+ GitHub Release 更新检查（每平台独立校验清单）+ 设置页一键安装 / 更新。
- **新特性：SFTP 建连可取消**——连接框连接中「取消」/ 关闭 / 点遮罩即刻关框（实测 ~50ms）并掐断在途握手；建连整体 30s 时限，半死对端不再永久挂起（侧栏一键重连 / 会话恢复同步受益）；握手期不再占住会话池锁（黑洞地址此前把其他服务器的连接卡 20.6s → 现 360ms）。
- **新特性：侧栏服务器分组折叠**——点分组头折叠 / 展开，状态跨重启保留；拖拽换组 / 右键重命名不受影响。
- **改进：操作气泡 iOS 卡片化**——rounded-xl 大卡 + 着色圆形图标槽 + 阴影分层 + backdrop-blur；粘贴成功补发「已粘贴」气泡（此前仅状态栏进度）；素 / 雅动效接入；宽度贴合内容、配色接主题 token 随调色盘同步。
- **改进：Dialog 弹层纳入素 / 雅动画体系**——素模式即刻卸载，雅模式纯 fade 同长同曲线，消除双层错拍拖尾。
- **修复：ureq 启用 tls feature**——全项目 HTTPS 不可用的既有隐藏 bug（插件更新检查等网络功能此前静默失败）。
- **修复**：树形图子目录内改名不刷新（childrenMap 缓存失效键改路径 + mtime 联合）；搜索拖拽真机加固（OLE 失败立即回落页内指针链，应用内拖拽永不因原生层故障失效）；批量改名最大化按钮归位；F2 / Enter / 快捷比较对树形图嵌套子项生效；操作气泡卡片三回归（宽度贴合 / 配色接主题 token / 边缘阴影）。
- **i18n**：@rdir/l10n v0.6.13——Git 全功能与新增界面六语言补全（两批次 +95 keys + 4 个新错误码；commit / pull / push / staging 等术语对齐各语言开发者惯用口径）。
- 测试：cargo 全量 319 绿（新增 git 解析器 / 校验器 26 项：porcelain -z 两种字段序 / GBK 输出解码 / 根提交 parents / 路径与提交信息校验）；vitest 906 绿（Git 三面板 12 + 状态映射与防抖 7 + 搜索类型 / 树形图 / 拖拽等既有覆盖）；e2e 300+ 绿（git-panel 8、i18n-en Git 菜单英文、搜索类型、树形图嵌套改名、OLE 失败回落、SFTP 挂起取消等新用例）；真机假仓库 web 模式冒烟 34 项 ALL PASS（真实 git CLI 全链路：日志 / diff / 提交 / 恢复 / 文件级拉取，本地提交不推送）。

## v0.52.1 (2026-12-02)

> SFTP 两处修复：GBK 文件名全链路保真（删除 / 改名 / 复制不再「文件不存在」）+ 跨服务器复制大文件「中转数据不完整」修复。

- **修复：SFTP GBK 中文文件名无法删除**——文件名在 SFTP 协议里是任意字节，GBK 编码的中文不是合法 UTF-8，此前 NAME 报文解析走 `from_utf8_lossy`：列表显示成 U+FFFD 乱码，删除 / 改名时把这串按 UTF-8 编码发回服务器，与原始字节不符 → 「文件不存在」。现在 NAME 解析保留原始字节：会话内按「展示路径 → 原始路径字节」登记（list_dir 逐条目登记，realpath / 建删改 / 上传 / 改名收尾维护），路径操作（stat / opendir / 删 / 建改名 / open 下载上传 / statvfs）按登记还原请求字节；未登记回退「父目录原始字节 + UTF-8 子名」，整链未登记回退 UTF-8。展示名对非 UTF-8 字节按 GB18030（GBK 超集）解码，列表与重命名界面显示正确中文。新增集成用例：向远端注入 GBK 字节文件名 → 列表解码正确 → stat / 删除 / 改名按原始字节全链路成功（本机 sshd 真跑）。
- **修复：跨 SFTP 服务器复制「中转数据不完整」**——流式中转的读端为治「短读留洞」从实得位置补发 READ，但补发范围会与窗口里已发出的后续 READ 重叠：对按内部缓冲上限整段短读的服务器（Windows OpenSSH 等），大于 128KB 的文件重叠段字节重复交付，交付 / 确认字节数永远对不上 stat 总长 → 复制报「中转数据不完整」（小文件正常、大文件必现）。现按**覆盖区间**对账：交付前裁掉已覆盖部分（同字节去重），越过 stat 总长的部分丢弃，收尾校验区间并集恰好铺满 [0, 总长)——源文件传输中被截断等情况显式报错，绝不静默交付残缺数据。
- 测试：Rust +4（GB18030 名字解码 / raw 路径解析回退 / 覆盖区间裁剪合并 / GBK 名注入 list-stat-remove-rename 集成）；全量 cargo test 281 绿（本机 sshd 激活时 SFTP 集成真跑：GBK 链路 + 流式中转 300KB + 8MB 流水线上传 4.7MB/s）；default / no-default / web+sftp+share / web+index 四 feature 组合编译过。

## v0.52.0 (2026-12-01 覆盖重发)

> 批量改名 + 树形列表视图 + 标签方案三选一 + 文件占用检测四大功能，剪切置灰、链接图标换新与一批体验修复（快速连钻真因 / 解压撞名覆盖确认）；依赖 @rdir/l10n v0.6.11（1183→1217 strings 六语言）。本次覆盖重发追加：名称展示三优化（悬停同排完整名 / 大图标重命名置顶 / 列表重命名框按内容扩宽）与退出确认 footer 多语言单行。

- **详情/树形：截断名悬停在同一行浮出完整名**——v0.34 的行内完整名提示坐标未按根 zoom（默认字号 15px 即 1.15385×）折算，fixed 浮层被再次放大后偏到目标行右下方（看起来「跑到别的行」）；现按根 zoom × 窗格 zoom 折回布局像素，悬停 1 秒完整名精确压在原名称行上（未截断不提示）。
- **大图标：重命名完整名压在其他图标文件名之上**——重命名项置顶（z-30），扩出格子的输入框不再被 DOM 靠后的图标（含文件名）盖住；输入框改不透明底色（覆盖基础 Input 的 dark:bg-input/30 半透明），扩出部分不会透出邻格文件名。
- **详情/树形：重命名框按内容扩宽**——长名不再被名称列裁切：输入框宽度按 canvas 量出的文本宽自适应，下限保持原名称格内容宽（短名观感不变）、上限到行右缘（按 zoom 折算为布局像素），可盖在大小/修改时间/类型/权限列之上完整显示；不产生横向滚动，relative + z-20 + 不透明底保证压住后续列；重命名期间隐藏名称后的药丸标签（避免被挤出格宽）。
- **退出确认对话框：footer 多语言单行**——卡片 360→480px，三按钮去掉钮内键位后缀（Esc / Ctrl+C / Ctrl+S 收进下方 10px 提示行，文案复用既有翻译不新增语言包 key），七语言（中/繁/英/德/西/日/葡）实测三钮均在一行、提示行不折行；取消由无边框 ghost 改中性描边钮，不保存改红色描边标示「丢弃已保存会话」的破坏性语义；窗口窄于 520px 才回落换行兜底。
- **批量改名**——多选（框选 / Ctrl 多选）右键「批量改名…」、右上角 🔧 工具菜单、命令面板三入口。左规则面板（查找替换 / 前后缀 / 连续编号起始+最少位数 / 保留原文件主名）+ 右统计（参与 / 待改名 / 冲突）与每页 20 条可翻页预览表（原名 / 变更后 / 状态）；来源可选「所选条目」或「当前目录按特征匹配」（通配符 / 正则 / 包含文本，含隐藏文件开关）；执行逐行翻转成功/失败（失败按错误码翻译），撤销仅窗口内（关窗即弃，不写全局操作栈）；新名校验区分目标平台——Windows（非法字符 / 结尾点空格 / 保留设备名 / 大小写不敏感冲突）vs Linux·SFTP·NFS（区分大小写）；窗口最大化 F11 / ⌘⇧F（同比对工具）；作用域快捷键 ⌘/Ctrl+Enter 执行、+Z 撤销、PgUp/PgDn 翻页、Esc 关闭。本地 / SFTP / NFS 全后端支持。
- **树形列表视图**（第三视图模式，段钮 / Alt+3 / 菜单切换）——访达式行内展开目录树：子目录首次展开懒加载（list_dir 逐级拉取），26px 行高虚拟滚动，右键 / 拖拽 / 框选 / QuickJump / 重命名与详情列表完全对齐；嵌套子目录文件点击可预览（stat_entry 异步取真实元数据，超大门槛判定用真值）；支持标签标记与剪切置灰；F11 最大化同款。
- **标签方案三选一**（设置 → 外观）——彩色圆点（现状）/ 细竖条（3px 图标同高）/ 药丸标签（浅底同色文字、多标签折叠 +N 悬停展开全部）；仅详情列表与树形列表生效（大图标与标签视图恒圆点）；标签重命名后标记名称实时跟随（修复药丸 / 色点恒显示预设名不跟随）。
- **剪切置灰（Windows 语义）**——Ctrl+X 后剪贴板 op=cut 的条目半透明（多选整批），复制覆盖 / 粘贴 / 清空自动解除；置灰派生自剪贴板状态无独立开关；详情 / 大图标 / 树形三视图生效。
- **链接图标换单环蓝渐变稿**（用户指定生成稿：去白底 / 去水印 / 清残线 / defringe，四尺寸 16/32/128/256 重制，深浅主题无白晕）。
- **新功能：文件占用检测**——删除 / 移动 / 改名遇到被占用文件时不再只有一句报错：右键新增「查看占用」（本地条目），详情对话框逐路径列出占用进程（名称 / PID / 命令行），行内「结束进程」走危险二次确认后 kill 并自动重探；删除 / 移动 / 改名失败统一产出 IN_USE 错误码并自动弹占用详情。三平台探测：Windows（独占打开试探 + Restart Manager 列进程）/ macOS（libproc）/ Linux（/proc）；目录占用（Windows Restart Manager 不支持）与「无法确定进程」各有兜底文案；macOS / Linux 打开句柄不阻断删除，附提示说明。
- **修复：快速连击进入深层目录卡死（真因修复）**——真因是 WKWebView 只在第 2 击派发 dblclick 事件，快速连击后序号 >2 永不触发，双击打开静默失效；详情 / 大图标 / 树形三视图改为按连击序号判定意图（偶数击打开、同一行 450ms–3s 慢速二击改名、合成事件只选中），不再依赖浏览器 dblclick。附带：换目录导航清空旧目录残留行 + 加载横条 + 导航期间列表禁点降透明（useStaleListing 渲染期同步判定）；撤掉排查期间基于错误假设加的目录缓存 / 单击预取 / 悬停预取（ee6b084 回退，保持零缓存语义）。
- **修复：解压撞名静默编号**——解压目标目录已有同名条目时，旧版静默生成「名字 (1)」编号改名；现在按 EXTRACT_CONFLICT 错误码弹「解压目标已存在」覆盖确认（覆盖解压 / 取消），确认后整包覆盖解压；改名冲突错误同步契约化（EXISTS|同名条目已存在：{name}），批量改名行状态按码翻译。
- **开发诊断：导航诊断浮层 NAV DEBUG**——dev 构建常驻左下角（正式包 localStorage 设 rfm.debug-nav=1 开启）：当前路径 / 加载状态 / 原始输入事件流（按下·单击·双击·连击序号·目标行）/ 加载决策留痕（新加载·同路合并·取消旧路径·完成·失败），快速连钻类问题自查用；只读不拦截操作，文案过 t() 六语言。
- **修复：长翻译下对话框按钮溢出**——退出确认 / 删除确认 / 冲突裁决 / 应用确认四处 footer flex-wrap（整钮折行右对齐，按钮自带 whitespace-nowrap 不再溢出卡片；本次重发将退出确认进一步改为 480px 卡片 + 键位提示副行，七语言恒单行，见上方条目）。
- **依赖**：@rdir/l10n v0.6.9→v0.6.11（strings 1183→1217、errors 22→24，check-coverage 六包全绿）——v0.6.9：+61 keys（标签方案 / 树形列表 / 批量改名含校验原因 10 条 t() 化）；v0.6.10：+3 keys + EXTRACT_CONFLICT 错误码（解压撞名批次）；v0.6.11：+31 keys + IN_USE 错误码（导航诊断浮层 18 + 文件占用 13）。
- e2e：批量改名 3 用例（执行撤销全链路 / 目录匹配翻页 / Windows 非法名）+ 剪切置灰 + 树形嵌套预览 + 快速连钻（3 层×400 条大列表 120ms 延迟压力，details+tree）+ 解压撞名覆盖确认 + 连击风暴回归 + 无横线断言；tauri-mock 增 /mock/bulk 25 条翻页夹具与 /mock/deep 3 层×400 条连钻压力夹具；vitest 增 batch-rename 纯逻辑单测 17 例（规则管线 / 三平台校验 / 匹配模式）+ 连击序号判定 5 例 + 诊断浮层快照稳定回归 2 例，全量 867 单测 / 266 e2e 全绿。覆盖重发追加：vitest +2（RenameInput growInRow 宽度/层级/不透明底），e2e 新增 name-display.spec.ts 5 例（详情悬停同排 / 根 zoom × 窗格 zoom 右窗格 / 详情扩宽完整显示 / 树形悬停+撑满行 / 大图标层级命中）与 quit-dialog.spec.ts 1 例（七语言 footer 同行/描边/红色/不溢出/提示单行），tauri-mock 增 /mock/longnames 长名夹具；vitest 869 全绿、tsc 0 错。

## v0.51.1 (2026-11-24)

> v0.51.0 体验补丁：SFTP 分组候选下拉主题化 + 语言包 v0.6.8（设置面板动画开关与无效路径报错的非中文界面翻译补齐）。

- **SFTP 连接对话框分组候选改主题化 combobox**——v0.51.0 的分组候选枚举用 datalist 原生下拉，白色气泡与主题不符；对齐地址栏补全风格（bg-popover + shadow-elevate + bg-accent 高亮），↓↑ 导航 / Enter 选中 / Esc 关闭 / 点击外收口；候选 = 现有分组名去重、排除当前输入、保持侧栏首现序。
- **语言包 v0.6.8（i18n 补齐）**——「动画效果 / 朴素 / 优雅 / 说明句」4 keys 回归六语言（v0.51.0 恢复动画级别设置面板时欠账，非中文界面此前回退中文）+ 磁盘卷用量「已用 {used} / {total}（{pct}%）」（v0.51.0-pre 欠账）+ NO_SUCH_PATH 错误码六语言（无效路径报错翻译）；keys.txt 重提取 1117→1122 strings、errors 22，check-coverage 六包全绿。回退中文不受影响，非中文界面观感补齐。
- **搜索剪枝 Windows 系统目录（回收站）**——内容搜索/「搜索（当前层）」递归进入 `$RECYCLE.BIN`/`RECYCLER`/`System Volume Information`（不以点开头，躲过 ignore/walkdir 的 hidden 过滤——只认 `.` 前缀不看 DOS hidden 属性），已删除文件被当普通内容搜出来；`search.rs` 新增 `is_system_junk_dir` 名字级剪枝（大小写不敏感）递归前整棵跳过、`find.rs` 同款 `filter_entry`；全盘索引走 indexer 自己的排除清单不受影响；Rust 单测两例（含开启「显示隐藏」的盘根递归场景）。
- **地址栏兼容 scp 式 sftp 写法**——直接输 `127.0.0.1:/home/user`（不带协议/端口/用户名）即归一 `sftp://127.0.0.1/home/user` 弹连接框预填主机/端口/根目录（用户名留待补填）；`user@host:/abs` 同样支持；单字母盘符段不误伤（`C:/Users`、`D:/home` 仍是本地路径）；`parseSftpAuthority` 宽松化允许无 user@（id 恒不与已连接 id 冲突）；`normalizeScpLikeSftp` 接入地址栏预检（避免 statPath 误报「路径不存在」）与 navigate 全入口兜底；TS 单测十例。
- e2e：连续新建文件夹用例 `test.slow()` 加固（慢 runner 上改名提交后列表更新偶超 5s 默认断言窗，CI 实测一次 flaky）。

## v0.51.0 (2026-11-24)

> v0.51.0-pre 预发转正：mac 体验批次（缩放动画/链接类型与图标/动画开关回归）+ 拖拽收尾与导航体验修复。含一处架构性回退：macOS 原生拖出真机崩溃回退 HTML5（拖到废纸篓暂不可用，Rust 侧实现保留待定位）。

- **修复：剪切到另一目录后源目录不刷新**——粘贴收尾历来只刷目标窗格；watcher 的变更事件被自变更静默窗口吞掉且同签名只发一次不再补发，源目录列表永久陈旧（「再次剪切发现文件已不存在」）。现在粘贴收尾收集「真删了源」的条目（本地 move / 同服务器 sftpMove / 覆盖合并删源），按被移走条目的父目录匹配其余窗格**直接重读**写入列表——非活动但可见的源窗格立即更新（refreshKey bump 只在被激活时才触发重读，不够）。
- **修复：重命名起手文字「微微移动」**——基础 Input 的 `md:text-sm` 在 md+ 媒体查询里覆盖 text-[13px]（tailwind-merge 视为不同 variant 两个都保留，样式表顺序决定实际 14px），改名文字 14px vs 名称 13px = 字形变大 + 基线差；内联样式钉死 13px/20px。附带大图标模式 24px 输入框替换 ~14px 标签行加 `-my-[5px]` 让框中心对齐标签行中心（DOM 实测偏差 0.15px）。
- **修复：重命名初始选区排除扩展名**（访达/资源管理器语义）：最后一个「.」之前为主名选区；目录、无扩展名、隐藏文件（点在串首）整串全选；详情行/大图标/搜索行三挂载点全覆盖。
- **修复：跳转到无效路径不再「只变更路径栏、列表空白无提示」**——`list_dir` 统一导航接口三后端按码产出 `NO_SUCH_PATH|详情`（本地 ENOENT / SFTP SSH_FX_NO_SUCH_FILE / NFS NFS3ERR_NOENT 同契约，nfs-sidecar 插件进程错误串原样透传，契约跨进程成立）；前端 `isNoSuchPathError` 按码判定后回滚路径栏与历史到上一有效目录 + 报错浮层；其余失败（权限/断连）保持原位便于恢复后原路径重试；smb/nfs/http 不可达 ≠ 不存在，不误回滚。
- **修复：linux/mac 符号链接目录双击跳转**——后端 DirEntry.metadata 不穿透链接，指向目录的链接 is_dir=false、is_symlink=true，双击此前落入「系统打开」既不跳转也无反馈；现在 statPath 探测分流：目录链接应用内直接路径跳转（read_dir 跟随目录链接），文件链接/断链维持系统默认打开。
- **优化：macOS 窗口缩放动画随素/雅分级**——无边框窗口（decorations:false，无 Titled styleMask）的 toggleMaximize 走 tao `setFrame:display:animate:` 且 animate=YES：AppKit 自带动画 ~0.4s（「右上角放大/还原太慢」根因，tao 0.35/0.37 两版行为一致）。新增 `window_toggle_maximize`：素=animate:NO 瞬时一步到位；雅=NSTimer 150ms easeOutCubic 步进插值（60fps 主线程直驱不经 IPC，中途再次点击从当前位置无缝续走，结束自回收）；还原帧本地持久。右上角按钮与双击标题栏两入口共用 `window-commands.ts` 分发。
- **优化：「动画效果」开关回归设置面板**（v0.49 曾收进代码仅留 localStorage 隐藏键）：素/雅分段控件恢复「外观」区（颜色模式之后、主题包之前），恢复 props 与 changeAnimLevel（落盘 + 根属性 + anim 模块镜像三处同步），说明文案按 v0.49.1 语义更新（雅不受系统减弱动态影响）。
- **优化：详情模式表头「名称」对齐到名称文字上方**——表头贴列左缘（8px）vs 名称文字被图标推到 32px 起，表头与内容错位；名称表头加 pl-8 缩进，DOM 实测对齐后偏差 0.016px。
- **优化：SFTP 服务器分组候选枚举**——连接对话框分组输入挂 datalist：现有分组名去重（排除空=默认组）供下拉候选，仍可自由输入新组名；顺序与侧栏分组一致（清单首现序）。
- **新类型：符号链接「链接」+ 锁链图标**——filekind 新增 link 类（第 14 类）：类型列/属性栏/属性对话框统一显示「链接」（六语言包已有词条零新增），类型排序自动归组，预览走 info 卡；图标用用户提供的 3D 锁链设计图加工四规格 PNG 资产（16/32/128/256，边界洪泛+孔心种子洪泛透明化孔洞与背景、水印擦除、小尺寸加锐化、内容缩到画布 80% 与其他文档图标视觉尺寸对齐，浅/深底验证）。
- **macOS 原生拖出的尝试与回退（已知事项）**——确认 WKWebView 的 HTML5 uri-list 拖出是纯文本载荷（不会转成 file-url/filenames pasteboard 类型：Finder 只收文本剪辑、Dock 废纸篓拒收，「拖到废纸篓无效」的真正根因，URI 百分号编码修复不动它），实现 NSDraggingSession 原生拖出（NSURL file URL + Move|Copy|Generic，objc2 定义 NSDraggingSource，命令阻塞至 endedAtPoint 对齐 Windows OLE 语义，拖回本窗口走 WKWebView 的 HTML5 drop 合成 + nativeDragOut 会话分流）。真机拖动即 objc 崩溃退出（未定位到具体调用点），已按用户要求回退启用路径：mac 恢复 HTML5 拖出（应用内拖拽恢复正常；拖到 Dock 废纸篓仍不可用），Rust 侧实现与命令保留但不再被前端触发（canNativeDragOut 恒 false），重启用前必须先真机定位崩溃点。Windows OLE 拖出不受影响。
- e2e：新增 optimizations-52 六用例（symlink 双击跳转/无效本地路径回滚/同路径刷新原位报错/sftp 无效路径回滚/分屏剪切源窗格立即更新/i18n 兼容）；tauri-mock 对齐真实契约（list_dir 缺路径按码 reject 裸串、symlink 夹具镜像真实后端 is_dir=false、stat 跟随链接语义）；i18n 六语言用例的菜单分组标签断言收窄到 menu 内（链接行类型列同词不再撞 strict 匹配）。回归：vitest 832 + e2e 259 全绿；tsc 0 错；cargo check default/nfs/sftp 组合全过。
- 已知事项（语言包仓库）：待补回「动画效果/朴素/优雅/雅：菜单展开、拖拽反馈与动效平滑跟手；素：全部瞬时（原始行为）」4 个 UI key（v0.6.6 随面板移除而删，本版恢复面板）+ errors 表新增 NO_SUCH_PATH 码；查不到翻译自动回退中文不阻塞发布。


## v0.50.1 (2026-11-22)

> 本版为 v0.45–v0.50 六版本全量代码评审（P0/P1/P2）的修复批次：性能、安全、正确性与维护性，无新特性。评审发现的 P0 一项、P1 五项全部修复；P2 主题（落盘暂存/门禁宏化/feature 门控/池锁/批量收集）与前端体验件（轮询剥离/分区拆分/zoom 归口）一并落地。

- **修复（P0）：全盘索引快照自反馈循环**——`persist` 把快照写在默认索引根（C:\）内的 `%APPDATA%\com.rfm.app\index\`，而监视事件回调不看路径一律置脏：每次「有变更的重扫」写盘 → 3s 安静期后重扫必然检测到自家写盘 → 再写盘……以 quiet_ms 为周期永不收敛（持续 CPU + ~150MB/轮写放大 + SSD 磨损，「增量重扫零成本」从不成立）。三处收口：监视事件按路径过滤（配置目录内事件不置脏，空 paths 不吞）、生效排除清单追加配置目录（与 env 推导排除同口径不计指纹）、增量直出路径 `emit_children_from_old` 补排除检查并一次性清旧索引残留条目（该路径此前不查排除，残留条目 mtime 每次被写盘更新仍会反复误判变更）。附带回锁定收敛性：排除后首轮清残留、之后排除目录内写盘恒 `None`、真实变更照常检出。重扫窗口的置脏改 CAS 语义（扫中到达的事件不再被无条件清掉，窗口内变更下一轮即补）。
- **SFTP 上传全量暂存化**——旧实现覆盖上传 OPEN 即 `FXF_TRUNC` 截断目标本体：写失败/取消残留 0 字节空文件甚至内容消失，且放大扫描与落盘间的 TOCTOU 窗口；`abort_upload` 对任何写循环错误无条件删远端目标。现在上传一律先落同目录 `.rdir-<pid>-<序号>.part` 暂存名（与中转 B 端 .part 同款命名），成功后 `rename_over`（posix-rename）原子替换；失败/取消只清暂存名，目标原内容全程完好。附带语义：上传落到「指向别处的符号链接」上改为替换链接本身而非穿透写目标（粘到这个名字 = 这个名字变成粘的内容，不再静默改写链接目标处数据）。真机集成测试新增三段断言：取消覆盖上传目标内容完好（PRECIOS）、成功覆盖内容替换且无 .part 残留。不支持 posix-rename 的服务器在落地瞬回退「删目标+改名」（上传已成功、窗口极短、无内容损毁面）。
- **修复：同服务器剪切目录的「覆盖=递归合并」契约断裂（数据丢失面）**——复制路径的目录覆盖走中转递归合并，剪切路径却走 `sftpMove`→posix-rename：目录覆盖非空目录必回 ENOTEMPTY 而失败，且此前 `drilledTypeClashes` 的类型冲突预删除已先动手——落「目标侧文件已删、粘贴失败、源还在」中间态。现在剪切+目录+覆盖裁决改走中转递归合并（与复制语义一致），成功后删源保剪切语义；文件源维持原子替换；目录改名裁决落新名后 rename 正常。真机双机验证（WSL x86 OpenSSH + 树莓派 Kali ARM64）各 11/11 断言全过：合并结果（keep 保留/文件覆盖/类型冲突预删除后落为文件）+ 源目录删除 + 全程无中间态。
- **rename_over 的 FAILURE 不再回退删目标**——v0.44 把 FAILURE 与 OP_UNSUPPORTED 同等对待（防御「个别非 OpenSSH 服务器对未知扩展名回 FAILURE」的猜测，无实证），但 FAILURE 同样是 EXDEV（跨挂载点）、权限等真实错误的回复：回退「先删目标再 rename」在这类错误下目标被毁、操作失败、无补偿。现在回退仅限 OP_UNSUPPORTED，FAILURE 返回带可诊断提示的清晰错误（可恢复可见 vs 静默破坏不可逆）。附带改正 stat 注释（SSH_FXP_STAT 跟随符号链接，不跟随的是 LSTAT）。
- **卷分类换 GetDriveTypeW**——旧分类是字母序启发（C 以下=removable 其余=fixed）：D: 上的 USB/光盘、Z: 等映射网络驱动器全被当 fixed 纳入默认全盘索引（SMB 目录 mtime 不可靠使剪枝失效，几 TB NAS 首建小时级），且 2s 轮询的卷监视对断连网络盘每轮 metadata 阻塞数秒。现在走真实类型查询（`DRIVE_*` 常量归 `Win32::System::WindowsProgramming`，Cargo.toml 补 feature）：network/optical 新分类自动排除出默认索引；映射网络盘不再做存在性探测（断连盘显示在侧栏、点击报错，换取轮询零阻塞）；本地盘保留 metadata 门控防幽灵盘符。
- **索引快照反序列化加固**——load 侧编码配置与 save 逐项对齐（`with_fixint_encoding` + `allow_trailing_bytes`：`bincode::options()` 缺省 varint，不显式对齐会把存量快照全部解爆、静默退化为每次启动全量重建）+ `with_limit(bytes.len())` 把所有声明长度钉在文件实际大小上（损坏/伪造文件的巨大 Vec 长度前缀在分配前被 SizeLimit 拒绝——切片路径本有 SliceReader 越界检查与 serde 1MB 预分配上限兜底，此 limit 是面向未来换流式 reader 的显式契约）+ 文件大小 2GB sanity check。回归测试锁定伪造长度前缀拒绝与 save/load 编码一致性。
- **web 桥只读门禁宏化**——写类命令清单（WRITE_COMMANDS）此前靠手工维护黑名单（注释自认「漏登记=只读模式出现写通道」）。现并入分发表宏：每条命令强制 `@write|@read` 标记（新增命令必须表态），`is_write_command` 由宏从同一来源生成——两类漂移面（写命令漏登记、清单含未桥接命令）被构造性消灭。口径收紧：服务器凭据库改动（保存/导入/删除/分组/主密钥）纳入只读门禁（导出落用户指定路径原本就是写类）。
- **全盘索引编译期 feature 门控**——`index = ["dep:rdir-index", "dep:notify"]`（default 含 index，发行形态不变）：不需要全盘索引的构建不再编译 rdir-index crate + notify + indexer.rs（对齐 sftp/share/nfs-sidecar 的既有拔出模式）。模块/命令/插件注册按 cfg 裁剪；web 桥 index_* 命令桩返回 `INDEX_DISABLED` 码化错误；顺带修复既有缺口——v0.44 新增的 `sftp_relay` 一直没进 web 桥桩清单，无 sftp 构建自该版本起编译失败。四组合编译验证（default / no-default / web+sftp+share / web+index）。
- **性能**：①`scan_conflicts` 不再持全局 SFTP 池锁做网络级扫描（池锁是全部 SFTP 命令的单一串行点——持锁扫描会把并发传输全部卡住；现内部每个远程操作即取即放）；②全量索引并行遍历的收集从「每条目一次全局 Mutex push」改为每线程本地批量收集、线程收尾一次合并（百万条目量级收集阶段不再跨核串行化，锁次数=每线程 1 次）；③索引查询的 `ci_contains` hay 侧小写展开进调用方复用缓冲——同一查询数万候选从每候选一次堆分配变为每查询一次；④`env_exclusions` 从每 2s 轮询重算（最多 8 个 env 路径 stat，指向断连网络路径时每轮阻塞）改为后台线程启动时算一次；⑤内容搜索排除 glob 去冗余（无 `/` 的模式此前同时编译 `p` 与 `**/{p}` 两条——GlobSet 逐一尝试，模式翻倍即开销翻倍；实证 `**/` 零路径段语义覆盖根层级后删除裸模式）；⑥忽略正则单次编译（`(?i:...)` 内联作用域替代「先编译验证再 expect 重编译」）。
- **前端性能**：①搜索面板索引状态行剥离为自管轮询子组件——灯钮点亮期间 2s 轮询此前把整面板（含至多 500 行结果）全量重渲染；②dropBadge（外部拖入落点确认徽章）坐标移出 React state：ref 命令式直写 + 内容按 key 去重 + layout effect 补挂载初值——悬停目录行期间 App 整树重渲染消除（与自家「over 高频不进 React」架构注释对齐）；③大图标挤开预览跨槽位短路——目标槽未变（光标在格子内移动）跳过 `computeSlotShift` 的 O(n) 占用表重建（shiftKey 去重此前只防渲染不防计算）。
- **维护性/清理**：设置面板全盘索引分区拆为自管子组件（状态/轮询/预设整体下沉，主组件瘦身 ~400 行）；roots 配置归一（去重 + 嵌套根剔除 + 盘根 `C:\` 尾杠保留——`C:` 是「该盘当前目录」语义不能去）；`measureZoomRatio` 从 hook 文件归口 `lib/zoom.ts`（纯 DOM 工具错放 + 三套量法散布的公共件收口）；persist 旧三处 loader（tagNames/fileTags/customQuick）补形状校验对齐新键口径；SearchPanel 指针链拖拽卸载兜底清理（拖拽中关面板不再残留 window 监听/userSelect/会话）；RenameInput canvas 量测上下文会话级复用（拖选期间逐 mousemove 新建 canvas → 会话一次）；SettingsDialog 索引配置读取补 `??` 兜底对齐邻行；删除死代码（`EngineState::is_empty`）。
- 测试：cargo 主 crate 272 + rdir-index 25（含新增快照暂存化三段断言、伪造长度前缀拒绝、save/load 编码一致、自反馈收敛性、roots 归一）+ web 桥 5（宏化后写标记断言扩至凭据库口径）+ vitest 815 + tsc 0 错 + 全量 e2e 255；真机：SFTP 上传/取消/覆盖经本机 sshd 真跑，剪切目录覆盖合并经 WSL+树莓派双机 22/22 断言。已知既有项：rdir-index rescan 系两测在 NTFS 上间歇假红（mtime 快照量化，交错 A/B 二分证明与本版改动无关，已建档跟踪）。

## v0.50.0 (2026-11-20)

- **搜索结果可左键拖动**：搜索面板（Ctrl+F / Ctrl+Shift+F）结果行直接拖动——拖到窗格 / 目录条目 = **复制**（Alt=移动，走 transferPaths 冲突管线全套），右下角临时浮现的**垃圾箱** = 删除到回收站（手势直删不弹确认，Ctrl+Z 可撤销；会话含 sftp/nfs/http 远程路径时垃圾箱禁用——回收站是本地文件系统概念），拖动期间搜索面板整体隐藏（`invisible` 不卸载：visibility:hidden 不参与 `elementFromPoint` 命中、下方窗格露出可投放），**收尾（复制/删除/取消）一律恢复搜索窗**，删除完成后结果行乐观移除（fd/全盘索引/内容三套结果集；当前层结果经窗格刷新派生）。
- **取消三通道（按键可达性分层）**：①OLE 原生拖拽（Windows 本地路径）期间页面收不到键鼠事件——Esc 取消走系统既有 `QueryContinueDrag`，**右键取消为本次新增原生能力**（`drag_out_files` 加 `cancel_on_right_button` 参数，`DropSource::QueryContinueDrag` 在标志开启且 `MK_RBUTTON` 按下时返回 `DRAGDROP_S_CANCEL`；仅搜索拖拽传 true，窗格文件拖拽行为不变）；②页内指针链（Windows 虚拟路径 / e2e 旗标）Esc / 右键即时取消（window 捕获监听，右键 `preventDefault` 不弹菜单）；③**右上角「四分支+中心圆」取消投放区**作为按键不可达时的视觉兜底（OLE 拖拽中页面收不到键盘，把文件拖到取消区松手即取消）。取消按键场景隔离：会话期间面板自身的 document 捕获 Esc 处理器让位（Esc = 取消拖拽而非关面板），全局 keymap 因 `searchOpen ∈ modalActive` 本就暂停，未拖拽时右键菜单零影响。
- **三路拖拽载体（对齐 FileList/IconGrid 既有模式）**：Windows 本地真实路径 → 原生 OLE CF_HDROP 拖拽（`setTimeout(0)` 先渲染隐藏态再发起；应用内落地由 App 拖放事件收口，promise 兜窗外松手——有目标接收=复制完成、无目标=取消）；Windows 虚拟路径 / e2e 旗标 → 页内指针链（引擎 A 式窗口鼠标链 + 本地拖影）；macOS/浏览器 → HTML5 `file://` uri-list。
- **实现**：新增 `src/lib/search-drag.ts` 会话模块（SearchDragSession + 悬停/收尾订阅广播——OLE 拖拽期间 zone 悬停只能由 App 侧解析 Tauri 事件坐标后通报面板渲染；`finishSearchDrag` 恰好收尾一次，App 拖放事件与 OLE promise 兜底竞态安全；`resolveSearchDropAt` 先认 `[data-search-drop]` 专属投放区〔禁用态垃圾箱按取消〕再回落 `drop-target.ts`）；`rootZoomFactor` 从 App.tsx 提为 `src/lib/zoom.ts` 公共工具（body 级 portal 拖影同款根 zoom 折算）；App 原生/HTML5 拖放事件加 search 会话分流（垃圾箱=删除、取消区=取消、窗格/目录=复制），拖影内容按会话条目回查（搜索行不在窗格条目表）+ 提示行令牌（「松开删除」「松开取消」，渲染处翻译）。
- **i18n**：新增中文源串 8 个 × 六语言全量补齐（拖到这里取消/松开取消/拖到这里删除/松开删除/不可删除/松开取消拖拽/松开删除到回收站（Ctrl+Z 可撤销）/回收站仅支持本地文件），回收站术语对齐各语言既有口径（trash/Papierkorb/ゴミ箱/lixeira/papelera/資源回收筒）；**R-Dir-L10n v0.6.7**（+8 keys，1109→1117 strings，check-coverage 六包全绿 1117 strings / 21 errors，meta 0.1.x +1），主仓库依赖 bump `@rdir/l10n#v0.6.7`；英文渲染 e2e 实测（取消区/垃圾箱随语言切换）。
- **修复：真机 OLE 拖拽的应用内投放（复制/垃圾箱删除）全部落空**——drop 处理器里 `queryModifiers()` 是异步 invoke，其命令要等 `DoDragDrop` 返回才能执行；而 `dragOutFiles` 的 promise 在 `DoDragDrop` 返回后先完成 → `finishSearchDrag` 恢复面板 → 晚到的落点解析 `elementFromPoint` 命中的是【已恢复的可见面板】→ 恒 null → 既不复制也不删除（取消路径正常：Esc/右键由原生侧直接收尾不走此链）。修复 = 落点解析在 drop 处理器内【同步】完成（此刻面板仍隐藏、zone 仍在 DOM），垃圾箱/取消区不需要 Alt 同步收尾，复制/移动仅 Alt 操作类型走异步（解析结果已先行捕获）。取证链：CDP 起拖 + 原生侧临时 auto_drop 仪表驱动真实 DoDragDrop 模态循环——修复前 `落点解析 kind=null target=null`，修复后 `kind=trash`/`target=pane1@目录行`、复制落盘、回收站删除生效、面板恢复与行移除正确。
- **修复：详情列表模式方向键无法上下移动**——方向键选中移动只在大图标网格实现过（IconGrid `moveFocus`），详情列表的 `handleListKeyDown` 只处理单字符键（拉起快速定位）、`e.key.length !== 1` 直接 return，↑/↓ 从未生效。现补齐：↑/↓ 在排序表上移动选中（越界夹取；无选中时 ↓ 到首项 / ↑ 到末项），滚动跟随由既有 ensureVisible effect（primary 依赖）自动完成；输入框/重命名框聚焦时不劫持（光标移动优先）。配套修复「Esc 关搜索面板后焦点落在 BODY、方向键要再点一下行才能用」：closeSearchPanel 关闭后把焦点归还活动窗格列表体（对齐 Radix Dialog 焦点归还语义）。
- **SFTP 目标磁盘满：分级警告 + 远端空文件清理**——此前本地→SFTP 上传写失败（磁盘满）只透传服务器原始错误（OpenSSH 把 ENOSPC 归入 SSH_FX_FAILURE 且部分版本不带文本，用户只见「failed」），且 OPEN 即 FXF_TRUNC 截断/新建远端文件，失败后残留一个 0 字节空文件。现在上传写循环失败统一走 abort_upload 收口：①关闭句柄并删除远端残留（与取消路径既有行为一致）；②磁盘满两级判定——先按状态文本匹配（no space left / disk quota / quota exceeded 等，跨服务器通用），FAILURE 码位再用 statvfs@openssh.com 查目标目录可用空间 <4MB 兜底；③命中则报「目标磁盘空间不足，上传已中止并清理远端残留文件（SFTP：原始错误）」。本地→SFTP 失败时本地文件本就不动（剪切在成功后才删源），与预期一致。覆盖 upload 与 SFTP↔SFTP 中转 upload_pipe 两条链路。
- **修复：搜索拖到窗格空白 / SFTP 窗格不复制（窗格级投放语义修正）**——沿用了普通拖拽的「同窗格窗格级投放=无操作」判定，但该判定前提是拖拽源=窗格当前目录；搜索结果（尤其全盘检索）父目录 ≠ 冻结窗格目录，同窗格投放同样是跨目录复制（本地→SFTP 窗格=上传、SFTP 结果→本地窗格=下载），被旧判定整类跳过。修正：窗格级投放一律进目标窗格当前目录，仅「目标目录 == 被拖文件父目录（自复制）」视为无目标（searchTargetValid 统一过滤：不亮提示条、不投放、面板恢复）；本地→SFTP 窗格走 transferPaths 上传管线（磁盘满警告/残留清理同步生效）。目录条目落点行为不变。
- 测试：vitest +9（会话单次收尾/悬停广播/落点解析）；e2e 新增 `search-drag.spec.ts` 7 例（旗标强制指针链 + 真鼠标序列：起拖隐藏与 zone 出现/拖影跟随、目录复制落地、垃圾箱删除与行移除、Esc 取消〔且不关面板〕、右键取消〔不弹菜单〕、取消区、空白取消、单击/双击/右键回归）。**e2e 前置坑**：启动 splash（z-9999 覆盖层，1100ms 卸载）会吞掉 mousedown——用例必须先等 splash 消失，否则拖拽链路整体不启动且回归用例假绿。

## v0.49.1 (2026-11-17，覆盖重发)

- **修复：侧栏「服务器拖到分组」在 Windows 自 v0.34.0 起静默失效**——根因链：89f136c 的原生拖放接管（`tauri.windows.conf.json` `dragDropEnabled: true`，资源管理器拖入即复制的根基）让 wry 接管 WebView2 的 OLE 拖放后，HTML5 `dragover`/`drop` 事件不再进页面（App/FileList/SplitView 三处既有注释均记录），而侧栏服务器换组（v0.31）是全应用最后一条未适配的纯 HTML5 内部拖拽链——dragstart 能触发但分组头永远收不到投放，松手落进 Tauri 原生 drop 因 paths 为空被 no-op；Chromium e2e 不受 `dragDropEnabled` 影响所以一直假绿（功能仅 v0.31–v0.33 存活 9 天）。修复照抄 SplitView 窗格头既有方案：服务器行改指针事件驱动，在源行/命中分组头上合成同一套 DragEvent（dragstart → dragover/dragleave → drop → dragend，落点命中 `elementFromPoint().closest("[data-server-group]")`），既有 HTML5 处理器零改动；仅在 `canPointerDnd()` 为真时启用（native-drag.ts 新增窄谓词 = 原生拖出探测成功〔真实 Windows 应用〕或 e2e 逃生舱旗标 `rdir.e2e.force-native-drag`，不并入 `canNativeDragOut()` 以免翻转文件拖拽分支），macOS / web / e2e 默认照走真 HTML5。补齐窗格头范本缺的两档保险：Esc 可取消、失焦清理；起拖源行半透明 + 全局 grabbing 光标；指针捕获把松手落点收回源行的收拢 click 加抑制（防拖完误触「连接」，下一宏任务复位）。
- **修复：详情列表重命名光标态按拖被「文件拖动」劫持**——v0.49 BUG2 的「重命名会话 `draggable=false` 关源」硬化只加在 IconGrid，FileList 行 `draggable="true"` 无条件写死：输入框内光标态（无选中）按拖时 Blink 沿祖先链找到 draggable 行起原生拖拽，框内拖选变整行文件拖动（真壳 `Input.setInterceptDrags` 取证：dragstart 触发、选区纹丝不动）。RenameInput 光标态早退分支注释「原生行为即正确」的结论来自 CDP 探针——CDP 鼠标不走拖拽状态机，该结论在有 draggable 祖先时失效（v0.49 真硬件鼠标探针只覆盖了 IconGrid）。修复 = FileList 行对齐 IconGrid 补 `draggable={renaming?.path !== entry.path}`（按行精确关源），光标态按拖回归原生文本选择（复跑取证：dragstart 3→0，拖出 [1,6] 选区）。
- 测试：e2e 新增 `server-group-drag.spec.ts` 3 例（旗标强制指针链 + 真鼠标序列：换组主路径 / Esc 取消还原 / 拖后收拢 click 不误触连接）与 `rename-caret-drag.spec.ts` 1 例（setInterceptDrags 断言 0 dragstart + 拖出非空选区）；全量 vitest 806 / e2e 245 全绿；侧栏拖拽换组经真机（Windows 原生壳）人工复验恢复。
- **修复：「雅」不再被系统「减弱动态效果」静默压制**——Windows 关闭「动画效果」（设置 > 辅助功能 > 视觉效果）或经远程桌面连接的机器，WebView2 会向页面报告 `prefers-reduced-motion: reduce`；v0.49.x 按无障碍惯例把该信号折算回「素」，导致这类机器上**任何构建都没有动效**（用户在其他机器实测：全新安装 v0.49.0/v0.49.1 依然毫无动画）。现改为：**雅 = 无条件生效**，素 = 唯一关闭途径（隐藏键 `rfm.anim-level-v2=plain`）；JS 折算（lib/anim）与 CSS 的 reduce 强制归零/`no-preference` 包裹全部移除。取而代之，行为门禁的「素」由 e2e mock 预置承担（`RDIR_E2E_ANIM` 环境变量可切雅），动画接线的正验由 anim-level / 挤开位移两套件继续跑真动画。CDP 取证：生产壳内模拟 reduce 后 `enter` 动画仍运行（0.15s）。
- 测试：vitest +1（系统 reduce 不再折算级别）；e2e mock 新增动画级别预置与 sessionStorage 豁免旗标（「默认雅」用例走真实无键路径）；全量 vitest 806 / e2e 241 全绿。

- **修复：面板时代残留的动画级别持久化值把用户静默钉在素模式**——v0.49.0 前设置面板短暂存在过「动画效果」开关，期间点击「朴素」会持久化 `rfm.anim-level=plain`；v0.49.0 该开关收进代码（默认雅）并移除面板后，旧残留值既被静默继承、又无任何 UI 可改回——表现为安装 v0.49.0 后毫无动效（「像开关没打开」）。修复：持久化键换为 `rfm.anim-level-v2`，**旧键整体作废不做值迁移**（当时的素/雅只是临时对比开关而非正式偏好），所有用户回到默认雅；隐藏紧急退路改用新键（直写 `rfm.anim-level-v2=plain` 后刷新）。localStorage 取证：安装版 WebView2 leveldb 内实测存在 `rfm.anim-level` 的 plain/elegant 多条历史写入。


## v0.49.0 (2026-11-14)

- **大图标框选两根因修复**：「起不了框」= `startRubber` 的 `target===currentTarget` 严格门被 IconGrid 全尺寸内层 relative div 拦死，图标间缝隙/边缘全部起不了框（唯一可起框面只剩内容下方空白条）——引擎新增可注入 `isBlankPress` 空白判定，IconGrid 按「target 不在条目内」判空白（缝隙/边缘可起框，按在图标上仍走「选中+拖拽候选」访达语义）；FileList 同样注入，一并修掉虚拟滚动 padTop/padBottom 垫高 div 盖住行间行下空白导致详情列表空白处同样起不了框的既有缺口；`grid-label-full` 悬停浮层补 `pointer-events-none`（此前把按压区延伸进格子下方缝隙）。**配套 portal 事件回归修复**：菜单挂 body portal 但 React 组件树上是列表子节点，菜单内 mousedown 沿组件树冒泡进 `startRubber` 被 closest 空白判定误判 → 菜单组一展开选区即被清空（Z2 多选压缩挂）——`startRubber` 补 `currentTarget.contains(target)` DOM 路径校验，portal 事件一律拒绝。**「画的框错位」**：框选矩形坐标 = 视觉像素直接写进 zoomed 子树的布局像素，被根 zoom×窗格 zoom 整体放大（1.15385 时 400px 偏 461px），命中测试自洽所以「选中的图标跟手、画的框歪」——画框前按有效缩放比折算（探针子元素量法，每手势量一次），命中测试保持视觉空间；附带修复 `slotAt` 的同族 zoom 混算（槽位随索引漂移，slot5 算成 6）。
- **大图标重命名拖选硬化**：发行等同代码真 WebView2 取证（CDP 场景矩阵 + `Input.setInterceptDrags` 拖拽拦截）证实 v0.48 路由机制完好，本次补两处残余缺口——行级按压路由打 `dataset.rdirPressed` 标记、重试聚焦链据此跳过 `select()`（焦点竞争窗内右键菜单改名 → 立即拖选的锚点重置守卫，v0.48 只修了框内路径）；重命名会话中条目 `draggable=false` 彻底关掉原生拖拽来源；e2e 补大图标 F2 后立即拖选 / 格右缘路由 / 图标区路由三用例。
- **素/雅动画级别（默认雅）**：**雅** = 默认——苹果式丝滑动效，`--rdir-anim-dur(180ms)/--rdir-anim-ease` 驱动（组件引用变量、零 JS 分支），覆盖右键菜单折叠组展开（grid 0fr→1fr + 淡入）、菜单弹层入场（fade+0.97 缩放+4px 下滑，退出动画维持不做——FocusScope 抢焦问题）、拖拽拖影显隐与挤开位移过渡；**素** = 全部瞬时（历史行为）。开关收进代码、设置面板不出现（当前可开关项量级还少）：`rfm.anim-level` localStorage 键保留作隐藏紧急退路（直写 `plain` 后刷新即回素），`document.documentElement[data-anim]`（CSS 侧 portal 弹层同效）+ `lib/anim` 镜像（JS 路径）同 state 写两侧；`prefers-reduced-motion` 恒优先于设置。
- **拖拽拖影升级 + 落点确认**：拖影从文字 chip 升级为 Explorer 式堆叠卡——首项类型图标 + 文件名主卡、后层至多 2 张堆叠、数量徽章 + 操作文案（Alt=移动态）；引擎新增 `onDragActiveChange`（仅起拖/操作切换/结束上报，逐帧链路不进 React）。**落点确认**：大图标拖到文件夹图标上拖影内直接显示「复制/移动到「XX」」；文件夹 ring 高亮保留。引擎 `onDragStart` 入口 `defaultPrevented` 早退（外部否决不杀自研引擎 A）。素/雅两态都有拖影，雅加平滑过渡。
- **修复原生拖拽悬停坐标错位（zoom≠1 实测暴露）**：Windows 原生拖放（CF_HDROP 回落本窗口）的 Tauri 拖放事件坐标此前「÷DPR ÷根 CSS zoom」双重折算——`elementFromPoint` 要的是视口 CSS 像素（=物理÷DPR，与 getBoundingClientRect 同一视觉空间），多除 zoom 把解析点按 1/zoom 拉向窗口原点（zoom=1.38462 实测：光标在 Cargo.toml 未出本行、上方第 3 行的 src 目录被高亮）；drop 坐标同错会投错目录。修复 = 只 ÷DPR。
- **原生/HTML5 拖拽会话应用自绘跟手拖影**：Windows 原生拖放时 WebView2 区域内系统拖拽影像不可见（实测「毫无抓住的感觉」）——应用发起的原生/HTML5 会话自渲染 Explorer 式拖影（与引擎 A 同款视觉），位置命令式驱动（over 事件高频不进 React），内容按 paths/op/落点去重重渲染；外部拖入（资源管理器 → 应用）保持落点徽章（固定复制语义）。
- **雅·挤开位移动画（大图标特有）**：单选拖拽悬停空白时，被越过的占用图标沿行主序链实时推移一位（FLIP transform + `--rdir-anim-dur` 平滑过渡），松手按**插入语义**落位——预览与落位共用 `computeSlotShift` 纯函数，预览即终态、松手零跳动；素/多选拖拽维持 v0.27「找空位」语义（有意分叉，注释写明）；自动排列开启时不做槽位预览。
- **排序方式冲突确认（用户问询答复）**：详情列表拖拽 = 复制/移动，行顺序恒由排序方式决定，与拖拽零冲突；大图标已有手动摆放槽位机制（自动排列关闭时），挤开动画与之整合；详情列表无插入语义故不做假挤开动画（如需真插入需新增「手动排列」排序项，另行立项）。
- **i18n**：R-Dir-L10n **v0.6.6**（bump `#v0.6.5 → #v0.6.6`）——开关收进代码后移除设置面板 4 keys（「动画效果」「朴素」「优雅」+ 说明句），保留拖拽落点确认「复制到「{name}」」「移动到「{name}」」（v0.6.5 批次 +6，另移除拖影升级后失配旧键「复制 {n} 项」「移动 {n} 项」）；check-coverage 六包 1109 strings / 21 errors 全绿。
- **性能**：新对比套件 `e2e/perf-anim.spec.ts` + `tools/perf-anim-report.md`（合成目录 200/1000/4000 × 素/雅 × 五场景，rAF 帧时/longtask/JS 堆）——拖拽三场景素/雅均满帧（p95 16.7ms、零 longtask），雅动效零可测开销；S1 菜单 toggle 的 longtask 为 Radix 菜单挂载本身成本（两态都在，后续优化项）；真机 WebView2 进程级 CPU/GPU 采集待解锁后补测。
- 测试：vitest 792→815（框选门控/zoom 折算、路由标记与 select() 守卫、DragGhost 渲染、slot-shift 插入推移 6 例、动画级别持久化与设置项等）；e2e 227→241（大图标缝隙起框+zoom 对齐 3、大图标重命名拖选 3、动画级别接线 2、拖影/落点徽章 3、挤开推移雅/素 2、性能套件 1）；全量 e2e 241 全绿。

## v0.48.0 (2026-11-14)

- **粘贴到远程的同名冲突裁决弹窗**：目标为 SFTP 时粘贴（本地→远程与远程→远程）前先扫描同名冲突——顶层条目冲突弹 ConflictDialog 逐条裁决（覆盖 / 全部覆盖 / 改名 / 停止），此前该路径静默覆盖；类型冲突（文件 vs 目录）的「覆盖」先删目标再落盘对齐本地语义，删除统一在裁决之后执行（用户「停止」不动目标）；用户自输改名撞目标已有条目在传输开始前拦截报错；后端新增 `sftp_scan_conflicts`（源可为本地路径或 sftp URL，目标侧每层一次 list_dir 判同名/类型/建议名，目录下钻深度上限 64 防软链成环，会话锁即取即放不嵌套持两把，建议名复用 `ops::split_ext` 契约）；GUI 命令与 web 桥双注册（只读扫描口径）；顺手修复 `sftp_move_entry` 注册缺 cfg 门控（无 sftp 构建编译失败）。
- **同名目录合并弹窗问一次**：粘贴同名目录不再静默合并——目录本身报一条冲突行（「覆盖」= 递归合并 / 改名 `name_1` / 停止），内部同名文件仍按覆盖不逐条问；本地跨目录复制目录维持 v0.28.0 静默合并（有意分叉，注释写明）；前端 `drilledTypeClashes` 保证顶层目录「改名」后其子树下钻冲突全部作废，类型冲突预删除不误伤用户选择不覆盖的原目录。
- **空格 = 预览开关三态**：预览栏未开启时按空格直接开启并预览选中项（不再被行内吞成「再次选中」——行内吞事件是旧版「未开启弹提示」的历史防御，提示早已移除而分支残留），展开 ↔ 收起为贴边把手循环，全程选中不变；`spaceTogglesPreview`/`previewSpace` prop 全链删除。
- **重命名框内拖选全修**：「按在选区内的按下」手势规避恢复**全平台**——CDP 现场取证证实 WebView2/Edge 157 与 WKWebView 同样存在该引擎手势（光标态拖选原生正常、选区内起拖塌缩不扩展），接管分支不再按平台门控；重试聚焦链加 `everPressedRef` 守卫（接管的 preventDefault 取消原生聚焦后，补焦点不得再 `select()` 重置正在进行的拖选——F2 后立即拖选失效的实测根因）；`caretOffsetAt` 按根 zoom 折算（`rect.width/offsetWidth`），zoom≠1 下塌缩锚点不再按比例错位。
- **F2 重命名准心路由**：F2 后光标通常停在点选文件时的旧位置（未必在名称列），重命名行上、输入框之外的左键按压此前会升级成文件拖拽、拖经列表松在同目录即触发覆盖确认——现在一律路由为输入框文本拖选（聚焦 + 按水平位置塌缩锚点 + 手动扩展，与框内接管同一机制）；配套三处豁免/拦截：window 捕获收口器与容器聚焦抢占对「重命名行内」按压放行（否则会话先被关/经 onBlur 误关）、行 `tabIndex=0` 的原生默认抢焦点 preventDefault；图标视图同款。
- **Ctrl+F 默认全盘索引**：全盘索引插件启用时文件名搜索默认点亮「全盘」引擎（状态行「全盘索引中 / 范围：全部索引卷」），并修插件清单晚于面板挂载到达的竞态（`engineTouchedRef` 尊重用户手动切换灯钮）；e2e mock 支持 `__RDIR_MOCK_PLUGINS__` 按测试注入插件开关。
- **i18n**：R-Dir-L10n **v0.6.4**（bump `#v0.6.3 → #v0.6.4`）——六包 +2 keys（「改名目标已存在：{name}」、目录行合并提示「（覆盖将合并同名目录，内部同名文件将被覆盖）」）；check-coverage 六包 1109 strings / 21 errors 全绿。
- 测试：Rust 集成测试断言更新（冲突数 4→5：目录行 dir/dir 建议名 `tree_1`、子目录合并不重复报行）+ `scan_pure_helpers` 建议名契约；vitest +7（`drilledTypeClashes` 5 例、F2 立即拖选回归点、准心路由用例）；e2e +7（目录行三路裁决、F2 后立即拖选、准心路由、P1c 空格首开预览、Ctrl+F 默认引擎 ×3）；cargo `--no-default-features` 构建验证；SFTP sshd 集成双机真跑（WSL2 x86_64 + 树莓派 Kali ARM64，8MB 上传 3.0 / 2.7 MB/s）。

## v0.47.0 (2026-11-13)

- **文本比较「正则忽略」独立模态框**：v0.46 的内嵌面板（挤在比对窗工具条下、预设放不下）升级为 `IgnorePatternsDialog` 大模态框（1080×600，z-90 叠于比对窗之上、弹层栈仲裁 Esc）——左侧全高正则编辑区（每行一条）+ 行首分隔符助手一行；右侧预设卡片菜单**每行一种格式、匹配示例行内直接可见**（不用悬停猜正则），Epoch 风险提示琥珀色行内注明，超高独立滚动；应用 = 先关框再走原有「未保存修改确认 → 按新规则重比」流程，取消/Esc/点遮罩丢弃草稿（草稿只在框内，不污染已应用规则）；规则仍 `rfm.diff-ignore-patterns` 跨重启持久化。
- **时间戳预设按格式拆分（7 格式 + UUID）**：v0.46 单一「日志时间戳」大杂烩预设拆为 **日期时间 / 日期 / 时间 / syslog / 紧凑时间 / Epoch / UUID** 七个独立预设——label 直接写明格式形态（如「日期时间（2024-01-01 12:00:00）」），卡片内展示可匹配变体（毫秒 / `Z` 时区 / 非补零 / syslog 双空格补齐等）；Epoch（秒 10 位 2013–2033 / 毫秒 13 位，带 `\b` 词边界）独立 opt-in 并行内注明「可能误伤恰好 10/13 位的普通数字」。
- **行首分隔符助手（忽略「前面部分」）**：输入字面量分隔符（如 `]`、` - `、`::`）自动转义生成锚定前缀正则 `^.*?<esc>\s*`（忽略行首到首次出现分隔符为止，含其后空白），日志的「时间戳+级别」行首元数据一键忽略、正文对齐；**空格属分隔符语义不做 trim**（` - ` 精确停在与正文分界处，不会被日期里的 `-` 截断）；行内不含分隔符的行不匹配、整行照常比较；生成语法取 Rust regex 与 JS RegExp 公共子集（后端全量掩码与前端局部重建行为一致），Rust 掩码管线零改动（复用 v0.46 `mask_lines`/`diff_segments_cmp`）。
- **⌘⇧D 快捷比较所选两个文件**：keymap 注册 `compareSelected`（mac ⌘⇧D / win Ctrl+Shift+D），恰好选中两个文件时直接打开文本比较（与右键菜单「比较所选两个文件」同路径；选中含目录或数量不符静默忽略，与菜单显隐条件一致）；命令面板（⌘K）与设置快捷键一览自动收录、可在设置改键。
- **SFTP 私钥路径明文回填 + 浏览选择**：`ServerView` 新增 `key_path`（PublicKey 且非空才下发——路径非凭据可明文，密码/口令仍不回填）；ConnectDialog 编辑服务器回填私钥路径 + 新增浏览按钮（系统文件对话框默认落 `~/.ssh`，取不到主目录则不带 defaultPath）。
- **修复：Windows GUI 进程 spawn 控制台程序闪黑框**——快捷链接（shortcut.rs 的 powershell）、压缩（compress.rs 的 powershell/tar）、解压列表（extract.rs 的 tar）三处统一 `CREATE_NO_WINDOW`（0x0800_0000，`#[cfg(target_os = "windows")]` 门控，与 extract.rs 既有口径一致）。
- **全盘索引默认排除名单 v4**：`CONFIG_VERSION` 3→4——默认排除名单演进对存量配置再并集一次（用户自定义保留、幂等回写），补上 v0.45 迁移机制的漏项（默认名单变化未伴随版本递增时，存量配置吃不到新默认值）。
- **release 流程：macOS 只发 Apple Silicon（arm64）**——砍掉 x86_64 交叉编译 job（Intel 机用户停留 v0.46.0），publish 资产门禁清单同步收窄；「两平台（macOS arm64 / Windows x64）全部成功才转正、绝不发缺资产 Latest」机制不变。
- **i18n**：R-Dir-L10n **v0.6.3**（bump `#v0.6.2 → #v0.6.3`）——六包 +24 keys（v0.46 欠账 9 条 + v0.47 模态框批次 6 条 + 预设 label×7 / hint 动态 key，提取脚本 `LITERAL_PROP_FILES` 白名单补 `IgnorePatternsDialog.tsx`）+ `BAD_REGEX` 错误码补齐；措辞「忽略正则」→「正则忽略」（Rust 错误详情 `BAD_REGEX|正则忽略无效：…` 同步改）；check-coverage 六包 1107 strings / 21 errors 全绿。
- 测试：vitest +7（`prefixIgnorePattern` 转义/掩码/无分隔符行/严格字面量 4 例、Epoch 预设注入落盘、行首助手字面量转义与携带、模态框 Esc 关闭而比对窗保留）；cargo +1（`to_view_backfills_key_path` 私钥回填边界）；全量 cargo / vitest 783 / e2e 由 v0.47.0 tag CI（run #147）全绿验证，macOS arm64 本地同 commit 构建通过。

## v0.46.0 (2026-11-11)

- **搜索框 IntelliJ 式美化 + 深度下拉 chip 化**：文件名 / 内容两 tab 的搜索输入行升级为主输入容器——左侧 Search 引导图标 + 无边框输入（`h-9 text-sm`，替代原 `h-7 text-xs`）+ 聚焦外圈（`focus-within` ring）+ 非空清空钮；深度控制（v0.45 引入）由原生 `<select>` 改为下拉菜单 chip（Layers 图标 +「深度 {n} 层 / 深度不限」，选中项 ✓，非不限态 sky 高亮，与灯钮行同高），两 tab 共用 `rfm.search-depth` 持久化不变；灯钮行 `flex-wrap` 适配窄面板。既有 e2e 占位符锚点（「搜索当前层文件名…」等）全部保留。
- **内容搜索 vscode 风格排除（「排除的文件」输入框）**：内容 tab 搜索框下方新增虚线边框排除输入框（FileX 图标 +「排除的文件」前缀标签，vscode 语义），逗号 / 换行分隔多模式，`rfm.search-exclude` 持久化；后端 `search_content` 新增 `excludeGlobs` 参数（GUI 命令 / web 桥 / api.ts 三路接线），`globset`（既有依赖）编译 `GlobSet` 对相对路径匹配、**目录命中整棵剪枝**。模式语义对齐 vscode search.exclude：不含 `/` 的模式（`node_modules`、`*.log`）按任意层级同名匹配；含 `/` 的按相对搜索根匹配（`**/` 前缀即任意层级）；`dir/**` 额外生成 `dir` 本体兜底（遇到目录即整棵跳过）；`literal_separator(true)` 保证 `*` 不跨路径段；大小写跟随内容搜索的 Aa 灯。cargo 测试 +6 用例（node_modules 剪枝 / 大小写敏感切换 / 混排分隔符 / 根相对语义）。
- **系统右键集成（安装版注册到 Explorer / Finder）**：
  - **路径转发管线**：新增 `tauri-plugin-single-instance`（三平台，二次启动聚焦主窗并转发 argv；macOS 走 Unix socket 单例）；macOS Finder 打开走 `RunEvent::Opened`（odoc Apple event，冷启动与运行中均送达，与二次进程转发互补不重复）；冷启动 argv（Explorer 右键 / CLI / Finder Open With）入队 `LaunchPaths`，前端首启 `launch_paths_take` 拉取（带路径启动按参数开标签并跳过会话恢复），运行中经 `open://paths` 事件推送——目录直达新标签，文件开父目录新标签并选中（复用粘贴定位的 pendingSelect 机制）；`pulled` 标志防「入队兜底 + 事件推送」双通道重复。
  - **Windows**：`shellint.rs` 读写 HKCU `Software\Classes` 三处 `OpenWithRDir` 动词键（目录 / 目录空白处 / 任意文件，命令 `"R-Dir.exe" "%V"`/`"%1"`，winreg 免管理员）；NSIS `installerHooks`（`nsis/hooks.nsi`）安装时自动注册、卸载时清理；应用内「设置 → 系统集成」总开关随时注册 / 注销（label 随前端语言），分项状态行如实显示。便携版 / 手动开关与安装版注册同键位互认。
  - **macOS**：`Info.plist`（`bundle.macOS.infoPlist` 合并）声明文件夹（`public.folder`）与任意文件（`public.data`/`public.content`）文档类型——文件右键「打开方式 → R-Dir」、目录 / 文件拖 Dock 图标均以 odoc 送达运行中实例新建标签。
- **快捷链接右键组 + 右键配置模块**：新增 `shortcut.rs`——Windows 生成 `.lnk`（WScript.Shell 经 PowerShell 调用，与 compress.rs 的系统命令策略一致），macOS / Linux 生成符号链接（绝对目标）；重名自动序号避让（`xxx 链接 2` / `xxx (2).lnk`），unix 命名后缀随前端语言。右键菜单新增「快捷链接」折叠组（创建快捷方式 = 同级落点 / 发送到桌面 = 桌面落点，仅本地路径，**默认不显示**）。配套**右键配置模块**：`rfm.menu-config` 持久化 + 「设置 → 右键菜单」分区 11 组开关（VSCode / 打开方式 / 终端 / Git / 分享 / 压缩为 / 解压 / 快捷链接 / 比较 / 标签 / 添加到快捷访问），通用窗口模式文件右键按配置显隐，未配置的组一律显示（向后兼容）；关闭不常用菜单组即可给右键菜单瘦身。
- **i18n**：新词条（「排除的文件」「快捷链接」「创建快捷方式」「发送到桌面」「右键菜单显示项」「系统集成」等）中文原文即 key，zh-Hant 等 5 包由 R-Dir-L10n v0.6.1 补齐（本 release 内 bump `#v0.6.1`，覆盖校验 1068 strings 全绿）。
- 测试：cargo +9（search 排除 6 例 / 快捷方式命名避让与符号链接真实创建 2 例 / shellint 状态序列化）；vitest +3（`rfm.search-exclude` 读写、`rfm.menu-config` 合并回退）；e2e +3（快捷链接默认隐藏 → 设置开关 → 创建 / 发送桌面落盘断言、压缩组关闭显隐；tauri-mock 新增 `create_shortcuts` / `shell_integration_*` / `launch_paths_take` 桩）；全量 cargo 259 / vitest 770 / e2e 219 全绿；web 桥同步接线（`launch_paths_take` 空实现、`shell_integration_*` 明确降级、`create_shortcuts` 服务端真实落盘并入 WRITE_COMMANDS 只读门禁）。
- **修复：设置页打开黑屏（IndexConfigFile serde 键名错配）**——`IndexConfigFile` 一直缺 `#[serde(rename_all = "camelCase")]`，`index_get_config` 以 snake_case 直出前端（`rescanIntervalSecs`/`watchEnabled`/`nameExclusions` 等读取侧恒 undefined 的存量隐患），v0.46 新增的全盘索引配置代码对 undefined 调 `join` 使 React 渲染期抛错、整树卸载黑屏；补 camelCase 出参 + 每字段 snake_case `alias`（存量磁盘 index.json 兼容，无迁移需求），顺带修好例行频率/实时监视下拉一直显示默认值的读取错位。
- **SFTP 服务器配置覆盖确认**：Remote Servers 新增撞 `user@host:port`（后端按归一 id 整条 upsert，显示名/分组会被覆盖）时弹「覆盖服务器配置」确认（danger 样式，含现有名称）；连接与仅保存双提交路径均检查，右键「编辑」同台不弹——重连失败回退路径复用 editServer 带 id/root/分组回填（group/root 不再被空值覆盖），编辑中改 host/user 撞到别的服务器同样拦截。
- **全盘索引内存优化（默认 root 全量收录 200 万条 ≈ 640MB → 可控）**：目录名级排除（任意层级同名目录整棵剪枝，默认 17 项开发集对齐仓库 AGENTS.md 口径）+ 默认排除 `~/.ssh` `~/.config` + 环境变量推导排除（VIRTUAL_ENV/CONDA_PREFIX/CARGO_HOME/GOMODCACHE/GOPATH/pkg/mod/GRADLE_USER_HOME/PIP_CACHE_DIR/NVM_DIR，存在且为真实目录才生效，运行时合并不落盘**不入快照指纹**——终端/Finder 启动环境差异不再互相作废整库重建）+ 关闭「全盘索引」插件即释放已建索引内存（磁盘快照保留，重开指纹匹配秒级恢复）；`CONFIG_VERSION` 3 并集迁移；名字级排除仅作用目录（同名普通文件不误伤）。
- **全盘索引：隐藏条目开关 + 文件类型三模式**：「索引隐藏文件与目录（dot 开头）」开关（索引期过滤真正省内存，默认开=旧行为；查询期隐藏灯钮独立不受影响；隐藏名根目录自身不参与判断）+ 文件类型 全部/排除所选类型/仅索引所选类型（定向）三模式——扩展名小写归一不含点、多级扩展取末段（tar.gz→gz）、无扩展名文件排除模式照收定向不收、目录恒收录；两个扩展名列表各自持久化（切模式不丢）+ 预设 chips（文档/代码/图片/音视频）并入草稿；设置页新增「排除目录名」编辑框。`roots_fingerprint` 纳入 names/hidden/files，任一配置变化自动触发重建；`Exclusions` 手动实现 Default（hidden 缺省 true，bool 派生 Default 会落 false）。
- **SFTP 同服务器剪切粘贴/拖拽移动走服务器端 mv**：剪切粘贴到同一台服务器不再经临时目录中转——`sftp::move_entry` 同会话一次 `rename_over`（posix-rename@openssh.com 原子覆盖，目标不存在=纯移动，不支持该扩展的服务器 session 层回退删目标+改名）直接完成，**剪切语义首次真删源**（原先同服务器一律走 staged 中转整份下载+上传、剪切只弹「暂按复制处理」提示不删源）；拖拽 Alt=移动同服务器同样真移动（撞名覆盖确认保留在前）；复制与跨服务器保持中转 + 原提示。move_entry 集成测试（本机 sshd：文件移动/覆盖替换/目录整棵移动/跨服务器拒绝）。
- **修复：Windows 编译失败**——`RunEvent::Opened` 变体仅 macOS 存在，Windows 侧 CI `error[E0599]` 全灭（release workflow build windows-latest 失败 → Draft 永不转正）；match 臂补 `#[cfg(target_os = "macos")]` 门控（`_ => {}` 兜底臂本就存在，macOS 行为不变）。
- **评审修复一批**：shortcut/shellint 错误补 `SHORTCUT_FAILED|`/`SHELLINT_FAILED|` 码契约（非中文界面获得翻译前缀）+ `setShellMsg` 过 `terr()`；`OpenPathEntry` 补 camelCase 与同批结构体对齐；设置页 `indexSavedCfg` 改 ref 同步（改动即存开关同帧连续拨动不再闭包互覆盖）；rdir-index `build_full`/`rescan` 显式 `fp` 参数（指纹口径与遍历口径解耦，env 推导只作用遍历）；bench example 适配。
- **i18n（第二批）**：+15 keys/+2 errors × 6 语言（覆盖服务器配置/索引新控件/`SHORTCUT_FAILED`/`SHELLINT_FAILED`）经 R-Dir-L10n **v0.6.2** 接线（bump `#v0.6.1 → #v0.6.2`），check-coverage 六包 1083 strings/20 errors 全绿，英文界面翻译齐全。
- 测试：cargo +3（rdir-index 名字级排除两用例 / 指纹含 hidden+files / move_entry 集成四场景）；全量 cargo 265 / vitest 770 全绿；v0.46.0 tag 移到本段全部改动所在的 main（原 tag CI Windows 失败、Draft 未发布无消费者）。

## v0.45.0 (2026-11-11)

- **全盘索引搜索引擎（Everything 级瞬时文件名检索，新 workspace crate `crates/rdir-index`）**：字符级 2-gram 倒排索引（按字符不按字节——中文文件名 UTF-8 一字 3 字节，按字节切会产生乱码索引；2 字中文查询恰好两个 gram 交集全覆盖）+ 打包路径 arena（全部路径连续单块 UTF-8 buffer，条目只记 offset/len，零每串堆分配）+ 查询流水线（posting 按 len 升序 pairwise 双指针交集 O(a+b) → 候选截 1 万 → 原名精确校验 → 路径排序截 500）；单字查询回退全量名字字节扫描（免建 1-gram 省一半倒排内存）；持久化为 bincode 快照原子落盘（tmp+rename，版本/roots 指纹不符即弃用重建，启动 <1s 恢复）。并发模型：`EngineState` 不可变整体换入 `RwLock<Arc<Option<…>>>`，查询 clone Arc 即释锁，构建期间旧索引继续可查。实机 68 万条目：全量构建 3.2s、常驻 226MB、查询 4–400µs、增量重扫零磁盘成本 6ms（`cargo run -p rdir-index --release --example bench -- <目录> [查询词...]` 可复测）。
- **增量更新 = 目录 mtime 剪枝重扫**：目录 mtime 只在子项增删改名时变化（写内容不动）⇒ mtime 未变 ⇒ 直接子项名字集合不变 ⇒ 从索引直出（免 read_dir），更深层级逐目录 stat 检查；删除经「不收录变更子树旧条目 + fresh 重枚举」表达，gram/by_path 每轮整体重建（百万条 1–2s，后台低频可接受）。磁盘 syscall 只花在变更目录，全量 walk 的分钟级 → 秒级；变更目录下未变的子树同样享受剪枝直出。
- **外部变更实时监视（`notify` v7，首个事件监视依赖）**：每 root 一个 recommended_watcher 递归监视（macOS FSEvents / Windows ReadDirectoryChangesW / Linux inotify 自动选择，免管理员）；事件回调仅两次原子写零分配（风暴免疫），Access 事件过滤防 Linux inotify 把自家重扫的 stat 喂回脏标志的自反馈循环；脏标志 + 3s 安静期防抖（git checkout/npm install 停手才重扫）；监视失败/溢出/未授权（macOS TCC）自动降级回例行扫描，状态徽标如实三态（绿已开启/琥珀降级/灰关闭）；空闲 0% CPU / 0 IO / <1MB 常驻。
- **插件化接入（默认关闭）**：`plugins.rs` 注册 `index-search`（操作集首次启用预留的 `"search"`，`configurable`）；默认关闭机制 = `default_enabled(id)` 按 id 表 + `to_file` 噪音过滤改为「记录与默认值不同的项」；设置新增「全盘索引」分区（状态轮询：phase/已索引 n 项/上次扫描耗时/枚举跳过数；范围与排除文本区 + 「添加目录…」系统选择器；例行频率 1/5/10/30min/0=仅事件；实时监视开关；重建按钮）。搜索面板文件名 tab 新增青色「全盘」灯钮（与 fd 互斥），结果双行布局（文件名主行 + 命中片段高亮 + 所在目录暗色副行，悬停行 tooltip 全路径），size/mtime 取索引真值（优于 fd 的占位 0/null）；面板全屏化 ⛶ 按钮 + `⌘↩`/`Ctrl+↩`（面板自身捕获监听且仅顶层弹层生效——弹层期全局分发本就暂停，零冲突不占 keymap 命名空间，重命名与 radix 菜单打开时让位，布局偏好持久化）。
- **索引质量与配置**：`index_search` 支持 `show_hidden`（false 滤 `.` 开头名，与 fd/当前层隐藏灯同语义；索引本体恒全量收录，切换零重建）；默认排除清单 = 用户临时目录 + mac `~/.Trash` + win `$Recycle.Bin`/`Windows\Temp`/`System Volume Information`/系统目录/挂载点，`index.json` 加 `config_version` 迁移（旧文件自动并集新默认排除项，用户自定义保留、幂等回写）；例行间隔可配（0 = 仅事件触发）。
- **性能修复：正则/通配也吃满倒排**——UI 默认正则模式此前走全量线性扫描；简单正则（仅字面量+`.`+锚）与 `*`/`?` 通配先提取必现字面量段做 gram 预筛（段间交集、不截断、缺失 gram 短路空结果）再原样校验，结果与线性扫描严格等价（等价性测试覆盖转义点号/跨段通配/隐藏开关组合）；复杂结构（分支/量词/字符类/转义）安全回退线性扫描。
- **顺手小项：递归搜索层数可配置**——fd 与内容搜索共用深度下拉（1/2/3/5/10/不限，`rfm.search-depth` 持久化）；`search_content` 加 `max_depth`（walkdir 语义：直接子项第 1 层，Some(1)=只搜当前层）；walk 改 `entry.file_type()` 判目录不再跟随符号链接（防环）；搜索错误展示过 `terr()`。
- **三连修**：① `tauri dev` 裸 `cargo run` 双 bin 歧义（R-Dir 与 rdir-web 并存无法自选）——`[package]` 加 `default-run = "R-Dir"`（required-features 不参与歧义判定；rdir-web 显式 `--bin` 用法不受影响）；② 插件面板清单与门禁默认值不同源——`builtin_plugins` 的 enabled 闭包漏用 `default_enabled`，默认关闭的全盘索引在面板显示已开启而实际是关的（查询报未启用、首次点击反而发出关闭指令、plugins.json 永不落盘）；修复为单一真相源；③ 搜索面板摘要行区分 disabled 态（不再误导性显示「已索引 0 项」）。
- **i18n**：+46 keys × 6 语言 + `INDEX_DISABLED` 错误码（R-Dir-L10n v0.6.0，覆盖校验 1045/1045 全绿），主仓库 bump `#v0.5.1 → #v0.6.0`。
- **修复：文本比较大文件散布改动整段红绿**——`diff_segments` 去公共前后缀后的中段超 1500 行或 Myers 编辑距离超 800 即整块替换（一侧全删 + 一侧全增 zip 成对红绿行），XML/大配置文件的散布改动（根元素一处 + 尾部一处相距上千行、或数百处单行小改）从首处差异起整段标红绿，其中两侧完全相同的行也全部命中（复现实测 1801 行差异区 100% 文本相同）；新增贪心重对齐层 `loose_ops`：失配处按 di+dj 递增小窗（≤48）搜「≥3 连续相同行」的最近重同步点 + 大位移（≤8192 行）整块纯插入/纯删除识别 + 逐行 1:1 步进兜底，比较预算 2000 万耗尽或中段共同行 <16 才退整块替换（coarse 语义收紧为「预算耗尽 / 几乎无共同行」，界面「差异过大」提示保留）；eq 行由紧凑 id 相等保证内容相同恒不误标；对齐质量次优（非最小编辑脚本）但恒有效。cargo +7（远距双点差异恢复行级对齐 / 500 处散布改动收敛单行差异段 / 1600 行纯插入 / 大位移锚点 / 预算耗尽兜底仍 coarse / 无共同行整块替换 / 边界用例），全量 cargo 260、vitest 767 复跑全绿。
- 测试：cargo 19（crate：gram 交集/假阳性拦截/单字回退/隐藏三模式/预筛与线性等价性/literal_runs 安全边界/Windows+Unix 前缀范围/真实 FS 增量四情形/深层剪枝不被吞/收录口径一致/快照 roundtrip/指纹无序性）+ 255（主库：should_rescan 真值表/旧配置迁移幂等且当前版本不迁移/内核事件端到端——外部增/子树建/删全部秒级进出索引/插件面板与门禁同源回归/开关翻转落盘与噪音过滤）；vitest 767；e2e smoke 91 全绿；web 桥覆盖审计通过（五条 index_* 命令 GUI+web 双路接线）。

## v0.44.0 (2026-11-10)

- **分屏窄窗格表头列可见 + 名称列宽 Windows 缩放修复**：详情列表「名称」列拖宽后是全局固定像素（localStorage，所有窗格共享），分屏变窄时名称列占满窗格、大小/修改时间/类型/权限整列被根节点 overflow-hidden 裁掉（Windows 用户报告「标题里 name 后面的字段没了」）。固定模式改 `minmax(0, W)`——空间不足时名称列先收缩、其余列恒可见，历史超宽数据免迁移（双击分隔线仍可恢复自动）。同时修复列宽拖拽的缩放换算：Chromium ≥128（即 WebView2）下 `getBoundingClientRect`/`clientX` 返回 zoom 后视觉像素，而 grid 的 px 渲染时还会再乘 zoom——起点直接取视觉宽、位移直加，列宽每帧被放大 (zoom−1) 倍并复利（macOS WebKit 语义不同，v0.34 只在 mac 验证过故未暴露）；现起点取 `offsetWidth`（本窗格布局宽，名称列已被压缩时按下不跳）、位移按 `rect.width/offsetWidth` 换算回布局空间（TabBar 同款写法）。配套：表头与行区 `[scrollbar-gutter:stable]`（Windows 常驻滚动条下表头与行列边界对齐，macOS 覆盖式滚动条零变化）、表头单元格 `min-w-0` + 标签截断、底部属性栏名称限宽 40% 截断悬停看全名（长文件名不再把后续字段挤出窄窗格，属性栏隐藏横向滚动条）、窗格头面包屑分段 `max-w-40` 修复为生效（inline→block）且溢出贴右显示当前目录（ResizeObserver 跟随窗格宽度）。
- **SFTP↔SFTP 中转**：远程↔远程拖拽/复制粘贴不再报「暂不支持」——`sftp_relay` 按「源条目类型 × 两侧会话」分流：**跨会话常规文件走内存流式管道**（session.rs 新 `download_pipe`：读窗口 16×128KB 镜像 v0.28.1 写窗口模式，应答乱序按 id 对账 → 有界 mpsc channel（容量=窗口，天然背压，内存 O(2MB)、不落盘）→ `upload_pipe`：复用滑动窗口写；B 端先写 `<目标>.rdir-<pid>-<序号>.part`，全量确认后 `rename_over` 落地——优先 `posix-rename@openssh.com` 原子覆盖，OP_UNSUPPORTED/FAILURE 回退删目标+改名；失败/取消删暂存，目标端零半成品；吞吐 = max(A,B) 链路极限而非两段之和）；**目录 / 符号链接 / 源目标同一会话走临时目录暂存**（Preserve 名称模式：空格/括号/中文名保真、仅替换本地非法字符；同会话流式会因读写共抢一把会话锁互等，必须回退）。一个取消 id 贯穿全程，流式进度按 B 端确认字节上报（落地才算数）。远程语义按复制不删源；拖拽同名先「覆盖上传」确认（单文件附大小对比，三个分支的确认文案抽 clashConfirmMessage 共用），粘贴回源所在目录跳过并提示（截断写回写同一路径失败会损坏源文件）。本机 sshd 双会话集成测试暴露并修掉两个真实协议坑：OpenSSH 对落在 EOF 上的 READ 回 STATUS EOF（管道绕过 exchange 预过滤，需按 code 区分收尾与真错误）；短读留洞防御（offset 按整块乐观前移，协议允许中途短读不推进位置——从实得位置补发 READ，0 字节视作 EOF）。
- **远程临时目录按服务器分类 + 退出清理**：SFTP「打开」下载与暂存中转文件归入 `<临时目录>/sftp/<主机名>/`（`sanitize_host`：仅留字母数字与 `. - _`、去首尾点、空/`.`/`..` 归一 `_`、Windows 保留设备名加前缀——不同服务器同名文件不再互相覆盖；中转每次独立 `relay-<pid>-<序号>/` 子目录，用完即删）。`temp_usage` 递归化（此前只数顶层文件，子目录化后设置页占用恒 0、「清理远程临时文件」误判已空而跳过）。**程序退出时清理本次会话用过的各临时根目录下的 `sftp/` 子树**：GUI 走 `RunEvent::Exit`（⌘Q 无窗口退出也覆盖，不依赖前端）、rdir-web 走停机钩子；自定义临时目录只存前端 localStorage，后端经 `AppState.temp_roots` 按实际使用登记；尽力删除（Windows 上被外部程序占用的文件跳过、下次退出再清），HTTP/NFS 打开文件不受影响。已知边界：GUI 与 rdir-web 共用根目录时一方退出会打断另一方进行中的暂存中转（该次重传即可）；流式传输中途进程崩溃可能在目标端残留 `*.rdir-*.part`（可手动删除）。
- **左侧导航栏收缩为图标栏**：三入口——标题栏侧边栏按钮（预览按钮左侧，PanelLeftClose/Open 随态切换 + aria-expanded + 键位提示）、栏底 `«` 固定按钮（flex 列布局不随列表滚走）、快捷键 `Ctrl/⌘+E`（`mod+b` 已被收藏夹占用，取两键位 mod+e；命令面板/设置快捷键列表自动收录）。收成 `w-12` 仅图标窄栏（200ms 宽度过渡，与预览拉门一致；`rfm.sidebar-collapsed` 跨重启持久化）。收缩态：分区标题只留图标（data-sidebar-*-header 保留，e2e 不受影响）、快速访问/自定义/磁盘图标照常导航且 title 补「名称+路径」、标签色点可点；**远程服务器只显示图标且不可操作**（名称与分组不可见、同款图标无区分度）——用 `aria-disabled` 而非 `disabled`（后者吞掉点击事件，提示出不来），点击弹居中提示「展开侧边栏后查看远程服务器（⌘E）」，右键菜单/拖拽换组/中键新标签/断开钮全部不挂；分组标题右键菜单（导出/导入/清理临时文件）保留。
- **远程临时目录快速访问入口**：快速访问底部固定一行（不占自定义名额），一键打开生效的远程临时目录——路径跟随「设置 → 远程临时」变化，目录不存在时点击自动创建（EXISTS 忽略），中键新标签；label 复用既有词条「远程临时目录」，零新增 i18n key。
- **内容搜索支持 GBK / UTF-16 / UTF-8 BOM**：根因 `search_file` 只认合法 UTF-8——GBK 文件在首个汉字处解码失败整文件静默跳过、UTF-16 被「前 8KB 含 NUL」判成二进制、UTF-8 BOM 未去除致 `^` 锚定失配。`text_diff.rs` 新增 `decode_auto` 共用解码管线（UTF-16 BOM/NUL 奇偶启发 → 二进制 → 去 BOM 严格 UTF-8 → 非 UTF-8 按策略回退：GBK 严格解码走 encoding_rs，首个非法序列即放弃）；三策略分流——搜索 GbkOrSkip（仅无损解码文本参与匹配，PDF 等伪文本不产出乱码命中）、预览/查看 GbkOrLossy（横幅提示）、比较 Lossy（不猜编码，防编辑保存静默改写文件编码）；预览「已按 GBK 解码」横幅。已知取舍：单一 GBK 回退，Big5/Shift_JIS 解成错字（ASCII 照常可搜）。
- **i18n 三连修**：大图标右键菜单 gridExtras（排序方式/图标大小/自动排列/整理图标）、插件面板名称与描述（Rust 中文原文即 key 动态查表）、类型列「目录/文件」（extLabel 保持纯中文作排序键）、窗格头面包屑菜单、设置对话框标题、useSftp 全量提示、App flashTip/收藏/退出对话框等大量裸中文过 t()；新词条「侧边栏（展开 / 收起）」「收起/展开侧边栏（{key}）」「展开侧边栏后查看远程服务器（{key}）」「SFTP 文件按服务器分目录存放…」「拖动调整名称列宽…」等暂回退中文（zh-Hant 等 5 包由 R-Dir-L10n 仓库随后补齐 + 死词条「双端远程传输暂不支持（方案已评估保留）」清理，依赖 bump 随下次发版统一处理）。
- 测试：cargo +11（`sanitize_host` 边界/`local_safe_name` 保真/递归 `temp_usage`/`cleanup_sftp_temp` 只删 sftp 子树/`remove_tree_best_effort` 跳过失败项/`TempRoots` 会话登记/host_of + sshd 双链路集成：暂存 Preserve 往返与流式往返/覆盖/取消）；vitest +15（侧边栏收缩 6 例、远程临时目录入口 2 例、mod+e 注册与冲突、名称列 minmax 断言与 zoom 拖拽换算（jsdom 模拟 rect/offsetWidth 比值）、persist 读写）；e2e +6（44A zoom 跟手与分屏 5 列、44B 收缩三入口/持久化/收缩态服务器提示、44C 中转拖拽覆盖确认与粘贴回源跳过）；全量 cargo 248 / web 259、vitest 763、e2e 216 全绿。tauri-mock：`sftp_download` 打开路径对齐分类布局 `/sftp/<host>/<name>`、新增 `sftp_relay` 桩与调用记录、`remote/logs` 夹具。

## v0.43.0 (2026-11-07)

- **便携模式数据目录收敛（`paths.rs`）**：exe 旁存在 `R-Dir.portable` 标记（只认 exe 直接父目录）时，GUI 与 web 的全部数据（config/data）落到 `data/{config,data}`，与安装版（`%APPDATA%\com.rfm.app`）互不干扰；数据目录三级解析 `--data-dir > 便携标记 > 用户配置目录`，GUI 与 web 可同时运行并共享同一份配置/主题/插件/SFTP 清单（B26 实测：双实例并发 15s 双活、三个共享 json 无损坏，last-write-wins）。
- **rdir-web 无窗口 web 服务**：console 子系统二进制（不依赖 WebView2、可跑无桌面环境），rust-embed 内嵌前端，`pnpm web` 一键启动；CLI：`--listen`（默认 127.0.0.1:8420）/`--token`（默认随机 32 hex）/`--data-dir`/`--read-only`。鉴权走 `/login?k=` 换 HttpOnly cookie（30 天）+ `?k=` 兜底；写类命令服务端 `WRITE_COMMANDS` 只读门禁 + `/api/upload` 双闸；`/api/file` 文件流端点（Range + **CSP sandbox**——不可信 HTML 内 fetch API 实测被拒，安全底线）；事件六类经 `EventSink` 抽象 → `WebEmitter` WS 广播（`fs://changed`/`transfer-progress` 等）。
- **web 桥表 77 命令 + 41 刻意不桥**：浏览/写链路/SFTP 全环/比对/搜索/主题包/插件开关/持久化全量桥接（GUI 命令与 web 桥调同一份 `*_core`，零复制零漂移）；刻意不桥三类——NFS 伴生插件族 11（产品决策）、本机执行族 22（终端/打开方式/快捷工具，预留 `--allow-exec`）、桌面 shell 10（系统剪贴板文件格式/原生拖出/分享）。新增 `pnpm audit:web` 覆盖审计脚本：桌面命令全集 vs 桥表 vs 不桥登记三方核对，漏桥即失败（首跑抓到 `share_stop_by_dir` 漏登记）。
- **SFTP 窗格拖拽上传（web）**：浏览器拖文件到 `sftp://` 活动窗格两段式上传——`remote_temp_info` 取服务端临时目录（上传前 `create_dir` 兜底：临时目录在首次远程打开前不存在，`/api/upload` 会 NOT_DIR 400）→ `/api/upload` 落盘 → 逐个 `sftp_upload` 转传（远端重名覆盖 `FXF_TRUNC`，与桌面拖拽/粘贴同语义）→ `permanent_delete_entries` try/finally 清理；断网拖拽明确报错不崩页、临时目录零残留。本机拖入本地窗格维持原有直传链路（重名自动 `(n)`）。
- **SFTP 服务器 id 契约归一（修复）**：`sftp_save_server` 派生 id（`user@host:port`）后未赋回存盘对象——外部调用方传自定义 id 时每次保存盲追加重复条目；`sftp_disconnect` 按 id 直接删连接池键，id≠池键时静默空操作。修复：存盘 id 恒归一为派生键 + disconnect 抽 `sftp_disconnect_core`（GUI 命令与 web 桥共用，带存盘清单回退解析）。GUI 三条路径（对话框/地址栏/会话恢复）本就发派生 id，行为不变。
- **web 会话/布局持久化**：15s 脏检查自动保存 + 标签页隐藏即存跨端通用（桌面专有的关闭询问对话框在浏览器不注册——`getCurrentWindow()` 无 Tauri 环境同步抛错会崩组件树，已按端早退）；实测浏览器关闭重开后布局与 SFTP 路径完整恢复。
- **i18n（语言包 v0.5.0）**：`@rdir/l10n` bump——web 批次 +2 strings ×6 包（拖拽上传提示/上传失败）+10 errors ×6 包（`READ_ONLY`/`WEB_UNSUPPORTED`/`WEB_OFFLINE`/`WEB_BAD_RESPONSE`/`ARG_MISSING`/`ARG_TYPE`/`UNAUTHORIZED`/`NOT_FOUND`/`NOT_DIR`/`UPLOAD_FAILED`）；CANONICAL_CODES 补前端传输层两码（check-coverage 全绿：strings 899/899、errors 17/17）。
- 测试：cargo +12（web 桥/事件/上传安全/便携路径；`cargo test` 234 与 `cargo test --features web` 245/241 全绿——Windows 首跑修两处测试可移植性：nfs_plugin 夹具三元组动态选异平台、smb 活体测试 TCP 445 预检门控）；vitest +40（ipc 双传输/文件对话框兜底/共享 core 重构面；744 全绿）；e2e 真后端回归脚本四件入库（`e2e-shots/web-sftp-loop.mjs` 37 项含 ssh 二次核验、`web-masterkey.mjs` 主密钥全环 11 项、`web-cli-regression.mjs` 只读/便携/0.0.0.0 banner/重启 cookie 12 项、`web-ui-local.mjs` 本地管理 UI 环 13 项）——B1–B32 回归全绿；`web-b26-shared-config.mjs` 共享配置 6 项。

## v0.42.1 (2026-11-06)

- **分屏重命名窗格隔离**：上下/左右分屏打开同一目录时，在其中一个窗格发起重命名，编辑框会同时出现在两个窗格——`renaming` 状态本就带 `paneId`（提交/刷新链路一直在用），但 SplitView 向 PaneView 下发时未过滤，两窗格的行按 path 双命中，编辑框渲染两份、焦点竞争落到后挂载的窗格，表现为「在上窗格重命名、编辑框出现在下窗格」。修复：下发时按 `renaming.paneId === pane.id` 过滤（与 dragOver/dragDir 同款窗格过滤模式），编辑框只出现在发起重命名的窗格；`RenameState` 类型补 `paneId` 字段。
- **语言包 v0.4.1**：`@rdir/l10n` 依赖 bump——补齐 v0.39 主题调色盘 / v0.40 NFS 插件 / v0.42.0 预览试探三批共 72 keys × 6 语言 + `EXISTS` / `NOT_TEXT` / `NOT_FILE` 错误码（check-coverage 全绿：strings 886/886、errors 7/7、占位符硬校验通过）；清理死词条「预览栏未开启：…」（v0.41 预览栏拉门化时已从应用移除）。六份 i18n 冒烟的设置面板「颜色模式」断言改 exact 匹配——新词条「跟随颜色模式」（默认主题卡副标题，设置页常驻）与既有断言子串碰撞，strict mode 炸断言且随渲染时机偶发。

## v0.42.0 (2026-11-06)

- **重命名输入框支持鼠标拖选/双击选词（第一层）**：列表/网格滚动容器的 `select-none` 会被 WKWebView 继承进 `<input>`（Chromium 不受影响）——框内拖选、双击选词全部失效，而初始 JS `select()` 正常，表现为「已全选但拖不出选区」；RenameInput 加 `select-text` 显式放行（同 TextView v0.41 做法）。同时 FileList/IconGrid 的按压处理器（startRowPress / startItemPress）对落在重命名输入框内的按下早退——不再把 >5px 的框内拖动升级成文件拖拽（此前 userSelect=none +「复制 1 项」幽灵标签会掐断框内选区，Windows WebView2 同样中招）。
- **双击/回车打开可执行文件以父目录为工作目录（资源管理器双击语义）**：此前走 opener 插件的 ShellExecuteExW 且 lpDirectory=NULL，子进程继承 R-Dir 自身进程 cwd——依赖工作目录的程序（如 Go 的 `filepath.Abs(".")`）拿到的是 R-Dir 启动目录而非 exe 所在目录。新增 `open_local_file` 命令：exe/bat/cmd 以 `current_dir(父目录)` + CREATE_NEW_CONSOLE 启动（控制台程序照常开窗、GUI 程序标志无效，与双击一致）；requireAdministrator 的 exe（CreateProcess 报 740 ERROR_ELEVATION_REQUIRED）退回系统关联打开（ShellExecute 弹 UAC，cwd 不保证）；.lnk 等其余文件保持原路径（快捷方式本就沿用其记录的起始目录）。非 Windows 平台语义不变。
- **未知类型试探预览（text-probe）：门控 + 组合探测**：本地未知/乱写/无扩展名文件不再一律「此类型暂不支持预览」——filekind 落 file 桶 → 新预览类 `text-probe`，选中时调新命令 `probe_local_file` 做内容探测（嗅探优先：先读 16B 头判图片 magic，命中直接路由；否则走文本读取，二进制文件最坏 IO 从「整读 8MB 再拒」降到 16B）。四态路由（`TextProbe` 组件）：text → TextView（顶部「未知类型，按纯文本预览」横幅 + 既有 UTF-16/lossy/截断提示，超 2MB 回信息卡）；image → 原图查看器（复用 30MB 门槛与超限缩略图回退）；binary → 「疑似二进制文件，不支持按文本预览」信息卡（不误渲乱码不出失败占位）；oversized（非图片超 8MB）→ 默认信息卡。已知二进制类型（video/audio/archive/app）与远程路径仍 info 不试探。探测按 `path|mtime|size` 会话缓存（下载中的半截文件改完自动重探），同文件只发一次 IPC。试探是纯文本渲染——未知类型无 languageForPath 映射，天然不进语法高亮的 dangerouslySetInnerHTML 分支。
- **magic 嗅探（手写子集）+ 图片路由三处接线**：`sniff_image_format` 只收精确前缀（PNG 8B / JPEG SOI / GIF87a·89a / WebP RIFF+WEBP / AVIF ftyp 品牌 avif·avis），共享/模糊容器不发言（ZIP 家族与 docx/jar/epub 同魔数、EBML、非 AVIF 品牌一律不猜；BMP 仅 2 字节纯 ASCII 可撞头、TIFF WebView 不解码、HEIC 解码链路不确定，均不入表）。接线：① `preview_data` 扩展名不支持时嗅探兜底（命中按对应 mime 回原字节，解码失败前端已有 fallback 链）；② `thumb_eligible`/`thumb_blocking` 同款兜底（嗅探图片在浏览条/画廊出真缩略图，AVIF 走 image crate 未启用解码特性时回图标）；③ probe 命令路由。嗅探绝不进 `list_dir`/目录扫描阶段。
- **浏览模式懒收录（画廊场景）**：`useSniffPreviewList` 在扩展名可判定清单基础上，对未知类型条目后台串行探测（仅预览栏开启或浏览模式打开时进行），命中图片的渐进追加进浏览清单（每 8 个命中批量落地渲染）——恢复工具/中断传输产出的无扩展名图片目录由此获得画廊体验；文本/二进制/超大不收录，其余收录面不变。`BrowseMode` 改收调用方算好的 `list`（清单口径单点化：App 侧 canBrowse/快捷键/浏览覆盖层共用同一清单）。
- **重命名框内拖选第二层修复（WKWebView 选区拖动手势）**：上条第一层修复（`select-text` 放行 + 按压早退）仍有残留——起手 `select()` 全选让框内按下永远落在选区内，而 WebKit 对按在选区内的按下走「拖动既有选区」默认手势（放大镜 + 只移动光标，永远拖不出新选区；Chromium 无此语义，e2e 测不出）。裸 `setSelectionRange` 塌缩又会连带打断 Blink 自己的原生拖选手势（两引擎皆失，单测与 e2e 双双暴露后定案）——最终把「按在选区内」这一路径整个接管：`preventDefault` 拦掉默认手势，mousedown 塌缩到按点（canvas 按实际字体量宽二分定位字符），mousemove 手动扩展选区，mouseup 收尾；光标态按下 / 按在选区外 / 双击三击（选词全选，`e.detail>1`）/ 非左键全部留给原生。RenameInput 三处挂载（详情行/搜索行/图标网格）一处修复全覆盖。
- **文本读取守卫升级 + 错误码化（`text_diff.rs`）**：① `BINARY_ERR` 按 CODE|中文详情 契约改为 `NOT_TEXT|疑似二进制文件，不支持按文本读取`（前端新增 `ERR_NOT_TEXT`/`isNotTextError`，i18n.ts 与 EXISTS 同款模式）；② 原仅拒目录的检查升级为常规文件守卫——目录/FIFO/socket/设备一律 `NOT_FILE|路径不是常规文件（目录/管道/设备），无法按文本读取`（试探门控放开后，无扩展名命名管道会永久阻塞读取；probe 命令同款守卫）。TextDiffDialog 两处错误展示（读取/保存）补 `terr()` 剥码翻译，否则码化后 zh 会裸显码前缀。
- 测试：cargo +6（嗅探 magic 正负例、probe 四态路由、非常规文件拒绝含 mkfifo、二进制产出 NOT_TEXT 码、preview_data 嗅探兜底；lib 229 通过）；vitest +17（preview 门控、probe 会话缓存、TextProbe 四态路由、useSniffPreviewList 懒收录、BrowseMode list 化与嗅探 tile、RenameInput 拖选接管 4 例、terr 剥码等；736 通过）；e2e +4（P4b 试探横幅/疑似二进制回退/zip 不试探，P4c 嗅探图片出原图 + 浏览懒收录 1/1 + 超大信息卡，重命名框内拖选回归×2（详情列表与网格，真实鼠标事件 + 拖拽幽灵显形断言）；全量 209 通过）。
- i18n：新 key「未知类型，按纯文本预览」「疑似二进制文件，不支持按文本预览」「文本读取失败」（TextView 失败占位原裸串补 t()）「文件超过 30MB，显示缩略图（「外部打开」查看原图）」（InfoCard 抽出时补 t()），新错误码 NOT_TEXT / NOT_FILE——知会语言包仓库补六语言词条（缺包时 terr 回退中文详情）。
- e2e 桩补缺（随本版带上）：tauri-mock 补 `open_local_file` 桩（上条批次把双击本地文件改走该命令，S3/31D 因缺桩失败）；read_text_file / 新增 probe_local_file 桩对 .bin / 无扩展名二进制按真实后端契约产出 NOT_TEXT 码——对齐 Tauri `Err(String)` 的 reject 形态（throw Error 会被 String(e) 加 "Error: " 前缀破坏码匹配）。

## v0.41.1 (2026-11-05)

补丁版本：预览选区三连修 + 新建/重命名体验批次（本版主体）。

- **预览文本选区三连修（预览栏启用时）**：① 选中预览文字时 Ctrl/Cmd+C 复制所选文字而非文件——有非空文本选区就交给原生复制，无选区仍是复制文件；② 光标落在预览文本里时 Ctrl/Cmd+A 全选预览文本、点文件行后恢复全选文件；③ 光标在预览文本里时 Ctrl/Cmd+X 不再把文件剪切走（预览只读）。
- **行右键菜单直接新建**：「新建文件夹 / 新建文本文件」进入条目右键菜单（「分享此目录」与「压缩为」之间，作用于当前目录；详情列表与大图标视图共用）——长列表铺满视口后右键不到空白的痛点；文案复用既有词条零新增 key。
- **新建后立即进入行内重命名**：创建成功先把新条目乐观插入列表，重命名输入框下一帧即现，不再等 list_dir 返回（长目录要数百毫秒甚至更久，体感是「建了但没进重命名」）；刷新结果整表替换，行 key 不变不重挂载不闪。
- **新建自动编号（对齐资源管理器）**：连续新建顺延「新建文件夹 (2)」「(3)」…不再报「已存在」；列表过期撞名靠新 EXISTS 错误码（CODE|中文详情 契约）自动顺延重试——本地 ops 撞名产出 EXISTS 码且 create_file 改 `OpenOptions::create_new` 原子语义（原 `fs::write` 会静默覆盖同名文件，语义错误）；SFTP mkdir/touch 加 stat 预检产出 EXISTS 码（远程刷新慢、列表过期竞态更常见）；NFS 维持前端按列表去重覆盖稳态。新错误码 EXISTS 知会语言包仓库补六语言词条（缺包时 terr 回退中文详情）。
- **新建/重命名输入框弹闪根治（两处焦点拉锯）**：① RenameInput 起手安定窗口（约 1.1s）——radix 关菜单回焦等程序性抢焦落在首次持焦后不再误杀会话（「瞬闪即关」），失焦收口只在窗口外生效，重试聚焦延至 0/120/300/600/1000ms，真实点击仍走 window mousedown 先行收口；② 菜单关闭即卸载——radix 菜单的 150ms 退出动画期间 FocusScope 陷阱仍拦截页面焦点，与乐观插入的输入框互相拉锯（选区可见弹闪），现在「新建文件夹 / 新建文本文件 / 重命名」入口点击置位 suppressRefocusRef 让菜单 onCloseAutoFocus 跳过回焦触发元素（消费即复位），且 ui/context-menu / ui/dropdown-menu 去掉 `data-[state=closed]` 退出动画、关闭即卸载（陷阱与输入框生命周期不再重叠；副作用仅是菜单收起不再淡出）。曾试过行菜单 `modal={false}` 绕开陷阱，但非模态下展开折叠组会触发 popper 重定位死循环（zip 项持续 unstable 直至菜单被关，9 例 e2e 超时），已回退模态。
- **新建后「正在加载…」横条连闪两次修复**：① 本地落盘 api（新建/改名/删除/复制/移动/压缩/解压/回收站还原）登记自变更静默窗口 4.5s（> fs watcher 轮询间隔 2s），`fs://changed` 跳过窗口内目录——应用自己的操作本就各自刷新过窗格，watcher 冗余轮次一并消除（此前改名/删除/粘贴后也各多闪一次；窗口内真实的外部改动会被吞一次，下次外部改动仍会刷新）；② 已填充的本地窗格快速重读不再点亮横条（旧列表保持可用、结果落地原地替换；首次进入目录无内容可展示与 sftp/nfs 慢速后端保留横条反馈）。
- tauri-mock：create_dir / create_file / sftp_mkdir 撞名抛 EXISTS 对齐真实后端 + 可注入 `__RDIR_IPC_DELAY__` IPC 延迟钩子（复现真实耗时下的乐观插入/焦点竞态）。
- **搜索模态框 Esc 收口不依赖焦点**：面板的 Esc 此前挂在面板 div 的 React `onKeyDown` 上，依赖「焦点在面板内」的冒泡——菜单改为「关闭即卸载」后，Esc 关掉菜单的瞬间焦点尚未恢复（radix 回焦走 `setTimeout 0`），紧接着的 Esc 会落空，面板再也关不掉（发布门禁 e2e S5 在 CI 必现、本地未踩中）。现改 document **捕获阶段**监听：无论焦点在哪都生效；「菜单还在 DOM 时让位只关菜单一层」的判定在捕获阶段是确定性的（radix 的冒泡级处理此刻尚未运行）。
- 测试：cargo +1（create 撞名产出 EXISTS 码；lib 222 通过）；vitest +8（RenameInput 安定窗口 4、api 自变更登记 4；FileList 失焦两例改「出窗后失焦」语义；711 通过）；e2e +3（行菜单新建并改名、连续新建自动得 (2)、500ms list_dir 延迟下输入框先于刷新出现且横条不闪会话存活；全量 205 通过）。

## v0.41.0 (2026-11-03)

- **预览语法高亮（渐进增强）**：文本预览遇到有对应语法的代码/配置文件（rs/ts/py/go/java/json/yaml/toml/ini/css/html/markdown/diff/bash/powershell/Dockerfile/Makefile/.bashrc 等 72 个扩展名 + 14 个约定文件名）时，先渲纯文本立即可见，高亮就绪后整段替换为着色 span——首屏零延迟，预览打开速度不变。span 不改变字符数与折行位置，v0.41 的选区/右键复制/全选语义不变。选型 highlight.js（`lib/core` + 按语言动态 import）：33 个语言模块各自独立 chunk、预览到对应类型才拉取，主包仅增 core；不引第三方主题 CSS，`.hljs-*` token 颜色直接映射 App 亮暗两套 oklch 取值（色相沿用品牌蓝 225-235 / 注释灰 260 / 字符串绿 150-155 / 数字琥珀 65-80 体系），亮暗切换零成本。保守映射：hljs 无对应语法的（vue/zig/csv/tsv/log）与 `.env*` 一律保持纯文本；语言模块加载失败 / 语法抛错 / 产物 span 数超 2 万护栏（极端 token 密度）均回退纯文本——高亮只能是增强、不能是回归（v0.28.1 主线程教训）。仅作用于截断后的 256KB 显示文本（`lib/highlight.ts` + `TextView` + `index.css` `.codehl` 作用域）。零新增 i18n key。
- 测试：vitest +11（`highlight` 语言映射/HTML 转义/未知语言与 span 护栏回退；`TextView` 三态——先纯文本后高亮替换且原文不变 / 无语法保持纯文本 / 读取失败占位）；e2e preview.spec 新增 P9（settings.json 出 `.hljs-*` span 且原文保留、Notes.txt 始终无 span、高亮后三击选行仍可用），既有 P1-P8 全绿。
- **预览改为「会话内一键开关」，启动不自动展开**：无论上次退出时预览是否开着，程序启动一律不打开预览拉门（开屏干净，点文件就是普通选择；`loadPreviewPrefs` 忽略持久化的 enabled，只有宽度跟随偏好）。需要预览时点标题栏预览按钮（见下条）或按空格一键开启，本次会话内即开即用、点任意文件即预览；关闭（按钮再点一下）后彻底不预览。设置 → 预览 的默认宽度照常持久化。
- **预览改为「一键全开 / 全关」的窗体级开关（标题栏扳手右侧）**：原设计两层状态（总开关 + 空格展开）操作复杂——开了总开关还要按空格才展开。现在标题栏新增 Eye 预览按钮（工具扳手右侧、窗口级常驻，不属于任何标签/地址栏）：**点一下直接展开预览拉门（点任意文件即预览），再点整体关闭**，无中间步骤；高亮 + `aria-pressed` 表达状态。状态全局持久（`rfm.preview`），切换标签/分屏不会「又要打开」。空格语义微调：未启用时一键开启（原弹「去设置开启」提示），启用中仍为拉出/收起拉门；「收起」/贴边把手保留为临时收放入口。按钮文案复用既有词条（预览栏 / 启用预览栏），零新增 key；不再使用的 key：「预览栏未开启：设置 → 预览 → 启用预览栏」，知会语言包仓库清理。
- **预览文本可选中复制（v0.41）**：文本预览加 `select-text` 显式放行选中（防上游样式回退），并接应用内右键菜单（复制选区 / 全选）——桌面 WebView 的默认右键菜单此前被全局 contextmenu 兜底屏蔽（只放行 input/textarea 等编辑上下文），`<pre>` 不在其中导致预览文本无法右键复制；菜单打开瞬间快照选区（与地址栏编辑态同款做法），「全选」经 Range 选中整个 `<pre>`。只读预览不变，不加编辑能力。
- **移除地址栏右侧「已连接的路径（窗格列表）」下拉**：低频入口按用户反馈隐藏——Toolbar 的 `trailing` 插槽不再挂 `PaneListMenu`，App 内 `paneList` 聚合与 `activatePane`（激活跨标签窗格的唯一调用方即该下拉）一并移除；`PaneListMenu` 组件与其单测保留（可随时回接）。窗格/标签的常规切换路径（标签栏、分屏点击、快捷键）不受影响。
- **大图标视图：长文件名第二行被拦腰切断修复**：IconGrid 的文件名标签此前没有 `shrink-0`——格内空间不足时被 flex 压缩（实测长名标签被压到 23.7px ≈ 1.7 行），再经 line-clamp 的 overflow:hidden 沿字形中部硬切（中文/俄文等长名必现）；且标签区预算本就不足（GRID_LABEL_H 30 + GRID_PAD 12 连同 padding/间距 < 实际所需 47.5px）。现标签与内联重命名框 `shrink-0`（永不压缩）、`GRID_LABEL_H` 30→36（两行 11px/leading-tight 27.5px + gap 4 + 行高余量），长名稳定显示完整两行 + 省略号，行距 114→120px；完整名仍可悬停浮层（grid-label-full）/ title 查看。
- 测试：persist 单测改为「启动一律关闭（忽略持久化 enabled）+ 宽度持久化」断言；e2e preview.spec 重写（启动不自动展开 + 一键开关语义：标题栏按钮全开/全关、空格拉出/收起、跨标签状态保持），新增 P3b 预览文本选中 → 右键复制 → 剪贴板断言与「全选」（复制项的禁用态走 state 而非 ref——JSX 的 disabled 是上次渲染的快照，ref 变化不会重渲染菜单内容）；tauri-mock 新增 `disablePreview` 助手，smoke / optimizations / undo-compress-move 三个文件的 beforeEach 恢复「预览关闭」前置（预览拉门展开时会盖住内容区右缘 360px——右窗格头、分屏右窗格与网格右缘条目的点击会被拉门拦截，共 18 例受累）。

## v0.40.1 (2026-11-03)

- **修复「在线获取」卡死整个界面**：`nfs_plugin_install_online` / `nfs_plugin_import` 此前是同步 Tauri 命令——同步命令跑在主线程，内嵌的 ureq 阻塞 HTTP 会把整个 UI 事件循环挂死（网络慢时表现为整窗无响应）。改为 `async` + `spawn_blocking`（UI 全程可响应，按钮禁用 + 「获取中…」反馈）。
- **HTTP 超时**：ureq 默认无超时，直连 GitHub 不可达/限速时会无限等待。现在连接 15s 超时；JSON 请求整体 30s、插件包下载整体 300s（兼顾国内直连 objects.githubusercontent.com 的限速场景）；传输类错误附兜底提示（检查网络/代理或手动下载 .rdplugin 导入）。
- 发布工程遗留清理：无（与 v0.40.0 同源，仅此两处修复）。

## v0.40.0 (2026-11-03)

- **NFS 改为可安装的伴生进程插件（发行版瘦身 ~600KB）**：主程序发行构建不再内嵌 NFS 客户端（`--no-default-features --features sftp,share,nfs-sidecar`），Windows 安装器 4.5MB → 0.39 的 5.2MB 回落到 4.5MB 量级；NFS 能力经 `.rdplugin` 插件包动态获得，SFTP 维持内建不变。
- **插件 crate（`src-tauri/crates/rdir-nfs`）**：workspace 化，NFSv3 客户端（会话池/会话/递归传输）整体迁入；`client` feature 门控客户端本体，协议类型（`protocol.rs`：Op / Frame / XferEvent / NfsEntry / TransferPlan，`PROTOCOL_VERSION = 1`）恒编译——主程序（InProcess 后端，开发/全量构建）与伴生进程二进制（`rdir-nfs`，stdio JSON 行协议服务）共用同一客户端代码。**修复 v0.39 会话池克隆丢失**：自由函数原 `pool.clone()` 后插入新会话随克隆丢弃，导致每次操作重连——签名改 `&mut SessionPool`，会话真正跨操作复用（导航/传输明显提速，尤其高 RTT 链路）。
- **NfsBackend 抽象（`nfs_backend.rs`）**：lib.rs 全部 nfs:// 路由（list_dir / stat_path / 文本比较 / 编辑保存 / 远程打开 / 七个 nfs_* 命令）收敛到统一 trait，cfg 双分支清零；三种实现——InProcess（feature = "nfs"）、Sidecar（伴生进程，feature = "nfs-sidecar"）、Unavailable（极简构建）；并存时内嵌优先。Sidecar 宿主：懒启动（首次 nfs:// 调用，每次启动前重读 install.json，装完即用无需重启）、按 id 多路复用（列目录与传输并发）、进程崩溃自动重启、5 分钟空闲回收、取消旗标轮询转发（download_plan 无事件操作的取消）；事件/取消契约与 SFTP 完全同构，前端零改动。
- **.rdplugin 安装链路（`nfs_plugin.rs`）**：zip 容器（manifest.json + 二进制）。校验链缺一不可：包内 manifest 的 id / 协议版本 / 最低宿主版本 / 目标三元组 / 二进制 sha256；在线获取另经 HTTPS Release 上独立发布的 `rdir-nfs-manifest-<target>.json` 校验整包 sha256（校验和来源独立于包本体）。落盘原子写 + unix chmod 0755 + macOS quarantine 属性清理；旧版本目录自动清理。在线走官方 GitHub Release 通道（ureq/rustls）；本地导入同一校验链。只信官方通道，不开放任意 URL。
- **插件面板三态**：设置 → 插件的 NFS 条目在发行构建下为「外置」——未安装显示「在线获取 / 导入 .rdplugin」按钮，已安装显示启用开关 + 卸载；卸载有确认。内嵌构建（feature = "nfs"）仍显示「内置」。`PluginInfo` 增 `installed` 字段。
- **发布流水线**：发行口径改落在 Cargo 默认 features（`default = ["sftp","share","nfs-sidecar"]`，内嵌 NFS 变为 opt-in `--features nfs`）——tauri CLI 只有 `--features`（可加不可减、无 `--no-default-features`），v0.40.0 首发 tag 因把 `--no-default-features` 经 tauri-action 传给 `tauri build` 而三平台构建即报 `unexpected argument`，本版修正；插件打包步骤补显式 `--target`（macOS x64 job 在 arm64 runner 上原会打出 arm64 二进制却被标成 x86_64）；新增每平台 `rdir-nfs` 编译 + Node 脚本打包 `.rdplugin`（`tools/pack-nfs-plugin.mjs`，纯 stdlib zip deflate，跨平台字节级一致；macOS arm64 实测 2.7MB 二进制 → 1.2MB 插件包）+ 独立 manifest 上传 Release（rdir-nfs crate 与宿主同版号，由 version sync 一并写入）；test job 升级 `cargo test --workspace` 把插件 crate 的协议/回环测试纳入发布门禁。
- **本地编译口径变化**：`cargo build` / `pnpm tauri dev` 默认即发行形状（NFS 走插件）；要内嵌 NFS 的开发构建用 `cargo build --features nfs` / `pnpm tauri dev --features nfs`。
- **主题包滚动发布（`theme-packs.yml`）**：示例包发布独立于 app 版本节奏——`examples/themes/**` 变更或手动触发时，zip 整包 + 9 个单文件覆盖上传到固定 tag `theme-packs` 的滚动 Release（`--latest=false` 硬约束：`releases/latest` 被应用内检查更新与 NFS 在线安装消费，主题包 Release 不得成为 latest）。下载后经设置 → 外观 → 主题包导入。NFS 插件维持随主 Release 发布（插件/宿主版本锁死配对 + Draft→转正原子性，独立 tag 只添账本不解决问题）。
- **主题调色盘实际随本版落地**：v0.39.0 段落所述调色盘（ThemeStudioDrawer / themeEditor / oklch 编辑 / 全局色相联动 / 保存导出）当时未随 v0.39.0 构建入库（文件滞留工作区），本版一并提交生效——功能描述与测试数字以 v0.39.0 段落为准。
- **测试**：cargo 233 通过（主 crate 221 + rdir-nfs 12：协议线形状 / 帧往返 / cancel 帧 / 双工回环端到端 ping-坏行-cancel-EOF 退出、客户端既有用例随迁、NFS 真机集成用例保留（服务器不可达自动跳过）；主 crate 新增插件包 manifest 契约拒绝（平台/id/协议）/ 合法包往返 / sha256 / 版本比较）；vitest 693 通过（+4：插件面板三态渲染与回调）；e2e 197 通过（mock 补 `installed` 字段与四个 nfs_plugin_* 命令桩）。

## v0.39.0 (2026-11-02)

- **SMB / Windows 网络共享（内置插件）**：地址栏 `smb://host/share` 或直接输入 `\\host\share` 浏览 Windows 共享，`smb://host`（或 `\\host`）列出服务器全部磁盘类共享（NetShareEnum，排除 IPC$/ADMIN$ 等管理共享）。实现走 **UNC 委托**：`smb://` 仅翻译为 UNC 路径，一切文件操作复用本地引擎（浏览/搜索/预览/缩略图/复制移动/差异比对全量能力，条目以 UNC 本地路径返回，前端零特判）；认证走系统凭据（访问被拒时提示先在资源管理器打开一次或 `net use` 预认证）。仅 Windows 提供共享枚举，其他平台可挂载后按本地路径浏览。
- **NFS 网络文件系统（内置插件，feature = "nfs" 可编译期拔出）**：地址栏 `nfs://host/export/path` 直连 NFSv3 导出（纯 Rust 客户端 nfs-rs，RPC 直连不经系统挂载，Windows/mac/Linux 全平台可用），`nfs://host` 列出服务器全部导出（等价 `showmount -e`）。导出根自动探测：从最短前缀到完整路径逐个尝试挂载，首个成功者即导出根，余下为会话内相对路径；会话池 LRU 上限 8，导航即连接（无服务器管理界面）。能力对齐 SFTP：浏览 / stat / 文件与文件夹上传下载（递归 + 两阶段进度 + 可取消）/ 新建 / 删除（递归）/ 重命名 / 文本比较与编辑保存（临时副本回传）/ 远程打开（下载到远程临时目录）/ 同步比对（maxDiffLevel 2）。挂载 URL 路径段按 RFC 3986 编码，中文目录名全程可用；进度/取消事件与 SFTP 同构（取消 id 沿用 sftp: 前缀，前端取消路由零改动）。
- **插件面板**：设置 → 插件新增 SMB / NFS 两项（builtin，均可开关，无配置面板）。
- **地址栏 scheme 输入修复（实测发现，并入本版）**：`smb://`、`nfs://` 输入此前被 Toolbar 提交与 App 导航两处 scheme 枚举白名单（只有 sftp/http/tags）漏判，被当相对路径拼进当前目录且 `//` 归一成 `\`（形态 `F:\…\smb:\host`）就地报「路径不存在」——scheme 判定通用化为正则并三处收敛到 `cmdline.hasScheme`，后端 `resolve_path` / `complete_path` 加 scheme 早退防御（此类输入永不参与本地拼接/补全）；新增通用化的直接收益是以后再加协议零补漏。
- 测试（SMB / NFS）：cargo +15（nfs 挂载 URL 段编码 / 属性解析 / 相对路径归一、smb 路径翻译 / UNC 服务器根判定 / 本地化透传、resolve_path scheme 不拼接 / complete_path scheme 空结果；真机集成用例：NFS 列导出→列目录→8MB 下载→上传覆盖回读→mkdir/touch/rename/递归删除→取消上传半成品清理全链路（服务器不可达自动跳过），SMB NetShareEnum 共享枚举（无预认证会话自动跳过））；vitest +3（isNfsPath 判定、nfs 后端能力位、hasScheme 通用化）；e2e +2（scheme-addressbar：mock 报错保留原始路径、反向断言无 `smb:\` 形态），全量 186 通过。
- **主题包（可安装配色）**：设置 → 外观 → 主题包支持从本地安装 `.rdtheme.json` 纯数据配色包（白名单 23 个颜色 token，不含代码、不支持任意 CSS），安装后立即可选、可删除；主题包与浅色 / 深色 / 跟随系统同层互斥，包内 `base` 只决定组件用哪套明暗变体。token 经 `documentElement.style.setProperty` 内联应用，白名单外 key 与非法颜色自动跳过，不拼接 `<style>` 文本。
- **设置面板皮肤跟随主题包**：面板底色 / 表面 / 主色渐变 / 装饰光斑由包调色板自动派生（`--glass-*` 变量，`index.css` 原值为兜底），包作者无需额外配置；无主题包时「云舒云卷 / 黑金纹琉璃」皮肤与改动前一致。
- **Rust 存储层**：新增 `themes.rs`（`themes_list` / `theme_install` / `theme_delete`），包存 `app_config_dir()/themes/<id>.json` 并原子写入；id 正则 + 名称长度 + 64 KiB 上限 + token 形态校验，删除仅接受合法 id（防路径穿越）；坏包进列表 `errors`，不阻塞其他包。
- **示例包**：`examples/themes/` 提供 8 个纯数据配色包，需手动导入，不内嵌进应用：金秋 / 红枫 / 桃花粉 / 青涩 / 浅海蓝（light），酒红 / 蓝莓 / 紫罗兰（dark）。
- **主题包卡片选中态修复**：卡片内层按钮此前沿用分段钮的 `aria-pressed` 皮肤规则，选中时被 `--primary-grad` 整块涂满（浅色成饱和蓝、深色成金板，文字压上去看不清），现加 `theme-card` 类豁免，选中态只由容器淡底表达。
- 测试（主题包）：cargo +6（id 规则 / 安装-列表-删除往返 / 坏包隔离 / base 与空名称 / 超大文件 / 删除穿越）；vitest +14（应用与清除 / base 回落 / 白名单外 key / 非法颜色跳过 / 面板变量派生 / active id / 缩略色 / 设置面板卡片与禁用态）；e2e +4（浅色包 / 深色包 / 设置面板选包与回默认 / 全部示例包都能应用且 `.dark` 跟随 base）；全量 vitest 653 通过、e2e 190 通过。
- **主题调色盘（自定义配色工具）**：设置 → 外观 → 主题包 → 「调色盘」，或快捷键 `mod+alt+p`（可改键，命令面板同样可达）打开右侧非模态拉门——背后就是真实界面，拖滑杆整个应用实时变色（草稿只活在内存，经 `applyThemePack` 压过当前主题，不落盘）。起点取当前主题包、否则取当前明暗的内置色，也可从「基于」下拉切换到任一已安装包 / 内置浅色 / 内置深色（有改动先确认）。23 个 token 按语义分 6 组（表面 / 文字 / 主色 / 次级 / 状态 / 边框）数据驱动渲染，每行 色块 + 名称 + 值，点色块弹出 L（明度）/ C（彩度）/ H（色相）滑杆，轨道即该维度色谱；`--border` / `--input` 多一根不透明度滑杆，`--shadow` 用 无 / 轻 / 中 / 重 预设；任意行可直接改原值、单项恢复原值、整体重置。hex / rgb 等写法自动归一化为 oklch 再编辑。
- **全局色相联动**：识别调色板主导色相（彩度 ≥ 0.02 的主题色里 ±25° 成员最多的簇），拖一根滑杆整体旋转主题色系（保留各自明度 / 彩度 / 透明度），文件夹 / 成功 / 危险三个功能色不跟随；全灰阶调色板时禁用。
- **快捷键「收回墙内」**：与预览栏同款机制——再按 `mod+alt+p` 或点头部「收回」只把面板滑出视口（200ms），草稿与滑杆状态全保留、配色继续生效，方便全宽审视整体效果；贴边把手 / 再按快捷键拉回。「×」才是关闭：有未保存改动先确认，关闭即回到原主题。调色盘 z-50 压过预览栏 z-40，两者互不干扰。
- **保存 / 导出**：「存为主题包」经新命令 `theme_save` 原子写入 `themes/<id>.json`（允许覆盖同 id，重名先确认），写入后自动选用该包、已存内容成为新起点；「导出」走系统保存对话框经 `theme_export` 写到任意路径。两者都写全量 23 个 token（所见即所得），id / 名称按安装同一套规则校验，非法时按钮禁用并提示。
- 测试（调色盘）：cargo +2（保存覆盖同 id 并补 `$schema` / 导出到指定路径与目录缺失）；vitest +35（oklch 解析与序列化、hex/rgb 换算、分组恰好覆盖白名单、id 清洗、草稿生成与脏检查、主导色相与旋转跳过功能色、序列化与校验；抽屉渲染 / 收回展开 / 元信息编辑 / 禁用态 / 弹层滑杆数 / 原值输入 / 恢复原值 / 阴影预设 / 分组折叠 / 色相禁用）；e2e +7（快捷键打开草稿即生效、弹层拖动实时变色与收回墙内保留、全局色相联动、设置入口、保存落盘并选用、导出经对话框、关闭放弃草稿）；全量 vitest 689 通过、e2e 197 通过、cargo themes 8 通过。

## v0.38.0 (2026-10-31)

- **界面语言七选项切换（i18n）**：设置 → 外观 → 界面语言 可选 中文简体 / 中文繁體 / English / Deutsch / 日本語 / Português / Español，即改即存（`rfm.language` 持久化）、无需重启；默认中文简体，存量用户与既有测试零感知。繁体采用台湾用语（檔案/資料夾/設定/伺服器/遠端/儲存）。语言包放独立仓库 [R-Dir-L10n](https://github.com/cangyunye/R-Dir-L10n)（`github:cangyunye/R-Dir-L10n#v0.4.0`，六语言包各 815 条），构建期随应用打包；key 采用中文原文，查不到翻译自动回退中文，新增文案不被翻译进度阻塞。
- **界面字体随语言自适应**：默认字体族按「平台 × 界面语言」选取——日语默认 Yu Gothic（日文字体优先，修复日文汉字被雅黑默认栈渲染成中文字形变体的问题；mac 回退游ゴシック/ヒラギノ，末位雅黑兜底罕见中文字符），并新增 Yu Gothic / Meiryo 两个日文预设（label 为字体专名，零新增 i18n key）；英/德/葡/西默认「系统默认」（Segoe UI/system-ui 优先，拉丁变音符 ä/ö/ü/ß/ñ/ã/ç 全覆盖，一个拉丁选择同时服务四门语言）；中文不变（Windows 雅黑 / macOS 苹方）。手动选过字体的存量用户不受影响，自定义字体文本框保留。
- **全量文案迁移（四批，六语言同步）**：应用菜单/工具菜单、条目与空白处右键菜单、命令面板（搜索跟随语言）、设置面板十个分区、全部对话框（差异比对/文本比较/SFTP 连接/主密钥/分享/冲突裁决/删除确认等）、搜索面板、侧栏（含 Finder 风格标签预设名）、状态栏传输阶段文案、标签栏、预览栏/图文浏览、属性栏/属性弹窗、收藏夹、App 层通知/确认框/解压与压缩提示、窗口控制按钮——各语言界面无裸中文残留（Rust 进度帧文案与安装器除外，属二期）。
- **错误串码化（功能前置）**：Rust 取消/解压密码/命令未找到错误改按 `CODE|中文详情` 契约产出（`CANCELLED` / `NEED_PASSWORD` / `WRONG_PASSWORD` / `CMD_NOT_FOUND`），前端按码匹配替代中文字符串匹配（附带修复：普通错误含「取消」字样会被误判为用户取消的隐患）；中文界面显示经 `terr()` 剥码留详情，与码化前逐字一致。错误码影响功能正确性，已随语言包首批就位（六语言各译 4 码）。`NEED_MASTER_KEY` 冒号格式不受影响。
- **测试**：新增 i18n 翻译层单测（占位符/回退/码解析）、LanguageProvider 绑定单测、英文/德/日/葡/西/繁中冒烟 e2e 共 20 条（设置面板/应用菜单/右键菜单/状态栏/持久化重载）；cargo 197 / vitest 637 / e2e 184 全绿。
- **工程**：语言包仓库自带 `AGENTS.md`（LLM agent 维护指南）与覆盖校验脚本（extract-keys / check-coverage，815 keys×5 包全程把关，含占位符一致性硬校验，抓出漏译与提取盲区：变量传参 key、`translate` 别名、前导空格、key 内换行）；`pnpm check:loose` 供翻译滞后期。

## v0.37.0 (2026-10-30)

- **远程文件「打开方式」先下载再打开（行为修复）**：右键 SFTP / HTTP 文件的「打开方式」「用 Visual Studio Code 打开」「选择其他应用…（选定即用）」此前会把 `sftp://…` 原始串直接塞给本地应用（应用把 URL 当路径，静默失败）——现与双击「打开」对齐，经 `ensureLocalCopy`（App.tsx 分发助手）先下载到远程打开临时目录再把本地路径交给应用（下载提示 + 状态栏进度照常），本地路径行为不变；HTTP 文件「打开方式」同样取回本地副本，双击「打开」仍走浏览器。Rust `launch_custom` 加防呆护栏：远程协议路径一律报「远程文件需先下载到本地再打开」，杜绝任何调用方再漏传。
- **远程临时目录可配置 / 统计 / 清理（设置 → 远程临时）**：远程文件打开暂存目录默认 `<系统临时目录>/r-dir-remote`（原 `r-dir-sftp` 改名后端中性；旧目录残留属系统临时副本，不迁移、随系统清理）。分区含：当前生效路径（等宽截断展示）+「更改目录…」（系统目录选择对话框）/「恢复默认」、占用统计（N 个文件 · 共 X，打开设置 / 改目录 / 清理后自动刷新，可手动「刷新」）、「立即清理」（复用侧栏既有清理链路，空目录与释放量提示一致）。配置存 localStorage `rfm.remote-temp-dir`，由 api 层经命令参数 `local_dir` 传入后端（`sftp_download` / `remote_temp_info` / `remote_temp_clear`，未配置回退默认），侧栏「清理远程临时文件」自动尊重自定义目录。`remote_temp_info` / `remote_temp_clear` 移出 sftp feature 门控并抽到无门控 `remote_temp` 模块（只碰文件系统、服务所有远程后端）；未来新后端（网盘等）在前端 `isRemoteSchemePath` / `ensureLocalCopy` 加一个分发分支即可接入。
- **覆盖确认展示源/目标指纹：单文件查大小 + MD5，批量不重复查询（v0.37）**：
  - **本地同名冲突裁决弹窗**：文件级冲突展示源/目标的大小与 MD5（新命令 `file_fingerprints`，256KB 流式读取不整载内存，spawn_blocking 不卡 UI）；MD5 一致时绿字提示「两个文件内容相同」。**只查询当前展示的这一条**——逐条裁决时每条按需查询一次，「全部覆盖」直接关窗、剩余文件不再查询；目录冲突不查（MD5 语义不成立）。查询失败不阻塞裁决（指纹行隐藏）。
  - **SFTP 覆盖上传 / 覆盖下载确认**：单文件同名冲突时附「源 X　目标 Y」大小对比（本地侧取 `stat_entry`、远程侧复用既有的 `list_dir` 条目）；**不显示 MD5**（远程算哈希代价高且不普遍支持）。多条同名维持仅列名单，不逐条查询。任一侧是目录或大小不可知时回退原名单文案。
- 测试：cargo +2（resolve_temp_dir 未配置回退 / 自定义原样、launch_custom 远程路径拒绝；原临时目录统计清理用例随函数迁移改参数化；指纹 MD5 标准向量 / 目录与缺失回退 / 跨缓冲读取一致）；vitest +3（远程临时目录持久化：默认空串、保存往返去空白、空值恢复默认）+5（冲突弹窗指纹：展示与查询参数、MD5 一致提示、目录不查、逐条查询不批量预查、查询失败不阻塞裁决）；e2e +1（设置 → 远程临时：默认目录与占用展示、一键清理）并同步 tauri-mock（`remote_temp_info`/`remote_temp_clear`、临时路径改名、`file_fingerprints` 虚拟 FS 指纹）；tsc 通过；全量 vitest 619、cargo 202、e2e 160 通过。

## v0.36.0 (2026-10-30)

- **设置面板双主题皮肤：浅色「云舒云卷」磨砂玻璃 / 深色「黑金纹琉璃」**。设置框挂 `settings-glass`、页面遮罩挂 `settings-overlay`，在面板子树内局部重定义主题 token（`@theme inline` 工具类直引变量），面板内全部控件（分段选中 / 滑杆 / 开关 / 横幅 / 徽章）零改动自动换肤，皮肤不泄漏到其他弹层。**面板本体一律实色不透明底**（保证可读性），云影 / 金纹等装饰画在元素自身的多层 `background-image`（底色之上、内容之下）：
  - **浅色**：云白实色底 + 三团天蓝 / 青色云影光斑 + 左上斜向天光高光 + 冷调青灰发丝边；左栏叠一层微光渐变，像独立玻璃片。
  - **深色**：玄黑实色底整体换金——面板内 `--primary` 局部改为金色，分段选中、滑杆、开关、录制横幅、「内置」徽章自动跟金；金发丝边框 + 低透明金色手绘流线（金纹 SVG）+ 顶部金晕，像琉璃内侧反光；分区标题镀金。
  - **原生 range 滑杆绑 `accent-color`**（此前只吃浏览器默认蓝，深色下滑杆与金色主题脱节）。
  - **主色微渐变 token**（`--primary-grad` / `--accent-grad` / `--primary-grad-wash`，浅色蓝→靛青、深色金→琥珀）：挂分段选中（`aria-pressed`）、侧栏当前项（`aria-current`）、`bg-primary/10` 淡底（关于图标底 / 徽章 / 横幅）三类大面积纯色，替代单一纯色。
- **设置面板视觉收敛**：分区标题从蓝色 `text-primary` 改中性灰小字（蓝只留给交互控件与状态）；「一行一框」合并为「一组一卡 + 发丝线分行」，说明文字统一为无边框灰注释，边框噪音减半；键位列表去斑马纹（留分隔线）；分享区原生 checkbox 换统一开关（新抽 `SwitchVisual`，滑块改白色修深色关闭态对比度）；空状态改虚线框。顺手修三处：标题栏 Keyboard 图标换齿轮、字体大小注释「默认 15px」纠正为 13px、footer 去 localStorage 术语改「更改会自动保存」（theme-mode / smoke e2e 断言同步）。
- **使用指南快捷入口**：`DOCS_URL`（cangyunye.github.io/R-Dir-Docs）入 `lib/update.ts`，设置 → 关于「使用指南」按钮、⋮ 应用菜单「帮助」组、命令面板「打开使用指南」三处入口，与「GitHub 仓库」同模式走 `openUrl` 系统浏览器。
- 测试：tsc 通过；vitest 全量 611 通过；theme-mode e2e 3 通过；浅 / 深色两主题 Playwright 截图逐屏核对（外观 / 预览栏 / 收藏分享 / 插件关于）。

## v0.35.0 (2026-10-29)

- **快捷键体系修复（重点：两处默认配置下的主路径 bug）**：
  - **空格双语义双触发**：预览栏未启用时按空格既切换选中、又冒泡到全局弹出「预览栏未开启」错误提示——行内改为只切换选中并阻断冒泡；焦点在列表空白处（无行聚焦）时仍提示去设置开启。**回车双触发**：行内回车打开条目后事件继续冒泡到全局再执行一次「打开」，本地文件被外部程序打开两次 / SFTP 文件双重下载——已阻断。
  - **弹层按键仲裁（modal-stack）**：十个弹层统一登记全局层级栈，Esc / 回车只由栈顶弹层响应。修掉三类问题：一次 Esc 连关多层；低层级确认框开在比对模态后面「隐形」替用户按回车执行删除；⌘⇧F 隔着弹层把内容搜索面板开成隐形层。任意弹层打开期间全局快捷键分发暂停（浏览模式 / 同步比对的 mod+shift+e / mod+shift+x 两个开关键位除外）；设置里录制键位时按 Esc 只取消录制、不再连带关闭整个设置对话框。
  - **macOS Alt+1 / Alt+2（视图切换）修复**：按住 Option 时数字键产生死字符（`¡` / `™`），归一化层补 `Digit1-9` 物理键位映射后可正常命中。
  - **输入法（IME）守卫补齐**：地址栏、标签重命名、侧栏改名/新增输入框、冲突改名框、文本比对窗——组合输入中的回车上屏 / Esc 取候选不再被误当成提交或关窗。
- **界面**：
  - **字体族切换修复**：`body` 自带 `font-family` 覆盖了 JS 写到根元素的字体设置，导致设置 → 字体族切换无效——默认栈移至 `html`、`body` 改为继承；字体清单新增**黑体**（SimHei / mac 回退 Heiti SC），宋体补 mac 回退（Songti SC）。
  - **Windows 字体默认微软雅黑**：「系统默认」在 Windows 显式接 `Microsoft YaHei`（此前中文字符无字体可命中，WebView 回退宋体）；静态默认栈也改用默认版雅黑而非 YaHei UI 变体，Segoe UI 在前保住拉丁字符观感。
  - **新建文件 / 文件夹后自动滚动定位**：在长列表末尾右键新建时，新条目按名称排序可能落在视口外、行内重命名输入框根本不可见——创建后自动把滚动窗口推到重命名行（详情列表与大图标视图都生效）。
  - **地址栏关闭 WebView 自动填充**：输入路径时 WebView 的「保存的信息」建议列表会盖住应用自己的补全下拉——补全 `autoComplete/autoCorrect/autoCapitalize=off` 与各密码管理器豁免标记。
  - **拖拽 + 橡皮筋框选引擎收敛为共用 hook（useDragRubberBand）**：详情列表与大图标网格两份逐行级重复实现（约 400 行）合并，行为差异全部参数注入（文件夹落点高亮、空槽重摆、按下即选中等分叉逐条保留）；投放收口仍在 App 的 window drop 不变。
- **性能**：目录排序比较器换模块级 `Intl.Collator`（1 万条目 ≈ 13 万次带 options 的 Intl 调用 → 快路径）；大图标视图改按行分组渲染（此前每滚动帧对全部条目做 reconcile，虚拟化只省了挂载没省 diff）；Rust `list_dir` 换 `sort_by_cached_key`（省 ~26 万次比较内堆分配）；目录监视签名改增量哈希（此前每 2 秒对最多 128 个目录各拼一份全量签名字符串）；QuickJump 模糊匹配去重复小写化；预览原图缓存改按字节上限（256MB，此前按 24 张计，连翻大图最坏驻留 ~1GB）。
- **代码收敛**：条目右键菜单迁回 v0.27 抽出的共享组件（FileList 仍持有约 276 行逐行级相同的内联副本）；两视图空白处菜单收敛为共享 `BlankContextMenuContent` + 插槽（净删约 170 行）；Rust 新增 `json_store` 工具，7 处「临时文件 + rename」原子写样板与 3 处读样板统一。
- **测试**：cargo +23（SFTP v3 报文编解码 roundtrip/截断/坏包、分享 token 与会话下线、原子写工具）；vitest +20（弹层栈仲裁、橡皮筋框选手势、SFTP 主密钥挂起恢复、新建滚动定位、字体栈）；e2e +9（撤销/重做、压缩为 zip、Alt=移动跨窗格拖放——三条此前零覆盖的主流程）。

## v0.34.0 (2026-10-29)

- **搜索面板：选项重构为「灯芯按钮」行，fd / 内容两 tab 同一套语义，新增隐藏文件、通配符与正则开关**。输入框下方原勾选框行替换为一排灯芯开关（点击点亮 / 熄灭，点亮 = 彩色边框 + 淡彩底 + 灯珠发光），颜色即分组——**蓝 = 递归、绿 = 隐藏、琥珀 = 大小写、紫 = 匹配方式**，范围与匹配两类选项一眼可辨；按钮行下方实时显示当前组合摘要（如 `fd 递归中 · 通配符 · 含隐藏 · 区分大小写 · 尊重 .gitignore`）：
  - **递归（蓝）**：文件名 tab 点亮启用 fd 递归检索（原「递归检索（fd 引擎）」勾选框）；内容 tab 即原「递归子目录」勾选框。
  - **隐藏（绿，两 tab 新增）**：包含 `.` 开头的隐藏文件 / 目录。fd 侧走既有 `show_hidden`（此前前端写死 false）；内容搜索侧 Rust `search_content` 新增 `include_hidden` 参数。
  - **Aa（琥珀）**：区分大小写。内容 tab 即原按钮；fd 侧由 smart case（模式全小写不区分）改为**显式二态开关**（默认不区分，等价 fd `--case`）——与内容 tab 语义统一，更可预测；Rust `find_files` 新增 `case_sensitive` 参数。
  - **正则 / 通配（紫）**：文件名 tab 点击在 `.* 正则`（默认，fd 语义）↔ `✱ 通配`（等价 fd `--glob`，`*` / `?` 整名匹配）间互换，Rust `find_files` 新增 `glob` 参数（globset 直接声明使用，本就是 ignore 的传递依赖）；内容 tab 为**正则开关**（默认字面量匹配、点亮后按正则解析，与 rg 默认相反——普通关键词不做正则解析更安全），Rust `search_content` 新增 `use_regex` 参数，无效正则报错展示在结果区。
  - **当前层前端过滤遵循同一语义**：文件名 tab 灯灭时（当前层模式）同样按正则 / 通配整名匹配并遵循隐藏灯与 Aa（无效正则回退字面量包含）。
  - 测试：Rust 175 通过（+1：find 通配符模式与显式大小写用例；search 用例扩充隐藏包含与正则断言，字面量 / 正则 / 语法错误三分支）。前端 590 通过（0 新增，既有用例全绿）；e2e R3 / R6 改点「递归」灯钮通过。
- **新功能：会话布局主动保存（`⌘/Ctrl+S`）+ 崩溃恢复自动保存——意外中断后下次启动恢复最近页面**。此前会话只在退出对话框选「保存并退出」时写盘：崩溃、断电、强杀进程后 session.json 停留在很久以前的快照（甚至不存在），上一次浏览现场全丢。现在两层保障：
  - **主动保存**：新增全局快捷键 `⌘/Ctrl+S`（actionId `saveSession`，注册进 keymap——自动获得命令面板条目、设置键位自定义与冲突检测；退出确认对话框内的 Ctrl+S=保存并退出仍在 capture 阶段拦截、语义不变）立即把当前全部标签页 / 分屏树 / 各窗格路径与视图状态写盘，成功弹「会话已保存」中央轻提示；⋮ 菜单文件组新增「保存会话」入口（键位提示跟随）。
  - **崩溃恢复自动保存**：前端每 15 秒比对会话内容签名（`sessionSignature`，不含 savedAt——entries / selection / loading 等瞬时状态不进签名），布局有变化才写盘；窗口隐藏（最小化 / 切走）时立即补存一次。session.json 沿用既有 tmp+rename 原子写，强杀也不会写坏。恢复链路不变：启动时读到布局即重建（本地窗格分批加载、SFTP 窗格自动重连 / 主密钥挂起）。
  - **「不保存并退出」语义补全**：自动保存会持续更新 session.json，退出对话框选「不保存」时改为先 `session_clear` 删除会话文件再退出——下次启动回到默认布局，而不是恢复到几秒前自动保存的状态（违背「不保存」意图）。对话框说明文案同步更新；新增 Rust `session_clear` 命令（文件不存在静默成功）。
  - **重构**：会话序列化从 App.tsx 抽出为 `src/lib/session.ts` 纯函数模块（`serializeSessionTab` / `serializeSession` / `sftpAuthorityId`，新增 `sessionSignature`），退出保存、Ctrl+S、自动保存、标签收藏共用一份实现；`savedAt` 支持注入便于测试。
  - 测试：前端 564 通过（+16：session 纯函数 12——local/sftp/tag 三类窗格序列化、SFTP 不含凭据、activeTab 索引与回落、签名对 savedAt 不敏感且随布局/视图/活动标签变化、瞬时状态不进签名；keymap 3——saveSession 注册、mod+s 无冲突、Ctrl+S 事件解析；AppMenu 1——「保存会话」菜单项回调与键位提示）。Rust 171 通过（0 新增，`session_clear` 与既有 session_save/load 同构无独立测试）。
- **文本比较：双栏联动横向滚动 + 双侧可编辑保存（vimdiff 式）+ 中轴差异块局部补丁**。
  - **修复：长行把对侧整列挤出屏幕**。此前内容区 `min-w-max` 让网格随最长行无限变宽，一侧出现超长行时两栏都被撑开，只能横向拖很久才能看到右栏（左栏删除块与右栏新增块无法同屏）。现在左右两栏恒定各占半宽、各自裁剪，底部新增**左右两条横向滚动条**（量程取两侧最长行；拖/点任意一条两侧同步偏移，字符列保持对齐），并支持 `←/→` 横移（Shift = 到两端）、`↑/↓/PageUp/PageDown/Home/End` 纵向滚动、触摸板横滑 / Shift+滚轮；焦点在输入框内时不劫持按键。超长行不再省略号截断，悬停仍有全文 title。
  - **双侧编辑保存**：悬停行号槽出现「编辑 / 下方插入一行 / 删除本行」三个微型按钮，双击单元格直接编辑（Enter 提交 / Esc 取消 / 失焦提交；插入的新行自动进入编辑）。编辑在前端行模型上即时生效——改动区域扩张到最近的相同行锚点后局部重 diff（`rediffRegion`：Myers 算法的 TS 移植，与后端同一套行数 / 编辑距离上限与整块替换退化），整表行号重排、统计与「两个文件相同」徽标实时更新；路径行用「●」标出有未保存修改的一侧。底栏「保存修改」把脏侧整份行数组写回（新增 Rust `write_text_file`：按原行尾格式 lf/crlf/none 与当前比较编码回写，本地直写、SFTP 落临时文件后 `upload_path` 原名覆盖回传、HTTP 只读拒绝），成功后以后端全量 diff 刷新并保留阅读位置；「放弃修改」重读磁盘。关闭 / 切换编码 / 放弃前若有未保存修改走应用内确认框。守卫：解码有损的一侧（含 U+FFFD 替换符）禁编辑，避免把替换符写回；patch 查看模式（git diff / .patch）保持只读。
  - **中轴局部补丁**：悬停任一差异块（连续的删 / 增 / 改行），中轴线上浮现「应用到右侧（以左为准）」「应用到左侧（以右为准）」两个按钮——等价 vimdiff 的 `dp` / `do`：目标侧按块替换 / 纯插入 / 纯删除后该块变为相同行并记为未保存，可逐块挑选后一次保存。
  - **重构**：`buildDisplayItems` 的展示项带上 rows 下标（`index` / `from`），编辑与补丁据此定位；`text_diff::encode_lines` 作为 `read_local_text` 的逆向（行尾 / 编码）独立成纯函数。
  - 测试：前端 579 通过（+15：text-diff 7——zipRows 配对、renumberRows、区域重建的编辑 / 插入（mutation 延伸区间）/ 删除（收缩）/ 空区间 / 文件末尾缺后锚点 / 超大区域粗略退化；TextDiffDialog 8——双滚动条渲染、双击编辑与脏标记、编辑成相同后统计归零、中轴补丁应用、保存调用参数与保存后重比较清脏、未保存关闭确认取消 / 确认、有损侧禁编辑与补丁按钮禁用）。Rust 183 通过（+3：`encode_lines` 与 `split_lines` 往返 / lf·crlf·mixed·none / GBK 与未知编码，`split_sftp_dir_name` 边界）。
- **文本比较：中轴可拖动 + 「采用左侧 / 采用右侧」整份传输**。
  - **中轴可拖动**：中轴线全高是一条拖动条（悬停显示竖线与抓手），按住左右拖即可调整两栏宽度（左栏 20%–80%），长行多的一侧可以拉宽阅读；表头 / 行 / 底部双滚动条共用同一套 fr 列宽，横向滚动量程按各栏实际宽度分别计算。拖动条 z 层低于中轴补丁按钮，悬停差异块时按钮仍可点。
  - **整份传输**：底栏新增「采用左侧」「采用右侧」——把一侧全部行整份覆盖到另一侧（等价把每个差异块都 `dp` / `do` 一遍），覆盖后两侧行序一致、统计归零，目标侧记为未保存；走应用内确认框，可「保存修改」写盘或「放弃修改」反悔。解码有损或 HTTP 只读的一侧禁用。
- **Windows：资源管理器拖入文件 = 复制进窗格（此前只拦掉 WebView2 导航、什么都不做）**。根因：`dragDropEnabled: false` 让 WebView2 自己处理拖放，HTML5 drop 事件里的 File 对象出于安全不带绝对路径，前端拿不到源文件在哪。现改为 Windows 平台配置（新增 `src-tauri/tauri.windows.conf.json`）打开 `dragDropEnabled`，Tauri 接管 WebView2 的拖放处理器后通过 `onDragDropEvent` 给出真实路径——拖到窗格空白处 = 复制进该窗格当前目录，拖到文件夹行 / 图标上 = 复制进该文件夹（SFTP 窗格为上传，同名经应用内确认框）。外部来源固定复制、不做移动，避免误删源文件。
  - **连带重构：Windows 上所有拖放事件改从 Tauri 事件收口**。Tauri 接管后 HTML5 dragover / drop 在 Windows 不再触发，三条链路分别处理：
    - 应用内原生拖出（CF_HDROP，真实路径）回落本窗口：Tauri enter / over / drop 事件 + `nativeDragOut` 会话驱动与 HTML5 链路同一套高亮 / 投放（物理像素 ÷ DPR ÷ 根 CSS zoom 换算为布局像素后 `elementFromPoint`）；事件不带按键状态，新增 Rust 命令 `query_modifiers`（`GetAsyncKeyState`，非 Windows 恒假）——悬停 120ms 轮询驱动提示条文案，投放时精确查一次判定 Alt=移动。
    - sftp:// / http:// 虚拟路径（无法 CF_HDROP）：此前走 HTML5 文本拖拽，现回退到自研鼠标拖拽（按下即拖拽候选，窗格级投放 + 提示条，Alt=移动）；详情列表从未选中行拖动时把框选候选升级为拖拽候选。
    - 窗格头拖拽交换（v0.30）：改由指针事件驱动，超过阈值后合成同一套 `dragstart → dragover → drop → dragend` 事件链交给 App 的 window 监听（与 e2e 用例同构），分流 / 高亮 / 交换逻辑零改动；拖拽真正开始才捕获指针，面包屑分段点击不受影响。
    - macOS / 浏览器 / e2e：原生拖出能力探测失败即不订阅 Tauri 事件，HTML5 链路照旧（WKWebView 拖入同样拿不到真实路径，本版不做 macOS 拖入导入）。
  - 注：本改动未在 Windows 机器上实机验证（当前开发机为 macOS，Windows 专属代码按 `windows` crate 文档核对签名）；若 Windows 上应用内拖拽异常，请优先反馈。
- **详情列表：名称列宽可拖动 + 悬停 1 秒行内完整名提示**。
  - **列宽**：表头「名称」右缘有拖动分隔线（悬停变色），按住左右拖即可调整名称列宽（120–1200px），双击分隔线恢复自动宽度；宽度全局共享（所有窗格即时同步）并持久化到 localStorage（`rdir.nameColW`）。固定像素宽时最右「权限」列改吃剩余空间，行不留右侧空白。新增 `src/lib/columns.ts` 外部存储（useSyncExternalStore）。
  - **完整名提示**：鼠标停在名称上 1 秒且文本确实被省略号截断时，在同一行位置浮出完整名称（覆盖显示，宽度上限 60vw/520px 自动换行），移开 / 滚动 / 按下即消失；未截断不提示。替代原生 `title`（延迟长、位置随系统飘、与界面风格割裂）。
- **删除确认 / 属性弹窗：SFTP 条目统计不再恒为 0**。后端 `compute_size`（sizestat）只认本地文件系统，sftp:// 等虚拟路径递归失败后统计框停在「0 个文件 · 0 个文件夹 · 0 字节」。新增 `src/lib/remote-size.ts`：条目含远程路径时改为前端按 `listDir` 的统一后端路由做 BFS 遍历（SFTP / HTTP 目录逐层列取，已知文件大小直接计入，单目录列取失败跳过不中断，已访问集合防符号链接成环），按目录粒度增量刷新；全本地条目仍走后端原生统计。
- **路径栏编辑态右键菜单统一应用内风格**。此前编辑输入框放行系统菜单，WebView2 上是经典浏览器格式（与面包屑态的应用内菜单割裂）。现编辑态右键弹出应用内菜单：剪切 / 复制 / 粘贴 / 全选（选区取菜单打开时的快照；菜单打开会移走输入框焦点，挂起「失焦 150ms 后退出编辑」的重置，菜单关闭后焦点与光标回到输入框）。
- **检查更新 / 删除打开方式：弹窗统一应用内风格**。检查更新此前走 plugin-dialog 的系统 message / ask 框（Windows 经典样式）：现「发现新版本」走应用内确认卡片（前往下载 / 以后再说），「已是最新」改中央轻提示；设置里删除打开方式的原生 confirm 同样换成应用内确认框。App 不再引用 plugin-dialog 的 ask / message / confirm。
- **收藏夹面板（Ctrl+B）：删除收藏一键直删**。此前点垃圾桶后还要再过一道确认框；收藏是可随手重建的轻量对象，确认框徒增点击。现单击即删，中央轻提示「已删除收藏「x」」反馈。
- **右上角新增「工具 ▾」扳手下拉钮，⋮ 菜单的「工具」分组整体迁出**。收藏夹 / 差异比对 / 同步比对 / 打开 Git Diff / 添加 SFTP 服务器 / 导出·导入服务器列表 / SFTP 主密钥此前排在 ⋮ 长菜单倒数第二组，每次都要滚到底部找；现独立为右上角常驻区（工具 / 设置 / 主题 / ⋮）第一个按钮，点开即是这 8 项（比对类与 SFTP 类用分隔线分开），⋮ 菜单相应变短、不再重复。
- 测试：前端 590 通过（+11：remote-size 5——needsRemoteStat 判定、种子文件 + BFS 递归与单调进度、列目录失败跳过、符号链接环、cancelled 提前停止；columns 5——默认自动 / 设置读取、MIN–MAX 夹紧、localStorage 持久化与重载、reset 清除、订阅通知与退订；AppMenu 1——「工具」下拉承载全部原工具组条目且 ⋮ 菜单不再重复，收藏夹两条用例改从「工具」下拉打开）。e2e：导出 / 导入服务器列表用例改经「工具」下拉。Rust 183 通过（`query_modifiers` 非 Windows 恒假、Windows 分支无法在 macOS 开发机覆盖）。

## v0.33.0 (2026-10-24)

- **新功能：标签级收藏夹——把单个标签页（含全部窗格与分屏布局）保存为命名收藏，随时搜索恢复**。与「保存并退出」的整体会话（session.json）完全独立：收藏是显式的、可长期维护的标签快照（全部窗格路径、分屏树结构与比例、视图模式 / 缩放 / 图标档位），退出会话与日常开关标签互不影响。
  - **收藏**：标签右键新增「收藏此标签页」（面板底栏也有「收藏当前标签页」按钮）；名称默认取标签自定义标题 / 自动标题，重名自动加 ` (2)` 序号；成功有中央轻提示。
  - **收藏夹面板**：快捷键 `⌘/Ctrl+B`（actionId `openFavorites`，注册进 keymap——自动获得命令面板条目、设置键位自定义与冲突检测；地址栏 / 输入框内同样放行）弹出仿命令面板的模态框；**搜索按「收藏名称 + 各窗格路径」fzf 子序列模糊打分**（任一字段命中即入选，按最高分排序，命中字符高亮，副行展示最佳命中的窗格路径与「+N 窗格」），与窗格内 QuickJump（键入触发）、目录搜索（`mod+f`）互不冲突；↑↓ / 回车 / Esc 键盘导航。
  - **管理**：每行 hover 三个操作——**用当前标签更新此收藏**（覆盖快照、名称与创建时间不变）、**重命名**（行内输入，Enter 提交 Esc 取消，重名去重）、**删除**（应用内确认框，标签页本身不受影响）；空态给出引导文案。
  - **恢复**：打开收藏 = 按快照重建一个**新标签页**并激活（不动现有标签）：分屏树 paneId 重映射、活动窗格走既有 listDir effect、其余窗格并发手动加载；**SFTP 窗格自动重连**（NEED_MASTER_KEY 挂起主密钥弹框链路，快照只存 serverId 不含任何凭据）；路径已失效的窗格显示错误态不阻塞其余窗格，与会话恢复降级行为一致。
  - **存储**：Rust 新增 `favorites_load` / `favorites_save` 命令 → `favorites.json`（tmp+rename 原子写，与 session.json / prefs.json 同目录）；收藏的 tab 快照以 `serde_json::Value` 原样透传——顺带规避了复用 SessionLayout 结构体会丢弃 zoom/viewMode/iconSize 未知字段的既有局限；启动时随其余初始化并行加载。
  - **入口**：标签右键、标签栏空白右键「收藏夹…」、设置新增「收藏夹」分区（说明 + 打开面板按钮，显示当前键位）、⋮ 菜单工具组「收藏夹…」（shortcutId 跟随键位提示）。
  - **重构**：从会话保存 / 恢复抽出 `serializeSessionTab` / `buildTabFromSnapshot` / `restoreSftpPane` 三个共用函数，`restoreSession` 改为调用，行为不变。
  - 测试：前端 539 通过（+27：favorites 纯函数 10——去重 / 搜索打分 / 路径摘要，FavoritesPalette 9——过滤 / 高亮行 / 键盘打开 / 三个行内操作 / 空态，keymap 3——注册与 mod+b 无冲突、TabBar 2、AppMenu 2、SettingsDialog 分区 1）。
- **修复：按修改时间 / 大小排序时目录恒在顶部**。排序比较对所有键无条件「目录在前」，「按修改时间」下最新变更（无论文件还是目录）永远被压在目录堆下。现在目录恒在前仅保留给名称 / 类型排序（资源管理器惯例）；修改时间 / 大小按键值混排——目录的 mtime / size 与文件一视同仁，最新变更（含目录）排最前。同时把详情列表里与 `sortEntries` 完全重复的内联排序副本收敛为同一实现（大图标 / 图文浏览 / QuickJump 此前已共用）；新增排序测试 8 例（名称升降序目录在前、修改时间升降序混排、null mtime 沉底、大小混排、隐藏过滤）。前端 547 通过（+8）。
- **修复（Windows）：Ctrl+J 弹出 WebView2 下载面板而非上下分屏**。WebView2 的浏览器加速键（Ctrl+J 下载弹窗、Ctrl+F 查找、Ctrl+P 打印、Ctrl+R/F5 整页刷新、Ctrl+± 缩放、F12 DevTools 等）由 WebView2 优先处理、页面 JS 收不到按键，应用快捷键系统被劫持——按 Ctrl+J（= 上下分屏）弹出的是「下载的文件将在此显示」面板。现在启动时经 `with_webview` 关闭 `AreBrowserAcceleratorKeysEnabled`（等价 wry `with_browser_accelerator_keys(false)`，Tauri 2.11 尚未透传该选项，tauri#16306）；文本编辑键（Ctrl+C/V/X/A/Z、Home/End 等）不受影响，全部按键直达页面由应用快捷键系统统一分发。新增 `webview2-com` 0.38 / `windows` 0.61 直接依赖（与 wry 既有锁版本一致，不引入新组件，仅 Windows 目标编译）。顺带消除 F5 漏进 WebView 触发整页重载、Ctrl+0 与浏览器缩放重置冲突等同类问题。
- **修复（Windows）：探测到的 VS Code 启动报「启动失败： %1 不是有效的 Win32 应用程序。(os error 193)」**。根因两级：① VS Code 装在自定义盘符（如 `F:\Program Files\Microsoft VS Code`）时，`find_vscode` 的三个标准 `Code.exe` 候选（`%LOCALAPPDATA%\Programs`、`%ProgramFiles%`、`%ProgramFiles(x86)%`）全部落空，落进 PATH 兜底；② PATH 兜底 `find_win_cli` 按「裸名 → .exe → .cmd」顺序探测，而 VS Code 的 `bin\` 下**无扩展名的 `code` 是给 Git Bash 用的 sh 脚本**——裸名先命中，探测把文本脚本当可执行入库，CreateProcess 一启动就报 os error 193（路径不存在报 error 2；193 = 文件存在但非 PE 格式）。现在：`find_win_cli` 只认 `.exe` / `.cmd`（Windows PATH 上的无扩展名文件不可直接执行，一律跳过）；PATH 兜底命中 `bin\code.cmd` 后上溯安装根推导 `Code.exe`（存在性验证；非标准布局退回 `.cmd`——std 对 .cmd 有 `cmd /c` 特判可直接启动），自定义盘符安装由此拿到真正的 exe。openers.json 里已入库的坏路径在加载时自愈：exec 指向无扩展名文件且同目录存在同名 `.exe` / `.cmd` 时自动改指并落盘——设置页「常用工具」里那条 `f:\...\bin\code` 无需手动删加。右键「VSCode 打开」走同一探测，一并修复。Rust +4（单目录探测跳过裸名脚本、Code.exe 推导与回退、win 探测产物必为可执行形式的不变量、坏 exec 自愈迁移），全量 166 通过；实机验证：探测结果由 `F:\...\bin\code` 变为 `F:\Program Files\Microsoft VS Code\Code.exe`。
- ci：前置校验 checkout 拉全量 tag（fetch-depth 0）——分支 workflow_dispatch 时 version.test 不再因拉不到 tag 假失败。
- 版本号 0.32.0 → 0.33.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.32.0 (2026-10-24)

- **新功能：右键压缩包直接解压（zip / tar / tar.gz / tgz / tar.bz2 / tbz / tar.xz / txz / gz / bz2 / rar / 7z）**。右键菜单「压缩为」旁新增**「解压」折叠组**：**解压到此处**（智能落点——归档只有单个顶层条目且不与现有内容冲突时直接解到当前目录，否则建 `<归档名>/` 文件夹，杜绝静默覆盖与 tar 炸弹）、**解压到 `<归档名>/`**（WinRAR 惯例，同名自动改名 `(2)`）、**解压到…**（目录选择）。多选压缩包逐个解压。
  - **实现路线**：zip / tar 系 / 单文件 gz / bz2 走 Rust crate 内置解码（`zip` 精简特性 `deflate-flate2` 复用既有 flate2/miniz_oxide——`image`/`ureq` 本就链入，不引入 zlib-rs 第二套 DEFLATE；`tar` / `bzip2`(纯 Rust libbz2-rs) 新增），rar / 7z / tar.xz 走**系统 tar**（libarchive）兜底：macOS 与 Windows 11 全格式可用，Win10 的 tar 无 liblzma（tar.xz 不可用）且 rar5 读取器 3.4+ 才有，失败时报可读错误。压缩（打包）保持 v0.8 系统命令不动——v0.9「系统命令更快」的结论对压缩仍成立，对解压不成立（实测 5000 小文件 zip：crate 0.76s vs ditto 2.75s）。
  - **体积**：二进制 10.9MB → 实测约 +290KB（2.7%），zip 精简特性 + aes-crypto（加密 zip）+ tar + bzip2。
  - **文件名编码修正**：无 UTF-8 标志位的 zip / 老 tar（Windows 资源管理器、旧 WinRAR 常见）按 GBK → Big5 → Shift_JIS 自动探测解码（`encoding_rs`，复用 v0.21.1 依赖），Latin-1 兜底；此前此类包在 macOS 上必然解出乱码。`encoding_rs` 解码不用 BOM 嗅探（`0xFF 0xFE` 开头会误判 UTF-16LE）。
  - **加密 zip**：支持 ZipCrypto 与 WinZip AES（`aes-crypto` 特性）；遇加密包弹**密码框**（复用 PasswordDialog），密码错误框内提示就地重试，取消中止。
  - **安全与卫生**：归档内 `../` 路径穿越与绝对路径拒绝落地（zip-slip）；**符号链接 / 硬链接条目跳过**（防解压路径劫持）；`__MACOSX/` 与任意层级 `._*` AppleDouble 自动跳过（此前 Rust crate 方案会把它们当普通文件释放，系统 tar/ditto 则自动处理）；出错/取消删除当前半成品。
  - **进度与取消**：`transfer-progress` 新增 `extract` 阶段，逐条目 + 字节级进度（限频），状态栏可点 × 取消（id 走通用 cancel_transfer）；系统 tar 兜底路线以子进程轮询实现取消（kill），stdin 接 null 防加密包触发 libarchive 的 `Enter passphrase` 无限提示循环（曾实测刷出 160KB+ 提示卡死）。
  - 单文件 `.xz`（非 tar 包）本版暂不支持（macOS bsdtar 对裸 xz 内容有 mtree 误判、Windows 无解压器），菜单不含裸 xz。Rust 回归 +14（分派/落点规划 smart+folder/GBK 解码/AppleDouble 过滤/防穿越/zip 手工夹具全链路/tar 往返/单文件 gz/密码信号/系统 tar 报错），前端 +1（isArchiveExt）。

- **修复：macOS 压缩 zip 把文件包进父目录（单文件压缩出 `<目录名>/文件`），且多选压缩直接失败**。v0.8 起 macOS zip 走 ditto 并全局加 `--keepParent`：它对目录是正确语义（归档带目录名），对**文件**却会把父目录名包进去（压缩 `SUPPORT.md` 得到含 `awesome-copilot/SUPPORT.md` 的包），解压后多出一层目录；且 ditto 根本**不支持多源打包**（报 `Can't archive multiple sources`），多选压缩在 macOS 上一直是坏的。现在对齐 Finder 语义：**单文件** ditto 无 keepParent（保留资源 fork，文件在归档根部）；**单目录** ditto `--keepParent`；**多选/混合**改用 Info-ZIP `zip -r`（文件在根、目录带名，多源天然支持）。实测追加进 ditto 归档的 zip 完整性无误。Rust 回归 +1（单文件根部无包装 / 多选文件在根+目录带名）。Windows（Compress-Archive）与 Linux（zip -r）语义本就正确，未动。
- **解压侧配套说明**：解压「智能落点」按归档真实结构工作——归档根部多个顶层条目时建 `<归档名>/` 收纳（防散落），单顶层条目且不撞已有路径时直接解到当前目录。压缩端修复后，单文件 zip 解压即得到文件本身。

## v0.31.2 (2026-10-24)

- **大图标视图可拖出到浏览器上传区 / 访达，同时保留图标自由摆放与文件夹投放**。此前图标网格刻意不启用 HTML5 `draggable`（v0.27 为规避与自研鼠标拖拽的双体系冲突），拖出窗口根本不会发起系统拖拽，松手后落进「空槽重摆」分支——表现为想拖到网页上传却变成了图标换位。现在网格条目与详情列表走同一套双路径拖出（Windows 原生 CF_HDROP `drag_out_files` / macOS HTML5 `file://` uri-list），dragstart 一旦触发即 `cleanupDrag` 与自研拖拽交接、只留一套收尾；同窗格「空槽重摆」改由网格自己的 `onDrop` 按落点完成（与自研回落路径共用 `slotDropRef`，不 stopPropagation，文件夹图标 / 跨窗格投放继续冒泡交给 App 的 window 级 drop 统一解析）。自研鼠标拖拽保留为 dragstart 未发生时的回落（jsdom / 极短拖动）。
- **详情列表：拖到目录行上 = 进入该目录（多选一起进），不再只认「另一个窗格」**。根因：自研拖拽与 App 的 window 级 drop 此前都只把「另一窗格」当目标，目录行从来不是投放目标，多选拖到文件夹上没有任何反应。现在目录行打 `data-drop-dir` 标记，新增 `lib/drop-target.ts` 统一解析落点——目录条目优先（同窗格、跨窗格都成立；被拖路径自身排除：把文件夹拖到自己身上回落窗格级 = 无操作），否则窗格级；`doDropIntoDir` 增加目标窗格参数，跨窗格投放双方都刷新。悬停目录条目高亮（新增 `dragDir` 状态经 SplitView 下发到 FileList / IconGrid）；dragover 阶段 dataTransfer 读不到值，被拖路径由新增的 HTML5 会话记录（`setHtml5Drag`）提供。HTML5 drop、原生 CF_HDROP 回落、dragend 兜底三条链路共用同一个 `fileDrop`。
- **投放提示条浮层化 + 跨窗格稳定显示**。「复制到此处」提示条此前是 sticky 占位元素，光标进入目标窗格时把内容整体下推 24px——目录行成为目标后，瞄准文件行的落点会被顶到相邻目录行上误投（e2e R18 据此暴露：拖到 `deploy.sh` 实际上传进了上面的 `logs`）。现改为 `pointer-events-none -mb-6` 纯展示浮层：不占流式高度、不抢首行命中测试；提示条只在跨窗格时显示、不随「是否悬停在目录行上」闪烁，目录高亮叠加其上；同窗格拖动（图标重摆）不再亮提示条与窗格描边；拖出窗口即清高亮（原生拖出窗外松手没有 dragend 兜底）。
- **修复：macOS 双击标题栏只能「向下还原」不能「最大化」**。双击归 Tauri 注入的 drag-region 脚本（macOS 在第二次 mouseup 未移动时调 `internal_toggle_maximize`），而该命令的放大分支有 `is_maximizable()` 门槛——tao 在 macOS 上取的是 NSWindow 标准「缩放」按钮的启用态，`decorations: false` 的无边框窗口根本没有标准标题栏按钮，恒为 `false`，放大永远走不进去；还原分支无此门槛所以好使（上游 tauri 2.x 未修，dev 分支同样；Windows 读窗口样式位不受影响；右上角自绘「最大化」按钮走无门槛的公开 `toggle_maximize` 所以双向都好使）。现 TabBar 在 mouseup 捕获阶段接管 macOS 双击：判定与 drag.js 同语义（可点元素阻断、裸标记仅直接命中、鼠标移动过 = 取消），`stopPropagation` 让原生监听收不到、改调无门槛的公开 `toggleMaximize()`——单击拖动移动窗口、Windows/Linux 原生行为、双击标签重命名均不受影响。e2e 守卫随之更新：双击空白 = 恰好一次 `toggle_maximize`（出现两次或 `internal_toggle_maximize` 即回归），双击标签本体零窗口命令。
- 测试：前端 510 通过（+10：落点解析 ×6、图标网格多选拖入文件夹 / dragstart 交接 / HTML5 空槽重摆 ×3、详情目录行投放标记与高亮 ×1）；e2e 140 通过（+4：图标视图真实 dragstart 携带 uri-list 并投放进文件夹、详情列表多选拖到目录行高亮并一起复制、拖文件夹到自身不动作、跨窗格拖到 SFTP 目录行上传进子目录）。
- 版本号 0.31.1 → 0.31.2：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.31.1 (2026-10-20)

- **修复：复制覆盖失败一次后再怎么重试都失败（换资源管理器却正常）**。根因两条，都在 v0.29.1 的事务化复制里：① 同目录临时文件名 `.rdir-tmp-{pid}-{hash(文件名)}` 对同名目标是**确定性**的——一次失败若留下删不掉的半成品，之后每次复制同名文件都撞上它；② Windows `CopyFileExW` 会把源文件的**只读属性**原样带到副本上，而 `MoveFileEx(REPLACE_EXISTING)` 不能替换只读目标、`DeleteFile` 也删不掉只读文件（资源管理器覆盖前会先清掉只读位），于是只要复制过一次只读文件，该目标就「永久」覆盖不了，残留的只读临时文件也清不掉。现在：临时文件名追加进程内序号，每次尝试都是新名字，撞上残留先强制清理再换名；新增 `make_writable` / `force_remove_file` / `rename_replace`——最终替换与清理遇「拒绝访问」先去掉只读位（Windows）/ uchg 锁定（macOS）再重试，其余错误原样返回、旧目标原地保留；macOS `clonefile` 的 `EEXIST` 纳入回退清单；移动模式的 rename 同样走 `rename_replace`。拒绝访问类错误追加人话提示「文件可能为只读、已锁定或正被其他程序占用」。Rust 回归 +6：只读目标可覆盖、只读源复制两次都成功、失败后重试成功且无临时文件残留、临时名每次不同、强制删除只读文件、错误提示文案。
- **传输 / 覆盖失败改为窗口中央红色浮层提示**（与「已复制 / 已剪切」同位同款，停留 3.6 秒，状态栏同时留底 4 秒）。此前失败只在状态栏显示一行 11px 小字，还会被 1.5 秒的传输完成帧盖住，用户以为「没反应」。粘贴、拖拽投放、就地复制三条链路统一走 `showTransferError`；取消仍只在状态栏轻提示。状态栏：失败收尾帧遇到已有具体错误文案时直接让位（不再用「复制失败」四个字盖住真正原因）。
- **常用工具条：启动参数 + 占位符；修复 Git Bash 从目录空白处打开报 `Is a directory`**。此前常用工具一律 `exec <路径>`，把目录当裸位置参数传给 `git-bash.exe` / `bash.exe`，bash 把它当脚本执行就报 `Is a directory`；工作目录还设成了父目录。现在：① 设置 → 常用工具每项新增**「启动参数」**输入框（失焦 / Enter 保存），支持占位符 `$pwd` / `{dir}`（当前目录）、`{path}`（当前目录或所选文件完整路径）、`{name}`（文件名），引号感知切分后逐 token 替换、以参数数组启动（零 shell 拼接）；非终端工具的参数串里没写占位符时路径自动补在末尾（`--new-window` 这类写法）。② 留空 = 默认行为：按可执行文件名识别终端类（git-bash → `--cd=目录`、wt → `-d`、cmd → `/k`、powershell/pwsh → `-NoExit`、bash/sh/zsh/fish/nu → `--login -i` 新开控制台、其他终端模拟器只设 cwd），**不再把目录当位置参数**；其他工具仍 `exec <路径>`。③ 工作目录统一为目标目录（目录本身 / 文件的父目录）。后端 `QuickTool` 新增 `args` 字段（`serde(default)` 兼容旧 openers.json）、新增 `set_quick_tool_args` 命令。Rust +6、前端 +4。
- **修复：⋮ 菜单设置主密钥后导出服务器清单仍报「存在明文密码」**。主密钥只活在内存一个会话，重启后勾选「记住密码」保存的服务器会以**明文**落盘；而 `sftp_set_master_key` 只在**首次**设置时把明文回填加密，之后的「解锁」分支只写内存不动文件——导出的明文检查永远过不去，按提示去菜单设了主密钥也「没生效」。现在解锁分支同样回填加密并落盘。
- **导出服务器清单也走主密码**：清单里有明文保存的密码且本会话未解锁主密钥时，后端返回 `NEED_MASTER_KEY`，前端弹主密码框（已设过主密钥 = 「输入主密码」校验；没设过 = 「设置主密码」首次创建）——输入后就地加密、本机清单同步升级为密文、密码激活到内存，然后写出导出文件；错误密码在框内提示。已全是密文或没有保存密码时不打扰。成功提示注明「含加密密码，导入时需输入主密码」。`sftp_export_servers` 新增 `master_key` 参数并返回 `{exported, encrypted}`（提示台数不再用前端旧值）。Rust +2（`seal_for_export` 加密门）、e2e +1。
- **标签视图条目重命名：SFTP 自动连接、HTTP 改显示别名**。① SFTP 条目重命名此前要求所属服务器已连接（后端 `get_session` 直接报「未连接到该服务器」）；现在先 `ensureConnected`——已保存凭据的服务器**静默重连（不切换目录）**后再改名，需要主密钥时弹主密钥框、无保存凭据时弹预填连接框，连上后重做一次即可。列表 / 网格里的行内重命名同样接入（重启后窗格停在远程路径时直接改名不再报未连接）。② HTTP autoindex 是只读后端，本体名改不了，此前把 URL 直接喂给本地 `fs::rename` 报一串 ENOENT；现在标签视图的「重命名显示名…」改的是**显示别名**（`rfm.entry-aliases`，随 prefs.json 备份），标签视图与侧栏快捷访问同步显示别名、本名退到副标题；改回原名 = 清除别名。本地 / SFTP 条目改名后别名键随 `remapPrefixedPath` 一并迁移。列表 / 网格里对 HTTP 条目重命名直接提示「HTTP 目录为只读」。③ 侧栏快捷访问条目右键新增「重命名显示名…」（任何路径都可改别名）。前端 +3。
- **远程文件预览：不再只说「不支持」**。预览栏 / 图文浏览模式里选中 SFTP 文件时文案改为「远程文件不支持在线预览：可下载到本地后用系统应用查看（双击文件即可）」，并给出**「下载到本地并打开」**按钮（与双击同一条 `sftp_download` → 临时目录 → 系统打开链路）；HTTP 文件提示并提供「在浏览器中打开」；底部「外部打开」按钮对 SFTP 文件改标「下载并打开」。前端 +3。
- 测试：前端 496 通过（+11：状态栏失败帧让位、常用工具启动参数 ×4、条目别名 ×3、远程预览信息卡 ×3）；Rust 153 通过（+14）；e2e 135 通过（+1：导出遇明文密码弹主密码框）。
- 版本号 0.31.0 → 0.31.1：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.31.0 (2026-10-19)

- **服务器分组整理三件套：仅保存 / 拖拽换组 / 分组整体重命名**。① 连接对话框新增**「保存」按钮**（取消 | 保存 | 连接）——此前编辑服务器的分组/名称等改动只能点「连接」才落盘，还得忍受连接成功后自动跳进远程目录；现在「保存」只写 servers.json 清单并刷新侧边栏，不发起连接、不切换目录（后端对已有条目留空字段保留原值的既有策略不变，凭据原样保留）。② 侧边栏服务器条目**可拖到其他分组名上换组**：独立 DnD 标记类型（`application/x-rdir-server-id`），与文件拖拽/窗格交换分流互不干扰；悬停分组名高亮（primary 淡底 + 描边）、松手即换组，「默认」组落库还原为空串；拖拽仅侧边栏响应，文件区不误亮投放高亮。③ **分组名右键「重命名分组…」**：对话框（自动聚焦全选、Enter 提交）把该组内全部服务器整体移到新组名，描述实时显示组内台数；改名为「默认」= 解除分组（存空串），与显示名语义对齐。后端新增 `sftp_set_server_group(ids, group)` 批量换组命令（只动 group 字段，凭据/连接不受影响，无变化不落盘）；拖拽与重命名共用一条命令。
- **标签视图条目可重命名本体（含文件夹）**：标签视图右键此前只有定位/打开/加标签/移除——标签打在文件夹上后想改名必须先「定位」回所在目录再重命名。现在行右键新增「重命名…」，行内输入框（与列表/网格同款 RenameInput，自动聚焦全选、Enter 提交 / Esc 取消 / 点其他处收口）直接改本体名；改名完成后**自动迁移文件标签与快捷访问里指向旧本体及旧子路径的键**（`remapPrefixedPath` 纯函数，本体相等或前缀子路径才重写，同级目录名前缀重叠不误伤），正显示该父目录的窗格同步刷新。行元素由 `<button>` 改为 `role="button"` 的 `div`（button 内嵌输入框在 WKWebView 下焦点行为不可靠），重命名期间点击让位给输入框。
- **服务器清单导出/导入（迁移备份）**：侧边栏「远程服务器」分组名右键与右上 ⋮ 菜单新增「导出/导入服务器列表…」。导出把 servers.json 的清单写成可迁移 JSON（主机/端口/用户/分组/认证方式 + 已保存密码的密文 `enc:v1:` 原样带走 + masterKeyCheck 校验值）；**存在明文保存的密码时拒绝导出**（导出文件会离开本机权限域，提示先在 ⋮ 菜单设置主密钥自动加密）。导入按 id 去重合并（本机已有同 id 服务器跳过、不覆盖），密文经**导出方主密码**解密后按本机主密钥重新加密落盘（本机未设主密钥则与首存策略一致明文落盘）——**导入文件含密文而未输入主密码时后端返回 NEED_MASTER_KEY，前端弹出主密码框，必须输入导出时设置的主密码才能解析**（masterKeyCheck 先校验，避免拿错误密码逐条硬试）；错误密码在框内提示、正确后自动完成导入并提示「已导入 N 台（跳过 M 台已存在）」。兼容裸服务器数组的导出文件。
- **远程文件打开：确定性临时目录 + 一键清理**。修复双击/右键打开远程文件必败的问题——下载落点 `<temp>/r-dir-sftp/<文件名>` 此前**从不创建父目录**，首次打开必报「本地写入失败 os error 3」（文本比较的 `r-dir-diff` 同病已自建，唯独打开路径漏了）；现下载前 `create_dir_all` 兜底。该目录路径确定、可整体管理：侧边栏「远程服务器」分组名右键新增「清理远程临时文件」，先报占用（文件数/字节）再整体清空并提示释放量（目录不存在按空计、重复清理安全）。双击打开远程文件的链路不变：`sftp_download` 落临时目录 → `openPath` 交给系统应用。
- **新建文件/文件夹后直接进入行内重命名（补虚拟视图守卫）**：新建后 RenameInput 自动聚焦全选默认名（键入即覆盖、Enter 提交 / Esc / 失焦收口）——该流程 v0.22 起已存在，本次补齐回归测试（右键空白新建文件夹直接键入新名、⋮ 新建文件不改名回车保留默认名）；并修复一个边角：**标签 / HTTP 索引这类虚拟视图里触发新建**（⋮ 菜单全局可达），此前会把请求发给本地文件后端，在进程工作目录下创建名为 `tags:` / `http:` 的真实怪目录，现在明确提示「标签 / HTTP 视图不支持新建，请先进入本地或远程目录」。
- 测试：前端 485 项全过（本批 +6：remapPrefixedPath 本体/子路径/前缀重叠不误伤/反斜杠；并入主干带入其 RenameInput/IconGrid 新增 5 项；「版本号与最新 git tag 一致」一项随 v0.31.0 打 tag 转绿）；e2e 134 通过（+12：新建文件夹直接键入改名、⋮ 新建文件保留默认名、标签视图新建被拦、标签文件夹重命名标签跟随、导出调用与提示、无密文直接导入、导入主密码框错误密码框内提示/正确后导入、双击远程文件落 `/tmp/r-dir-sftp` 后 open_path、分组名右键清理临时文件、编辑改分组仅保存不连接不导航、拖服务器到分组名换组、默认组右键整体重命名；tauri-mock 补 `create_file`（新建文件此前无桩）与 `sftp_download`/`sftp_temp_info`/`sftp_clear_temp`/`sftp_export_servers`/`sftp_import_servers`/`sftp_set_server_group` 桩、`sftp_save_server`/`sftp_connect` 改为按 id 更新夹具字段（保存不再假标记已连接）、`plugin:dialog|open/save` 可注入返回路径）；Rust 139 通过（+5：导出拒绝明文密钥材料、导入 NEED_MASTER_KEY 与 masterKeyCheck 拦错、本机主密钥回填加密 + 同 id 跳过、导出文件双格式解析、临时目录占用统计与整体清理）。
- 版本号 0.30.0 → 0.31.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.30.0 (2026-10-17)

- **应用图标更换：赤白猫头鹰（无底板图形稿）**。新图标来自 AI 设计稿抠图落版——陶土色猫头鹰、白脸橙眼，去掉设计稿的白色底板与水印，透明背景。抠图管线按素材配色自适应：深色稿用「暗色或高饱和」双判据 + 行列外延，浅色稿（本版）用「单饱和度阈值 + 行外延 + 逐列顶部修剪」，设计稿水印一律按实测坐标硬钳排除。图形按 0.98 填充落 1024 画布，`tauri icon` 重生成全平台图标（ico / icns / PNG / Android / iOS 全套）。无底板图形稿同时消解了 macOS 留白网格与 Windows 全出血的任务栏冲突：Windows 任务栏着色面积从旧版的 ~58% 升至 ~85%，修复「本程序图标在任务栏里格外小」。
- **文件类型图标更换：应用类文件与目录**。应用类文件（exe / msi / dmg / app / deb / appimage / apk / rpm / pkg）由齿轮图标换为「Exe」代码瓷片（按设计实测圆角 17.5% 抠角，修复初版四角白边），目录由渐变文件夹换为浅蓝 3D 文件夹。走 FileIcon 既有 PNG 资产覆盖机制（`app` / `folder` 各 4 尺寸：16 / 32 / 128 / 256），列表 16px 与大图标视图同步生效，其余文件类型不变。
- **修复：换图标后编译产物仍嵌旧图标**。`tauri_build` 声明的 rerun-if-changed 只有 tauri.conf.json / capabilities，不含 bundle.icon 指向的图标——cargo 由此进入「仅按声明重跑」模式，换图标不会触发 build 脚本重跑，链接期复用旧 resource.lib，exe 内嵌图标停留在换图标之前（与 `tauri icon` 的输出无关，且 `--no-bundle` / 正常打包同样中招）。build.rs 显式声明 icons 目录后根治。取证注意：确认 exe 内嵌图标须解析 PE 资源目录树（.rsrc → RT_ICON），按 PNG magic 宽匹配会误抓前端资源，`ExtractAssociatedIcon` 走 Shell 图标缓存会给假象。
- **窗格布局拖动交换：拖窗格头路径条到另一窗格，快速互换两者位置**。按住任意窗格顶部的路径头（面包屑区，视图切换/关闭钮除外）拖动——拖动中源窗格头半透明、原生拖影跟随光标；悬停到目标窗格时整格主色描边 + 「⇄ 交换到此处」徽标（投放光标为 move），松手即对调两窗格在布局树中的位置，路径/选中/历史等内容跟随各自窗格整体对调，活动窗格与标签标题不变。拖到空白/原窗格不动作；Esc 取消、拖出窗口释放均安全复位。实现走 HTML5 DnD 独立标记类型（`application/x-rdir-pane-swap`），与既有文件拖拽在 window 级监听里分流互不干扰；布局树交换在 paneTree 新增单趟遍历的 `swapPanes`（先 replacePane(a→b) 再 replacePane(b→a) 会两处同换成一个 pane，已用单测锁死）。
- **修复：双击标签栏空白处「放大后马上又缩小」**。标签栏兼任标题栏的拖拽区此前同时挂了 React `onDoubleClick → toggleMaximize` 和 Tauri 注入的 drag-region 原生双击处理（macOS 在 mouseup / Windows-Linux 在 mousedown 调 `internal_toggle_maximize`），一次双击切换两次 = 放大立刻还原。现移除 React 侧处理，双击最大化/还原完全交给 Tauri 原生（与系统标题栏行为一致，macOS 还获得「双击后移动鼠标可取消最大化」的系统手势）；标签双击重命名、拖拽区移动窗口不受影响。e2e 改为回归守卫：双击空白处前端侧必须零窗口命令。
- **预览栏：简单文本格式全覆盖（ini 及同族 / 代码与数据格式 / 点文件）**。此前文本预览只放行 filekind 的 `text` 类 7 个扩展名，`code` 类（json / yaml / toml / xml / html / css / sh / py / rs / sql …）一律显示「此类型暂不支持预览」。现：
  - **code 类全部按文本预览**；另补 filekind 未归类的纯文本扩展名——ini 同族配置（cfg / config / cnf / properties / reg / plist / desktop / service / editorconfig …）、数据格式（csv / tsv / jsonc / json5 / jsonl / ipynb / proto / graphql / tf / hcl / csproj / sln …）、脚本（bat / cmd / ps1 / vbs / pl / r / jl / scala / groovy / cs …）、字幕歌词（srt / vtt / ass / lrc）、构建与版本（mk / cmake / lock / sum / mod / diff / patch / pem …）、文档标记（rst / adoc / tex / nfo …）。csv/tsv 按原文预览（比 QuickLook 缩略图可读）。
  - **点文件与无扩展名约定文件按完整文件名匹配**：`.gitignore` / `.gitattributes` / `.editorconfig` / `.env` 与 `.env.*` / `.bashrc` / `.zshrc` / `.npmrc` / Makefile / Dockerfile / LICENSE / README / CHANGELOG 等。根因：后端 `Path::extension()` 对点文件返回空串，原 `TEXT_EXTS` 里的 `env` / `gitignore` 实际永远匹配不上。未知点文件（如 `.DS_Store`）不猜，仍走信息卡。
  - **修复 `.ts` 被判成视频**：`ts` 同时列在 VIDEO_EXTS（MPEG-TS）与 CODE_EXTS，因匹配顺序先命中视频——项目里的 TypeScript 源码全显示视频图标且不可预览。现从视频集合移除，图标与预览一致为 code。
  - **修复 Windows 下 ini / reg 等 UTF-16 文本「文本读取失败」**。记事本 / PowerShell / regedit 写出的配置常为 UTF-16 LE（每个 ASCII 字符带一个 0x00 高字节），后端「前 8KB 含 NUL 即二进制」探测把它们全部拒掉。现 `read_local_text` 自动识别 UTF-16 LE/BE（BOM 优先；无 BOM 时按 NUL 集中在同一奇偶位的启发识别，ASCII 为主的配置文件可命中），UTF-8 BOM 也会去除不再显示为首字符；显式选择 utf-16 编码时同样不再被 NUL 探测拦下（文本比较对话框受益）。`read_text_file` 新增 `encoding` 字段，预览栏对 UTF-16 文件给出「已按 UTF-16LE 解码」提示；lossy 提示文案随实际编码变化。真二进制（如 PNG 头）仍判二进制。
  - e2e 桩的扩展名规则同步对齐后端（小写、点文件为空串），避免桩与真实后端行为不一致掩盖问题。
- 测试：前端 475 项（+9：swapPanes 5 项；预览 code 类 / 补充扩展名 / 点文件与约定名 / isTextLike 边界 4 项；474 通过，「版本号与最新 git tag 一致」一项按设计待打 v0.30.0 tag 后通过）；e2e 122 通过（+3：窗格交换悬停徽标+布局对调、拖回原窗格不动作、简单文本格式全覆盖 ini/json/点文件/Makefile/.env.local 出文本 + bin 信息卡 + 图文浏览收录数；titlebar 双击断言改为防重复回归）；Rust 134 通过（+2：UTF-16 LE/BE BOM 与无 BOM 启发识别 + 显式 utf-16le 不被二进制探测拦下 + PNG 头仍判二进制、UTF-8 BOM 去除）。
- 版本号 0.29.1 → 0.30.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.29.1 (2026-10-16)

- **修复：粘贴覆盖可能破坏已有文件（数据安全）**。本地复制/移动的目标写入全面事务化——数据先落同目录临时文件（`.rdir-tmp-*`，定长命名不顶爆长路径），全部成功后一次性原子改名覆盖目标；此前 Windows（CopyFileExW）/ macOS（clonefile）快速路径「先删目标再拷」或「失败清理误删」，任何一次复制失败（源被占用、权限不足、中途取消）都会把**已存在的目标文件删掉或截断**——外部粘贴选「覆盖」后目标文件消失、源文件还在的根因。现在失败/取消只清理临时文件，旧目标原地保留；移动同样不再先删后改名（rename 本身即可替换已存在目标）。新增 Rust 回归测试：复制中途失败/取消后旧目标必须原样保留。
- **修复：传输失败被进度条渲染成「复制完成」**。状态栏之前对完成帧只判断「非已取消」就一律显示「xx完成」，Rust 传来的「传输失败」被吞掉——失败弹窗跟着出现、进度条却说完成，误导排障。现失败显示红色「复制/移动失败」，取消仍显示「已取消」。
- **修复：连续粘贴竞态**。粘贴进行中再次触发（连点/多入口）直接忽略——两轮并发写同一目标时，后失败的一轮会破坏先成功一轮的产物（进度条完成后又报「找不到文件」的一种成因）。
- **空白处右键菜单顶部 = 常用工具条**：与条目右键菜单第一行同款的横排磁贴（含「＋」配置入口），点磁贴一步对当前目录使用常用工具；详情列表与大图标视图一致，远程目录隐藏（同条目菜单规则）。
- **空白处右键终端组加入 Git Bash（Windows）**：Git Bash 既是 Git 工具也是终端，收进「在此处打开终端」折叠组——探测到即可在当前目录打开，未安装置灰标注；与目录右键「Git 打开」同源探测，非 Windows 不出现。
- **主题颜色模式三态：浅色 / 深色 / 跟随系统**（设置 → 外观）：跟随系统时监听系统深浅色实时切换（不重载），界面、右键菜单、弹窗全量跟随；旧配置 light/dark 自动兼容；主题快捷键（mod+alt+t）与右上角按钮在跟随模式下按当前生效外观翻转并退出跟随。
- **修复：右键菜单折叠组展开后顶破窗口底部**。菜单内容限制在 Radix 可用高度内滚动（细滚动条示意），折叠组展开后自动把新增子项滚进可视区。
- **修复：删除确认框回车确认会同时打开（已删除的）选中文件**。确认框此前只监听 Esc，回车确认依赖焦点按钮默认行为，同一按键继续冒泡到全局键位「打开选中项」——Windows 上删除与打开同时发生，Chromium 上打开还会抢先吞掉回车导致删除没执行。现删除确认框与应用内确认框（永久删除/回收站转永久删除/SFTP 覆盖确认同款）统一为 capture 阶段拦截：Enter=确认、Esc=取消并阻断传播，按键不再落入全局键位。
- 测试：前端 466 通过（+8：空白菜单常用条/Git Bash、颜色模式三态、StatusBar 失败/取消文案、删除确认框回车/Esc 不冒泡）；e2e 119 通过（+7：空白菜单常用条点击调用、终端组 Git Bash、主题跟随系统实时切换/显式模式不随系统/设置写回、回车确认删除不触发打开器、Esc 取消不触发）；Rust 132 通过（+2：复制失败/取消保目标）。
- 版本号 0.29.0 → 0.29.1：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.29.0 (2026-10-14)

- **右键菜单「常用工具条」（Word 粘贴选项式横排图标）**：菜单第一行新增常用工具横排小图标——点图标一步用该工具打开当前条目（目录 = 作为工作区打开，文件 = 用该工具打开该文件），目录右键从此与文件的「打开方式」对称。细节：
  - **图标**：阶段一为 20px 字母色块（应用名哈希取 8 色色板，同名恒定同色；未找到可执行文件的置灰），真图标提取（mac .icns / win ExtractAssociatedIcon → PNG 磁盘缓存）留待后续版本；尾部虚线「＋」一键跳转设置 → 常用工具。
  - **主动添加 + 本机检测**：设置新增「常用工具」分区（位于「打开方式」旁）——列表支持 ↑↓ 排序、移除、「添加」走文件选择器；下方「检测到本机已安装」建议芯片一键加入（`detect_editors` 命令：mac 探测 /Applications 下 VSCode/Cursor/Zed/Sublime/TextMate/CotEditor/MacVim/Fleet，Windows 探测各标准安装路径 + Notepad++）。上限 10 个（同 exec 幂等不重复），超限拒绝并提示。
  - **固定行去重**：VSCode 经建议芯片加入后（稳定 slug id `vscode`），原有的「用 Visual Studio Code 打开」固定行自动隐藏；手动「添加应用…」的条目生成 `qt:` 随机 id，不影响固定行。
  - **边界**：SFTP/HTTP 远程路径下整条隐藏（工具只能开本地路径）；受「打开方式」插件开关控制；存储在 `openers.json` 的 `quickTools` 有序数组（数组序 = 显示序），与按扩展名的 `custom` 列表互不影响。
  - 新增命令：`list_quick_tools` / `add_quick_tool` / `remove_quick_tool` / `move_quick_tool` / `open_quick_tool` / `detect_editors`。
- **差异比对窗口：打开即最大化 + F11 失效修复（macOS）+ 双栏恒同屏**：
  - **打开即最大化**：文本比较与目录差异窗口默认以近全屏尺寸打开（还原尺寸仍是 min(1400px, 96vw) × 80vh），差异阅读不再需要先手动放大。
  - **F11 无效的根因在系统层**：macOS 把 F11 绑定为「调度中心 → 显示桌面」，按键被系统吃掉、WKWebView 根本收不到，应用侧无法拦截修复。现补一路 **mod+shift+F**（mac ⌘⇧F / Windows Ctrl+Shift+F）与 F11 双键位切换最大化（按钮提示按平台标注）；F11 保留给 Windows，mac 用户若坚持用 F11 可在 系统设置 → 键盘 → 调度中心 关闭「显示桌面」的 F11 快捷键。
  - **修复右栏整列被推出视口的布局 bug**：行网格 `1fr` 轨道的 min-size 是 auto，`whitespace-pre` 长行会把本侧轨道撑到整行 min-content 宽——超长行一多，右侧栏整列在视口外，必须横向拖过整个左栏才能看到（本次截图反馈的直接痛点）。现文本单元格 `overflow-hidden` 把轨道钳到恒等半栏宽，**左右两栏始终同屏各半**；超长行在栏内截断（省略号）、悬停 title 看全文。
  - e2e 29D 重写为：打开即最大化（量内层卡片而非恒等于视口的遮罩）→ F11 还原（宽度回落）→ ⌘⇧F 再最大化 → Esc 关闭；mock 补 `diff_text_files` 桩（超长行混合数据，双栏同屏回归用）。
- **文件搜索模态框化**：搜索面板从右侧 256px 停靠窄栏改为**居中模态框**（640px × 70vh）——递归检索（fd 引擎）结果里 rel_path 不再截断到一行，内容搜索的「路径 + 行号 + 命中行」有完整展示宽度。交互：点遮罩 / Esc / 右上角 × 关闭（Esc 在右键菜单或行内重命名占用时不抢）；**「定位到文件/文件夹」现在会顺手关掉模态框**——定位导航发生在遮罩后面的窗格里，不关框看不到定位结果；双击外部打开保持框开着，方便连续打开多个结果。Ctrl+F / Ctrl+Shift+F / 工具栏按钮行为不变，结果右键、内联重命名全量保留。
- **右键「用 Visual Studio Code 打开」+「Git 打开」（内置直启，零注入）**：
  - **用 Visual Studio Code 打开**：文件与目录都可用（文件=打开该文件，目录=作为工作区打开），位于「打开」之下；mac 探测 `/Applications/Visual Studio Code.app`（`open -a`）或 PATH 上的 `code` CLI，Windows 探测用户级/系统级标准安装路径的 `Code.exe` 或 PATH 上的 `code.cmd`；未安装置灰标注「未安装」。受「打开方式」插件开关控制。
  - **Git 打开折叠组**（仅目录，紧跟「在此处打开终端」，受「终端」插件开关控制）：mac 列出 GitHub Desktop / Fork / Tower / Sourcetree / Sublime Merge / GitKraken（`open -a <app> <目录>`）；Windows 列出 **Git Bash**（`git-bash.exe --cd=<目录>`，标准安装路径 + 从 PATH 上 git.exe 推导同源安装）、**Git GUI**（`git gui`）与上述 GUI 客户端（标准安装路径探测）。全部启动仍走参数数组（`Command::new().args()`），不拼 shell 字符串；探测不到任何工具时显示置灰「未检测到 Git 工具」。
  - 探测集中在 `opener/detect.rs`（新增 `find_vscode` / `git_tool_items` 等），新增 4 个命令：`vscode_detected` / `open_vscode` / `list_git_tools` / `open_git_tool`。
- **SFTP 添加服务器入口 + 地址栏路径预填根目录**：
  - **两个新增口**：右上角 ⋮ 菜单「工具」组新增**「添加 SFTP 服务器…」**；侧边栏「远程服务器」分组名悬停浮出 **+** 按钮（与「标签」分组的 + 一致），点击都直接弹出 SFTP 连接对话框（此前必须通过地址栏输入 sftp:// 才能到达）。
  - **修复：地址栏带路径的 sftp URL 现在预填「根目录」**。输入 `sftp://user@host:/home/myuser`（host 之后以 `:/路径` 结尾）时，`/home/myuser` 此前只用于连接成功后的直达导航，连接框「根目录」（默认为 home 的那个输入框）始终是空的，保存的服务器配置不记得这个默认目录；现在该路径**同时预填进根目录输入框**，连接后随配置保存——下次从侧边栏点服务器直达同一目录。连接成功后仍直达该路径（pendingPath 机制不变）。
- 测试：前端 458 通过（38 文件；版本号同步用例待打 v0.29.0 tag 后转绿）；e2e 112 通过（+3：Q1 目录常用条渲染/去重/点图标直达、Q2 文件右键同样生效、Q3「＋」跳转设置分区）；Rust 130 通过（+4：常用条同 exec 去重/上限收敛/上移下移越界、编辑器探测目录 id 唯一与平台归属）。
- 版本号 0.28.1 → 0.29.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.28.1 (2026-10-14)

- **SFTP 上传流水线化（速度对齐命令行 sftp）**：原实现逐包停等——发一个 32KB WRITE 就死等服务器应答再发下一个，吞吐 = 32KB/RTT，一条 50ms RTT 的链路顶天 ~0.6MB/s，远慢于 OpenSSH sftp 客户端（并发几十个在途请求）。现改为**滑动窗口流水线**：128KB 大包 × 至多 32 个在途写（4MB 在途数据），应答可乱序、按 request-id 对账（新增带 id 的包接收；原实现连 id 都不解析），进度按已确认字节上报、窗口填满前不发读文件的下一块。取消路径重写：停发新包→**排空在途应答**（否则残留应答会污染会话缓冲，毒化下一条命令）→关闭句柄→删除远端半成品。吞吐量级 = 窗口×包长/RTT，受链路带宽约束。新增本机 sshd 真实链路集成测试（无 sshd 环境自动跳过）：8MB 随机数据上传/回读逐字节对账、进度单调、取消后远端无半成品（本机回环 9.3MB/s 验证正确性；真实收益在高 RTT 链路，128 倍于原在途窗口）。
- **修复：大文本预览拖慢后续交互（1MB 日志右键菜单变慢的真凶）**。预览栏文本视图把整段内容塞进 `break-all` 的 `<pre>`——1MB 文本的换行布局会占住主线程数百毫秒到秒级，期间点击/右键全部被拖慢。现**预览渲染截断为前 256KB**，超出显示「文件较大，仅预览前 256 KB，完整内容请用外部应用打开」（读取上限 2MB 不变）。排查注记：右键菜单打开本身无尺寸相关开销（mock 实测菜单打开 ~45–90ms、与文件大小无关），慢感来自预览渲染占住主线程。
- **修复：设置对话框 e2e（S1）自预览分区上线后恒错**。断言用 `nth(1)` 定位「快捷键」分区——v0.28 新增「预览」分区插在外观之后，`nth(1)` 变成预览分区，「快捷键」滚过去后它必然顶到容器上方（-261px），断言恒错且因采样时机表现为时红时绿（此前 CI 首跑失败即此）。改为**语义化锚点**：分区 div 增加 `data-settings-section`，断言按锚点定位（不再受分区增删影响），并等平滑滚动停稳后再采样。
- 测试：前端 458 通过（38 文件）；e2e 108 通过（S1 改语义锚点后全绿；SFTP 集成用例在 Rust 侧）；Rust 124 通过（+1：本机 sshd 流水线上传回读对账/进度单调/取消清理，无 sshd 环境自动跳过）。
- 版本号 0.28.0 → 0.28.1：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.28.0 (2026-10-13)

- **侧边栏标签可新增（上限 10 个）**：鼠标悬停侧栏「标签」分组名，右侧浮出 **+** 按钮，点击打开新增对话框（14 色色板 + 名称输入，输入框自动聚焦）。自定义标签追加在 7 个预设之后，**总数达 10 后再点 + 弹提醒「标签最多 10 个」**且不再打开对话框；新增标签全链路生效——右键「标签」子菜单、标签视图横幅/色点、侧栏计数、重命名对话框色板均按「预设 + 自定义」全量渲染（`TagDots`/`TagView` 此前只认预设表，自定义标签会查不到颜色）。自定义标签随 prefs.json 写盘（新增 `customTags` 字段，按 id 去重合并、越界收敛）。
- **快捷访问上限 10 个**：用户添加的自定义快捷访问超过 10 个时，右键「添加到快速访问」弹提醒「快速访问最多添加 10 个」且不新增（移除后可继续添加）。
- **比对窗口加宽 + F11 全屏（仅比对窗口生效）**：文本比较窗口默认宽度 1080 → **1400px**（目录差异比对 960 → **1280px**），长行差异更少换行；两个比对窗口支持 **F11** 切换最大化/还原（最大化按钮提示同步标注），监听器只在窗口挂载期间注册，关闭后 F11 不再被占用。
- **修复：重命名失效（两处）**。① **侧边栏标签右键「重命名…」对话框输入框抢不到焦点**——radix Dialog 打开时的初始焦点把焦点给了前面的色块按钮，裸 `autoFocus` 输了竞争，打字毫无反应、Enter 变成切换色块（FileList 行右键的同一对话框同病）；现统一改 `onOpenAutoFocus` + ref 聚焦全选。② **对话框类窗口级键位监听反复退订/重订导致真实按键被吞**——文本比较窗口的 Esc/F11 监听以 `[onClose]`（每次渲染变引用）为依赖，窗口打开期间每次渲染都解除并重挂监听器，与按键派发撞车时真实按键被静默跳过（F11 偶发无效、Esc 关不掉窗口）；改为 **ref 回调 + 一次性订阅**（TextDiffDialog、新增的 AppConfirmDialog 同款）。另 RenameInput 对 `keyCode === 229`（IME 处理中）的 Enter/Esc 一并放行给输入法，兜底 WKWebView/WebView2 确认候选回车 `isComposing=false` 的引擎差异。
- **Windows 删除/覆盖不再弹系统经典对话框**：回收站失败转永久删除、永久删除（Shift+Delete）、SFTP 上传/下载同名覆盖确认，此前走 Tauri 原生 `confirm`（Windows 上是经典样式消息框，与自绘删除确认框割裂），现统一为应用内 **AppConfirmDialog**（Esc/点遮罩 = 取消，Enter = 确认，危险操作红色按钮）；文件删除的主确认框本就是自绘弹窗，不受影响。
- **目录复制语义分级**：**复制目录到不同目录（如另一窗格）→ 同名冲突一律覆盖，不再逐条询问**；**同目录复制（目标 = 源父目录，含 Ctrl+D 原位副本）遇同名目录 → 询问「是否新增目录」**，确认后按资源管理器风格自动命名（`name (2)` 递增，新增 Rust `scan_dir_duplicates` 检测顶层同名目录并生成建议名），取消则跳过这些目录；文件冲突与目录 vs 文件类型冲突仍走原冲突裁决弹窗。
- 测试：前端 457 通过（38 文件，+7：自定义标签读写/越界收敛/损坏过滤/id 唯一/磁盘合并）；e2e 108 通过（新增第 29 段 10 项：标签重命名对话框聚焦回归、悬停 + 新增与全链路显示、拉满 10 提醒、大图标网格重命名、快捷访问拉满提醒与移除后可加、同目录复制询问新增（确认/取消两态）、跨窗格目录覆盖不弹框、跨窗格文件冲突仍弹框、文本比较 F11 全屏；tauri-mock 补 `scan_dir_duplicates`/`scan_conflicts` 注入钩子、`copy_entries_plan` 支持 rename 裁决；R18 适配应用内覆盖确认）；Rust 123 通过（+3：`scan_dir_duplicates` 顶层同名目录检测、`name (2)` 顺延、同名文件不误报）。
- **预览栏（右侧覆盖式拉门）**：图片/文本/PDF/Office 的应用内预览。**点文件不直接预览**——需先在 **设置 → 预览 → 启用预览栏**（新分区，默认关）显式开启，之后 `Space` 随时展开/收起（键位可录制的统一注册动作，命令面板/设置键位区自动出现；输入框聚焦不受影响）。形态是悬浮在内容区上方的拉门：不挤压分屏布局、高度落在工具栏与状态栏之间、左缘拖拽调宽 280–720px、宽度/展开状态记忆、收起后缩为贴边细把手（点击或空格拉出）、开合 200ms 滑动。全应用共用一个预览栏（跨标签、跨分屏窗格），内容跟随焦点窗格选中项，方向键/点选即时切换；未选中或选中目录显示占位提示。按类型预览：**图片**走新增 Rust `preview_data`（原字节 base64 data URL，保 GIF 动画，>30MB 回退缩略图放大并提示），大图滚轮以光标为中心缩放（1–10 倍）、拖拽平移、双击切 100%/适配，24 条 LRU 缓存切换不重复加载；**文本**（txt/md/log/ini 等）复用 `read_text_file` 渲染（2MB 上限，非 UTF-8 显示提示）；**PDF/Office** 复用 QuickLook 缩略图管线显示首页缩略图+元信息（正文渲染留后续版本）；其余类型/远程路径显示信息卡。文件被删/改名（fs_watch）预览自动更新。
- **图文浏览模式**：图片/文档为主目录的沉浸浏览。入口 = 预览栏「浏览 »」按钮 + `mod+shift+e`（可改）。暗色背景覆盖侧边栏+文件区（工具栏/状态栏保留），中央大图，**底部横向缩略图条**只收录可预览类型（排序与列表一致、遵循隐藏开关）：图片 = ThumbImage 懒加载缩略图卡，**文档 = 图标+文件名小卡**（点选后中央显示首页缩略图卡，不渲染正文）；当前项高亮并滚动居中、角标计数「12/80」。键盘 capture 层接管：`←→↑↓` 切换（预加载相邻）、`Home/End` 首尾、`Enter` 外部打开、`Esc` 退出；**导航即选中**——与窗格选中双向同步，退出后原视图停留在当前文件。
- **配套调整**：预览启用后 `Space` 让位给「切换预览」，详情列表/图标网格的空格加选不再触发（未启用预览时行为不变，`previewSpace` 沿 SplitView→FileList/IconGrid 下传）；设置新增「预览」分区（总开关、两键位录制行、默认宽度滑杆）；e2e 夹具新增 `Pictures` 多图+文档目录（家目录 5→6 项，受影响断言同步更新）。
- **修复：空格不再作为首字母拉起 QuickJump 搜索浮层**。列表容器把「任意单字符按键」都当作快速定位的首字母（`handleListKeyDown`），空格也命中——预览启用时按空格会**同时**弹出搜索浮层并切换预览栏（冲突），预览未启用时也会在空格加选之外顺带弹出一个空查询的搜索框（老毛病）。现 `handleListKeyDown` 排除空格（e2e P1 增加回归断言）。
- **修复：大图标模式长文件名两行放不全（选中/悬停展开全名）**。v0.27 为治「标签撑爆格子横向压到邻格」把文件名收口为 `line-clamp-2` 两行省略，但 48px 档格子文字可用宽仅约 56px、每行 8–10 字符，两行 16–20 字符装不下 30+ 字符的哈希名——用户看到的仍是截断。现选中项与悬停项在格子下方浮出**全名浮层**（绝对定位盖在下方内容上、带边框底色阴影，最多 4 行，超长仍出省略号且 title 悬停提示保留），默认两行收口不变、格子密度不受影响（`IconGrid.test.tsx` +1：选中显示浮层、未选中隐藏）。
- 测试：前端 451 通过（38 文件，+21：previewKindOf 类型门控 8、rfm.preview 偏好读写/越界收敛/损坏回落 4、BrowseMode 收录过滤/选中定位/键盘导航/点击跳转/Esc 退出/Enter 外部打开 6、设置新 props 等）；e2e 98 通过（新增第 29 段 7 项：默认关闭与提示、设置开启、空格收展/把手、图片原图/文本/占位、zip 信息卡、浏览按钮禁用、浏览模式进出与 ←→/End 导航选中同步、mod+shift+e 进出；tauri-mock 补 `preview_data`/`read_text_file` 桩与 Pictures 夹具）；Rust 120 通过（+4：preview_data PNG data URL、不支持扩展名 None、超上限 None、文件缺失 None）。
- 版本号 0.27.0 → 0.28.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。

## v0.27.0 (2026-10-13)

- **全新文件类型图标（13 类蓝紫渐变拟物套系）**：与应用图标（v0.26 蓝紫渐变文件夹）同源的 3D 拟物风图标套，覆盖 文件夹/图片/视频/音频/压缩包/代码/文档/表格/演示/文本，并**新增 PDF 与可执行/安装包**两类（此前 pdf、exe/dmg 等只能落通用文件图标）。资产管线：AI 生成原图（棋盘格底+平台水印）→ **macOS Vision 语义分割抠图**（旧版边界洪泛算法分不清白纸与棋盘格浅格，5 类纸面图标被"吃穿"只剩描边；Vision 按主体语义分离则天然免疫，PyObjC 桥接零模型下载）→ 最大连通域过滤清除水印噪点与假阴影 → 腐蚀羽化归一到 1024 透明画布 → PIL Lanczos 导出 128/256（图标视图）与 16/32（详情行/搜索/属性等）四档。**26 张生成图 24 张进产品**：13 张做各类型大图，11 张更简洁/粗轮廓的变体专做 16/32px 小图（`selected/{kind}-sm.png` 简化源 → `masters/{kind}-sm-src.png`，导出脚本自动优先）——大图精细、小图简粗（文件夹用干净闭合版、代码用粗箭头版、音频用亮色版……），16px 辨识度较直接降采样明显提升；仅 app 色相反转版与 pdf 华丽绶带版两张因与在用设计不一致留作存档（**弃用 sips**：sips 缩放 RGBA 会损坏 alpha 通道，且首版导出误读了仓库顶层遗留的旧 master——双重原因导致 file/pdf 等白纸图标在深色模式下只剩描边，现均修复）。`src/lib/filekind.ts` 统一扩展名→13 类判定（图标渲染、缩略图资格、画廊回退共用），资产缺失自动回退 lucide 线性图标；`tools/export-fileicons.sh` 一键重导出，换图标零代码变更；源文件与处理脚本在仓库外 `assets-src/fileicons/` 存档。
- **大图标模式（访达式图标网格，图标可自由摆放）**：每窗格独立的视图模式 `viewMode`（详情/大图标/画廊，随会话持久化），窗格头右侧三段切换钮、⋮ 菜单、命令面板、**Alt+1/2/3** 快捷键四处入口（⌘1-9 已被标签跳转占用）。网格为槽位坐标绝对定位 + 按行带虚拟滚动（`gridCell/gridCols/visibleGridRange` 纯函数单测覆盖）；**图标拖动吸附槽位重新摆放**——已摆过的按记录落位、新条目补首个空槽，位置集中存储在应用数据目录 `icon-positions.json`（Rust `icon_positions_load/save`，临时文件+原子改名；前端 600ms 防抖整表写回）：访达用 .DS_Store 会污染被浏览目录，集中存储按"目录路径→条目名→槽位"索引，本机与 SFTP 远程目录通用，目录改名/移动后记录自动失效回退自动排列；空白右键「整理图标」一键清空记录。拖到**文件夹图标上**即移入该目录（Alt=复制，悬停高亮；App 侧把 doDropPaths 落盘管线抽为 `transferPaths` 供任意目标目录复用）；方向键槽位网格导航（越界不动、跨行跳空洞）、Enter 打开、Space 加选、慢速双击重命名、橡皮筋框选、条目右键菜单（抽出 `EntryContextMenuContent` 与列表视图共用）全部就位；Ctrl+滚轮 48/64/96/128 四档图标大小带提示浮层。**空白右键「自动排列」**（访达「保持排列方式」语义，按目录记忆于 localStorage）：开启后忽略摆放记录、拖动不再改位，配合「整理图标」一键清空；文件名标签换行由逐字符断行改为**按词断行**（`break-words`）并把标签宽度锁定在格子内（`w-full`）——超长无断点文件名（哈希名等）此前会把标签盒子撑出格子、横向压到邻格重叠，现最多两行出省略号、悬停可看全名；内联重命名输入框同样锁定格宽。已知边界：图标视图条目未启用 HTML5 draggable（规避 macOS 双拖拽体系打架），暂不支持拖出到访达；QuickJump 尚未接入。
- **画廊模式（缩略图墙）——代码就绪、本版暂不开放**：与大图标共用网格，图片/PDF/视频/文档条目直接显示内容缩略图，其余渲染大类型图标。内测结论：在无媒体文件的目录里与大图标观感无差，为避免「换了没感觉」的体验先行隐藏（切换器/菜单/快捷键均不出现，旧会话残留的 gallery 自动归化为大图标；缩略图管线与网格分支完整保留，后续版本放开只需在切换器数组里加回一项）。Rust 新增 `thumbs` 模块，两条生成路径：图片用 `image` crate 解码缩放（跨平台）；**PDF/视频/Office 文档走 macOS 系统 QuickLook**（`QLThumbnailGenerator`，系统能预览的都能出图——PDF 首页、视频帧、文档封面，单测以手工构造的最小 PDF 验证），结果统一按「路径+mtime+尺寸」哈希缓存到应用数据目录 `thumbs/`（原子写），base64 data URL 返回——**不启用 asset protocol、不改 capabilities 权限面**；失败/不支持格式返回空，前端回退大类型图标；生成在 `spawn_blocking` 执行不卡 UI。前端 `ThumbImage`：IntersectionObserver 懒加载（视口外不解码）+ 256 条 LRU 内存缓存 + 脉冲占位。SFTP 远程目录暂显示类型图标（下载链路后续版本再接）。
- **修复：Windows 剪切后粘贴变成复制（源文件不消失）**。应用内 Ctrl+X 只写了 CF_HDROP 文件列表，缺 `Preferred DropEffect` 剪切标志——资源管理器粘贴时没有移动语义，按复制处理；反向同理，资源管理器剪切的文件粘进应用内也被硬编码按复制（`doPaste` 读系统剪贴板后 `op` 恒为 copy）。现 Windows 写入 CF_HDROP 后追加 `Preferred DropEffect`/`DropEffect` 注册格式（DWORD，剪切=DROPEFFECT_MOVE、复制=DROPEFFECT_COPY；写前手动清空剪贴板防旧格式残留），读取时识别 MOVE 位还原剪切语义（`clipboard_read_files` 返回 `{paths, cut}`，`clipboard_write_files` 增加 `cut` 参数；macOS Finder 不支持文件剪切，cut 标记忽略）。粘贴方完成移动后清空系统剪贴板（对齐资源管理器「剪切粘贴一次即失效」，避免再次粘贴报「找不到源文件」）——仅在剪切数据来自系统剪贴板且移动实际发生时清理，不误伤期间的文本等其他剪贴板内容；应用内剪切→应用内粘贴仍走应用内剪贴板（move 语义本就正确，不受影响）。
- **修复：重命名时点击其他地方不结束编辑（失焦盲区）**。会话收口此前完全依赖输入框 `blur`，而真实应用里有两类点击根本不产生 DOM 失焦：① 标签栏空白等 `data-tauri-drag-region` 区域——Tauri 注入脚本对这类 mousedown `preventDefault()` 后直接启动原生窗口拖动，焦点不动；② 滚动条交互——不派发任何 mousedown/blur 事件。表现为"点其他地方没有回车保存的效果，文件名一直挂着"。现 `RenameInput` 在 window 捕获阶段挂全局 `mousedown` 收口：点击落在输入框之外即结束会话（改过名→提交、没改→取消，与失焦同规则），对齐资源管理器/Finder"点哪里都结束重命名"的原生行为；与 blur/回车路径共用一次性守卫防重复提交，起手焦点竞争窗口（radix 菜单关闭回焦、从未持焦）仍交给 0/120/300ms 重试聚焦、不误收口。普通行/空白/地址栏等原有失焦路径行为不变（e2e 实证三项全过），全局收口只覆盖原先无信号的盲区。
- 测试：前端 430 通过（36 文件，+31：文件类型 13 类分类与 pdf/app 新类、网格单元/列数/可视行范围纯函数、槽位补位算法（记录优先/越界回退/冲突先到先得）、IconGrid 组件渲染/单击选中/双击打开/方向键导航/Enter 打开/空态/内联重命名/自动排列忽略记录、RenameInput 全局 mousedown 收口 6 项（外部按下提交/取消、输入框内不收口、mousedown+blur 单次收口、起手未持焦保护、回车后不二次提交）等）；e2e 91 通过（新增第 28 段 5 项 + 28A 自动排列 1 项：三段钮切换与回退、Alt+1/2/3（画廊隐藏后 Alt+3 无绑定）、网格双击进入目录、拖动换位触发 icon_positions_save、整理图标清空记录、自动排列勾选后拖动不改位；tauri-mock 补 `icon_positions_load/save`、`thumb_get` 桩）；Rust 116 通过（+2：QuickLook 对最小合法 PDF 出图、损坏 PDF 返回 None；新增 iconpos/thumbs 模块）。
- 版本号 0.26.1 → 0.27.0：同步 package.json、src-tauri/tauri.conf.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 四处。


## v0.26.1 (2026-10-13)

- **修复：macOS 完全无法删除文件（彻底移除访达委托）**。`trash` crate 在 macOS 默认经 `osascript` 委托**访达**移入废纸篓，依赖系统 TCC「自动化」授权——adhoc 签名的开发版/未公证构建几乎必然未授权或被拒，每次删除必报 -1743，表现为"完全无法删除"。现 `delete_entries` 在 macOS 统一走 `NSFileManager.trashItemAtURL`（**无需任何授权**，跨卷 / `.Trashes` 等边界由系统自处理），不再委托访达：删除零延迟、零弹窗、零授权依赖。访达路径唯一的增益"放回原处"随之失去——应用内「撤销删除」（读 `~/.Trash`）不受影响；错误映射同步改判 NSFileManager 文案（只读卷中英文均可识辨，osascript -5000 分支随之移除）。
- **修复：重命名回车/点击其他地方不生效（macOS 中文输入法场景）**。`RenameInput` 此前不判 `isComposing`：组合输入期间按回车确认候选词时，keydown Enter 带着未上屏的拼音（或空串）提前触发提交——空串被静默吞掉、拼音被当成新名字，表现为"回车无法重命名"；点空白失焦时组合被取消、值回退原名的提交同样无效。现组合中的 Enter/Esc 交给输入法，上屏后再按回车才提交；顺带：① 输入框按键 `stopPropagation`，不再冒泡到行级 `Enter = 打开条目`（此前回车提交会顺带把文件打开/进入目录）；② 未改名失焦明确走取消（对齐访达"点空白关闭"）；③ 起手从未持焦的 blur（radix 菜单关闭回焦的焦点竞争）不再提交/取消，等 0/120/300ms 重聚焦拿稳。
- **新增：打开目录内容监视，程序外文件变化即时刷新**。此前只有程序内操作会刷新列表，Finder/终端等外部新增、删除、改名的文件要手动 F5 才出现。新增 `fs_watch` 模块（与卷监视同款轮询+签名方案，不引入新依赖）：前端把所有标签里本地窗格的当前目录全量上报 `fs_watch_set`，后台线程每 2 秒比对 `read_dir` 签名，变化的目录经 `fs://changed` 事件批量推送，前端把对应窗格 `refreshKey +1` 触发重读——对 keep-alive 的非活动标签同样生效（切回旧标签不再显示过期列表）。sftp/http/tags 非本地后端不监视。
- 测试：前端 399 通过（31 文件，+6：重命名回车/失焦提交、未改名失焦取消、IME isComposing 守卫、按键不冒泡到行、起手焦点竞争 blur 不收口）；e2e 85 通过（新增主列表重命名 3 项：右键→回车、右键→点其他行失焦提交、F2→回车；tauri-mock 补 `fs_watch_set` 桩）；Rust 114 通过（+2：目录签名随增删改名/消失变化、`fs_watch_set` 空值过滤与上限截断）。

## v0.26.0 (2026-10-12)

- **彩色标签页（OneNote 式色块）**：TabBar 按 `tab.id` 从 10 色 oklch 色相环**稳定取色**（会话恢复后同一标签颜色不变，新建标签自然轮换色相），活动标签更高（items-end 底对齐向上长出），「全部标签」下拉圆点同色。配色轻重随主题折算——深色＝实色块＋白字（黄色系配深字）；浅色＝地址栏彩虹面包屑同款**洗色方案**（活动 58% / 非活动 20% 混入侧栏底色，hover 32%）＋同色相深字＋底部 2px 实色条（保住"贴住内容"的色块感，深色下与活动块同色自然隐形）。对齐主题既有语言"实色＝品牌动作（primary 按钮）、洗色＝位置与身份（选中行/mark/面包屑）"——标签属身份信息，浅色下不再以全屏最重实色块出现。配色策略集中在 `index.css` 的 `.rdirtab` 复合变量（注意：复合变量引用元素内联的 `--tab-c`，必须挂在标签元素自身选择器上，定义在 `:root` 会在根上先行求值取不到内联值），组件不感知主题；调色板退化为纯色相派生（`{l,c,h}` → solid/darkFg/lightFg 三色）。
- **修复：同步比对切标签后开关仍亮但不生效**。原实现 `syncLink` 是全局单例（内部带 `tabId` 锚定），镜像跟随/比对管线只对原标签的窗格干活，而工具栏与 ⋮ 菜单的点亮态、命令面板文案、状态栏段全部按"全局是否存在链接"显示——切到其他标签后显示开启、实际不生效。现改为 `syncLinks: Record<tabId, SyncLink>` **按标签存储**：开关、状态栏、结果模态、行内标注全部跟随**活动标签**的链接，每个标签可各自开启、多标签同时存活互不影响（镜像跟随只在链接所属标签内收口，过期校验按 `tabId` 比对象身份）；关窗格/关标签自动断链改为扫描全部标签，交换左右、结果模态「断开链接」均走不可变 map 更新。
- **右键菜单三层收敛 + 窗格头双菜单**：App 全局兜底 `contextmenu`（`defaultPrevented` 放行 + 输入框白名单，其余区域一律屏蔽 WebView2 默认菜单，右上角按钮/状态栏/设置界面等自动覆盖）；修复路径栏右键空白处误入编辑态致菜单卸载的 bug，扩充「粘贴并转到/刷新/属性」；窗格头 PaneHead 分段/空白双菜单（新标签页打开此层级/复制此层级路径/复制窗格路径/终端/属性/关闭窗格）；侧边栏快速访问/磁盘/标签/SFTP 全面 Radix 化，标签右键直达重命名改为菜单项。
- **应用图标换为蓝紫渐变文件夹**（云朵设计稿裁剪落 Big Sur 网格）；`build.rs` 显式声明 icons 重跑条件，修复换图标后 exe 仍嵌旧资源。
- 测试：前端 393 通过（31 文件）；彩色标签与同步比对按标签生效经 Playwright + 浏览器注入 `__TAURI_INTERNALS__` mock 的七项切换断言验证（浅色/暗色截图人工核对，脚本入库 `e2e-shots/verify-tabs.mjs`，截图产物已 gitignore）。版本号 package.json / tauri.conf.json / Cargo.toml(+lock) 同步 0.25.0 → 0.26.0。

## v0.25.0 (2026-10-11)

- **UI 主题升级（对齐升级原型）**：设计 token 从 shadcn 默认纯灰阶换成**蓝色品牌冷灰体系**——primary/accent/ring 转蓝（亮 hue 235 / 暗 225），中性灰带微冷色（hue 260）；新增语义 token `--sidebar`（标题栏/侧栏/状态栏/搜索面板表面）、`--selected`（文件选中态）、`--folder`（琥珀文件夹色）、`--ok`（成功绿）、`--shadow`（统一弹层海拔阴影，映射为 `bg-sidebar`/`bg-selected`/`text-folder`/`bg-ok`/`shadow-elevate` 工具类）；圆角 0.5 → 0.625rem；默认字体栈对齐原型。全组件对肤：活动标签顶部 2px 蓝色内嵌条、文件选中态 `bg-selected` + 名称加粗 + 蓝色内环、窗格焦点改 `inset var(--ring)`、QuickJump 玻璃拟态改实底浮层、dialog `bg-card` + 统一阴影、设置导航/sftp 连接点等细节。顺修 3 处 `hsl(var(--ring)/…)` 旧式写法（token 换 oklch 后处于静默失效状态）。**地址栏彩虹分段面包屑保留原实现**。`zoom`/`--rdir-zoom` portal 补偿体系与虚拟滚动行高未动。
- **窗格头路径层**：每个窗格顶部新增独立路径面包屑条（分段 + 雪佛龙分隔），点击任意段在**该窗格内**导航并激活该窗格；多窗格时右侧有关闭钮（单独关闭该窗格），非活动窗格路径条弱化；标签虚拟视图不渲染（保留其自带横幅）。处理器按窗格寻址（`onNavigatePane`/`onClosePane`），不复用活动窗格导航。
- **地址栏补全性能：根除首卡 1~29 秒**。实测根因：`complete_commands` 是同步 Tauri 命令（跑主线程），首次调用（缓存空）逐文件 `std::fs::metadata` 全量扫描 PATH（实测 78 目录 / 约 2 万文件，Defender 钩子下 958ms~29s）；缓存 10 分钟 TTL 内纯内存过滤所以"首次加载后就好了"。四层修复：① Windows 改用目录枚举自带的 `file_type`（仅软链接回退 metadata），全量扫描 29s → **30ms**；② 扫描后台化（Arc 缓存 + 后台线程重建，补全命令永不阻塞主线程，重建期间返回现有条目）；③ 索引持久化到配置目录 `cmd-index.json`（原子写），启动优先加载磁盘索引、PATH 签名一致免扫描，不一致后台重扫并回写；④ **目录变更哨兵**（维护线程在 Windows 下为空闲优先级）：每 10 分钟对每个 PATH 目录比对一个轻量哨兵——目录 mtime + 条目总数 + 按首字母分桶（a-z+特殊字符）的每桶首/尾文件名（纯枚举零 metadata，~20ms），无漂移顺延 TTL 零重建，有漂移（文件增/删/改名/挪动）后台全量重建，期间按旧记录补全。
- **补全 scheme 门控**：`http(s)://` / `tags://` 输入不再发起补全请求（完全未知）；`sftp://` 输入仅在对应服务器**已连接**时做远程目录补全（列父目录 + 本地前缀过滤，语义对齐本地：仅目录、大小写不敏感、上限 50），未连接不补全。
- **修复：快速定位（QuickJump）Esc 取消后选中被过期 effect 闭包覆盖的偶发竞态**。hover 改变高亮的渲染其 passive effect 可能被推迟到 Esc 取消之后才刷新，过期闭包里 `qjOpen` 仍为 true，高亮跟随 effect 再次执行把选中跟到高亮项、覆盖 Esc 刚还原的选中（main 上即存在，时序运气未复现；实测约 1/12 概率）。现以 `qjOpenRef` 同步镜像会话开关，跟随 effect 与 hover 回调先查 ref 早退；另加列表级 Esc 护栏（焦点竞态落在列表体时也按取消语义收口，不再冒泡到全局 `esc → 清空选中`）。失焦/点窗外静默关窗不还原的既有契约保持不变。
- 测试：前端 393 通过（31 文件）；e2e 82 通过（新增「27. 分屏/窗格快捷键」K1–K5 常驻回归：Ctrl+\\、Ctrl+J、Ctrl+Shift+\\、Ctrl+Shift+W、同步比对开启、窗格头导航/关闭；L1 选中态断言对齐 `bg-selected`）；Rust 109 通过（新增索引持久化往返/签名拒绝、哨兵增删改名捕获、漂移判定）。亮/暗 × 单/双窗格截图人工核对通过。版本号 package.json / tauri.conf.json / Cargo.toml(+lock) 同步 0.24.0 → 0.25.0。另附 macOS 真机测试交接方案 `docs/test-handover-macos.md`。

## v0.24.0 (2026-10-10)

- **键盘快速定位升级为 fzf 式玻璃浮层（QuickJump）**：列表聚焦时直接键入可打印字符即弹出半透明玻璃浮层，对**当前目录已加载条目**做模糊匹配（子序列匹配 + fzf 风格评分），匹配字符高亮、按分数排序（同分保持当前列表顺序、不强制目录置顶）、右侧显示大小/修改时间/类型。↑↓ 环绕或鼠标悬停移动高亮，**实时驱动背后列表滚动并选中**（复用既有选中滚动 effect，不新增第二条滚动路径）；回车在文件上定位选中、在目录上直接进入；Esc 还原打开前的选中（含多选），点窗外提交关闭，输入框失焦、切换目录、结果收缩时自动关窗/夹紧。打开瞬间以首字符为查询并立即跟随首个命中，完整保留「敲字母→跳过去」的旧手感。三层解耦：`lib/fuzzy.ts`（零依赖纯打分器）、`components/QuickJump.tsx`（受控展示，无业务状态）、`FileList`（唯一状态机）。输入经视觉隐藏的受控 `<input>`，原生支持退格/粘贴/中文 IME（组合输入期间 ↑↓/Enter/Esc 不被拦截）；`>200` 匹配时按活动项居中开窗渲染，窗口相对下标回映射为绝对下标，活动行 `scrollIntoView` 保持可见。
- **修复：鼠标侧键前进/后退失效**。侧键原经 `onAuxClick` 处理，而 `auxclick` 是 2024 才 Baseline 的事件，WKWebView（Tauri macOS）对侧键根本不派发，导致后退(3)/前进(4)完全无响应。改用任何引擎都会派发的 `mouseup`（`button` 3/4），并只监听其一，避免 Chromium 上 `mouseup`+`auxclick` 双发导致前进两次；`goBack`/`goForward` 逻辑本身正确（作用于活动窗格 history），属纯事件层修复。
- 测试：前端 393 通过（31 文件，较 0.23.0 的 355 新增 38：fuzzy 13 / QuickJump 9 / FileList 集成 16）；e2e 76 通过（新增 QJ1/QJ2：键入开窗→回车定位 / Esc 还原）。版本号 package.json / tauri.conf.json / Cargo.toml(+lock) 同步 0.23.0 → 0.24.0。

## v0.23.0 (2026-10-08)

- **SFTP 递归传输（文件夹拖拽/粘贴上传与下载）**：此前 SFTP 上传/下载是纯单文件实现（`session::upload` 循环读本地文件 / `session::download` 循环写本地文件，`mod` 路由层不判类型），拖拽或粘贴一个文件夹会直接报错（上传「读取本地失败：Is a directory」、下载被服务器拒绝打开目录）。现 `sftp::upload_path` / `sftp::download_to` 自动识别目录：上传远程逐级 mkdir（已存在并入，空目录同样创建）、本地逐级遍历（`metadata` 跟随软链，软链文件按文件传）；下载本地逐级 `create_dir_all`、远程逐级 `list_dir`、**逐段名称 sanitize**（远端名可能含 Windows 保留字符）；顶层同名沿用既有语义——粘贴自动加 " (n)" 后缀、拖拽先经覆盖确认（v0.22.0/v0.22.2 流程不变），目录在覆盖确认后并入已存在目标。前端粘贴/拖拽调用点零改动（后端透明递归）。
  - **两阶段进度**：先遍历统计文件数与总字节（上传为本地快扫 `upload_plan`；下载为远程树遍历 `download_plan`，期间响应取消旗标），再按总文件数上报 `doneFiles/totalFiles` + 当前文件字节进度，状态栏显示「上传中：sub/dir/file.txt 3/17」。
  - **接入传输取消**：SFTP 上传/下载注册 `transfer_cancels`，id 带 `sftp:` 前缀（前端取消路由据此判别——无前缀的 download 仍是 HTTP 断点续传取消，不再误路由）；`session` 层 download/upload 字节回调支持中止（返回 false 即关句柄并删除本地/远端半成品文件）；状态栏「上传」阶段新增停止按钮（compress 无 id 不受影响）。
  - 测试：Rust +3（`upload_plan` 单文件 / 嵌套树含空目录计数 / 缺失路径报错）；e2e R18 拖拽上传既有用例回归通过。
- **修复：右上角 ⋮ 菜单「新建标签页」无效**。Radix `DropdownMenuItem` 的 `onClick` 会把 MouseEvent 作为首参透传，而 AppMenu 对「新建标签页」直传了可选参函数 `onNewTab={newTab}`（`newTab(path?: string)`），事件对象被误当 path → `target.match(VIRTUAL_TAG_RE)` 抛 TypeError → `setTabs` 未执行，表现为菜单正常关闭但什么都没发生。其余菜单项全是零参函数或箭头包装所以无感，快捷键与命令面板走 `() => newTab()` 分发表也正常——只有菜单直传中招。现 `Item` 包装组件统一以零参调用回调（`onClick={() => onClick()}`，与组件契约 `onClick: () => void` 一致，根治所有现在与将来的菜单项参数泄漏），App 调用点同步改 `() => newTab()` 双保险。单测 +3（新建标签页/退出/开关项均断言零参触发）；e2e T2（⋮ → 新建标签页 → 标签数 +1）。
- **修复：退出不再静默，统一弹「保存会话布局？」确认**。此前三条退出路径里只有窗口 X 有确认（v0.3.0 `onCloseRequested`）：⋮ 菜单与命令面板的「退出」直调保存 + `exit(0)` 跳过询问；**macOS ⌘Q / Dock「退出」更完全绕过会话保存**——应用级退出不触发窗口级 `onCloseRequested`，Rust 侧只处理了 `RunEvent::Exit`（停分享），布局变更直接丢失。现全部汇入同一对话框：菜单/面板「退出」改为打开确认对话框（与 X 一致的三选项）；Rust 侧拦截 `RunEvent::ExitRequested`（仍有窗口可承载对话框时 `prevent_exit()` + emit `app-exit-requested`），前端监听后弹同一对话框，确认后经新增 `allow_exit` 命令置位守卫再 `exit(0)` 放行（防止 prevent 与 exit 相互死锁）；最后一扇窗真正关闭（code 无窗口场景）不拦。e2e T3（⋮ → 退出 → 确认框出现 → 取消后应用保持运行）。
- **标签栏右键菜单完善（空白处 + 单标签）**：此前只有单个标签右键菜单（关闭 / 重命名 / 移到最右），标签栏**空白处右键直接弹 WebView 系统菜单**（「重新载入 / 检查元素」）。现空白处右键接管为全局标签菜单——`新建标签页` / `恢复关闭的标签页`（无历史时置灰，`canReopen` 由关闭栈实时判定）/ `全部标签页…`（复用右上角下拉），并 `preventDefault` 屏蔽默认菜单；单个标签菜单补充「关闭其他标签页」「关闭右侧标签页」。空白菜单按光标定位，并以容器 `rect / offsetWidth` 比值把 zoom 后的视觉坐标换算回布局坐标（沿用 `--rdir-zoom` 方案），菜单仍走容器内绝对定位（非 portal）；`closest` 守卫保证只在真正空白处接管，标签/按钮/弹层内右键各自处理。`App` 新增 `closeOtherTabs` / `closeTabsToRight`：批量关闭同样把标签压入「恢复关闭的标签」栈（保留 20 条）并停止由此产生的目录分享，右侧批量关闭时活动标签若落在被关区间回落到源标签；关闭栈副作用改在事件阶段读 `tabsRef` 执行，避免 `StrictMode` 双调用重复入栈。TabBar +9 单测；e2e R20–R22（空白菜单三项与新建生效 / 关闭右侧 / 关闭后从空白菜单恢复）。
- 测试：Rust 107 通过（+3）；前端 355 通过（28 文件，+12：AppMenu 菜单项零参回归 +3、TabBar 标签/空白右键菜单 +9）；e2e 74 通过（新增 T2/T3 + R20–R22：标签栏右键菜单）。版本号 package.json / tauri.conf.json / Cargo.toml(+lock) 同步 0.22.0 → 0.23.0。

## v0.22.0 (2026-10-08)

- **地址栏命令执行（路径优先、命令兜底，既有路径行为零变化）**：路径栏升级为「路径 + 命令」双用途输入框。
  - **PATH 可执行扫描与补全**：后端新增 `cmdrun` 模块——扫描进程 PATH ∪（macOS）`/opt/homebrew/bin`、`/usr/local/bin`、`~/.cargo/bin`、`~/.local/bin`、`~/bin` 兜底目录（Finder/启动台启动的 GUI 应用拿到的 launchd PATH 常缺家酿目录）；unix 校验任一执行位（`fs::metadata` 跟随软链）、Windows 按 PATHEXT 扩展表匹配；同名命令按 PATH 顺序先到先得（与 shell 一致）。扫描结果进程内缓存（PATH 签名变化或 10 分钟 TTL 自动重建），补全大小写不敏感前缀匹配、上限 20 条。
  - **混合下拉**：输入无分隔符的单个裸词（如 `git`）时，目录补全下方追加「命令」分组（终端图标 + 命令名 + 右侧暗色可执行路径，`data-cmd-suggest` / `data-dir-suggest` 可测），键盘 ↑↓ 跨组平铺遍历；`Tab` 补全命令名 + 尾随空格（便于补参数，不执行）；`Enter` / 点击命令项立即执行。多词输入不再弹命令组（参数交给 shell）。
  - **回车解析顺序（路径永远优先，带空格的路径不受影响）**：scheme 前缀走导航 → 整串按路径校验（文件跳父选中 / 目录导航）→ 不是路径且首 token 是裸词时按 PATH 命令兜底：**新开终端窗口、cd 到当前窗格目录、执行整条命令串**（mac 经 AppleScript 在 Terminal 执行——命令串是用户输入给 shell 的原样内容，仅做 AppleScript 字符串层转义，授权失败 -1743 人话化提示复用打开终端的文案；win 走 `powershell -NoExit -Command`，工作目录由 OS 设置零转义）。**执行后 Terminal 前台化**：`do script` 只开窗不激活应用，Terminal 已在程序坞时新窗会藏在当前应用后面需手动点击——脚本末尾追加 `activate` 调到前台（右键终端 zsh/nu 分支同样的隐患一并修复；`open -a` 路径本就激活不受影响）。执行前先在 PATH 校验首 token，未命中不开报错终端就地提示；两者都不是时红字合并为「路径不存在，也不是 PATH 中的命令：xxx」。SFTP / HTTP / 标签窗格不启用命令兜底。
  - **插件开关与细节**：内置插件「地址栏命令」（id `cmdrun`，默认启用，设置 → 插件可停用，停用时补全返回空、执行报错）；输入框内刷新按钮在输入为「含空格裸词命令行」时回落为普通刷新（不再误当路径导航）。前端命令判定收敛在纯函数 `src/lib/cmdline.ts`（scheme / 单裸词 / 首 token 三判定）。
- **修复：macOS 只读卷「移入废纸篓」报错误导**：外置克隆系统盘（APFS 卷组：sealed 系统卷 + 数据卷 firmlink）的系统卷只读挂载、卷上无 `.Trashes`，`trash` crate 在 macOS 经 AppleScript 让访达移动，必报 -5000「没有必要的权限」——该报错不含「拒绝访问 / Permission denied / access」字样，此前落入通用分支原样透传（且既有「权限不足→以管理员身份运行」提示对只读卷无效，管理员也写不进只读卷）。现错误分类抽为 `map_trash_error` 并新增只读卷分支（匹配 osascript 报错尾缀错误码 `-5000`——与系统语言无关——及「没有必要的权限」/ `Read-only`），提示「该磁盘可能为只读……可改用永久删除，或先把文件移到可写磁盘」（永久删除走 unlink 不经访达，firmlink 数据区可正常删除）。
  - 测试：Rust 98 通过（+10：引号 tokenize / PATHEXT 匹配 / 执行位过滤 / 同名先到先得 / 前缀截断 / 未知命令拒绝 / 只读卷 -5000 错误映射（中英文）/ 既有错误分支回归）；前端 343 通过（27 文件，+5）；e2e 新增 R11–R15（命令分组与 Enter 执行记录 input+cwd / Tab 补全与点击执行 / 带参数整串传递 / 合并错误提示 / 带分隔符不弹命令组），全量 65 通过。


- **标签切换性能：零重读目录（方案A）+ 非活动标签 keep-alive（方案B），点击标签不再卡顿**。此前每次点击标签：列目录 effect 因依赖 `activeId` 而重跑——先置 `loading` 渲染一遍、发起一次完全多余的 `list_dir` IPC+磁盘 IO（即使目录刚看过）、返回后换新 `entries` 数组再全量渲染一遍；同时整个 SplitView/虚拟列表/每行右键菜单子树被卸载重建，大目录下点击顿挫明显。
  - **方案A（多余 IO 消除）**：`loadedPaneKeysRef`（`Map<paneId, "path:refreshKey">`）记住每个窗格**当前 entries 属于哪次加载**——标签/分屏间切换回来时 key 未变直接用内存 entries（零 IO、少两轮渲染）；导航离开后 entries 已被替换，回来 key 不匹配正常重读（首版用"曾加载过"的全局 Set 会把「面包屑回上一级」误判为已加载，显示成另一目录的旧列表，e2e R7 抓出后改为按 paneId 记最近一次）；`F5`/同路径回车 bump `refreshKey` 必然重读；加载失败不记录、再次激活自动重试。
  - **方案B（卸载重建消除）**：React 19 `<Activity mode="hidden">` 保留最近 `KEEP_ALIVE_MAX = 8` 个标签的窗格树（LRU，激活置顶、超限淘汰最旧——淘汰后再次激活只付一次挂载成本，仍不重读目录）；隐藏树 effects 自动暂停、滚动/选中/排序等 `useMemo` 与状态全部保留。SplitView 按 tabs.map 渲染、每标签独立 `Activity` 包裹（`canPaste`/`highlight` 改用各标签自身数据）。隐藏标签内存增量约 1–3 MB/个（虚拟滚动行数有界），对照浏览器"后台标签保留文档、跳过绘制"的同款策略。
  - e2e：mock 记录 `list_dir` 调用（`__RDIR_E2E_MOCK__.listDirCalls`），新增 R16（切标签断言调用数不增 + 隐藏树行存在且不可见）/ R17（`F5`/`⌘R` 仍重读）；既有 R7 因 keep-alive 后同名行在两个标签树各一份改为 `:visible` 限定双击目标。全量 69 e2e + 343 前端（27 文件）通过。


- **修复：SFTP 首次创建不再强制设置主密码**。此前首次连接勾选"记住密码"时后端因无 master-key 直接返回 `NEED_MASTER_KEY`，被迫先设置主密码——而此时没有任何已存记录需要解锁，没有意义。现主密码回归本位「只用于解锁既有密文」：未设置主密钥时记住的密码以明文存盘（`seal_auth_secrets` 不再阻断）；首次设置主密钥时把清单中已有明文密码/口令**回填加密**（`encrypt_all_plaintext`，之后的连接需解锁）；主密钥设置入口从"只有强制弹窗"改为 ⋮ 菜单「工具 → SFTP 主密钥…」，主密钥对话框按设置/解锁两种模式更新说明文案。Rust 新增 6 项单测（明文保留 / 加密往返 / 空密码与密文跳过 / 迁移只动明文条目）。
- **修复：本地 → SFTP 拖拽显示 🚫、松手后还要点一下才上传**。根因是行 `draggable=true` 的原生 HTML5 拖拽接管后 `mousemove/mouseup` 停发，自研鼠标拖拽收不到松手事件——拖动全程系统 🚫 光标（DOM 无 drop 处理器）、提示条滞留到松手后才出现、下一次点击的 mouseup 才误触发投放。现拖拽改由原生事件流驱动（`App` 挂 window 级 dragenter/dragover/dragleave/drop/dragend）：dragstart 写入应用内标记 `application/x-rdir-dnd` 并停掉自研拖拽；**dragover 实时驱动提示条 + `preventDefault` 让光标变 copy/move；松手（drop）即上传**；**真机补刀（第二层根因）**：Tauri `dragDropEnabled: true`（默认开启）会在原生层拦截 webview 内全部 DOM 拖拽事件——dragover/drop 根本不进入页面，自研拖拽与 window 事件流全部失效，表现为全程 🚫；e2e 的纯 Chromium 环境无法暴露此类平台行为。现窗口配置关闭 `dragDropEnabled`（应用无任何功能依赖 Tauri 原生拖拽事件，OS 拖出为浏览器源侧行为不受影响），HTML5 拖拽恢复标准行为；dragend + 最近坐标兜底保留作安全网；`dragend` 阶段 dataTransfer 已进保护模式，paths 从源窗格当前选中恢复。**补齐双向覆盖确认**：本地→远程 SFTP 上传（FXF_TRUNC 静默覆盖）与远程→本地下载（`download_to` 新增 `overwrite` 参数，`sftp_download_to` 透传）拖拽前都先列目标目录核对同名条目，存在则弹确认，取消即不传——此前 远程→本地 无提示直接按 " (n)" 序号改名新增，两个方向体验不一致；**粘贴流程的自动改名保持不变**。e2e R18（Playwright dragTo 真实 HTML5 拖拽：松手即上传 + 重复拖拽走确认）；顺带修正 mock 的 `plugin:dialog|message` 返回值——该插件 `confirm()` 复用 message 命令且按返回的按钮名（`'Ok'`）判定，此前恒 null 导致所有确认类对话框在 e2e 里等于"取消"。
- **修复：上传到 SFTP 过程中同步比对面板反复闪「比对中…」**。拖拽/粘贴后的源+目标双窗格刷新此前是两次独立 setTabs，比对管线被取消重启两轮；现新增 `refreshPanes` 批量刷新（一轮更新），并让比对管线在传输（上传/下载/复制/移动/压缩）进行中挂起——`transfer-progress` done 后统一补比对一轮（`syncKick`），传输期间面板保持既有结果不再闪烁。
- **修复：tar/zip 打包使用了绝对路径**。此前 tar/zip/ditto/Compress-Archive 直接以绝对路径为参数，归档内条目带完整层级（解压出 `Users/…/a.txt`）。现压缩命令以目标目录为工作目录、条目转为目录内相对路径（`relativize`），归档内容与 Finder/资源管理器右键压缩一致（`a.txt`、`sub/b.txt`）；不在目标目录内的条目保持原路径。Rust 新增相对化断言与真实 tar 条目校验用例。
- **修复：Windows 小窗口多标签时右上角按钮被挤走**。标签区改为可收缩容器（`min-w-0 overflow-hidden`），空间不足时标题截断为省略号、关闭按钮 `shrink-0` 不再挤压；右上角常驻按钮（设置/主题/⋮/窗口控制）固定可见。新增 **「全部标签」下拉**（Excel 式，☰ 按钮）：列出全部标签（序号 + 活动标记 + 行内 ✕ 关闭），点击切换；标签栏空白处的标题栏拖动区与双击最大化在重构后保留（包装层补 `data-tauri-drag-region` + 双击处理）。e2e R19（下拉列出/切换/关闭）。
- 测试：Rust 102 通过（地址栏命令 +8、主密钥策略 +6）；前端 343 通过（27 文件，cmdline 判定 +5）；e2e 69 通过（新增 R11–R19：地址栏命令 5、零重读/keep-alive 2、拖拽上传/全部标签下拉 2）；`tauri-mock` 补 `sftp_upload` 桩与 `list_dir`/`uploads` 调用记录。

