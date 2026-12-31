/**
 * 预览内容分发（v0.28.0）：FileEntry → 原图 / 文本 / 首页缩略图卡 / 信息卡。
 * 预览栏与图文浏览模式共用；entry 为 null 显示占位提示。
 * v0.42 未知类型试探（text-probe）：本地未知/乱写/无扩展名由 TextProbe 做内容探测
 * （嗅探优先：图片路由原图查看器，文本走 TextView，二进制回信息卡）。
 */
import { Image as ImageIcon } from "lucide-react";
import { DocCard } from "./DocCard";
import { InfoCard, OversizedImage } from "./InfoCard";
import { TextProbe } from "./TextProbe";
import { ArchiveInline, type ArchiveUiProps } from "./ArchiveInline";
import {
  ARCHIVE_INLINE_MAX_BYTES,
  PREVIEW_IMAGE_MAX_BYTES,
  PREVIEW_SHEET_MAX_BYTES,
  PREVIEW_TEXT_MAX_BYTES,
  PREVIEW_XML_MAX_BYTES,
  PREVIEW_JSON_MAX_BYTES,
  PREVIEW_CONFIG_MAX_BYTES,
  previewKindOf,
  IDENTITY_TRANSFORM,
  type ImageTransform,
  type PreviewFitMode,
} from "@/lib/preview";
import { browsableArchiveOf } from "@/lib/filekind";
import type { FileEntry } from "@/lib/types";
import { useT } from "@/lib/LanguageProvider";
import { ImageView, type ImageWheelMode } from "./ImageView";
import { SheetView } from "./SheetView";
import { TextView } from "./TextView";
import { XmlView } from "./XmlView";
import { JsonView } from "./JsonView";
import { TomlView, YamlView } from "./StructuredView";

function Placeholder() {
  const t = useT();
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-muted-foreground"
      data-testid="preview-placeholder"
    >
      <ImageIcon size={40} className="opacity-40" />
      <div className="text-xs">{t("选择一个文件以预览")}</div>
      <div className="text-[10px]">{t("方向键或点选切换，Esc 取消选择")}</div>
    </div>
  );
}

export function PreviewBody({
  entry,
  onOpenExternal,
  archiveUi,
  onImageNaturalSize,
  imageTransform = IDENTITY_TRANSFORM,
  imageFitMode = "contain",
  imageZoomScale,
  onImageZoomScaleChange,
  imageWheelMode,
  onToast,
  structuredFullscreen,
  onToggleStructuredFullscreen,
}: {
  entry: FileEntry | null;
  /** 远程文件信息卡上的「下载并打开 / 浏览器打开」按钮（与双击同一条链路） */
  onOpenExternal?: (path: string) => void;
  /** v0.54 压缩包查看插件（App 侧按 zip/tar + 插件开关 + 体积装配；缺省 = 信息卡） */
  archiveUi?: ArchiveUiProps;
  /** v0.54 居中大窗图片自适应：原图加载后回报自然宽高（仅 image 分支透传；未传 = 不上报） */
  onImageNaturalSize?: (size: { w: number; h: number } | null) => void;
  /** v0.54.1 浏览模式：显示变换（旋转/镜像，工具条下发）；缺省 = 无变换 */
  imageTransform?: ImageTransform;
  /** v0.54.1 浏览模式：适配模式（工具条下发）；缺省 contain */
  imageFitMode?: PreviewFitMode;
  /** v0.54.1 浏览模式：受控缩放倍率（键盘 −/+ 下发）与回调 */
  imageZoomScale?: number;
  onImageZoomScaleChange?: (z: number) => void;
  /** v0.73.1 浏览模式滚轮分工（Ctrl+滚轮才缩放）；缺省 = ImageView 默认普通滚轮缩放 */
  imageWheelMode?: ImageWheelMode;
  /** v0.55 操作反馈（表格复制成功等；App.flashClipboardTip 下发） */
  onToast?: (text: string) => void;
  /** v0.63 JSON/YAML/TOML 全屏态与切换（仅结构化预览分支透传；缺省 = 不出全屏按钮） */
  structuredFullscreen?: boolean;
  onToggleStructuredFullscreen?: () => void;
}) {
  if (!entry) return <Placeholder />;
  const kind = previewKindOf(entry);
  switch (kind) {
    case "image":
      return entry.size > PREVIEW_IMAGE_MAX_BYTES ? (
        <OversizedImage entry={entry} />
      ) : (
        <ImageView
          path={entry.path}
          mtime={entry.modified}
          className="h-full w-full"
          fallback={<InfoCard entry={entry} onOpenExternal={onOpenExternal} />}
          onNaturalSize={onImageNaturalSize}
          transform={imageTransform}
          fitMode={imageFitMode}
          zoomScale={imageZoomScale}
          onZoomScaleChange={onImageZoomScaleChange}
          wheelMode={imageWheelMode}
        />
      );
    case "text":
      return entry.size > PREVIEW_TEXT_MAX_BYTES ? (
        <InfoCard entry={entry} onOpenExternal={onOpenExternal} />
      ) : (
        <TextView path={entry.path} mtime={entry.modified} size={entry.size} className="h-full w-full" />
      );
    case "text-probe":
      // v0.42 未知类型：内容探测路由（图片/文本/二进制/超大），门槛判定在 TextProbe 内
      return (
        <TextProbe
          entry={entry}
          onOpenExternal={onOpenExternal}
          onImageNaturalSize={onImageNaturalSize}
          imageWheelMode={imageWheelMode}
        />
      );
    case "xml":
      // v0.57 XML 树形预览：后端 xml_outline 只读解析；8MB 前守卫回信息卡（后端同上限）
      return entry.size > PREVIEW_XML_MAX_BYTES ? (
        <InfoCard entry={entry} onOpenExternal={onOpenExternal} />
      ) : (
        <XmlView entry={entry} onToast={onToast} />
      );
    case "json":
      // v0.58 JSON 树形预览：前端解析建树；2MB 前守卫回信息卡
      return entry.size > PREVIEW_JSON_MAX_BYTES ? (
        <InfoCard entry={entry} onOpenExternal={onOpenExternal} />
      ) : (
        <JsonView
          entry={entry}
          onToast={onToast}
          fullscreen={structuredFullscreen}
          onToggleFullscreen={onToggleStructuredFullscreen}
        />
      );
    case "yaml":
    case "toml":
      // v0.61 YAML / TOML 树形预览：前端解析建树；2MB 前守卫回信息卡
      return entry.size > PREVIEW_CONFIG_MAX_BYTES ? (
        <InfoCard entry={entry} onOpenExternal={onOpenExternal} />
      ) : kind === "yaml" ? (
        <YamlView
          entry={entry}
          onToast={onToast}
          fullscreen={structuredFullscreen}
          onToggleFullscreen={onToggleStructuredFullscreen}
        />
      ) : (
        <TomlView
          entry={entry}
          onToast={onToast}
          fullscreen={structuredFullscreen}
          onToggleFullscreen={onToggleStructuredFullscreen}
        />
      );
    case "sheet":
      // v0.55 表格预览：calamine 只读解析，仅表格内容；50MB 前守卫回信息卡
      return entry.size > PREVIEW_SHEET_MAX_BYTES ? (
        <InfoCard entry={entry} onOpenExternal={onOpenExternal} />
      ) : (
        <SheetView
          path={entry.path}
          className="h-full w-full"
          onToast={onToast}
          onOpenExternal={onOpenExternal}
        />
      );
    case "doc":
      return <DocCard entry={entry} />;
    default:
      // v0.54 压缩包查看：zip/tar 系且插件开启 → 小体积内嵌只读浏览 / 大体积信息卡
      // 带「打开浏览窗口」；rar / 7z 维持信息卡（archiveUi 由 App 按 browsable 装配）
      if (archiveUi && !entry.is_dir && browsableArchiveOf(entry.name)) {
        return (
          <ArchiveInline
            key={entry.path}
            entry={entry}
            ui={archiveUi}
            big={entry.size > ARCHIVE_INLINE_MAX_BYTES}
          />
        );
      }
      return <InfoCard entry={entry} onOpenExternal={onOpenExternal} />;
  }
}
