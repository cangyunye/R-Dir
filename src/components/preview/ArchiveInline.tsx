/**
 * 压缩包查看内嵌卡（v0.54，预览栏 archive 分支）：
 * - 小 zip（≤ ARCHIVE_INLINE_MAX_BYTES）：只读浏览——zip:// 目录导航（面包屑/上级）
 *   + 条目列表 + 点击文件内嵌预览（≤10MB 文本/图片）+ 全部解压 + 「在窗口中打开」
 * - 大 zip（big）：紧凑信息卡 + 「打开浏览窗口」按钮
 * 编辑（删/加）只在浏览窗口提供，内嵌卡保持只读。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Download,
  FileArchive,
  Folder,
  File as FileIcon,
  Loader2,
  Lock,
  Unlock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/LanguageProvider";
import { formatSize } from "@/lib/format";
import {
  extractArchive,
  zipList,
  zipReadFile,
  type ZipEntry,
  type ZipFileContent,
} from "@/lib/api";
import type { ArchiveUiActions } from "./archiveUi";
import { ZipEntryPreview } from "./ZipEntryPreview";

export interface ArchiveUiProps extends ArchiveUiActions {
  /** true = 超 16MB：只渲染「打开浏览窗口」紧凑卡 */
  big: boolean;
  /** 打开全功能浏览窗口 */
  onOpenBrowse: () => void;
}

const isPasswordErr = (msg: string) => msg === "NEED_PASSWORD" || msg === "WRONG_PASSWORD";

export function ArchiveInline({ entry, ui, big }: { entry: FileEntryImport; ui: ArchiveUiProps; big: boolean }) {
  const t = useT();

  if (big) {
    return (
      <div
        data-archive-inline=""
        className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center"
      >
        <FileArchive className="h-10 w-10 text-muted-foreground opacity-50" />
        <div className="text-xs text-muted-foreground">
          {t("{name}（{size}）", { name: entry.name, size: formatSize(entry.size) })}
        </div>
        <button
          type="button"
          data-archive-open-browse=""
          onClick={ui.onOpenBrowse}
          className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs hover:bg-accent"
        >
          <FileArchive className="h-3.5 w-3.5" /> {t("打开浏览窗口")}
        </button>
      </div>
    );
  }
  return <InlineBrowser entry={entry} ui={ui} />;
}

type FileEntryImport = {
  name: string;
  path: string;
  size: number;
};

/** 只读内嵌浏览器（与 ZipBrowseDialog 同一套 zipList/zipReadFile 交互，砍掉编辑） */
function InlineBrowser({ entry, ui }: { entry: FileEntryImport; ui: ArchiveUiProps }) {
  const t = useT();
  const [dir, setDir] = useState("");
  const [listing, setListing] = useState<Awaited<ReturnType<typeof zipList>> | null>(null);
  const [loading, setLoading] = useState(true);
  const pwRef = useRef<string | null>(null);
  const [pwAsk, setPwAsk] = useState<null | { wrong: boolean }>(null);
  const [pwInput, setPwInput] = useState("");
  const [preview, setPreview] = useState<{ entry: ZipEntry; content: ZipFileContent } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    (d: string, pw?: string | null) => {
      setLoading(true);
      zipList(entry.path, d, pw ?? undefined)
        .then((l) => {
          pwRef.current = pw ?? pwRef.current;
          setPwAsk(null);
          setListing(l);
          setLoading(false);
        })
        .catch((e) => {
          const msg = String(e);
          setLoading(false);
          if (isPasswordErr(msg)) setPwAsk({ wrong: msg === "WRONG_PASSWORD" || !!pw });
          else ui.onError(msg);
        });
    },
    [entry.path, ui],
  );

  useEffect(() => {
    load("", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enter = (d: string) => {
    setDir(d);
    setPreview(null);
    load(d, pwRef.current);
  };

  const openEntry = (e: ZipEntry) => {
    if (e.isDir) {
      enter(dir ? `${dir}/${e.name}` : e.name);
      return;
    }
    setPreviewLoading(true);
    setPreview(null);
    zipReadFile(entry.path, e.index, pwRef.current ?? undefined)
      .then((content) => {
        setPreview({ entry: e, content });
        setPreviewLoading(false);
      })
      .catch((err) => {
        const msg = String(err);
        setPreviewLoading(false);
        if (isPasswordErr(msg)) setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
        else if (msg === "ARCHIVE_FILE_TOO_BIG") ui.onError(t("该条目超过 {size}，可解压后查看", { size: "10MB" }));
        else ui.onError(msg);
      });
  };

  const extractAll = async () => {
    if (!ui.targetDir) return;
    setBusy(true);
    let overwrite = false;
    for (;;) {
      try {
        const out = await extractArchive(entry.path, ui.targetDir, "smart", pwRef.current ?? undefined, overwrite);
        setBusy(false);
        ui.onRefreshTarget();
        ui.onNotify(t("已解压到 {name}（{n} 项）", { name: out.dest.split(/[\\/]/).pop() ?? "", n: out.files }));
        return;
      } catch (e) {
        const msg = String(e);
        if (isPasswordErr(msg)) {
          setBusy(false);
          setPwAsk({ wrong: msg === "WRONG_PASSWORD" });
          return;
        }
        if (msg.startsWith("EXTRACT_CONFLICT|")) {
          const destName = msg.slice("EXTRACT_CONFLICT|".length) || entry.name.replace(/\.[^.]+$/, "");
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

  const crumbs = dir ? dir.split("/") : [];

  return (
    <div data-archive-inline="" className="flex h-full flex-col">
      {/* 头部：元信息 + 全部解压 + 打开窗口 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b px-3 py-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate tabular-nums text-muted-foreground">
          {listing
            ? t("{n} 项 · {size}", { n: listing.totalFiles, size: formatSize(listing.totalBytes) })
            : ""}
        </span>
        {listing?.encrypted && (
          <span className="flex shrink-0 items-center gap-1 text-[10px] text-amber-600">
            <Lock className="h-3 w-3" /> {t("加密")}
          </span>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void extractAll()}
          className="flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-muted disabled:opacity-40"
        >
          <Download className="h-3 w-3" /> {t("全部解压")}
        </button>
        <button
          type="button"
          data-archive-open-browse=""
          onClick={ui.onOpenBrowse}
          title={t("打开浏览窗口")}
          className="flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-muted"
        >
          <FileArchive className="h-3 w-3" /> {t("窗口")}
        </button>
      </div>

      {/* 面包屑 */}
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1 text-[11px]">
        <button
          type="button"
          disabled={!dir}
          onClick={() => enter(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "")}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent disabled:opacity-40"
          title={t("上级目录")}
        >
          <ArrowUp className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => enter("")}
          className={cn("rounded px-1 py-0.5 hover:bg-accent", !dir && "bg-accent font-medium")}
        >
          {entry.name}
        </button>
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-1">
            <span className="text-muted-foreground">/</span>
            <button
              type="button"
              onClick={() => enter(crumbs.slice(0, i + 1).join("/"))}
              className={cn("rounded px-1 py-0.5 hover:bg-accent", i === crumbs.length - 1 && "bg-accent font-medium")}
            >
              {c}
            </button>
          </span>
        ))}
      </div>

      {/* 密码行 */}
      {pwAsk && (
        <div className="flex shrink-0 items-center gap-2 bg-amber-500/10 px-3 py-1.5 text-[11px]">
          <Lock className="h-3 w-3 text-amber-600" />
          <span className="min-w-0 flex-1">{pwAsk.wrong ? t("密码错误，请重试") : t("此压缩包已加密，输入密码查看内容")}</span>
          <input
            data-archive-password=""
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pwInput) {
                load(dir, pwInput);
                setPwInput("");
              }
            }}
            className="h-5 w-32 rounded border bg-transparent px-1.5 outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (pwInput) {
                load(dir, pwInput);
                setPwInput("");
              }
            }}
            className="flex items-center gap-1 rounded border px-1.5 py-0.5 hover:bg-muted"
          >
            <Unlock className="h-3 w-3" /> {t("解锁")}
          </button>
        </div>
      )}

      {/* 列表 + 内嵌预览 */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5" data-archive-list="">
        {loading ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("读取中…")}
          </div>
        ) : (
          (listing?.entries ?? [])
            .slice()
            .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)))
            .map((e) => (
              <div
                key={`${e.name}:${e.index}`}
                data-archive-row=""
                onClick={() => openEntry(e)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-accent",
                  preview?.entry.name === e.name && !e.isDir && "bg-accent",
                )}
              >
                {e.isDir ? (
                  <Folder className="h-3 w-3 shrink-0 text-muted-foreground" />
                ) : (
                  <FileIcon className="h-3 w-3 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {e.isDir ? t("{n} 项", { n: e.files }) : formatSize(e.size)}
                </span>
              </div>
            ))
        )}
      </div>
      {(previewLoading || preview) && (
        <div className="h-2/5 shrink-0 overflow-hidden border-t">
          {previewLoading ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("读取中…")}
            </div>
          ) : preview ? (
            <ZipEntryPreview name={preview.entry.name} content={preview.content} />
          ) : null}
        </div>
      )}
    </div>
  );
}
