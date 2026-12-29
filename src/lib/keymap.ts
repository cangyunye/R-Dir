/**
 * 快捷键注册表（P1 重构版）
 *
 * - 动作以 actionId 唯一标识，键位只是默认绑定（M5 配置化时按 id 覆盖）
 * - 统一逻辑键 `mod` = macOS ⌘ / Windows Ctrl；`alt` 两平台一致
 * - 例外：macOS 标签切换保留 `ctrl+tab`（系统已占用 ⌘+Tab）
 * - 输入框聚焦时整体放行（由 App 统一判断 typing 后直接 return）
 */

export interface KeyAction {
  id: string;
  label: string;
  group: string;
  win: string;
  mac: string;
}

const A = (a: Omit<KeyAction, "win" | "mac"> & { win: string; mac: string }): KeyAction => a;

export const ACTIONS: KeyAction[] = [
  // 导航
  A({ id: "goUp", label: "上一级目录", group: "导航", win: "alt+up / backspace", mac: "mod+up / backspace" }),
  A({ id: "goBack", label: "后退", group: "导航", win: "alt+left", mac: "mod+[" }),
  A({ id: "goForward", label: "前进", group: "导航", win: "alt+right", mac: "mod+]" }),
  A({ id: "refresh", label: "刷新", group: "导航", win: "f5", mac: "mod+r" }),
  A({ id: "focusAddress", label: "聚焦地址栏", group: "导航", win: "mod+l", mac: "mod+l" }),
  A({ id: "goHome", label: "前往主目录", group: "导航", win: "mod+shift+h", mac: "mod+shift+h" }),
  // 选择
  A({ id: "selectAll", label: "全选", group: "选择", win: "mod+a", mac: "mod+a" }),
  A({ id: "invertSelection", label: "反向选择", group: "选择", win: "mod+shift+a", mac: "mod+shift+a" }),
  A({ id: "clearSelection", label: "取消选择", group: "选择", win: "esc", mac: "esc" }),
  // 文件操作
  A({ id: "copy", label: "复制", group: "文件操作", win: "mod+c", mac: "mod+c" }),
  A({ id: "cut", label: "剪切", group: "文件操作", win: "mod+x", mac: "mod+x" }),
  A({ id: "paste", label: "粘贴", group: "文件操作", win: "mod+v", mac: "mod+v" }),
  A({ id: "duplicate", label: "复制到当前目录", group: "文件操作", win: "mod+d", mac: "mod+d" }),
  A({ id: "rename", label: "重命名", group: "文件操作", win: "f2", mac: "f2" }),
  A({ id: "open", label: "打开", group: "文件操作", win: "enter", mac: "enter" }),
  A({ id: "delete", label: "删除到回收站", group: "文件操作", win: "delete", mac: "mod+backspace / delete" }),
  A({ id: "deletePermanent", label: "永久删除（需确认）", group: "文件操作", win: "shift+delete", mac: "mod+alt+backspace / mod+alt+delete" }),
  A({ id: "newFolder", label: "新建文件夹", group: "文件操作", win: "mod+shift+n", mac: "mod+shift+n" }),
  A({ id: "newFile", label: "新建文件", group: "文件操作", win: "mod+alt+n", mac: "mod+alt+n" }),
  A({ id: "copyPath", label: "复制完整路径", group: "文件操作", win: "mod+shift+c", mac: "mod+shift+c" }),
  // v0.47 选中恰好两个文件时快捷比较（与右键菜单「比较所选两个文件」同路径）
  A({ id: "compareSelected", label: "比较所选两个文件", group: "文件操作", win: "mod+shift+d", mac: "mod+shift+d" }),
  A({ id: "undo", label: "撤销", group: "文件操作", win: "mod+z", mac: "mod+z" }),
  A({ id: "redo", label: "重做", group: "文件操作", win: "mod+y", mac: "mod+shift+z" }),
  A({ id: "properties", label: "属性栏", group: "文件操作", win: "alt+enter", mac: "mod+i" }),
  // 标签页
  A({ id: "newTab", label: "新标签页", group: "标签页", win: "mod+t", mac: "mod+t" }),
  A({ id: "closeTab", label: "关闭标签页", group: "标签页", win: "mod+w", mac: "mod+w" }),
  A({ id: "nextTab", label: "下一个标签页", group: "标签页", win: "mod+tab", mac: "ctrl+tab" }),
  A({ id: "prevTab", label: "上一个标签页", group: "标签页", win: "mod+shift+tab", mac: "ctrl+shift+tab" }),
  A({ id: "reopenTab", label: "恢复关闭的标签页", group: "标签页", win: "mod+shift+t", mac: "mod+shift+t" }),
  A({ id: "jumpTab1", label: "跳转到第 1 个标签页", group: "标签页", win: "mod+1", mac: "mod+1" }),
  A({ id: "jumpTab2", label: "跳转到第 2 个标签页", group: "标签页", win: "mod+2", mac: "mod+2" }),
  A({ id: "jumpTab3", label: "跳转到第 3 个标签页", group: "标签页", win: "mod+3", mac: "mod+3" }),
  A({ id: "jumpTab4", label: "跳转到第 4 个标签页", group: "标签页", win: "mod+4", mac: "mod+4" }),
  A({ id: "jumpTab5", label: "跳转到第 5 个标签页", group: "标签页", win: "mod+5", mac: "mod+5" }),
  A({ id: "jumpTab6", label: "跳转到第 6 个标签页", group: "标签页", win: "mod+6", mac: "mod+6" }),
  A({ id: "jumpTab7", label: "跳转到第 7 个标签页", group: "标签页", win: "mod+7", mac: "mod+7" }),
  A({ id: "jumpTab8", label: "跳转到第 8 个标签页", group: "标签页", win: "mod+8", mac: "mod+8" }),
  A({ id: "jumpTab9", label: "跳转到第 9 个标签页", group: "标签页", win: "mod+9", mac: "mod+9" }),
  // 右上角「全部标签」列表（带筛选的快速切换器；标签多于一屏时不用找列表按钮）
  A({ id: "listTabs", label: "全部标签（快速切换标签）", group: "标签页", win: "mod+shift+l", mac: "mod+shift+l" }),
  // 分屏 / 窗格
  A({ id: "splitRow", label: "左右分屏", group: "分屏 / 窗格", win: "mod+\\", mac: "mod+\\" }),
  A({ id: "splitCol", label: "上下分屏", group: "分屏 / 窗格", win: "mod+j", mac: "mod+j" }),
  A({ id: "focusNextPane", label: "聚焦下一窗格", group: "分屏 / 窗格", win: "mod+shift+\\", mac: "mod+shift+\\" }),
  A({ id: "closePane", label: "关闭当前窗格", group: "分屏 / 窗格", win: "mod+shift+w", mac: "mod+shift+w" }),
  A({ id: "resetSplitRatio", label: "重置分屏比例", group: "分屏 / 窗格", win: "mod+0", mac: "mod+0" }),
  // 搜索
  A({ id: "focusSearch", label: "聚焦搜索（文件名）", group: "搜索", win: "mod+f", mac: "mod+f" }),
  A({ id: "focusSearchContent", label: "切换内容搜索", group: "搜索", win: "mod+shift+f", mac: "mod+shift+f" }),
  // 视图 / 全局
  A({ id: "toggleHidden", label: "显示/隐藏隐藏文件", group: "视图 / 全局", win: "mod+shift+.", mac: "mod+shift+." }),
  A({ id: "viewDetails", label: "视图：详情列表", group: "视图 / 全局", win: "alt+1", mac: "alt+1" }),
  A({ id: "viewIcons", label: "视图：大图标", group: "视图 / 全局", win: "alt+2", mac: "alt+2" }),
  A({ id: "viewTree", label: "视图：树形列表", group: "视图 / 全局", win: "alt+3", mac: "alt+3" }),
  A({ id: "toggleTheme", label: "切换主题", group: "视图 / 全局", win: "mod+alt+t", mac: "mod+alt+t" }),
  A({ id: "openSettings", label: "打开设置（快捷键一览）", group: "视图 / 全局", win: "mod+,", mac: "mod+," }),
  A({ id: "openHelp", label: "帮助 / 快捷键一览", group: "视图 / 全局", win: "f1", mac: "f1" }),
  A({ id: "toggleSyncResults", label: "同步比对结果（开关）", group: "视图 / 全局", win: "mod+shift+x", mac: "mod+shift+x" }),
  // v0.28 预览栏（设置 → 预览 总开关默认关，开启后空格开/收起）
  A({ id: "togglePreview", label: "预览栏（展开 / 收起）", group: "视图 / 全局", win: "space", mac: "space" }),
  // v0.44.0 左侧导航栏：展开 ⇄ 收起为图标栏（mod+b 已归收藏夹，取两键位 mod+e）
  A({ id: "toggleSidebar", label: "侧边栏（展开 / 收起）", group: "视图 / 全局", win: "mod+e", mac: "mod+e" }),
  A({ id: "toggleBrowse", label: "图文浏览模式", group: "视图 / 全局", win: "mod+shift+e", mac: "mod+shift+e" }),
  // v0.39 主题调色盘：未打开时打开，已打开时在"展开 / 收回墙内"间切换（草稿保留，方便全宽审视界面）
  A({ id: "toggleThemeStudio", label: "主题调色盘（展开 / 收回）", group: "视图 / 全局", win: "mod+alt+p", mac: "mod+alt+p" }),
  // v0.34 主动保存会话布局（mod+s）：立即把当前全部标签/分屏写盘供崩溃恢复；
  // 退出确认对话框内的 Ctrl+S=保存并退出 在 capture 阶段拦截，不经过这里
  A({ id: "saveSession", label: "保存会话布局", group: "视图 / 全局", win: "mod+s", mac: "mod+s" }),
  A({ id: "commandPalette", label: "命令面板", group: "视图 / 全局", win: "mod+k / mod+shift+p", mac: "mod+k / mod+shift+p" }),
  // 标签收藏夹面板（mod+b：bookmark 联想；可在设置改键）
  A({ id: "openFavorites", label: "收藏夹（标签布局）", group: "视图 / 全局", win: "mod+b", mac: "mod+b" }),
  // 顶栏 Git 按钮同款入口：打开活动窗格目录的 Git 视图（更改页）；非仓库给出提示
  A({ id: "openGitView", label: "打开 Git 窗口", group: "工具", win: "mod+shift+g", mac: "mod+shift+g" }),
];

export const isMac =
  typeof navigator !== "undefined" &&
  (navigator.userAgent.includes("Mac") || navigator.platform?.toLowerCase().includes("mac"));

/**
 * 用户自定义键位（M5 持久化）
 * 结构：{ [actionId]: { win?: string; mac?: string } }
 * 仅存当前平台录制的键位，未覆盖的字段回落到默认绑定。
 */
type UserBindings = Record<string, { win?: string; mac?: string }>;

const KEYMAP_STORAGE_KEY = "rfm.keymap";

function loadUserBindings(): UserBindings {
  try {
    const raw = localStorage.getItem(KEYMAP_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as UserBindings) : {};
  } catch {
    return {};
  }
}

let userBindings: UserBindings = loadUserBindings();

function persistUserBindings() {
  try {
    localStorage.setItem(KEYMAP_STORAGE_KEY, JSON.stringify(userBindings));
  } catch {
    /* ignore */
  }
}

/** 该动作是否有当前平台的用户自定义键位 */
export function hasCustomBinding(actionId: string): boolean {
  const u = userBindings[actionId];
  return !!u && (isMac ? !!u.mac : !!u.win);
}

/** 录制/修改当前平台键位（覆盖原自定义） */
export function setUserBinding(actionId: string, combo: string): void {
  const key = isMac ? "mac" : "win";
  userBindings = {
    ...userBindings,
    [actionId]: { ...userBindings[actionId], [key]: combo },
  };
  persistUserBindings();
}

/** 清除该动作的当前平台自定义键位（回落默认） */
export function clearUserBinding(actionId: string): void {
  const u = userBindings[actionId];
  if (!u) return;
  const key = isMac ? "mac" : "win";
  if (key === "mac") {
    if (u.win === undefined) {
      const { mac: _m, ...rest } = u;
      userBindings = { ...userBindings, [actionId]: rest };
    } else {
      userBindings = { ...userBindings, [actionId]: { ...u, mac: undefined } };
    }
  } else {
    if (u.mac === undefined) {
      const { win: _w, ...rest } = u;
      userBindings = { ...userBindings, [actionId]: rest };
    } else {
      userBindings = { ...userBindings, [actionId]: { ...u, win: undefined } };
    }
  }
  persistUserBindings();
}

/** 恢复全部默认键位 */
export function resetUserBindings(): void {
  userBindings = {};
  persistUserBindings();
}

/** 当前平台下该 combo 已被哪些其他动作占用（冲突检测，可排除自身） */
export function findConflicts(combo: string, exceptActionId?: string): KeyAction[] {
  return ACTIONS.filter(
    (a) => a.id !== exceptActionId && bindingOf(a).split(" / ").includes(combo),
  );
}

/** 动作的当前平台绑定串（优先用户自定义，回落默认；如 "mod+shift+n" / "ctrl+tab"） */
export function bindingOf(a: KeyAction): string {
  const u = userBindings[a.id];
  if (u) {
    const custom = isMac ? u.mac : u.win;
    if (custom !== undefined && custom !== "") return custom;
  }
  return isMac ? a.mac : a.win;
}

/** 特殊键别名：事件 e.key → 绑定串（保持与 KEY_LABELS / 默认绑定一致） */
const KEY_ALIAS: Record<string, string> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Escape: "esc",
  Enter: "enter",
  Tab: "tab",
  Delete: "delete",
  Backspace: "backspace",
  " ": "space",
};

function normKey(k: string): string {
  const alias = KEY_ALIAS[k];
  if (alias) return alias;
  // F1–F12 归一化为小写（"F5" → "f5"）
  if (/^F\d{1,2}$/.test(k)) return k.toLowerCase();
  return k.length === 1 ? k.toLowerCase() : k;
}

/**
 * 物理键位 → 基础字符。
 * 带 Shift 时 `e.key` 会变成符号（"." → ">"、"\" → "|"…），而绑定用的是基础字符，
 * 所以按 `e.code` 归一化，保证 `mod+shift+.` / `mod+\` 等在任何平台都能命中。
 */
const CODE_KEY: Record<string, string> = {
  Period: ".",
  Comma: ",",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Space: "space",
  // macOS 按 Option 时数字键产生死字符（alt+1 → "¡"、alt+2 → "™"），
  // 按 e.code 归一化后 alt+1 / alt+2（视图切换）在 mac 上才能命中
  Digit0: "0",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Digit4: "4",
  Digit5: "5",
  Digit6: "6",
  Digit7: "7",
  Digit8: "8",
  Digit9: "9",
};

/** 物理字母键 e.code（KeyA–KeyZ）→ 小写字母；仅用于 e.key 不是可匹配字符时的兜底 */
const CODE_LETTER = /^Key([A-Z])$/;

/** 事件的“主键字符”：优先按物理键位（e.code）归一化，回落 e.key */
export function eventKeyOf(e: KeyboardEvent): string {
  const byCode = e.code ? CODE_KEY[e.code] : undefined;
  if (byCode) return byCode;
  const byKey = normKey(e.key);
  // 正常布局仍以 e.key 的字符语义为准（AZERTY / Dvorak 等不能按物理位置改写字母键）。
  // IME 组合态或 WebView2 偶发把带修饰键的字母报成 "Process" / "Unidentified"（非单字符），
  // 此时按物理 e.code 兜底，否则 Ctrl+Shift+D 等字母快捷键会整条丢失（v0.56）。
  if (byKey.length === 1) return byKey;
  const letter = e.code ? CODE_LETTER.exec(e.code) : null;
  return letter ? letter[1].toLowerCase() : byKey;
}

/**
 * 将 KeyboardEvent 归一化为绑定串（如 "mod+shift+n" / "f2" / "escape"）。
 * mac 分支同时识别 meta（mod）与 ctrl（ctrl+tab 例外）；win 分支 mod=ctrl。
 */
export function keyEventString(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (isMac) {
    if (e.metaKey) parts.push("mod");
    if (e.ctrlKey) parts.push("ctrl");
    if (e.altKey) parts.push("alt");
    if (e.shiftKey) parts.push("shift");
    // v0.21.1：⌫（Backspace）与 fn+⌫（Delete）分别归一化为 backspace/delete，
    // ⌫ 返回上级与 Windows 一致；删除文件用 fn+⌫ 或 ⌘+⌫
  } else {
    if (e.ctrlKey) parts.push("mod");
    if (e.altKey) parts.push("alt");
    if (e.shiftKey) parts.push("shift");
  }
  parts.push(eventKeyOf(e));
  return parts.join("+");
}

/** 当前平台下查找组合键命中的动作（首个匹配；支持 "a / b" 多键绑定） */
export function findAction(combo: string): KeyAction | undefined {
  for (const a of ACTIONS) {
    const binds = bindingOf(a).split(" / ");
    if (binds.includes(combo)) return a;
  }
  return undefined;
}

const MOD_LABEL = isMac ? "⌘" : "Ctrl";
const ALT_LABEL = isMac ? "⌥" : "Alt";
const SHIFT_LABEL = isMac ? "⇧" : "Shift";

const KEY_LABELS: Record<string, string> = {
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  esc: "Esc",
  escape: "Esc",
  enter: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  f1: "F1",
  f2: "F2",
  f3: "F3",
  f4: "F4",
  f5: "F5",
  space: "Space",
  "\\": "\\",
  ",": ",",
  ".": ".",
  " ": "Space",
};

/** 将绑定串格式化为当前平台的可读展示（如 "Ctrl+Shift+N" / "⌘+⇧+N"） */
export function formatBinding(bind: string): string {
  return bind
    .split(" / ")
    .map((combo) =>
      combo
        .split("+")
        .map((p) => {
          if (p === "mod") return MOD_LABEL;
          if (p === "alt") return ALT_LABEL;
          if (p === "shift") return SHIFT_LABEL;
          if (p === "ctrl") return "Ctrl";
          if (p.length === 1) return isMac ? p.toUpperCase() : p.toUpperCase();
          return KEY_LABELS[p] ?? p;
        })
        .join("+"),
    )
    .join(" / ");
}
