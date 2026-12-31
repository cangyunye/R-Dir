# v0.73.1 i18n key 批次

状态：**已补全 / 已提交 / 已打 tag / 主仓已 bump**（`@rdir/l10n` → `v0.6.35`）。

## 新增 key（2 条 × 6 语言：en / zh-Hant / de / ja / pt / es）

| key | 占位符 | 出现位置 |
|---|---|---|
| `← → 切换 · 滚轮翻页 · Ctrl+滚轮缩放 · Home/End 首尾 · G 相册面板 · Enter 外部打开 · Esc 退出（缩略图条滚轮/拖拽横移）` | — | `BrowseMode` 底部操作提示 |
| `Ctrl+滚轮缩放 · 拖拽平移 · 双击适配` | — | `ImageView` 浏览模式（`wheelMode="ctrl-zoom"`）悬停提示 |

## 下线 key（1 条）

| key | 原因 |
|---|---|
| `← → 切换 · Home/End 首尾 · G 相册面板 · Enter 外部打开 · Esc 退出（滚轮/拖拽横移缩略图条）` | 已被上方含「滚轮翻页 · Ctrl+滚轮缩放」的新提示取代 |

## 复用已有 key（未新增）

`滚轮缩放 · 拖拽平移 · 双击适配` 仍用于预览栏/居中大窗默认模式的 `ImageView`。

## 语言包仓库

- `R-Dir-L10n` commit：`feat(packs): +2 strings × 6 语言，清理 1 个下线 key（v0.73.1 浏览模式滚轮翻页）`（`d2ea3f6`）
- tag：`v0.6.35`
- 各包 `meta.version`：en 0.1.53 / zh-Hant 0.1.49 / de·ja·pt·es 0.1.48
- `node scripts/check-coverage.mjs`：六包 strings 1731/1731、errors 39/39 全绿

## 顺序

1. 语言包提交 + tag + push（已完成）
2. 主仓库 `pnpm add github:cangyunye/R-Dir-L10n#v0.6.35`（本批）
3. 补充 `e2e/i18n-en.spec.ts` 浏览模式滚轮翻页英文提示断言
