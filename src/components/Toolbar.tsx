import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  ClipboardPaste,
  CornerUpLeft,
  Folder,
  Info,
  Link2,
  Pencil,
  RefreshCw,
  Scissors,
  Search,
  Terminal,
  TextSelect,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { terr } from "@/lib/i18n";
import { useT } from "@/lib/LanguageProvider";
import { completeCommands, completePath, listDir, resolvePath, runCommand, statPath } from "@/lib/api";
import { firstCommandToken, hasScheme, isCommandToken } from "@/lib/cmdline";
import { normalizeScpLikeSftp } from "@/lib/sftp-path";
import { splitPathSegments } from "@/lib/path-segments";
import type { CommandSuggest } from "@/lib/types";

/** 彩虹分段配色：固定色相环（低透明度着色，明暗主题自适应） */
function segmentHue(i: number): number {
  const HUES = [4, 28, 46, 88, 160, 200, 236, 276, 320];
  return HUES[i % HUES.length];
}

/** 远程（sftp 已连接）目录补全：列举父目录后本地前缀过滤。
 *  语义对齐后端 complete_path：仅目录、大小写不敏感、排除全等项、排序截断 50。
 *  仅在输入含 "authority/" 之后的层级时生效（裸 authority 不做主机名补全）。 */
async function completeRemotePath(input: string): Promise<string[]> {
  const m = input.match(/^(sftp:\/\/[^/]*\/)(.*)$/);
  if (!m) return [];
  const base = m[1];
  const rest = m[2];
  const sep = rest.lastIndexOf("/");
  const parent = sep === -1 ? base : base + rest.slice(0, sep + 1);
  const partial = (sep === -1 ? rest : rest.slice(sep + 1)).toLowerCase();
  try {
    const entries = await listDir(parent);
    return entries
      .filter((e) => {
        const lower = e.name.toLowerCase();
        return e.is_dir && lower.startsWith(partial) && lower !== partial;
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 50)
      .map((e) => parent + e.name);
  } catch {
    return [];
  }
}

export function Toolbar({
  canBack,
  canForward,
  onBack,
  onForward,
  onUp,
  onRefresh,
  path,
  cwd,
  onNavigate,
  searchOpen,
  onToggleSearch,
  /** v0.18 同步比对（底部实时面板）激活状态与切换 */
  syncDiffActive,
  onToggleSyncDiff,
  focusTick,
  leafIsFile = false,
  onRevealFile,
  trailing,
  isSftpConnected,
  onPropertiesDir,
}: {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onRefresh: () => void;
  path: string;
  cwd: string;
  onNavigate: (path: string) => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  syncDiffActive: boolean;
  onToggleSyncDiff: () => void;
  /** 快捷键聚焦信号（Ctrl+L / ⌘+L） */
  focusTick: number;
  /** 地址栏当前展示的是单选文件路径（末段点击=回到其所在目录） */
  leafIsFile?: boolean;
  /** 输入的是已存在的文件路径：跳转父目录并选中该文件 */
  onRevealFile?: (filePath: string) => void;
  /** 搜索按钮右侧的插槽（如「已连接窗格」下拉） */
  trailing?: React.ReactNode;
  /** v0.25 scheme 门控：sftp:// 输入仅在对应服务器已连接时做远程补全 */
  isSftpConnected?: (path: string) => boolean;
  /** v0.25.1 右键菜单「属性（当前目录）」：本地路径时展示 */
  onPropertiesDir?: (dir: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [pathError, setPathError] = useState<string | null>(null);
  const [draft, setDraft] = useState(path);
  const [completions, setCompletions] = useState<string[]>([]);
  /** PATH 命令补全（v0.22.0）：与目录补全并列展示，键盘索引在目录组之后 */
  const [cmds, setCmds] = useState<CommandSuggest[]>([]);
  const [compIndex, setCompIndex] = useState(-1);
  const [compOpen, setCompOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  /** v0.34 编辑态右键菜单：打开时的选区快照 + 「焦点被菜单移走」挂起标记 */
  const selRef = useRef<[number, number]>([0, 0]);
  const menuOpeningRef = useRef(false);
  const t = useT();

  useEffect(() => setDraft(path), [path]);

  // 外部聚焦信号（Ctrl/⌘+L）→ 切到编辑模式，**提交后**再聚焦：输入框挂在 hidden 的 form 里，
  // 提交前 focus() 是空操作。全局快捷键来自原生 keydown 监听，App 整树重渲染较长时提交会
  // 晚于下一帧——原先的 rAF 聚焦会落在提交之前（地址栏展开了但打不了字）。
  const pendingFocusRef = useRef(false);
  useEffect(() => {
    if (focusTick > 0) {
      pendingFocusRef.current = true;
      setEditing(true);
    }
  }, [focusTick]);
  useEffect(() => {
    if (!editing || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing, focusTick]);

  // 退出编辑（Esc / 回车导航）时立即把焦点从输入框上挪走。浏览器对「刚变 display:none 的
  // 聚焦元素」的焦点修正要等到下一帧，这期间到达的按键事件仍以它为 target——全局快捷键
  // 分发会把紧跟着的 Ctrl+L 当成「正在输入」而忽略，地址栏就再也叫不出来。
  useEffect(() => {
    const el = inputRef.current;
    if (!editing && el && document.activeElement === el) el.blur();
  }, [editing]);

  // 面包屑模式：路径变化（含首次进入）自动滚动到末段
  useEffect(() => {
    if (!editing) {
      const el = crumbsRef.current;
      if (el) el.scrollLeft = el.scrollWidth;
    }
  }, [path, editing]);

  const enterEdit = useCallback(() => {
    setPathError(null);
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, []);

  const fetchCompletions = useCallback(
    (value: string) => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      if (!value.trim()) {
        setCompletions([]);
        setCmds([]);
        setCompOpen(false);
        return;
      }
      timerRef.current = window.setTimeout(async () => {
        // v0.25 scheme 门控：http(s)/tags 完全未知 → 不补全；sftp:// 仅在已连接时
        // 远程补全（列父目录本地过滤），未连接不补全；命令补全仍仅限裸词。
        let dirs: string[] = [];
        let cmdItems: CommandSuggest[] = [];
        const gitM = value.match(/^git:\/\/(.*)$/i);
        if (gitM) {
          // v0.66 git:// 目录补全：路径段交给本地目录补全，结果回填前缀（斜杠归一）
          const part = gitM[1].replace(/\?view=[a-z]+$/, "");
          const prefix = value.slice(0, value.length - part.length);
          dirs = (await completePath(part, cwd).catch(() => [] as string[])).map(
            (p) => prefix + p.replace(/\\/g, "/"),
          );
        } else if (value.startsWith("sftp://")) {
          if (isSftpConnected?.(value)) {
            dirs = await completeRemotePath(value);
          }
        } else if (!/^https?:\/\//.test(value) && !value.startsWith("tags://")) {
          // 裸词 + 本地窗格：目录补全之外并行请求 PATH 命令补全（v0.22.0）
          const wantCmds = isCommandToken(value) && !hasScheme(cwd);
          [dirs, cmdItems] = await Promise.all([
            completePath(value, cwd).catch(() => [] as string[]),
            wantCmds
              ? completeCommands(value.trim()).catch(() => [] as CommandSuggest[])
              : Promise.resolve([] as CommandSuggest[]),
          ]);
        }
        setCompletions(dirs);
        setCmds(cmdItems);
        setCompIndex(-1);
        setCompOpen(dirs.length + cmdItems.length > 0);
      }, 120);
    },
    [cwd, isSftpConnected],
  );

  /** v0.34 编辑态右键菜单的统一落地：按变换函数生成新草稿（触发补全），
   *  焦点与光标回到输入框。菜单项点击时输入框已失焦，选区用打开时的快照。 */
  const editSel = useCallback(
    (fn: (draft: string, sel: [number, number]) => [string, number]) => {
      const [next, caret] = fn(draft, selRef.current);
      setDraft(next);
      setPathError(null);
      fetchCompletions(next);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(caret, caret);
      });
    },
    [draft, fetchCompletions],
  );

  const closeCompletion = useCallback(() => {
    setCompletions([]);
    setCmds([]);
    setCompOpen(false);
    setCompIndex(-1);
  }, []);

  /** navigateNow=true 直接跳转；false 仅补全到地址栏继续编辑 */
  const choose = useCallback(
    (p: string, navigateNow: boolean) => {
      setPathError(null);
      if (navigateNow) {
        onNavigate(p);
        setDraft(p);
        closeCompletion();
        setEditing(false);
      } else {
        setDraft(p);
        closeCompletion();
        inputRef.current?.focus();
      }
    },
    [onNavigate, closeCompletion, setEditing],
  );

  /** 在终端中执行命令：成功退出编辑态（当前路径不变），失败就地红字提示。
   * notFoundPrefix 非空时把后端「未找到命令」（CMD_NOT_FOUND|详情）合并为该前缀文案
   * （路径兜底场景两个词都不是）；其余错误过 terr 剥码（zh 显示与码化前一致）。 */
  const tryRunCommand = useCallback(
    async (input: string, notFoundPrefix: string | null) => {
      setPathError(null);
      try {
        await runCommand(input, cwd);
        closeCompletion();
        setEditing(false);
        return true;
      } catch (e) {
        const msg = String(e);
        setPathError(
          msg.startsWith("CMD_NOT_FOUND") && notFoundPrefix
            ? `${notFoundPrefix}：${input}`
            : terr(msg),
        );
        return false;
      }
    },
    [cwd, closeCompletion],
  );

  /** 命令补全项：Tab 只补全到输入框（尾随空格便于补参数）；回车/点击直接执行 */
  const chooseCmd = useCallback(
    (c: CommandSuggest, executeNow: boolean) => {
      if (executeNow) {
        void tryRunCommand(c.name, null);
      } else {
        setPathError(null);
        setDraft(`${c.name} `);
        closeCompletion();
        inputRef.current?.focus();
      }
    },
    [tryRunCommand, closeCompletion],
  );

  /** 回车提交：本地路径先校验（不存在就地提示，不切换窗格）；目录导航、文件跳父目录选中 */
  const submitDraft = useCallback(async () => {
    // 「host:/abs」scp 式写法归一为 sftp://host/abs（127.0.0.1:/home/user 直接连，
    // 须在 statPath 预检之前——否则被当本地相对路径拼进当前目录而误报不存在）
    const raw = normalizeScpLikeSftp(draft.trim());
    if (!raw) return;
    // 远程/虚拟路径交给既有导航逻辑（sftp 连接框、smb/nfs 直连、tags 视图、http 索引）。
    // scheme 用通用判定——v0.39 修复：枚举漏了 smb/nfs，输入被 resolvePath 拼进
    // 当前目录（截图证据 F:\…\smb:\host），statPath 失败后错报「路径不存在」。
    if (hasScheme(raw)) {
      onNavigate(raw);
      closeCompletion();
      setEditing(false);
      return;
    }
    let abs = raw;
    try {
      abs = await resolvePath(raw, cwd);
    } catch {
      // 解析失败按原样校验
    }
    try {
      const kind = await statPath(abs);
      if (kind === "file") {
        (onRevealFile ?? ((p: string) => onNavigate(p)))(abs);
      } else {
        onNavigate(raw); // 目录/软链：交给 navigate 解析并导航
      }
      closeCompletion();
      setEditing(false);
    } catch {
      // 路径不存在：首 token 是裸词且当前窗格为本地 → 按 PATH 命令兜底（终端中执行）
      if (!hasScheme(cwd) && firstCommandToken(raw)) {
        await tryRunCommand(raw, t("路径不存在，也不是 PATH 中的命令"));
        return;
      }
      setPathError(t("路径不存在或无法访问：{path}", { path: abs }));
    }
  }, [draft, cwd, onNavigate, onRevealFile, closeCompletion, tryRunCommand, t]);

  return (
    <div className="flex h-10 items-center gap-1 border-b bg-background px-2 select-none">
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onBack}
        disabled={!canBack}
        title={t("后退")}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onForward}
        disabled={!canForward}
        title={t("前进")}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onUp}
        title={t("上级目录")}
      >
        <CornerUpLeft className="h-4 w-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        onClick={onRefresh}
        title={t("刷新")}
      >
        <RefreshCw className="h-4 w-4" />
      </Button>

      {/* 编辑输入框常驻挂载（value 供外部断言/恢复），面包屑模式下隐藏 */}
      <form
        className={cn("relative ml-1 flex-1", !editing && "hidden")}
        onSubmit={(e) => {
          e.preventDefault();
          if (compOpen && compIndex >= 0) {
            if (compIndex < completions.length && completions[compIndex]) {
              choose(completions[compIndex], true);
            } else {
              const c = cmds[compIndex - completions.length];
              if (c) chooseCmd(c, true);
            }
          } else {
            void submitDraft();
          }
        }}
      >
        <div className="relative">
          {/* v0.34 编辑态右键统一应用内菜单（剪切/复制/粘贴/全选）：
              此前输入框放行系统菜单，WebView2 上是经典浏览器格式，与全程序风格割裂 */}
          <ContextMenu
            onOpenChange={(open) => {
              if (open) {
                // 菜单打开会移走输入框焦点：快照选区供菜单项使用，并挂起
                // onBlur 的「150ms 后退出编辑」重置（否则菜单还没点，输入框已收起）
                const el = inputRef.current;
                selRef.current = [el?.selectionStart ?? 0, el?.selectionEnd ?? 0];
                menuOpeningRef.current = true;
                window.setTimeout(() => {
                  menuOpeningRef.current = false;
                }, 800);
              }
            }}
          >
            <ContextMenuTrigger asChild>
              <Input
                ref={inputRef}
                id="rdir-addr-input"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setPathError(null);
                  fetchCompletions(e.target.value);
                }}
                onBlur={() => {
                  // 延迟关闭，允许点击下拉项；若 150ms 内已重新聚焦（Esc 后立刻点铅笔/Ctrl+L），
                  // 说明用户又进入了编辑，放弃本次收起；右键菜单刚打开时也挂起（焦点被菜单移走）。
                  // 已排队的重新聚焦（Ctrl+L 的提交还没落地）同样算「又进入了编辑」。
                  window.setTimeout(() => {
                    if (document.activeElement === inputRef.current) return;
                    if (pendingFocusRef.current) return;
                    if (menuOpeningRef.current) return;
                    setDraft(path);
                    closeCompletion();
                    setEditing(false);
                  }, 150);
                }}
                onKeyDown={(e) => {
                  // IME 组合中的按键（回车上屏/取消候选词的 Esc）不驱动地址栏逻辑
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  const total = completions.length + cmds.length;
                  if (e.key === "ArrowDown" && compOpen && total > 0) {
                    e.preventDefault();
                    setCompIndex((i) => Math.min(i + 1, total - 1));
                  } else if (e.key === "ArrowUp" && compOpen) {
                    e.preventDefault();
                    setCompIndex((i) => Math.max(i - 1, -1));
                  } else if (e.key === "Tab" && compOpen && total > 0) {
                    e.preventDefault();
                    const idx = compIndex >= 0 ? compIndex : 0;
                    if (idx < completions.length) {
                      choose(completions[idx], false);
                    } else {
                      const c = cmds[idx - completions.length];
                      if (c) chooseCmd(c, false);
                    }
                  } else if (e.key === "Escape") {
                    closeCompletion();
                    setDraft(path);
                    setPathError(null);
                    setEditing(false);
                  }
                }}
                className={cn(
                  "h-7 pr-12 text-xs",
                  pathError && "border-destructive focus-visible:ring-destructive/40",
                )}
                placeholder={t("输入路径回车跳转；输入命令回车在终端执行；Tab 补全")}
                spellCheck={false}
                /* v0.35 关 WebView 自动填充：WKWebView/WebView2 会在地址栏输入时弹
                   「保存的信息」建议列表，盖住应用自己的补全下拉（应用内右键已有剪切/复制） */
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                data-form-type="other"
                data-lpignore="true"
                data-1p-ignore
              />
            </ContextMenuTrigger>
            <ContextMenuContent className="min-w-36">
              <ContextMenuItem
                onSelect={() => editSel((d, [s, e]) => [d.slice(0, s) + d.slice(e), s])}
                disabled={selRef.current[0] === selRef.current[1]}
              >
                <Scissors className="mr-2 h-4 w-4" /> {t("剪切")}
              </ContextMenuItem>
              <ContextMenuItem
                onSelect={() => {
                  const [s, e] = selRef.current;
                  if (e > s) navigator.clipboard?.writeText(draft.slice(s, e)).catch(() => {});
                }}
                disabled={selRef.current[0] === selRef.current[1]}
              >
                <Clipboard className="mr-2 h-4 w-4" /> {t("复制")}
              </ContextMenuItem>
              <ContextMenuItem
                onSelect={() => {
                  void navigator.clipboard
                    ?.readText()
                    .then((txt) => {
                      if (txt) editSel((d, [s, e]) => [d.slice(0, s) + txt + d.slice(e), s + txt.length]);
                    })
                    .catch(() => {});
                }}
              >
                <ClipboardPaste className="mr-2 h-4 w-4" /> {t("粘贴")}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() => {
                  inputRef.current?.focus();
                  inputRef.current?.setSelectionRange(0, draft.length);
                }}
              >
                <TextSelect className="mr-2 h-4 w-4" /> {t("全选")}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-6 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            title={draft.trim() && draft.trim() !== path ? t("刷新到输入路径") : t("刷新当前目录")}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const d = draft.trim();
              // 含空格的裸词命令行（如 "git status"）不是可导航路径，回落普通刷新
              const looksCommand = /\s/.test(d) && firstCommandToken(d) !== null;
              if (d && d !== path && !looksCommand) {
                onNavigate(d);
              } else {
                onRefresh();
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground">
            <ArrowDownToLine className="h-3.5 w-3.5 opacity-50" />
          </span>
        </div>

        {compOpen && (completions.length > 0 || cmds.length > 0) && (
          <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-elevate">
            {completions.map((p, i) => (
              <button
                key={p}
                type="button"
                data-dir-suggest=""
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(p, true);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs",
                  i === compIndex ? "bg-accent text-accent-foreground" : "text-foreground",
                )}
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{p}</span>
              </button>
            ))}
            {cmds.length > 0 && (
              <div className="mt-1 border-t px-2 pb-0.5 pt-1.5 text-[10px] text-muted-foreground">
                {t("命令（回车在终端中执行）")}
              </div>
            )}
            {cmds.map((c, j) => {
              const i = completions.length + j;
              return (
                <button
                  key={c.path}
                  type="button"
                  data-cmd-suggest=""
                  title={t("在终端中执行：{name}（{path}）", { name: c.name, path: c.path })}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    chooseCmd(c, true);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs",
                    i === compIndex ? "bg-accent text-accent-foreground" : "text-foreground",
                  )}
                >
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="shrink-0 font-medium">{c.name}</span>
                  <span className="ml-1 min-w-0 flex-1 truncate text-right text-muted-foreground/70">
                    {c.path}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {pathError && (
          <div
            data-path-error=""
            className="absolute left-0 right-0 top-full z-50 mt-1 rounded-md border border-destructive/40 bg-popover px-2 py-1.5 text-[11px] text-destructive shadow-elevate"
          >
            {pathError}
          </div>
        )}
      </form>

      {!editing && (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div data-pathbar="" className="relative ml-1 flex min-w-0 flex-1 items-center">
            <div
              ref={crumbsRef}
              className="flex min-w-0 flex-1 items-center overflow-x-auto py-0.5 [scrollbar-width:thin]"
              onMouseDown={(e) => {
                // 点击空白处进入编辑模式（分段点击由按钮自身处理）；
                // 仅左键——右键要留给右键菜单，否则 mousedown 先切编辑态把菜单卸载掉
                if (e.button !== 0) return;
                if (e.target === e.currentTarget) enterEdit();
              }}
            >
              {splitPathSegments(path).map((seg, i, arr) => {
                const isLast = i === arr.length - 1;
                const hue = segmentHue(i);
                return (
                  <button
                    key={`${seg.target}:${i}`}
                    type="button"
                    title={seg.target}
                    onClick={() => {
                      // 末段是单选文件时，点击回到其所在目录
                      onNavigate(isLast && leafIsFile ? seg.target.slice(0, seg.target.length - seg.label.length - 1) || seg.target : seg.target);
                      setEditing(false);
                    }}
                    className={cn(
                      "mx-px flex h-[22px] shrink-0 cursor-default items-center text-[11px] leading-none text-foreground/90",
                      "transition-[filter] hover:brightness-110",
                      isLast && "font-semibold text-foreground",
                    )}
                    style={{
                      background: `hsl(${hue} 65% 55% / ${isLast ? 0.3 : 0.16})`,
                      clipPath:
                        i === 0
                          ? "polygon(0 0, calc(100% - 7px) 0, 100% 50%, calc(100% - 7px) 100%, 0 100%)"
                          : "polygon(0 0, calc(100% - 7px) 0, 100% 50%, calc(100% - 7px) 100%, 0 100%, 7px 50%)",
                      paddingLeft: i === 0 ? 10 : 15,
                      paddingRight: 10,
                    }}
                  >
                    <span className="max-w-44 truncate">{seg.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              data-pathbar-edit=""
              onMouseDown={(e) => {
                // 用 mousedown 而非 click：click 是组合事件，若中途 React 重渲染替换了
                // 按钮节点，click 不会派发，导致偶发点铅笔没反应；
                // 仅左键——右键留给地址栏右键菜单
                if (e.button !== 0) return;
                e.preventDefault();
                enterEdit();
              }}
              title={t("编辑路径（可复制）")}
              className="ml-0.5 shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-40">
          <ContextMenuItem onClick={enterEdit}>
            <Pencil className="mr-2 h-4 w-4" /> {t("编辑路径（可复制）")}
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              navigator.clipboard?.writeText(path).catch(() => {});
            }}
          >
            <Clipboard className="mr-2 h-4 w-4" /> {t("复制路径")}
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => {
              void navigator.clipboard
                ?.readText()
                .then((text) => {
                  const v = text.trim();
                  if (v) {
                    onNavigate(v);
                    setEditing(false);
                  }
                })
                .catch(() => {});
            }}
          >
            <ClipboardPaste className="mr-2 h-4 w-4" /> {t("粘贴并转到")}
          </ContextMenuItem>
          {!hasScheme(path) && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={onRefresh}>
                <RefreshCw className="mr-2 h-4 w-4" /> {t("刷新")}
              </ContextMenuItem>
              {onPropertiesDir && (
                <ContextMenuItem onClick={() => onPropertiesDir(cwd)}>
                  <Info className="mr-2 h-4 w-4" /> {t("属性（当前目录）")}
                </ContextMenuItem>
              )}
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      )}
      <Button
        variant="ghost"
        size="icon"
        className={cn("h-7 w-7", syncDiffActive && "bg-accent text-accent-foreground")}
        onClick={onToggleSyncDiff}
        title={syncDiffActive ? t("断开同步比对") : t("同步比对（左右窗格）")}
      >
        <Link2 className="h-4 w-4" />
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className={cn("h-7 w-7", searchOpen && "bg-accent text-accent-foreground")}
        onClick={onToggleSearch}
        title={t("搜索（当前层）")}
      >
        <Search className="h-4 w-4" />
      </Button>

      {trailing}
    </div>
  );
}
