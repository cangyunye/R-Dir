# 主题包示例

装法：设置 → 外观 → 主题包 → 安装…，选 `.rdtheme.json` 文件。

自己调：设置 → 外观 → 主题包 → 调色盘（或 `mod+alt+p`），以任一已装包或内置浅/深色为起点拖滑杆，
整个界面实时变色；满意后「存为主题包」直接入列，或「导出」成 `.rdtheme.json` 分享。

| 文件 | 名称 | base |
|---|---|---|
| `autumn-gold.rdtheme.json` | 金秋 | light |
| `maple-red.rdtheme.json` | 红枫 | light |
| `peach-blossom.rdtheme.json` | 桃花粉 | light |
| `verdant.rdtheme.json` | 青涩 | light |
| `shallow-sea.rdtheme.json` | 浅海蓝 | light |
| `lavender.rdtheme.json` | 薰衣草 | light |
| `wine-red.rdtheme.json` | 酒红 | dark |
| `blueberry.rdtheme.json` | 蓝莓 | dark |
| `violet.rdtheme.json` | 紫罗兰 | dark |

## 格式

```json
{
  "$schema": "rdir-theme/1",
  "id": "my-theme",
  "name": "我的主题",
  "author": "可选",
  "version": "1.0.0",
  "base": "light",
  "tokens": { "--primary": "oklch(0.55 0.14 68)" }
}
```

- `id`：小写字母/数字/连字符，≤ 64 字符，同时作为磁盘文件名。
- `name`：≤ 40 字。
- `base`：`light` 或 `dark`，决定组件用哪套明暗变体（不是配色模式，配色由 `tokens` 决定）。
- `tokens`：可只写要覆盖的项，缺省回落到 `base` 内置主题；白名单见
  `src/lib/themePacks.ts` 的 `THEME_TOKEN_KEYS`（23 个颜色/阴影 token）。
  值须是浏览器认识的 CSS 颜色（`--shadow` 是 box-shadow），否则该项被跳过。

设置面板皮肤不用单独写：应用会从 `tokens` 自动派生底色、主色渐变与光斑。

表格预览同理（v0.64）：设置 → 外观 →「表格预览配色」选「跟随调色盘」时，表格的强调色、选区与表面
由 `tokens` 派生，同样没有专用 token；浅色底包的强调色会略压深，以保证文字级对比度。
默认的「经典」档用表格自带的固定调色板，不随主题包变化。
