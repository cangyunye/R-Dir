/**
 * zip 条目内嵌预览（v0.54）：zipReadFile 读出的 base64 内容按扩展名分流
 * 图片（data URL 原图）/ 文本（UTF-8 解码）；其余类型由调用方提示可解压查看。
 */
import { useMemo } from "react";
import { useT } from "@/lib/LanguageProvider";
import { formatSize } from "@/lib/format";
import type { ZipFileContent } from "@/lib/api";

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  avif: "image/avif",
};

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function ZipEntryPreview({ name, content }: { name: string; content: ZipFileContent }) {
  const t = useT();
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const mime = IMAGE_MIME[ext];
  const text = useMemo(() => {
    if (mime) return null;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(base64ToBytes(content.base64));
    } catch {
      return null;
    }
  }, [content.base64, mime]);

  if (mime) {
    return (
      <div className="flex h-full w-full items-center justify-center overflow-auto p-2">
        <img
          src={`data:${mime};base64,${content.base64}`}
          alt={name}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    );
  }
  if (text !== null) {
    return (
      <pre
        data-testid="zip-entry-text"
        className="h-full w-full overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-relaxed"
      >
        {text}
      </pre>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center text-xs text-muted-foreground">
      {t("该类型不支持内嵌预览，可解压后查看（{size}）", { size: formatSize(content.size) })}
    </div>
  );
}
