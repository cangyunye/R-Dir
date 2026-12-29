# 左侧标签拖拽添加 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在独立 git worktree 中实现「用鼠标左键把文件/文件夹拖到左侧彩色标签上松手，直接追加该标签」；不复制、不移动、不删除任何文件。

**Architecture:** 新增纯函数模块 `src/lib/tag-drop.ts` 负责路径合并与标签落点命中；`Sidebar` 只负责渲染标签投放标记与高亮。所有拖拽链路在 `App` 的全局落点解析中优先命中左侧标签：HTML5（macOS/浏览器/e2e）、Windows 原生 Tauri 拖放（应用内本地文件 + 资源管理器拖入）、以及 Windows 虚拟路径的指针拖拽链路（`useDragRubberBand` / `SearchPanel`）。命中标签时走 `assignTagPaths` 只追加 `fileTags`，不进入文件复制/移动逻辑；重复投放幂等。

**Tech Stack:** React 19、TypeScript 6、Vitest + Testing Library、Playwright e2e、Tauri 2 前端拖放事件；无 Rust/后端改动。

## Scope

- **支持来源**：详情列表 `FileList`、大图标 `IconGrid`、树列表 `FileTreeList`、搜索结果 `SearchPanel`（本地与 SFTP/NFS/HTTP 虚拟路径）、Windows 资源管理器原生拖入。
- **支持目标**：左侧栏展开态标签行、收起态彩色标签圆点（同一套 `data-tag-drop-id` 命中）。
- **不支持（明确排除）**：浏览器/Web 模式、macOS WKWebView 下的系统外部文件拖入标签（浏览器拿不到真实本地路径，不能建立正确的 `fileTags` 路径键）；标签自身拖出、标签排序、拖拽自动滚动侧栏、拖到标签即移除标签。
- **文件夹语义**：拖入文件夹只给该文件夹路径本身打标签，不递归展开子项，沿用现有标签模型。
- **外部拖入且命中标签**：Windows 资源管理器拖入标签只插入标签记录，不复制文件到当前窗格；未命中标签时保持现有拖入复制/上传行为。

## Global Constraints

- 在独立 worktree `F:\pantheon\Project\R-Dir-tag-drop`、分支 `feat/tag-drag-drop` 开发；不直接改 `F:\pantheon\Project\R-Dir` 的 `main` 工作区。
- 保留现有标签行为：点击打开标签视图、中键新标签页打开、右键重命名/在新标签页打开、当前标签高亮。
- 拖到标签是**追加**语义：保留目标路径已有其它标签；已含目标标签时只提示不重复写入；不得改变磁盘文件、剪贴板、选区、当前目录。
- 所有新增用户可见文案必须写成 `t("中文原文")` 字面量，并同步 `R-Dir-L10n` 六语言包（key = 中文原文，不改 key）。
- 不改 Rust 后端、不改持久化格式（`fileTags: Record<string, string[]>` 保持不变）。
- 每个 Task 结束前运行该 Task 指定的测试/类型检查并提交；提交信息使用 conventional commit。

---

### Task 0: 建立 worktree 与基线

**Files:** 无（只创建工作树）。

- [ ] **Step 1: 创建独立 worktree**

在 PowerShell 执行：

```powershell
cd F:\pantheon\Project\R-Dir
git fetch origin
git worktree add ..\R-Dir-tag-drop -b feat/tag-drag-drop origin/main
cd ..\R-Dir-tag-drop
pnpm install --frozen-lockfile
```

预期：新目录 `F:\pantheon\Project\R-Dir-tag-drop` 位于 `feat/tag-drag-drop`，`git status` 干净。

- [ ] **Step 2: 运行基线检查**

```powershell
pnpm exec vitest run src/components/Sidebar.test.tsx src/lib/search-drag.test.ts
pnpm exec tsc --noEmit
```

预期：全部通过。此后所有代码修改都在 `F:\pantheon\Project\R-Dir-tag-drop` 内进行。

- [ ] **Step 3: 把本计划带入 worktree 并提交**

```powershell
Copy-Item F:\pantheon\Project\R-Dir\docs\superpowers\plans\2026-12-29-tag-drag-drop.md F:\pantheon\Project\R-Dir-tag-drop\docs\superpowers\plans\
cd F:\pantheon\Project\R-Dir-tag-drop
git add docs/superpowers/plans/2026-12-29-tag-drag-drop.md
git commit -m "docs(plan): add sidebar tag drag-drop implementation plan"
git status --short
```

预期：提交成功、工作区干净。

> 说明：语言包仓库 `R-Dir-L10n` 是主仓库内的 gitignore 嵌套仓库，worktree 中不会出现；Task 6 仍在 `F:\pantheon\Project\R-Dir\R-Dir-L10n` 操作，但提取 key 时显式传入 worktree 路径。

---

### Task 1: 标签投放纯函数与落点命中

**Files:**
- Create: `src/lib/tag-drop.ts`
- Create: `src/lib/tag-drop.test.ts`

**Interfaces:**
- Produces:
  - `addPathsToTag(fileTags: FileTags, tagId: string, paths: readonly string[]): { next: FileTags; added: string[]; already: string[] }`
  - `resolveTagDropTarget(el: Element | null): string | null`
  - `tagDropAt(x: number, y: number): string | null`

- [ ] **Step 1: 写失败测试**

创建 `src/lib/tag-drop.test.ts`：

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { addPathsToTag, resolveTagDropTarget, tagDropAt } from "./tag-drop";

describe("addPathsToTag", () => {
  it("新增标签且保留原标签/其它路径，不修改入参", () => {
    const prev = { "/a": ["red"], "/b": ["blue"] };
    const r = addPathsToTag(prev, "blue", ["/a", "/c"]);
    expect(r.added).toEqual(["/a", "/c"]);
    expect(r.already).toEqual([]);
    expect(r.next).toEqual({
      "/a": ["red", "blue"],
      "/b": ["blue"],
      "/c": ["blue"],
    });
    expect(prev).toEqual({ "/a": ["red"], "/b": ["blue"] });
  });

  it("重复路径去重，已带标签记入 already 且不重复", () => {
    const prev = { "/a": ["red"] };
    const r = addPathsToTag(prev, "red", ["/a", "/a", "/b", "/b", ""]);
    expect(r.added).toEqual(["/b"]);
    expect(r.already).toEqual(["/a"]);
    expect(r.next).toEqual({ "/a": ["red"], "/b": ["red"] });
  });

  it("全部已存在时返回原对象引用，便于跳过写盘", () => {
    const prev = { "/a": ["red"] };
    const r = addPathsToTag(prev, "red", ["/a"]);
    expect(r.next).toBe(prev);
    expect(r.added).toEqual([]);
    expect(r.already).toEqual(["/a"]);
  });

  it("文件夹路径按单个路径处理，不展开子项", () => {
    const r = addPathsToTag({}, "red", ["/docs"]);
    expect(r.next).toEqual({ "/docs": ["red"] });
    expect(r.added).toEqual(["/docs"]);
  });
});

describe("resolveTagDropTarget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("命中标签行内部元素并返回 tagId；普通窗格/空节点返回 null", () => {
    document.body.innerHTML = `
      <button data-tag-drop-id="blue"><span>蓝色</span></button>
      <div data-pane-id="1"></div>
    `;
    expect(resolveTagDropTarget(document.querySelector("span"))).toBe("blue");
    expect(resolveTagDropTarget(document.querySelector("[data-pane-id]"))).toBeNull();
    expect(resolveTagDropTarget(null)).toBeNull();
  });

  it("tagDropAt 通过 elementFromPoint 做坐标命中", () => {
    document.body.innerHTML = `<button data-tag-drop-id="red"><span>红色</span></button>`;
    const inner = document.querySelector("span")!;
    Object.defineProperty(document, "elementFromPoint", {
      value: () => inner,
      configurable: true,
      writable: true,
    });
    expect(tagDropAt(10, 20)).toBe("red");
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

```powershell
pnpm exec vitest run src/lib/tag-drop.test.ts
```

预期：FAIL，报找不到 `./tag-drop`。

- [ ] **Step 3: 写最小实现**

创建 `src/lib/tag-drop.ts`：

```ts
import type { FileTags } from "./persist";

export interface AddPathsToTagResult {
  next: FileTags;
  added: string[];
  already: string[];
}

/**
 * 纯函数：把 paths 追加进 tagId 标签。
 * - 不修改入参、不写持久化；空路径忽略，重复路径只处理一次；
 * - 已有该标签的路径记入 already，不重复追加；保留其它标签；
 * - 没有新增时 next === fileTags，调用方可跳过写盘。
 */
export function addPathsToTag(
  fileTags: FileTags,
  tagId: string,
  paths: readonly string[],
): AddPathsToTagResult {
  const unique = [...new Set(paths.filter((p) => p.length > 0))];
  const added: string[] = [];
  const already: string[] = [];
  const next: FileTags = { ...fileTags };
  for (const path of unique) {
    const cur = next[path] ?? [];
    if (cur.includes(tagId)) {
      already.push(path);
      continue;
    }
    next[path] = [...cur, tagId];
    added.push(path);
  }
  return added.length > 0 ? { next, added, already } : { next: fileTags, added, already };
}

/** 左侧标签投放命中：标签行带 data-tag-drop-id（展开态与收起态同款）。 */
export function resolveTagDropTarget(el: Element | null): string | null {
  const tagEl = el?.closest("[data-tag-drop-id]") as HTMLElement | null;
  return tagEl?.dataset.tagDropId || null;
}

/** 以视口坐标命中当前指针下的标签。 */
export function tagDropAt(x: number, y: number): string | null {
  return resolveTagDropTarget(document.elementFromPoint(x, y));
}
```

- [ ] **Step 4: 运行测试确认通过**

```powershell
pnpm exec vitest run src/lib/tag-drop.test.ts
pnpm exec tsc --noEmit
```

预期：PASS，无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/lib/tag-drop.ts src/lib/tag-drop.test.ts
git commit -m "feat(tags): add tag drop path merge and hit-test helpers"
```

---

### Task 2: Sidebar 标签行成为可视投放目标

**Files:**
- Modify: `src/components/Sidebar.tsx`（props 约 180-243 行；标签渲染约 911-959 行）
- Test: `src/components/Sidebar.test.tsx`

**Interfaces:**
- Produces: `Sidebar` 新增可选 prop `tagDropTargetId?: string | null`；每个标签按钮携带 `data-tag-drop-id={tag.id}`，当前投放目标携带 `data-tag-drop-active=""`。
- Consumes: 无（不依赖 App，先可在测试里单独验证）。

- [ ] **Step 1: 写失败测试**

在 `src/components/Sidebar.test.tsx` 末尾追加（放在最后一个 `describe` 之后）：

```tsx
describe("标签拖拽投放目标（data-tag-drop-id）", () => {
  it("每个标签行都带投放 id；高亮只落在目标标签（展开态）", () => {
    const { container } = render(<Sidebar {...base} tagDropTargetId="red" />);
    const rows = container.querySelectorAll("[data-tag-drop-id]");
    expect(rows).toHaveLength(TAG_DEFS.length);
    const red = container.querySelector('[data-tag-drop-id="red"]') as HTMLElement;
    const blue = container.querySelector('[data-tag-drop-id="blue"]') as HTMLElement;
    expect(red).toBeTruthy();
    expect(red.hasAttribute("data-tag-drop-active")).toBe(true);
    expect(blue.hasAttribute("data-tag-drop-active")).toBe(false);
    expect(red.className).toContain("ring-2");
  });

  it("收起为图标栏时彩色标签圆点仍是投放目标并显示高亮", () => {
    const { container, rerender } = render(
      <Sidebar {...base} collapsed tagDropTargetId={null} />,
    );
    const red = container.querySelector('[data-tag-drop-id="red"]') as HTMLElement;
    expect(red).toBeTruthy();
    expect(red.hasAttribute("data-tag-drop-active")).toBe(false);

    rerender(<Sidebar {...base} collapsed tagDropTargetId="red" />);
    const highlighted = container.querySelector('[data-tag-drop-id="red"]') as HTMLElement;
    expect(highlighted.hasAttribute("data-tag-drop-active")).toBe(true);
    expect(highlighted.className).toContain("ring-2");
    expect(container.querySelector('[data-tag-drop-id="blue"]')?.hasAttribute("data-tag-drop-active")).toBe(false);
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

```powershell
pnpm exec vitest run src/components/Sidebar.test.tsx
```

预期：FAIL，`tagDropTargetId` 无效 / 找不到 `data-tag-drop-id`。

- [ ] **Step 3: 实现 Sidebar 标记与高亮**

在 `Sidebar.tsx` 的 props 解构中（`onSelectTag` 后）加：

```ts
  /** 当前拖拽悬停的标签 id（App 全局拖拽落点状态驱动） */
  tagDropTargetId,
```

在类型声明中加：

```ts
  /** 拖拽悬停中的标签 id；null/undefined = 没有悬停标签 */
  tagDropTargetId?: string | null;
```

在标签按钮（`<button onClick={() => onSelectTag(tag.id)} ...>`）上加入：

```tsx
                    data-tag-drop-id={tag.id}
                    data-tag-drop-active={tagDropTargetId === tag.id ? "" : undefined}
                    style={{ "--tag-drop-color": tag.color } as React.CSSProperties}
```

并把 `className` 的 `cn(...)` 末尾追加：

```tsx
                      tagDropTargetId === tag.id &&
                        "bg-[color-mix(in_srgb,var(--tag-drop-color)_16%,transparent)] ring-2 ring-inset ring-[var(--tag-drop-color)]",
```

说明：高亮 class 追加在 `active`/`count` 之后，`cn` 会处理背景冲突；`ring-inset` 在收起态圆点上同样可见。

- [ ] **Step 4: 运行测试确认通过**

```powershell
pnpm exec vitest run src/components/Sidebar.test.tsx
pnpm exec tsc --noEmit
```

预期：PASS，无类型错误。

- [ ] **Step 5: 提交**

```powershell
git add src/components/Sidebar.tsx src/components/Sidebar.test.tsx
git commit -m "feat(sidebar): mark tag rows as drag-drop targets"
```

---

### Task 3: App 标签写入与 HTML5 全局投放链路

**Files:**
- Modify: `src/App.tsx`
  - imports（约 217-225 行）
  - 状态 `tagDropTarget`（约 700-705 行）
  - `tags` 声明之后、`toggleTag` 之前新增 `fileTagsRef` / `assignTagPaths`（约 4662-4819 行之间）
  - `tagActionsRef`（`assignTagPaths` 定义之后、原生拖拽 effect 之前）
  - HTML5 拖拽 effect（约 5794-6076 行：`lastTagId`、`highlight`、`finishDrag`、`onDragOver`、`onDrop`、`onDragEnd`）
  - `handlers` 对象（约 7231 行附近）与依赖数组（约 7370 行附近）
  - `<Sidebar ... />`（约 7657 行）
- Modify: `src/components/SplitView.tsx`（`PaneHandlers` 接口约 55-120 行，先声明 `onDropTag` / `onTagHover`，供 `handlers` 类型检查通过；组件透传在 Task 5）
- Modify: `src/lib/search-drag.ts`（`SearchDragResult` 增加 `"tagged"`）
- Create: `e2e/tag-drag-drop.spec.ts`

**Interfaces:**
- Consumes: Task 1 `addPathsToTag` / `tagDropAt`；Task 2 `tagDropTargetId`。
- Produces:
  - `assignTagPaths(tagId: string, paths: readonly string[]): void`（App 内回调）
  - `SearchDragResult` 新增 `"tagged"`；搜索拖拽命中标签时收尾结果用 `"tagged"`，保留搜索结果行。
  - `handlers.onDropTag` / `handlers.onTagHover`（供 Task 5 指针链路使用）。

- [ ] **Step 1: 写失败 e2e 测试**

创建 `e2e/tag-drag-drop.spec.ts`：

```ts
import { test, expect, type Page } from "@playwright/test";
import { disablePreview, installTauriMock } from "./tauri-mock";

const HOME = "/mock/home";
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const tagRow = (page: Page, id: string) => page.locator(`[data-tag-drop-id="${id}"]`);
const readTags = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("rfm.tags") ?? "{}") as Record<string, string[]>);

/** 合成 HTML5 dragstart → window dragover → window drop → dragend（同 smoke 的拖放用例链路） */
async function dragToTag(page: Page, srcSelector: string, tagId: string): Promise<boolean> {
  return page.evaluate(
    ({ srcSelector, tagId }) => {
      const src = document.querySelector(srcSelector);
      const dst = document.querySelector(`[data-tag-drop-id="${tagId}"]`);
      if (!src || !dst) throw new Error(`drag source/target missing: ${srcSelector} -> ${tagId}`);
      const dt = new DataTransfer();
      src.dispatchEvent(
        new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }),
      );
      const r = dst.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      };
      window.dispatchEvent(new DragEvent("dragover", init));
      const highlighted = dst.hasAttribute("data-tag-drop-active");
      window.dispatchEvent(new DragEvent("drop", init));
      src.dispatchEvent(new DragEvent("dragend", init));
      return highlighted;
    },
    { srcSelector, tagId },
  );
}

test.beforeEach(async ({ page }) => {
  await disablePreview(page);
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();
  // 启动闪屏 fixed inset-0，存在时会挡住 document.elementFromPoint 命中标签
  await expect(page.locator('[class*="z-[9999]"]')).toHaveCount(0);
});

test.describe("左侧标签拖拽添加", () => {
  test("文件拖到标签：悬停高亮、计数/提示/持久化/标签视图更新，源文件仍在", async ({ page }) => {
    const highlighted = await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "red");
    expect(highlighted).toBe(true);

    await expect(tagRow(page, "red")).toContainText("1");
    await expect(tagRow(page, "red")).toHaveAttribute("title", /（1 项）/);
    await expect(page.locator("[data-toast]")).toContainText("已添加 1 项到「红色」");
    expect(await readTags(page)).toEqual({ [`${HOME}/Notes.txt`]: ["red"] });
    await expect(page.locator(`[data-path="${HOME}/Notes.txt"]`)).toBeVisible();

    await tagRow(page, "red").click();
    await expect(page.locator(`[data-tag-path="${HOME}/Notes.txt"]`)).toBeVisible();
  });

  test("多选文件夹+文件拖到标签；重复投放幂等", async ({ page }) => {
    await page.locator(`[data-path="${HOME}/Documents"]`).click();
    await page.locator(`[data-path="${HOME}/Notes.txt"]`).click({ modifiers: [MOD] });
    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "orange");

    const expected = {
      [`${HOME}/Documents`]: ["orange"],
      [`${HOME}/Notes.txt`]: ["orange"],
    };
    expect(await readTags(page)).toEqual(expected);
    await expect(tagRow(page, "orange")).toContainText("2");

    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "orange");
    expect(await readTags(page)).toEqual(expected);
    await expect(tagRow(page, "orange")).toContainText("2");
    await expect(page.locator("[data-toast]")).toContainText("所选项目已在「橙色」中");
  });

  test("收起侧栏为图标栏后圆点仍可投放，并保留已有标签", async ({ page }) => {
    await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "red");
    await page.getByTestId("sidebar-collapse-toggle").click();
    const highlighted = await dragToTag(page, `[data-path="${HOME}/Notes.txt"]`, "blue");
    expect(highlighted).toBe(true);
    expect(await readTags(page)).toEqual({ [`${HOME}/Notes.txt`]: ["red", "blue"] });
    await expect(page.locator("[data-toast]")).toContainText("已添加 1 项到「蓝色」");
  });
});
```

- [ ] **Step 2: 运行 e2e 确认失败**

先确认 1420 端口没有旧 dev server，再运行：

```powershell
pnpm exec playwright test e2e/tag-drag-drop.spec.ts
```

预期：FAIL，`highlighted` 为 `false`（还没有 `tagDropTarget` 状态）。

- [ ] **Step 3: 增加 `assignTagPaths`、状态与基础接线**

在 `src/App.tsx` 顶部添加 import：

```ts
import { addPathsToTag, tagDropAt } from "@/lib/tag-drop";
```

在 `dragDir` state 后添加：

```ts
  /** 拖拽悬停中的左侧标签 id（Sidebar 高亮用；落点命中由 tagDropAt 统一解析） */
  const [tagDropTarget, setTagDropTarget] = useState<string | null>(null);
```

在 `const tags = useMemo(() => allTags(customTags), [customTags]);` 之后、`toggleTag` 之前添加 ref 同步与标签写入回调（必须位于 `tags` 声明之后，避免 TDZ）：

```ts
  /** 拖放回调常驻 window/Tauri 监听，需要同步可读的最新标签表 */
  const fileTagsRef = useRef(fileTags);
  useEffect(() => {
    fileTagsRef.current = fileTags;
  }, [fileTags]);

  /** 标签投放：只追加，不移动/复制文件；重复项幂等。 */
  const assignTagPaths = useCallback(
    (tagId: string, paths: readonly string[]) => {
      const def = tags.find((t) => t.id === tagId);
      if (!def) return;
      const res = addPathsToTag(fileTagsRef.current, tagId, paths);
      if (res.added.length === 0 && res.already.length === 0) return;
      if (res.added.length > 0) {
        fileTagsRef.current = res.next;
        saveFileTags(res.next);
        setFileTags(res.next);
        showInfo(
          t("已添加 {n} 项到「{name}」", {
            n: res.added.length,
            name: tagLabel(def, tagNames),
          }),
        );
      } else {
        showInfo(t("所选项目已在「{name}」中", { name: tagLabel(def, tagNames) }));
      }
    },
    [tags, tagNames, showInfo, t],
  );
```

在 `assignTagPaths` 之后（原生拖拽 effect 之前）添加：

```ts
  /** 常驻拖放监听持有旧闭包：经 ref 读取最新的标签落盘与高亮函数 */
  const tagActionsRef = useRef({ assignTagPaths, setTagDropTarget });
  tagActionsRef.current = { assignTagPaths, setTagDropTarget };
```

在 `src/lib/search-drag.ts` 把结果类型改为：

```ts
export type SearchDragResult = "deleted" | "cancelled" | "copied" | "tagged";
```

在 JSX 的 `<Sidebar` 上添加：

```tsx
          tagDropTargetId={tagDropTarget}
```

在 `src/components/SplitView.tsx` 的 `PaneHandlers` 接口中（`onDropPaths` / `onDragOverChange` 附近）先声明：

```ts
  /** 拖到左侧标签：只追加标签，不复制/移动文件 */
  onDropTag: (tagId: string, paths: string[]) => void;
  /** 拖拽悬停左侧标签高亮（null = 清除） */
  onTagHover: (tagId: string | null) => void;
```

在 `handlers` useMemo 对象里（`onDropPaths` / `onDragOverChange` 附近）添加：

```ts
    onDropTag: assignTagPaths,
    onTagHover: setTagDropTarget,
```

并把 `assignTagPaths` 加入该 `useMemo` 的依赖数组（`doDropPaths` 附近）。

- [ ] **Step 4: 接入 HTML5 全局拖拽 effect**

在现有 HTML5 effect（`const droppedAtRef = useRef(0); useEffect(() => { ... }, [doDropPaths, doDropIntoDir, swapPanePositions]);`）中做以下改动：

1）本地变量增加 `lastTagId`：

```ts
    let lastTagId: string | null = null;
```

2）`highlight` 开头（`lastKey` 判断前或后均可，放在 key 判断前更直观）清除标签高亮：

```ts
      setTagDropTarget(null);
```

3）`finishDrag` 增加：

```ts
      setTagDropTarget(null);
      lastTagId = null;
```

4）`onDragOver` 在 `isPaneSwap` 分支之后、现有 `const native = getNativeDragOut();` 之前插入：

```ts
      const dragNative = getNativeDragOut();
      const tagId =
        dragNative || isInternal(e) ? tagDropAt(e.clientX, e.clientY) : null;
      if (tagId) {
        e.preventDefault();
        if (isInternal(e)) seenInternal = true;
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        lastPos = { x: e.clientX, y: e.clientY };
        lastTagId = tagId;
        lastKey = "";
        setTagDropTarget(tagId);
        setDragOver(null);
        setDragDir(null);
        updateDropBadge(null);
        emitSearchDragHover(null);
        const html5 = getHtml5Drag();
        const entries =
          dragNative?.search || html5?.search
            ? (getSearchDrag()?.entries ?? dragNative?.entries)
            : undefined;
        showNativeGhost(
          dragNative?.sourcePaneId ?? html5?.sourcePaneId ?? null,
          dragNative?.paths ?? html5?.paths ?? [],
          "copy",
          e.clientX,
          e.clientY,
          null,
          entries,
        );
        return;
      }
      lastTagId = null;
```

5）`onDrop` 在 `isPaneSwap` 分支之后、现有 `const native = getNativeDragOut();` 之前插入：

```ts
      const dragNative = getNativeDragOut();
      const tagId =
        dragNative || isInternal(e) ? tagDropAt(e.clientX, e.clientY) : null;
      if (tagId) {
        e.preventDefault();
        droppedAtRef.current = Date.now();
        const html5 = getHtml5Drag();
        const search = dragNative?.search || html5?.search ? getSearchDrag() : null;
        const paths =
          dragNative?.paths ??
          html5?.paths ??
          (e.dataTransfer?.getData("text/plain") ?? "").split(/\r?\n/).filter(Boolean);
        finishDrag();
        setHtml5Drag(null);
        setNativeDragOut(null);
        if (search) finishSearchDrag("tagged");
        tagActionsRef.current.assignTagPaths(tagId, paths);
        return;
      }
```

6）把 `onDragEnd` 整体替换为下面版本（保留原有窗格兜底投放逻辑）：

```ts
    const onDragEnd = (e: DragEvent) => {
      finishSwap();
      const html5Session = getHtml5Drag();
      const searchSession = getSearchDrag();
      const fallbackTagId = lastTagId;
      setHtml5Drag(null);
      if (!seenInternal) {
        if (searchSession) finishSearchDrag("cancelled");
        finishDrag();
        return;
      }
      seenInternal = false;
      if (Date.now() - droppedAtRef.current < 300 || leftWindow) {
        if (searchSession) finishSearchDrag("cancelled");
        finishDrag();
        return;
      }
      if (fallbackTagId) {
        const fallbackPaths = html5Session?.paths ?? searchSession?.paths ?? [];
        finishDrag();
        if (searchSession) finishSearchDrag("tagged");
        if (fallbackPaths.length > 0) {
          tagActionsRef.current.assignTagPaths(fallbackTagId, fallbackPaths);
        }
        return;
      }
      if (searchSession) finishSearchDrag("cancelled");
      const row = (e.target as HTMLElement | null)?.closest?.("[data-pane-id]") as HTMLElement | null;
      const source = row ? Number(row.dataset.paneId) : null;
      finishDrag();
      if (source === null || Number.isNaN(source)) return;
      const pane = tabsRef.current.flatMap((t) => Object.values(t.panes)).find((p) => p.id === source);
      const rowPath =
        (e.target as HTMLElement | null)?.closest?.("[data-path]")?.getAttribute("data-path") ?? null;
      const paths =
        pane && rowPath && pane.selection.includes(rowPath) ? pane.selection : rowPath ? [rowPath] : [];
      fileDrop(source, paths, lastOp, lastPos.x, lastPos.y);
    };
```

- [ ] **Step 5: 运行测试与类型检查**

```powershell
pnpm exec vitest run src/lib/tag-drop.test.ts src/components/Sidebar.test.tsx src/lib/search-drag.test.ts
pnpm exec tsc --noEmit
pnpm exec playwright test e2e/tag-drag-drop.spec.ts
```

预期：全部 PASS。

- [ ] **Step 6: 提交**

```powershell
git add src/App.tsx src/lib/search-drag.ts e2e/tag-drag-drop.spec.ts
git commit -m "feat(tags): assign dragged paths to sidebar tags via HTML5 drag"
```

---

### Task 4: Windows 原生拖放链路与资源管理器拖入

**Files:**
- Modify: `src/App.tsx`（原生拖放 effect，约 5593-5772 行）

**Interfaces:**
- Consumes: Task 1 `tagDropAt`，Task 3 `assignTagPaths` / `tagActionsRef` / `finishSearchDrag("tagged")`。
- Produces: Tauri `onDragDropEvent` 的 `over/drop` 在命中标签时优先走标签，不进入 `dropTargetAt` 的窗格/目录投放。

> 为什么需要：`tauri.windows.conf.json` 的 `dragDropEnabled: true` 让 Windows 上 wry 接管拖放，HTML5 `dragover/drop` 不进入页面；应用内原生拖出（CF_HDROP）与资源管理器拖入都只走 `onDragDropEvent`。只在 HTML5 effect 里写标签逻辑会在真实 Windows 应用静默失效。

- [ ] **Step 1: 在原生 effect 的 `clear()` 中清除标签高亮**

找到原生 effect 内：

```ts
      const clear = () => {
        setDragOver(null);
        setDragDir(null);
        updateDropBadge(null);
        hideNativeGhost();
        emitSearchDragHover(null);
        lastKey = "";
      };
```

改为：

```ts
      const clear = () => {
        tagActionsRef.current.setTagDropTarget(null);
        setDragOver(null);
        setDragDir(null);
        updateDropBadge(null);
        hideNativeGhost();
        emitSearchDragHover(null);
        lastKey = "";
      };
```

- [ ] **Step 2: `highlight` 中清除标签高亮**

在原生 effect 内的 `highlight` 函数开头加入：

```ts
      tagActionsRef.current.setTagDropTarget(null);
```

- [ ] **Step 3: 回调中优先解析标签（over 与 drop）**

在 `onDragDropEvent` 回调内、`const c = toClient(p.position);` 与 `const native = getNativeDragOut();` 之后插入：

```ts
          const tagId = tagDropAt(c.x, c.y);
          if (p.type === "drop") {
            if (tagId) {
              const paths = native ? native.paths : p.paths;
              if (native?.search) finishSearchDrag("tagged");
              tagActionsRef.current.assignTagPaths(tagId, paths);
              clear();
              setNativeDragOut(null);
              return;
            }
          } else if (tagId) {
            tagActionsRef.current.setTagDropTarget(tagId);
            setDragOver(null);
            setDragDir(null);
            updateDropBadge(null);
            emitSearchDragHover(null);
            lastKey = "";
            if (native) {
              const searchEntries = native.search
                ? (getSearchDrag()?.entries ?? native.entries)
                : undefined;
              showNativeGhost(
                native.sourcePaneId,
                native.paths,
                "copy",
                c.x,
                c.y,
                null,
                searchEntries,
              );
            }
            return;
          }
```

说明：
- `p.type === "leave"` 已在此前 `clear()` 返回，不会走到这里。
- 应用内原生拖拽（`native`）使用 `native.paths`；资源管理器拖入（`native` 为空）使用 `p.paths`（真实本地路径）。
- `p.type === "drop"` 命中标签时不调用 `queryModifiers()`（标签语义与 Alt 无关），也不进入后面的搜索专属区/窗格 `drop()`。
- `p.type` 为 `over`/`enter` 且命中标签时，设置 Sidebar 高亮、清掉窗格/目录/search zone 高亮，并保留应用内拖影（外部拖入只显示标签高亮）。
- 未命中标签时 `tagId` 为空，继续执行现有 `drop(...)` / `highlight(...)` / `showNativeGhost(...)` / `queryModifiers()` 逻辑；原有 `highlight` 的清除保证从标签移回窗格时标签高亮消失。

- [ ] **Step 4: 运行前端检查**

```powershell
pnpm exec tsc --noEmit
pnpm exec vitest run src/lib/tag-drop.test.ts src/components/Sidebar.test.tsx
```

预期：PASS（原生 OLE 事件无法由浏览器 e2e 驱动，下面用真实 Windows 壳手测）。

- [ ] **Step 5: Windows 真机手动验收（必须执行并记录结果）**

在 worktree 启动真实应用（需要已安装 Rust 工具链与 Tauri 依赖）：

```powershell
pnpm tauri dev
```

逐项确认：

1. 从当前目录拖一个本地文件到左侧「红色」标签：拖动中标签行高亮；松手后红色标签计数 +1、出现 toast、文件仍在原目录（无移动/复制提示、无新文件）。
2. 从当前目录拖一个本地文件夹到标签：只给文件夹本身加标签；标签视图出现该文件夹条目。
3. 多选两个条目后从其中一个拖动到标签：两个路径都加上该标签。
4. 重复投放到同一标签：计数不变，toast 提示已在标签中。
5. 从资源管理器拖一个真实文件到左侧标签：只添加标签记录，不复制到当前窗格、不切换当前目录、不改动资源管理器源文件。
6. 从资源管理器拖文件到文件列表空白区（不命中标签）：仍按现有行为复制到当前窗格。
7. 拖到窗格/目录时：窗格/目录高亮与复制/移动逻辑保持原样，标签高亮在离开后清除。
8. 在侧栏标签视图打开的状态下，把文件拖到当前标签：标签视图立即出现新条目。

预期：8 项全部通过。失败则修复后重跑 `pnpm exec tsc --noEmit` 与上述手测。

- [ ] **Step 6: 提交**

```powershell
git add src/App.tsx
git commit -m "feat(tags): support native Windows drag-drop onto sidebar tags"
```

---

### Task 5: 虚拟路径指针拖拽链路（文件视图 + 搜索结果）

**Files:**
- Modify: `src/hooks/useDragRubberBand.ts`
- Create: `src/hooks/useDragRubberBand.test.tsx`
- Modify: `src/components/FileList.tsx`（props 解构/类型，约 276、370、551 行）
- Modify: `src/components/IconGrid.tsx`（props 解构/类型，约 146、244、589 行）
- Modify: `src/components/FileTreeList.tsx`（props 解构/类型，约 76、170、548 行）
- Modify: `src/components/SplitView.tsx`（`PaneHandlers` 约 55-120 行；三个视图传参约 664、758、839 行）
- Modify: `src/components/SearchPanel.tsx`（imports、props/类型约 945-988 行；`beginPointerDrag` 约 1135-1256 行）
- Modify: `src/App.tsx`（`handlers` 已含 `onDropTag/onTagHover`；`<SearchPanel>` 约 7730 行传参）
- Modify: `e2e/search-drag.spec.ts`

**Interfaces:**
- Consumes: Task 1 `tagDropAt`；Task 2 `data-tag-drop-id`；Task 3 `SearchDragResult` 的 `"tagged"`、`handlers` 字段。
- Produces:
  - `DragRubberBandOptions.onDropTag?: (tagId: string, paths: string[]) => void`
  - `DragRubberBandOptions.onTagHover?: (tagId: string | null) => void`
  - `SearchPanel` 可选 props `onDropTag`、`onTagHover`。

> 为什么需要：Windows 上 SFTP/NFS/HTTP 等虚拟路径不能走 CF_HDROP 原生拖出，改为 `useDragRubberBand` 的窗口鼠标链；e2e 的 `force-search-pointer-drag` 也走 SearchPanel 指针链。不补这条链路，虚拟路径与搜索结果的标签投放会静默无效。

- [ ] **Step 1: 写 hook 失败测试**

创建 `src/hooks/useDragRubberBand.test.tsx`：

```tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { useDragRubberBand } from "./useDragRubberBand";

function Harness({
  onDropTag,
  onTagHover,
}: {
  onDropTag: (tagId: string, paths: string[]) => void;
  onTagHover: (tagId: string | null) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { beginDragCandidate, armDragListeners, cleanupDrag, ghostRef } = useDragRubberBand({
    rectRef: rootRef,
    hitRootRef: rootRef,
    hitSelector: "[data-path]",
    paneId: 1,
    selection: [],
    resolveTarget: () => ({ paneId: null, dirPath: null }),
    onSelectRange: () => {},
    onClearSelection: () => {},
    onDropPaths: () => {},
    onDragOverChange: () => {},
    onDropTag,
    onTagHover,
  });

  return (
    <div ref={rootRef}>
      <div
        data-testid="src"
        data-path="/a.txt"
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          beginDragCandidate(e.clientX, e.clientY, ["/a.txt"]);
          armDragListeners();
        }}
      />
      <button data-tag-drop-id="red">
        <span>red</span>
      </button>
      <div ref={ghostRef} />
      <button onClick={cleanupDrag}>cleanup</button>
    </div>
  );
}

function probe(el: Element | null) {
  Object.defineProperty(document, "elementFromPoint", {
    value: () => el,
    configurable: true,
    writable: true,
  });
}

function startDrag() {
  fireEvent.mouseDown(screen.getByTestId("src"), { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(window, { clientX: 40, clientY: 40 });
}

describe("useDragRubberBand 标签投放", () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
  });

  it("拖到标签：悬停回调、松手投放 tag 并清除悬停", () => {
    const onDropTag = vi.fn();
    const onTagHover = vi.fn();
    render(<Harness onDropTag={onDropTag} onTagHover={onTagHover} />);
    probe(screen.getByText("red"));

    startDrag();
    expect(onTagHover).toHaveBeenLastCalledWith("red");

    fireEvent.mouseUp(window, { button: 0, clientX: 40, clientY: 40 });
    expect(onDropTag).toHaveBeenCalledWith("red", ["/a.txt"]);
    expect(onTagHover).toHaveBeenLastCalledWith(null);
  });

  it("拖到标签后移开再松手：清除悬停、不投放", () => {
    const onDropTag = vi.fn();
    const onTagHover = vi.fn();
    render(<Harness onDropTag={onDropTag} onTagHover={onTagHover} />);
    probe(screen.getByText("red"));

    startDrag();
    expect(onTagHover).toHaveBeenLastCalledWith("red");

    probe(null);
    fireEvent.mouseMove(window, { clientX: 80, clientY: 80 });
    expect(onTagHover).toHaveBeenLastCalledWith(null);

    fireEvent.mouseUp(window, { button: 0, clientX: 80, clientY: 80 });
    expect(onDropTag).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: 运行 hook 测试确认失败**

```powershell
pnpm exec vitest run src/hooks/useDragRubberBand.test.tsx
```

预期：FAIL，标签悬停/投放回调未触发。

- [ ] **Step 3: 实现 hook 的标签落点**

在 `src/hooks/useDragRubberBand.ts` 顶部添加：

```ts
import { tagDropAt } from "@/lib/tag-drop";
```

在 `DragRubberBandOptions` 末尾添加：

```ts
  /** 拖拽悬停左侧标签（null = 离开标签）；仅指针链，原生/HTML5 链路由 App 处理 */
  onTagHover?: (tagId: string | null) => void;
  /** 松手落在标签上：调用方只追加标签，不移动/复制文件 */
  onDropTag?: (tagId: string, paths: string[]) => void;
```

在 `useDragRubberBand` 内部、`cleanupDrag` 定义前添加：

```ts
  const lastTagRef = useRef<string | null>(null);
  const reportTagHover = (tagId: string | null) => {
    if (lastTagRef.current === tagId) return;
    lastTagRef.current = tagId;
    optsRef.current.onTagHover?.(tagId);
  };
```

在 `cleanupDrag` 末尾（`optsRef.current.onDragOverChange(null);` 附近）加入：

```ts
    reportTagHover(null);
```

在 `onWinMouseMove` 的 drag candidate 分支中，把目标检测部分替换为：

```ts
        const tagId = tagDropAt(e.clientX, e.clientY);
        reportTagHover(tagId);
        if (tagId) {
          if (lastTargetRef.current !== null) {
            lastTargetRef.current = null;
            opts.onDragOverChange(null);
          }
          if (hoverRef.current !== null) {
            hoverRef.current = null;
            opts.onHoverChange?.(null);
          }
        } else {
          const hit = opts.resolveTarget(e.clientX, e.clientY, cand.paths);
          const folder = hit.dirPath;
          if (folder !== hoverRef.current) {
            hoverRef.current = folder;
            opts.onHoverChange?.(folder);
          }
          if (hit.paneId !== lastTargetRef.current || op !== lastOpRef.current) {
            lastTargetRef.current = hit.paneId;
            lastOpRef.current = op;
            opts.onDragOverChange(
              hit.paneId !== null ? { targetPaneId: hit.paneId, op } : null,
            );
          }
        }
```

在 `onWinMouseUp` 的 drag candidate 分支中，改为：

```ts
      if (dragActiveRef.current) {
        const tagId = tagDropAt(e.clientX, e.clientY);
        const hit = tagId ? { paneId: null, dirPath: null } : opts.resolveTarget(e.clientX, e.clientY, cand.paths);
        const op = lastOpRef.current;
        const folder = hoverRef.current;
        cleanupDrag();
        if (tagId) {
          if (cand.paths.length > 0) opts.onDropTag?.(tagId, cand.paths);
        } else if (hit.dirPath !== null) {
          opts.onDropIntoDir?.(cand.paths, op, hit.dirPath);
        } else if (
          hit.paneId !== null &&
          hit.paneId !== opts.paneId &&
          cand.paths.length > 0
        ) {
          opts.onDropPaths(opts.paneId, cand.paths, op, hit.paneId);
        } else if (opts.onSlotDrop && folder === null) {
          opts.onSlotDrop(cand.paths, e.clientX, e.clientY);
        }
      } else {
        cleanupDrag();
      }
      return;
```

- [ ] **Step 4: 运行 hook 测试确认通过**

```powershell
pnpm exec vitest run src/hooks/useDragRubberBand.test.tsx
pnpm exec tsc --noEmit
```

- [ ] **Step 5: 把回调从 App 穿透到三个文件视图**

`src/components/FileList.tsx`：
- props 解构（`onDropPaths, onDragOverChange,` 附近）加 `onDropTag, onTagHover,`
- props 类型（`onDropPaths`/`onDragOverChange` 附近）加：

```ts
  onDropTag?: (tagId: string, paths: string[]) => void;
  onTagHover?: (tagId: string | null) => void;
```

- `useDragRubberBand({ ... })` 参数（`onDropPaths,` 后）加：

```ts
    onDropTag,
    onTagHover,
```

`src/components/IconGrid.tsx`：与 FileList 完全同名的三处改动（解构/类型/hook 参数）。

`src/components/FileTreeList.tsx`：与 FileList 完全同名的三处改动（解构/类型/hook 参数）。

`src/components/SplitView.tsx`：
- `PaneHandlers` 的 `onDropTag` / `onTagHover` 已在 Task 3 声明，确认仍在即可。
- 三个子视图（`<FileList`、`<FileTreeList`、`<IconGrid`）的 `onDragOverChange={h.onDragOverChange}` 后都加：

```tsx
        onDropTag={h.onDropTag}
        onTagHover={h.onTagHover}
```

注意 `IconGrid` 该处缩进更深，保持现有文件格式即可。

- `App.tsx` 的 `handlers` useMemo 已加 `onDropTag` / `onTagHover`（Task 3），`PaneHandlers` 已有对应字段；本步完成后运行 `pnpm exec tsc --noEmit` 验证类型。

- [ ] **Step 6: SearchPanel 指针链支持标签**

在 `src/components/SearchPanel.tsx` 顶部加：

```ts
import { tagDropAt } from "@/lib/tag-drop";
```

在 `SearchPanel` 解构与类型中加入可选 props：

```ts
  onDropTag,
  onTagHover,
```

```ts
  /** 搜索拖拽指针链落到标签：只追加标签，不改搜索结果/FS */
  onDropTag?: (tagId: string, paths: string[]) => void;
  /** 搜索拖拽指针链悬停标签高亮 */
  onTagHover?: (tagId: string | null) => void;
```

在 `beginPointerDrag` 中：
- `stop` 内在清拖影前加 `onTagHover?.(null);`
- `finishWith` 改为接收 `(at, tagId)`，开头先 `stop()`，再：

```ts
        if (tagId) {
          finishSearchDrag("tagged");
          onDropTag?.(tagId, paths);
        } else if (at.kind === "trash") {
```

保留其余 `trash/cancel/target/else` 分支。
- `move` 内目标解析改为：

```ts
        const tagId = tagDropAt(e.clientX, e.clientY);
        onTagHover?.(tagId);
        const at = resolveSearchDropAt(e.clientX, e.clientY, paths);
        emitSearchDragHover(tagId ? null : at.kind);
```

- `up` 改为：

```ts
        if (e.button !== 0) return;
        finishWith(resolveSearchDropAt(e.clientX, e.clientY, paths), tagDropAt(e.clientX, e.clientY));
```

- `useCallback` 依赖数组加入 `onDropTag, onTagHover`。

在 `App.tsx` 的 `<SearchPanel`（约 7730 行）props 中加入：

```tsx
            onDropTag={assignTagPaths}
            onTagHover={setTagDropTarget}
```

- [ ] **Step 7: 增加搜索结果指针链 e2e 测试**

在 `e2e/search-drag.spec.ts` 的 `test.describe("搜索结果拖拽（feat/search-drag）", ...)` 内追加：

```ts
  test("搜索结果拖到左侧标签：添加标签、面板恢复、结果行保留、源文件仍在", async ({ page }) => {
    await openSearch(page, "Notes");
    const src = row(page, `${HOME}/Notes.txt`);
    await expect(src).toBeVisible();
    const tag = page.locator('[data-tag-drop-id="red"]');
    const sb = (await src.boundingBox())!;
    const tb = (await tag.boundingBox())!;

    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.mouse.down();
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 8 });
    await expect(tag).toHaveAttribute("data-tag-drop-active", "");
    await page.mouse.up();

    await expect(page.getByPlaceholder("搜索当前层文件名…")).toBeVisible();
    await expect(row(page, `${HOME}/Notes.txt`)).toBeVisible();
    await expect(tag).toContainText("1");
    await expect
      .poll(() =>
        page.evaluate(() => JSON.parse(localStorage.getItem("rfm.tags") ?? "{}") as Record<string, string[]>),
      )
      .toEqual({ [`${HOME}/Notes.txt`]: ["red"] });
    expect(((await mockFs(page))[HOME] ?? []).some((f) => f.name === "Notes.txt")).toBe(true);
  });
```

- [ ] **Step 8: 运行相关测试与 e2e**

```powershell
pnpm exec vitest run src/hooks/useDragRubberBand.test.tsx src/components/FileList.test.tsx src/components/IconGrid.test.tsx
pnpm exec tsc --noEmit
pnpm exec playwright test e2e/tag-drag-drop.spec.ts e2e/search-drag.spec.ts
```

预期：全部 PASS。

- [ ] **Step 9: 提交**

```powershell
git add src/hooks/useDragRubberBand.ts src/hooks/useDragRubberBand.test.tsx src/components/FileList.tsx src/components/IconGrid.tsx src/components/FileTreeList.tsx src/components/SplitView.tsx src/components/SearchPanel.tsx src/App.tsx e2e/search-drag.spec.ts
git commit -m "feat(tags): support pointer drag fallback and search result tagging"
```

---

### Task 6: 六语言包与 i18n 回归

**Files:**
- Modify: `src/App.tsx` 新增的两条 `t(...)` key（Task 3 已写入）
- Modify: `F:\pantheon\Project\R-Dir\R-Dir-L10n\packs\{en,zh-Hant,de,ja,pt,es}.json`
- Generate: `F:\pantheon\Project\R-Dir\R-Dir-L10n\keys.txt`
- Modify worktree: `package.json`、`pnpm-lock.yaml`（`@rdir/l10n` bump）
- Test: `e2e/i18n-en.spec.ts`

**新增 key（中文原文为 key）：**
1. `已添加 {n} 项到「{name}」`（占位符 `{n}`、`{name}`）
2. `所选项目已在「{name}」中`（占位符 `{name}`）

**Interfaces:**
- Consumes: Task 3 的标签拖放 toast 文案。
- Produces: 六语言包与主仓库依赖 `@rdir/l10n#v0.6.31`。

- [ ] **Step 1: 先加英文 e2e 断言**

在 `e2e/i18n-en.spec.ts` 的 `test.describe` 内追加（用真实 HTML5 合成拖拽触发标签投放 toast）：

```ts
  test("标签拖拽反馈：为英文（标签投放新文案）", async ({ page }) => {
    // 等启动闪屏卸载，避免 elementFromPoint 被全屏遮罩吃掉
    await expect(page.locator('[class*="z-[9999]"]')).toHaveCount(0);
    await page.evaluate(() => {
      const src = document.querySelector('[data-path="/mock/home/Notes.txt"]')!;
      const dst = document.querySelector('[data-tag-drop-id="red"]')!;
      const dt = new DataTransfer();
      src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
      const r = dst.getBoundingClientRect();
      const init = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      };
      window.dispatchEvent(new DragEvent("dragover", init));
      window.dispatchEvent(new DragEvent("drop", init));
      src.dispatchEvent(new DragEvent("dragend", init));
    });
    await expect(page.locator("[data-toast]")).toContainText("Added 1 item(s) to “Red”");
  });
```

运行确认失败（当前语言包缺 key，界面回落中文）：

```powershell
pnpm exec playwright test e2e/i18n-en.spec.ts -g "标签拖拽反馈"
```

预期：FAIL（toast 仍为中文或找不到英文文案）。

- [ ] **Step 2: 跑 key 提取并确认新 key**

```powershell
cd F:\pantheon\Project\R-Dir\R-Dir-L10n
node scripts/extract-keys.mjs F:\pantheon\Project\R-Dir-tag-drop
node scripts/check-coverage.mjs
```

预期：提取后 `check-coverage` 报这两个 key 缺失。确认 `keys.txt` 已包含两条新 key。

- [ ] **Step 3: 六语言包补齐翻译并递增版本**

在六个 `packs/*.json` 的 `strings` 中各加入（保持 JSON 合法，建议按文件现有顺序插入；同时把每个包 `meta.version` 的 patch +1）：

| 语言 | `已添加 {n} 项到「{name}」` | `所选项目已在「{name}」中` |
| --- | --- | --- |
| en | `Added {n} item(s) to “{name}”` | `Selected items are already in “{name}”` |
| zh-Hant | `已新增 {n} 項到「{name}」` | `所選項目已在「{name}」中` |
| de | `{n} Element(e) zu „{name}“ hinzugefügt` | `Ausgewählte Elemente sind bereits in „{name}“` |
| ja | `{n} 件を「{name}」に追加しました` | `選択した項目はすでに「{name}」にあります` |
| pt | `{n} item(ns) adicionado(s) a “{name}”` | `Os itens selecionados já estão em “{name}”` |
| es | `Se añadieron {n} elemento(s) a «{name}»` | `Los elementos seleccionados ya están en «{name}»` |

检查六个 `meta.version` 均已递增（例如 en 从 `0.1.48` → `0.1.49`，其它包各自当前 patch +1），不改 `meta.minAppVersion`。

- [ ] **Step 4: 校验六语言覆盖并提交、打 tag、推送**

```powershell
node scripts/check-coverage.mjs
git status --short
git add packs/*.json keys.txt
git commit -m "feat(packs): +2 strings × 6 languages (tag drag-drop feedback)"
git tag -a v0.6.31 -m "v0.6.31"
git push origin main
git push origin v0.6.31
```

预期：`check-coverage` 六个包 strings/errors 全绿；`git push` 成功。若 `v0.6.31` 已存在，按 `git tag --sort=-v:refname | Select-Object -First 1` 的下一个 patch 递增并同步替换本节命令与下一步 tag。

- [ ] **Step 5: 主仓库 worktree bump 依赖并跑 i18n 测试**

```powershell
cd F:\pantheon\Project\R-Dir-tag-drop
pnpm add "github:cangyunye/R-Dir-L10n#v0.6.31"
pnpm exec playwright test e2e/i18n-en.spec.ts -g "标签拖拽反馈"
```

预期：PASS。

- [ ] **Step 6: 提交依赖 bump**

```powershell
git add package.json pnpm-lock.yaml
git commit -m "chore(l10n): bump @rdir/l10n to v0.6.31"
```

---

### Task 7: 文档与全量验证

**Files:**
- Modify: `docs/user-guide.md`（彩色标签与快速访问段落，约 180 行）
- Test: 全量前端验证 + 收尾检查

- [ ] **Step 1: 更新用户指南**

在 `docs/user-guide.md` 的「Finder 风格彩色标签」条目后补充一条：

```md
- **拖拽打标签**：把文件/文件夹条目（支持多选、搜索结果；Windows 可直接从资源管理器拖入）拖到左侧任意标签行松手即可追加该标签。拖动中悬停标签会高亮；只追加标签，不复制或移动文件；重复投放不会重复添加；侧栏收起为图标栏时，彩色标签圆点同样可投放。文件夹只标记文件夹本身，不递归子项。macOS/Web 下从系统外部拖入文件到标签不支持（无法取得真实本地路径）。
```

- [ ] **Step 2: 全量验证**

```powershell
cd F:\pantheon\Project\R-Dir-tag-drop
pnpm test
pnpm exec tsc --noEmit
pnpm test:e2e
```

预期：Vitest 全绿、TypeScript 无错误、Playwright e2e 全绿（注意先关闭占用 1420 的旧 dev server）。

- [ ] **Step 3: 检查未提交内容与关键约束**

```powershell
git status --short
git diff --stat origin/main...HEAD
```

确认：
- 不包含 `src-tauri/` 改动；
- 新文案均为 `t("...")` 且 Task 6 已提交语言包 bump；
- 没有调试日志、临时文件或无关格式化。

- [ ] **Step 4: 提交文档**

```powershell
git add docs/user-guide.md
git commit -m "docs(tags): document dragging files onto sidebar tags"
```

- [ ] **Step 5: 交付前人工验收汇总（Windows 真机 + macOS）**

Windows 真机（`pnpm tauri dev`）：
- 本地文件/文件夹拖入标签；多选拖入；重复投放；资源管理器拖入标签；拖到窗格仍复制/移动；侧栏收起圆点投放。

macOS（`pnpm tauri dev`）：
- 从列表/图标/树拖本地或 SFTP 文件到标签；从搜索结果拖到标签；点击标签与拖到窗格行为不回归。
- 从 Finder 拖外部文件到标签无高亮、不产生标签记录（已知限制）。

预期：以上全部通过；最终分支 `feat/tag-drag-drop` 干净可合并。合并后再按需执行：

```powershell
cd F:\pantheon\Project\R-Dir
git worktree remove ..\R-Dir-tag-drop
```
