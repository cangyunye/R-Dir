import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  FileArchive,
  FilePlus2,
  Folder,
  File as FileIcon,
  Image as ImageIcon,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Search,
  Trash2,
  Unlock,
  Download,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { formatSize } from "@/lib/format";
import { isTopModalLayer } from "@/lib/modal-stack";
import { useModalLayer } from "@/hooks/useModalLayer";
import {
  extractArchive,
  zipAddFiles,
  zipDeleteEntries,
  zipList,
  zipReadFile,
  type ZipEntry,
  type ZipFileContent,
} from "@/lib/api";
import { ZipEntryPreview } from "@/components/preview/ZipEntryPreview";
import type { ArchiveUiActions } from "@/components/preview/archiveUi";

export interface ZipBrowseRequest {
  path: string;
}

/** zip://<压缩包路径>/<内部目录> 寻址（窗口内导航态；窗格地址栏不经此协议） */
export const zipAddr = (archivePath: string, dir: string) =>
  `zip://${archivePath}${dir ? `/${dir}` : ""}`;

const isPasswordErr = (msg: string) => msg === "NEED_PASSWORD" || msg === "WRONG_PASSWORD";

/**
 * zip 浏览窗口（v0.54 压缩包查看插件，最大化模态，GitLogDialog 同款骨架）：
 * zip:// 目录导航（面包屑 + 上级 + 过滤）｜右栏选中条目内嵌预览（≤10MB 文本/图片）｜
 * 解压选中（单文件/多选）/ 全部解压 / 添加文件 / 删除条目（全量重写，任务面板可取消）。
 * 密码会话内记忆；AES 包列表即需密码（NEED_PASSWORD → 就地密码行）。
 */
export function ZipBrowseDialog({
  req,
  ui,
  onClose,
}: {
  req: ZipBrowseRequest;
  ui: ArchiveUiActions;
  onClose: () => void;
}) {
  const t = useT();
  useModalLayer("zipBrowse", 82, true);
  const [maximized, setMaximized] = useState(false);

  // ---- 导航态（zip:// 寻址的目录部分） ----
  const [dir, setDir] = useState("");
  const [listing, setListing] = useState<Awaited<ReturnType<typeof zipList>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("");
  /** 会话内密码（解锁后记忆；delete/add/extract 复用） */
  const pwRef = useRef<string | null>(null);
  const [pwAsk, setPwAsk] = useState<null | { wrong: boolean }>(null);
  const [pwInput, setPwInput] = useState("");
  /** 当前目录内选中条目名（多选） */
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ZipFileContent | null>(null);
  const [previewEntry, setPreviewEntry] = useState<ZipEntry | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const archiveName = useMemo(() => {
    const seg = req.path.split(/[\\/]/).filter(Boolean).pop();
    return seg ?? req.path;
  }, [req.path]);

  const load = useCallback(
    (d: string, pw?: string | null) => {
      setLoading(true);
      zipList(req.path, d, pw ?? undefined)
        .then((l) => {
          pwRef.current = pw ?? pwRef.current;
          setPwAsk(null);
          setListing(l);
          setSel(new Set());
          setLoading(false);
        })
        .catch((e) => {
          const msg = String(e);
          if (isPasswordErr(msg)) {
            setPwAsk({ wrong: msg === "WRONG_PASSWORD" || !!pw });
            setLoading(false);
            return;
          }
          setLoading(false);
          ui.onError(msg);
        });
    },
    [req.path, ui],
  );

  useEffect(() => {
    load("", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enter = (d: string) => {
    setDir(d);
    setPreview(null);
    setPreviewEntry(null);
    setFilter("");
    load(d, pwRef.current);
  };

  const openEntry = (e: ZipEntry, ctrl: boolean) => {
    if (e.isDir) {
      enter(dir ? `${dir}/${e.name}` : e.name);
      return;
    }
    // 单选预览；Ctrl/Cmd+点击多选
    if (ctrl) {
      setSel((s) => {
        const n = new Set(s);
        if (n.has(e.name)) n.delete(e.name);
        else n.add(e.name);
        return n;
      });
      return;
    }
    setSel(new Set([e.name]));
    setPreviewEntry(e);
    setPreviewLoading(true);
    setPreview(null);
    zipReadFile(req.path, e.index, pwRef.current ?? undefined)
      .then((c) => {
        setPreview(c);
        setPreviewLoading(false);
      })
      .catch((err) => {
        const msg = String(err);
        setPreviewLoading(false);
        if (msg === "ARCHIVE_FILE_TOO_BIG") {
          ui.onError(t("该条目超过 {size}，可在窗口内解压后查看", { size: "10MB" }));
        } else if (isPasswordErr(msg)) {
          setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
        } else {
          ui.onError(msg);
        }
      });
  };

  const toggleSel = (name: string) => {
    setSel((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });
  };

  const selNames = useMemo(() => [...sel], [sel]);
  const filtered = useMemo(() => {
    const l = listing?.entries ?? [];
    const q = filter.trim().toLowerCase();
    const rows = q ? l.filter((e) => e.name.toLowerCase().includes(q)) : l;
    return [...rows].sort((a, b) =>
      a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
    );
  }, [listing, filter]);

  const unlock = () => {
    if (!pwInput) return;
    load(dir, pwInput);
    setPwInput("");
  };

  /** 解压（only=null 全部）：密码/撞名就地重试 */
  const extract = async (only: string[] | null) => {
    if (!ui.targetDir) {
      ui.onError(t("无可用目标目录"));
      return;
    }
    setBusy(true);
    let overwrite = false;
    for (;;) {
      try {
        const out = await extractArchive(
          req.path,
          ui.targetDir,
          "smart",
          pwRef.current ?? undefined,
          overwrite,
          only ?? undefined,
        );
        setBusy(false);
        ui.onRefreshTarget();
        ui.onNotify(
          only
            ? t("已解压 {n} 项到 {name}", { n: out.files, name: ui.targetDir.split(/[\\/]/).pop() ?? "" })
            : t("已解压到 {name}（{n} 项）", { name: out.dest.split(/[\\/]/).pop() ?? "", n: out.files }),
        );
        return;
      } catch (e) {
        const msg = String(e);
        if (isPasswordErr(msg)) {
          setBusy(false);
          setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
          return;
        }
        if (msg.startsWith("EXTRACT_CONFLICT|")) {
          const destName = msg.slice("EXTRACT_CONFLICT|".length) || archiveName.replace(/\.[^.]+$/, "");
          const ok = await ui.onConfirm({
            title: t("解压目标已存在"),
            message: t("已存在同名文件夹「{name}」。覆盖将合并写入其中（同名文件将被替换）；取消则放弃本次解压。", { name: destName }),
            confirmLabel: t("覆盖解压"),
          });
          if (ok) {
            overwrite = true;
            continue;
          }
          setBusy(false);
          return;
        }
        setBusy(false);
        ui.onError(msg);
        return;
      }
    }
  };

  const del = async () => {
    if (selNames.length === 0) return;
    const ok = await ui.onConfirm({
      title: t("删除压缩包内条目"),
      message: t("确认从压缩包中删除 {n} 项？此操作直接改写压缩包文件。", { n: selNames.length }),
      confirmLabel: t("删除"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await zipDeleteEntries(req.path, selNames, pwRef.current ?? undefined);
      setBusy(false);
      ui.onNotify(t("已删除 {n} 项", { n: selNames.length }));
      ui.onRefreshTarget();
      load(dir, pwRef.current);
    } catch (e) {
      setBusy(false);
      const msg = String(e);
      if (isPasswordErr(msg)) setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
      else ui.onError(msg);
    }
  };

  const addFiles = async () => {
    const picked = await ui.onPickFiles();
    if (!picked || picked.length === 0) return;
    setBusy(true);
    try {
      const r = await zipAddFiles(req.path, dir, picked, false, pwRef.current ?? undefined);
      if (r.conflicts.length > 0) {
        const ok = await ui.onConfirm({
          title: t("压缩包内已有同名条目"),
          message: t("压缩包内已有同名条目：{names}。覆盖将替换这些条目；取消则放弃添加。", {
            names: r.conflicts.join("、"),
          }),
          confirmLabel: t("覆盖添加"),
        });
        if (!ok) {
          setBusy(false);
          return;
        }
        const r2 = await zipAddFiles(req.path, dir, picked, true, pwRef.current ?? undefined);
        ui.onNotify(t("已添加 {n} 项", { n: r2.added }));
      } else {
        ui.onNotify(t("已添加 {n} 项", { n: r.added }));
      }
      setBusy(false);
      ui.onRefreshTarget();
      load(dir, pwRef.current);
    } catch (e) {
      setBusy(false);
      const msg = String(e);
      if (isPasswordErr(msg)) setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
      else ui.onError(msg);
    }
  };

  // Esc 关闭 + 最大化切换（仅栈顶响应，同 GitLogDialog）
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopModalLayer("zipBrowse")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      const maximizeKey =
        e.key === "F11" ||
        (e.key === "F" && e.shiftKey && (e.metaKey || e.ctrlKey) && !e.altKey) ||
        (e.key === "Enter" && e.altKey);
      if (maximizeKey) {
        e.preventDefault();
        e.stopPropagation();
        setMaximized((m) => !m);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onClose]);

  const crumbs = dir ? dir.split("/") : [];

  return (
    <div
      data-zip-browse=""
      className="fixed inset-0 z-[82] flex items-center justify-center bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-xl"
        style={
          maximized
            ? { width: "calc((100vw - 24px) / var(--rdir-zoom, 1))", height: "calc((100vh - 24px) / var(--rdir-zoom, 1))" }
            : { width: "calc(94vw / var(--rdir-zoom, 1))", height: "calc(92vh / var(--rdir-zoom, 1))" }
        }
      >
        {/* 头部：标题 + 元信息 + 过滤 + 最大化/关闭 */}
        <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
          <FileArchive className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate text-sm font-semibold" title={req.path}>
            {archiveName}
          </span>
          {listing?.encrypted && (
            <span className="flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] text-amber-600">
              <Lock className="h-3 w-3" /> {t("加密")}
            </span>
          )}
          {listing && (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {t("{n} 项 · {size}", { n: listing.totalFiles, size: formatSize(listing.totalBytes) })}
            </span>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              data-zip-filter=""
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("过滤当前目录…")}
              className="h-6 w-44 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              title={maximized ? t("还原窗口") : t("最大化（F11 / Ctrl+Shift+F / Alt+Enter）")}
              onClick={() => setMaximized((m) => !m)}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              title={t("关闭")}
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* zip:// 面包屑 + 操作条 */}
        <div className="flex shrink-0 items-center gap-1.5 border-b px-4 py-1.5 text-xs">
          <button
            type="button"
            data-zip-up=""
            disabled={!dir}
            onClick={() => enter(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "")}
            title={t("上级目录")}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => enter("")}
            className={cn(
              "flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent",
              !dir && "bg-accent font-medium",
            )}
            title={zipAddr(req.path, "")}
          >
            <FileArchive className="h-3.5 w-3.5" />
            <span className="max-w-40 truncate">{archiveName}</span>
          </button>
          {crumbs.map((c, i) => {
            const d = crumbs.slice(0, i + 1).join("/");
            const active = i === crumbs.length - 1;
            return (
              <span key={d} className="flex items-center gap-1">
                <span className="text-muted-foreground">/</span>
                <button
                  type="button"
                  onClick={() => enter(d)}
                  className={cn("rounded px-1.5 py-0.5 hover:bg-accent", active && "bg-accent font-medium")}
                  title={zipAddr(req.path, d)}
                >
                  {c}
                </button>
              </span>
            );
          })}
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              data-zip-extract-sel=""
              disabled={busy || selNames.length === 0}
              onClick={() => void extract(selNames)}
              className="flex items-center gap-1 rounded border px-2 py-0.5 hover:bg-muted disabled:opacity-40"
            >
              <Download className="h-3 w-3" /> {t("解压选中")}
            </button>
            <button
              type="button"
              data-zip-extract-all=""
              disabled={busy}
              onClick={() => void extract(null)}
              className="flex items-center gap-1 rounded border px-2 py-0.5 hover:bg-muted disabled:opacity-40"
            >
              <Download className="h-3 w-3" /> {t("全部解压")}
            </button>
            {listing?.kind === "zip" && (
            <button
              type="button"
              data-zip-add=""
              disabled={busy}
              onClick={() => void addFiles()}
              className="flex items-center gap-1 rounded border px-2 py-0.5 hover:bg-muted disabled:opacity-40"
            >
              <FilePlus2 className="h-3 w-3" /> {t("添加文件")}
            </button>
            )}
            {listing?.kind === "zip" && (
            <button
              type="button"
              data-zip-delete=""
              disabled={busy || selNames.length === 0}
              onClick={() => void del()}
              className="flex items-center gap-1 rounded border px-2 py-0.5 text-destructive hover:bg-destructive/10 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" /> {t("删除")}
            </button>
            )}
          </div>
        </div>

        {/* 密码行（AES 包列表/读取需要密码） */}
        {pwAsk && (
          <div className="flex shrink-0 items-center gap-2 border-b bg-amber-500/10 px-4 py-1.5 text-xs">
            <Lock className="h-3.5 w-3.5 text-amber-600" />
            <span>{pwAsk.wrong ? t("密码错误，请重试") : t("此压缩包已加密，输入密码查看内容")}</span>
            <input
              data-zip-password=""
              type="password"
              value={pwInput}
              autoFocus
              onChange={(e) => setPwInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") unlock();
              }}
              className="h-6 w-44 rounded border bg-transparent px-2 outline-none"
            />
            <button
              type="button"
              onClick={unlock}
              className="flex items-center gap-1 rounded border px-2 py-0.5 hover:bg-muted"
            >
              <Unlock className="h-3 w-3" /> {t("解锁")}
            </button>
          </div>
        )}

        {/* 左列表 + 右预览 */}
        <div className="flex min-h-0 flex-1">
          <div ref={listRef} className="min-w-0 flex-1 overflow-y-auto p-2" data-zip-list="">
            {loading ? (
              <div className="flex h-full items-center justify-center text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("读取中…")}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                {t("空目录")}
              </div>
            ) : (
              filtered.map((e) => (
                <div
                  key={`${e.name}:${e.index}`}
                  data-zip-row=""
                  data-zip-name={e.name}
                  onClick={(ev) => openEntry(e, ev.ctrlKey || ev.metaKey)}
                  onDoubleClick={() => {
                    if (!e.isDir && !sel.has(e.name)) toggleSel(e.name);
                  }}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs",
                    sel.has(e.name) && "bg-accent text-accent-foreground",
                  )}
                >
                  {e.isDir ? (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  {e.encrypted && <Lock className="h-3 w-3 shrink-0 text-amber-600" />}
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {e.isDir
                      ? t("{n} 项", { n: e.files })
                      : formatSize(e.size)}
                  </span>
                </div>
              ))
            )}
          </div>
          <div className="hidden w-[38%] shrink-0 flex-col overflow-hidden border-l md:flex" data-zip-preview="">
            {previewLoading ? (
              <div className="flex flex-1 items-center justify-center text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("读取中…")}
              </div>
            ) : preview && previewEntry ? (
              <ZipEntryPreview name={previewEntry.name} content={preview} />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
                <ImageIcon className="h-6 w-6 opacity-40" />
                {t("选中压缩包内的文本或图片可内嵌预览（≤10MB）")}
              </div>
            )}
          </div>
        </div>

        {busy && (
          <div className="flex shrink-0 items-center gap-2 border-t px-4 py-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("正在处理（任务面板可取消）…")}
          </div>
        )}
      </div>
    </div>
  );
}

