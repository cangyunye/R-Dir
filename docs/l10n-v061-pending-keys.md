# v0.61 待翻译 keys 清单（L10n 仓库定版批次用）

> **状态**：已完成——随 v0.62 发版补入 6 语言，语言包 tag `v0.6.25`。
>
> **用途**：v0.61 批次新增界面的中文 key 清单，供 R-Dir-L10n 仓库补六语言翻译。
> **约定**：键缺失自动回退中文，不阻塞开发与发版；定版前统一推送 L10n 仓库。

## YAML / TOML 树形预览（StructuredView / JsonTreePanel）

| key | 占位符 | 说明 |
|---|---|---|
| `{format} 预览` | `{format}` | 面板 aria-label（JSON / YAML / TOML） |
| `{format} 结构树` | `{format}` | 树容器 aria-label |
| `{format} 读取失败` | `{format}` | 文件读取失败标题 |
| `{format} 解析失败：{message}{location}` | `{format}`, `{message}`, `{location}` | 顶部错误条；location 为「（第 N 行，第 M 列）」或空 |
| `{format} 解析失败，已切换到原文视图。` | `{format}` | 无树可显示时的空态说明 |
| `{format} 解析失败，无法复制` | `{format}` | YAML / TOML 复制原文失败提示 |
| `复制原文` | — | 工具栏 / 状态栏复制动作（YAML / TOML） |
| `原文已复制` | — | 复制原文成功 toast |
| `复制子树为 JSON` | — | YAML / TOML 右键菜单（子树统一序列化为 JSON） |

## 复用既有 key

搜索框、过滤 / 全树高亮、展开全部 / 折叠全部、路径 / 复制 key / 复制值 / 复制子树、
JSONPath 状态栏、原文截断提示等全部复用 v0.58 已有翻译，无需重复提取。
