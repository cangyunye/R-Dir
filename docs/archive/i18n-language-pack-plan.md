# R-Dir 国际化语言包方案（L10n 独立仓库 + 主仓库默认引用）

> 本文档为可独立执行的实施方案。除特别标注外，文件路径均相对主仓库
> `R-dir` 根目录，行号以撰写时 `main` 分支（v0.37.0）为准，
> 执行时请以"搜索关键词"重新定位。跨平台注意：脚本一律用 `.mjs`，
> 命令示例均为 pnpm/node 标准命令，macOS/Windows 通用。

---

## 1. 背景与目标

- 为 R-Dir 新增国际化展示：界面文案支持中/英切换，**设置面板**中切换，即时生效，无需重启。
- 语言包放在**独立仓库**（R-Dir-L10n），主仓库**默认引用**；主仓库代码中不堆放翻译文件。
- 默认语言中文，存量用户与现有测试零感知。

现状量级（已扫描确认）：

| 范围 | 量级 |
|---|---|
| 前端用户可见文案 | 约 700–900 条，分布在 ~42 个文件（最大头 App.tsx ~126 条、SettingsDialog ~110、TextDiffDialog ~65、DiffDialog ~50） |
| 动态模板串 | 150+ 处，如 `` `已删除收藏「${name}」` ``，需改占位符插值 |
| keymap.ts 快捷键 label/group | ~58 条，被 AppMenu / CommandPalette / SettingsDialog 三处消费 |
| Rust 错误消息 | ~270 处 `Err(String)` 中文构造点，经 invoke 直达前端展示 |
| 中文字符串契约 | 前后端共 5 处按中文匹配做逻辑分支（见 §5.3），必须先码化 |
| 测试依赖 | e2e 233 行 locator 中 199 行含中文；50 个组件单测全部按中文 query |
| 无需处理 | 全部中文注释、index.css、"微软雅黑"字体名、原生菜单/托盘（Rust 侧为零） |

## 2. 架构决策（已确认采用）

1. **接入方式：构建期依赖**。L10n 仓库作为 pnpm 依赖（git 依赖锁 tag）引入主仓库，字典随应用打包。
   - 包格式为**纯 JSON + meta 清单**，与未来"运行时从 GitHub 下载语言包"兼容（WebView 无法动态 import 下载的 JS，运行时方案天然只能 JSON，两种方式共用同一包格式，后续只加下载/存储 command 面）。
   - 代价：新增/更新语言需重新发版——与现有节奏（图标等资源随版本入库）一致。
2. **Key 方案：中文原文作 key**。`t("删除")`、`t("共 {n} 项")`。
   - "默认中文"由主仓库内置兜底实现：查不到翻译时返回 key 本身（即中文原文），主仓库**无需 zh 翻译文件**。
   - 与"主仓库默认引用中文插件"的对应：中文不单独成包；主仓库默认引用整个 L10n 仓库（内含 en 及后续语言包）。
   - 核心收益：日常新增文案**不被 L10n 仓库阻塞**（先写中文即可用，英文滞后补，运行时自动回退中文）；现有全部中文测试零改动（默认语言下 `t()` 返回 key 原文）。
   - 中文措辞变更导致 en 失配的风险：由 L10n 仓库的覆盖校验脚本兜底（§3）。

## 3. 新仓库 R-Dir-L10n

对齐现有 R-Dir-Docs 独立仓库先例，GitHub 建在 `cangyunye/` 下。

```
R-Dir-L10n/
├── packs/
│   └── en.json              # 英文包（首个）
├── schema/
│   └── pack.schema.json     # JSON Schema，校验包结构
├── scripts/
│   ├── extract-keys.mjs     # 扫主仓库 t("...")/terr("...") 调用 → keys.txt
│   └── check-coverage.mjs   # keys.txt 对比各包覆盖率，缺失/疑似失配 → 非零退出
├── package.json
└── README.md
```

en.json 格式（meta 清单为将来运行时下载预留）：

```json
{
  "meta": { "id": "en", "name": "English", "version": "0.1.0", "minAppVersion": "0.38.0" },
  "strings": { "删除": "Delete", "共 {n} 项": "{n} items" },
  "errors":  { "CANCELLED": "Cancelled", "NEED_PASSWORD": "Password required",
               "WRONG_PASSWORD": "Incorrect password", "CMD_NOT_FOUND": "Command not found" }
}
```

package.json 要点：`"name": "@rdir/l10n"`（主仓库按此名 import）；不设 exports 限制，允许子路径
`@rdir/l10n/packs/en.json`。主仓库 tsconfig 已开 `resolveJsonModule`，Vite 对 node_modules 内
JSON 打包零障碍（vite.config.ts 无 externals）。

**版本策略**：单人维护，直接提交 `main`，每批次完成后打 tag（v0.1.0 起，递增 patch/minor）；
主仓库 `package.json` 依赖锁对应 tag。主仓库发版前若 key 有增删，先在 L10n 提交翻译并打新 tag。

## 4. 主仓库改动总览

### 4.1 i18n 核心（新增 `src/lib/i18n.ts` + `src/lib/LanguageProvider.tsx`）

- `t(key, params?)`：查当前包 `strings` → 缺失回退 key 原文 → `{name}` 占位符替换。
- `terr(msg, params?)`：识别 `CODE|详情` 格式的错误串，码查 `errors` 表，详情原样保留；无码原样返回（过渡期兼容未码化的中文错误）。
- 语言状态：localStorage 键 `rfm.language`（`"zh"` 默认 / `"en"`），React Context 分发，切换语言 = 换 Context，全树重渲染。
- 包加载：`zh` 不加载任何包；`en` 构建期 `import en from "@rdir/l10n/packs/en.json"`。预留异步 `loadPack()` 接口（未来读运行时下载的包）。
- 依赖引入：
  - 本地开发期（L10n 未推 GitHub 前）：`pnpm add file:../R-Dir-L10n`（克隆为主仓库**兄弟目录**）。
  - 推送 GitHub 后：切 `pnpm add github:cangyunye/R-Dir-L10n#v0.1.0`。**file: 依赖不能进 CI，合并回 main 前必须已切换**。

实现草图（最终以实际代码为准）：

```ts
// src/lib/i18n.ts
export type Pack = { meta: { id: string }; strings: Record<string, string>; errors: Record<string, string> };
let current: Pack | null = null; // null = 中文（key 即原文）
export function setPack(p: Pack | null) { current = p; }
export function t(key: string, params?: Record<string, string | number>): string {
  let s = current?.strings[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
const CODE_RE = /^[A-Z][A-Z0-9_]*(\||$)/;
export function terr(msg: string): string {
  if (!CODE_RE.test(msg)) return msg;
  const [code, ...rest] = msg.split("|");
  return current?.errors[code] ? [current.errors[code], ...rest].join("：") : msg;
}
```

React 侧用 Context 包 language + pack，`useT()` 返回绑定的 `t`；组件层从 `App.tsx` 逐层替换为 `useT()`。

### 4.2 设置面板

- `SettingsDialog.tsx:56-68` 的 `SECTIONS`/外观分区新增"界面语言 / Language"下拉（中文 / English），onChange 即写 `rfm.language`，复用现有"即改即存"模式（SettingsDialog 无保存按钮）。
- SettingsDialog 新增 `language` / `onLanguageChange` props，App.tsx 持有状态并接入 LanguageProvider。

### 4.3 错误码化（必须先于文案迁移，否则切英文坏功能）

格式约定：`CODE` 或 `CODE|中文详情`（沿用 `NEED_MASTER_KEY` 已验证的稳定前缀模式）。

Rust 侧（本期 4 个码）：

| 现状 | 位置 | 改为 |
|---|---|---|
| `"需要密码"` / `"密码错误"` 常量 | `src-tauri/src/extract.rs:31-32` | `NEED_PASSWORD` / `WRONG_PASSWORD` |
| `"已取消"` | `src-tauri/src/extract.rs:189` | `CANCELLED` |
| `"传输已取消"` | `src-tauri/src/ops.rs:22` | `CANCELLED` |
| `"未找到命令"` 相关串 | cmdrun/命令执行路径（搜 `未找到命令`） | `CMD_NOT_FOUND\|...` |
| Rust 内部 `e.contains("取消")` 中文匹配 | `src-tauri/src/extract.rs:741` | 改按码匹配 |

前端匹配点改按码：

| 现状 | 位置 |
|---|---|
| `msg.includes("取消")` | `src/App.tsx:729`、`App.tsx:5098` |
| `msg === "需要密码" \|\| msg === "密码错误"`（及 `"密码错误"` 判定） | `src/App.tsx:4130-4137`、`App.tsx:5094` |
| `msg.includes("未找到命令")` | `src/components/Toolbar.tsx:250` |
| `msg.includes("NEED_MASTER_KEY")` | `App.tsx:1355` 等 —— 已是码，**不动** |

错误展示统一走 `terr()`：`showError`（`App.tsx:704` 附近）与 `showTransferError`（`App.tsx:712` 附近）入口处包一层。

### 4.4 文案迁移（机械大头，分四批）

- 模板串改占位符：`` `操作失败：${e}` `` → `t("操作失败：{msg}", { msg: e })`（App.tsx 60+ 处）。
- `src/lib/keymap.ts:22` 起的 ~58 条 `label`/`group`：改为展示时过 `t()`（三个消费端 AppMenu / CommandPalette / SettingsDialog 联动，keymap 数据结构不动，label 存中文原文即可）。
- 默认值/数据分离：`src/lib/persist.ts:97-103` Finder 预设标签名（"红色"…"灰色"）、`src/components/Sidebar.tsx:66-72` 内置快捷访问名（"主目录"…"影片"）——预设名展示走 `t()`，用户自定义名是数据不动。
- 四批划分：
  1. keymap + 菜单类（AppMenu、EntryContextMenu、PaneListMenu、CommandPalette）
  2. 对话框类（SettingsDialog、TextDiffDialog、DiffDialog、ConnectDialog、PropertiesDialog、ConflictDialog、DeleteConfirmDialog、ShareDialog/SharePanel、MasterKeyDialog、PasswordDialog、ComparePickDialog、GitDiffDialog）
  3. 面板类（SearchPanel、Sidebar、SyncDiffPanel、StatusBar、Toolbar、TabBar、TagView、PreviewDrawer、PropertiesBar、FavoritesPalette、BrowseMode）
  4. App.tsx（通知/确认框/错误模板串）+ FileList 列头 + 收尾
- 每批同步在 L10n 仓库补 en 翻译并跑覆盖校验。

### 4.5 测试

- 现有 50 个组件单测 + 12 个 e2e（中文 query）**零改动**（默认语言 `t()` 返回 key 原文）。
- 新增 i18n 单测：占位符替换、包缺失回退、`terr` 码解析。
- 新增 1 个英文冒烟 e2e：加载 en 包，断言设置面板等关键界面为英文。

## 5. 分支实现（重点）

主仓库默认分支 `main`，现有特性分支惯例 `feat/vX.Y-slug`。下文以目标版本 **v0.38** 为例，实际以开始执行时的下一个版本号为准。

### 5.1 分支结构

```
main ────────────────────────────────────────────────► (tag v0.38.0, 发版)
  └─ feat/v0.38-i18n                ← 集成长期分支，贯穿全程
       ├─ feat/v0.38-i18n-core          (阶段 1，合回集成分支)
       ├─ feat/v0.38-i18n-error-codes   (阶段 2，合回)
       ├─ feat/v0.38-i18n-m1-menus      (阶段 3 批 1，合回)
       ├─ feat/v0.38-i18n-m2-dialogs    (阶段 3 批 2，合回)
       ├─ feat/v0.38-i18n-m3-panels     (阶段 3 批 3，合回)
       └─ feat/v0.38-i18n-m4-app        (阶段 3 批 4，合回)
```

- 各阶段分支**一律从集成分支最新点切出**（非相互堆叠），完成后合回集成分支——避免长冲突链，每阶段可独立中断/回退。
- 集成分支每合入一个分支跑全量 `pnpm test` + `pnpm test:e2e`。
- 全部合入后：集成分支 → `main` 单次 merge，补 `CHANGELOG.md` 条目（格式 `## v0.38.0 (YYYY-MM-DD)`，release.yml 会把该段写入 Release notes），打 tag 发版。

### 5.2 L10n 仓库分支

- 直接提交 `main`（纯数据仓库，单人维护）；每批次翻译完成即打 tag。
- 主仓库对应阶段分支内 bump 依赖 tag：阶段 1 → `#v0.1.0`（此时只有 errors 表 4 个码 + 骨架），阶段 3 各批 → `v0.1.x` 递增。
- L10n 首次推 GitHub 的时点：**阶段 1 结束前**（主仓库要切 git 依赖进 CI）。

### 5.3 各阶段分支的 DoD（验收标准）

| 分支 | 范围 | DoD |
|---|---|---|
| `i18n-core` | i18n.ts/LanguageProvider + 设置面板语言项 + en 包接入 + i18n 单测 | 切英文后：设置面板自身语言项翻译生效；其余界面仍中文（未迁移）；`pnpm test` 通过 |
| `i18n-error-codes` | §4.3 全部 Rust + 前端匹配点 | 解压密码弹窗、取消判定、命令提示在中文界面行为不变（回归 e2e）；新增码单测 |
| `i18n-m1-menus` | keymap + 菜单类 | 菜单/右键/命令面板切英文生效；对应组件单测在默认语言下仍全绿 |
| `i18n-m2-dialogs` | 对话框类 12 个 | 同上 |
| `i18n-m3-panels` | 面板类 11 个 | 同上 |
| `i18n-m4-app` | App.tsx + FileList + 收尾 | 全 UI 切英文无裸 key；英文冒烟 e2e 通过；`pnpm build`（tsc）通过 |

## 6. 实施顺序

1. **建 L10n 仓库**：骨架 + en.json（含 errors 4 码）+ schema + extract/check 脚本可运行。
2. **主仓库 `i18n-core`**：i18n 核心 + 设置项 + 依赖接入（先 `file:`，L10n 推 GitHub 后切 tag）。
3. **主仓库 `i18n-error-codes`**。
4. **主仓库 m1→m4**：四批文案迁移，每批同步 L10n 翻译 + tag + bump。
5. 集成分支 → main，CHANGELOG，发版。
6. **第二期（另立任务，不阻塞本期）**：Rust 错误串全面码化（~270 处）、`share/http.rs` 分享页面按 Accept-Language 本地化、运行时下载语言包的 command 面。

## 7. 风险与注意点

- **file: 依赖不能进 CI**：release.yml 用 `pnpm install --frozen-lockfile`，合并回 main 前必须完成 git 依赖切换；切换后 lockfile 变更要一并提交。
- **errors 表 4 个码必须首批就位**于 en 包（功能正确性），其余 strings 翻译可滞后（回退中文）。
- 每次主仓库发版若 key 有增删：先 L10n 提交 + 打 tag → 主仓库 bump 依赖，顺序不能反。
- 迁移时**只动字符串字面量与 JSX 文本**，注释、`font-family`、"微软雅黑"不碰。
- 疑似契约串迁移前先全局搜一遍确认无遗漏：`rg -n 'includes\("取消"\)|=== "需要密码"|密码错误|未找到命令|contains\("取消"\)' src src-tauri`。
- Node/pnpm 版本与主仓库现状一致（pnpm 12.4.2，CI 同版本锁定）。

## 8. 附：关键代码锚点速查

| 内容 | 位置 |
|---|---|
| 设置分区定义 | `src/components/SettingsDialog.tsx:56-68` |
| 通知 toast | `src/App.tsx:704`（showError）、`App.tsx:712`（showTransferError，中央红条） |
| keymap label/group | `src/lib/keymap.ts:22` 起 |
| 预设标签名 | `src/lib/persist.ts:97-103` |
| 内置快捷访问名 | `src/components/Sidebar.tsx:66-72` |
| 列表列头 | `src/components/FileList.tsx:51-55` |
| Rust 密码常量 | `src-tauri/src/extract.rs:31-32` |
| Rust 取消错误 | `src-tauri/src/extract.rs:189`、`ops.rs:22`、`extract.rs:741`（中文匹配） |
| 前端中文契约匹配 | `src/App.tsx:729,4130-4137,5094,5098`、`src/components/Toolbar.tsx:250` |
| 主密钥稳定前缀（不动） | `src/App.tsx:1355` |
