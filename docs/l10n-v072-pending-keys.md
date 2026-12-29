# v0.72 i18n key 批次

状态：**已补全 / 已提交 / 已打 tag / 主仓已 bump**（`@rdir/l10n` → `v0.6.34`）。

## 新增 key（9 条 × 6 语言：en / zh-Hant / de / ja / pt / es）

| key | 占位符 | 出现位置 |
|---|---|---|
| `加载中…` | — | `ChangelogList` 加载更多按钮 loading 文案 |
| `加载更新日志失败：{msg}` | `{msg}` | `ChangelogList` 下载/解析失败行内提示 |
| `发布于 {date}` | `{date}` | `ChangelogList` 版本行日期 |
| `在 GitHub 查看` | — | `ChangelogList` 外链按钮 |
| `已显示全部版本` | — | `ChangelogList` 全部加载完提示 |
| `打开更新日志失败：{msg}` | `{msg}` | `App.openChangelog` 外链打开失败 toast |
| `更新日志` | — | 设置 → 关于 内的更新日志标题 |
| `最近 {n} 个版本已随应用内置，更早版本从 GitHub 加载。` | `{n}` | `ChangelogList` 顶部说明 |
| `此版本仅包含内部改进` | — | 仅含 `### 开发` 项版本的占位说明 |

## 复用已有 key（未新增）

`新增` / `优化` / `修复` / `其他` / `加载更多` / `重试` / `设置` / `关闭` 等已存在于语言包。

## 语言包仓库

- `R-Dir-L10n` commit：`feat(packs): +9 strings × 6 语言（v0.72 设置标签页与更新日志）`
- tag：`v0.6.34`
- 各包 `meta.version`：en 0.1.52 / zh-Hant 0.1.48 / de·ja·pt·es 0.1.47
- `node scripts/check-coverage.mjs`：六包 strings 1730/1730、errors 39/39 全绿

## 顺序

1. 语言包提交 + tag + push（已完成）
2. 主仓库 `pnpm add github:cangyunye/R-Dir-L10n#v0.6.34`（本批）
3. 补充 `e2e/i18n-en.spec.ts` 关于 → 更新日志英文断言
