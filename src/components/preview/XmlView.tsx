import { useCallback, useEffect, useState } from 'react';

import { XmlTreePanel, type PanelBanner } from './xml/xml-tree';
import { readTextFile, xmlOutline } from '@/lib/api';
import { useT } from '@/lib/LanguageProvider';
import type { FileEntry, XmlOutline } from '@/lib/types';

/**
 * XML 树形预览（v0.57）：数据读取 + 源码懒加载 + 提示条装配。
 *
 * 结构树由后端 `xml_outline` 一次返回；源码态只在用户切过去时走 `read_text_file`，
 * 避免 outline 携带整份 XML（8MB）导致 IPC 放大。预览栏/居中窗/浏览模式共用。
 */
export function XmlView({
  entry,
  onToast,
}: {
  entry: FileEntry;
  onToast?: (message: string) => void;
}) {
  const t = useT();
  const [outline, setOutline] = useState<XmlOutline | null>(null);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<string | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setOutline(null);
    setLoading(true);
    setSource(null);
    setSourceLoading(false);
    setSourceError(undefined);
    xmlOutline(entry.path)
      .then((result) => {
        if (!cancelled) setOutline(result);
      })
      .catch(() => {
        if (!cancelled) {
          setOutline({
            root: null,
            nodeCount: 0,
            truncated: false,
            encoding: 'UTF-8',
            lossy: false,
            issue: { kind: 'io', message: t('XML 读取失败') },
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // 文件内容变化（modified）也要重取；t 只用于兜底错误文案，不参与依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.path, entry.modified]);

  const loadSource = useCallback(() => {
    if (source !== null || sourceLoading) return;
    setSourceLoading(true);
    setSourceError(undefined);
    readTextFile(entry.path)
      .then((result) => setSource(result.text))
      .catch(() => setSourceError(t('源码读取失败')))
      .finally(() => setSourceLoading(false));
  }, [entry.path, source, sourceLoading, t]);

  const issue = outline?.issue;
  const encoding = outline?.encoding ?? 'UTF-8';

  const banners: PanelBanner[] = [];
  if (issue?.kind === 'parse') {
    banners.push({
      kind: 'error',
      text: issue.line
        ? t('XML 不完整 · 第 {line} 行', { line: issue.line })
        : t('XML 不完整'),
      action: t('查看源码'),
    });
  }
  if (outline?.truncated) {
    banners.push({
      kind: 'warn',
      text: t('结构较大，仅显示前 {n} 个节点', { n: '20,000' }),
      action: t('查看源码'),
    });
  }
  if (outline?.root && outline.encoding && outline.encoding !== 'UTF-8') {
    banners.push({ kind: 'info', text: t('已按 {enc} 解码', { enc: outline.encoding }) });
  }
  if (outline?.root && outline.lossy) {
    banners.push({
      kind: 'info',
      text: t('文件含非 {enc} 字节，按近似字符显示', { enc: encoding }),
    });
  }

  // 没有根节点时不再伪造树：二进制 / 超大 / IO 失败都走同一个「无法以树形预览」出口。
  const binaryNotice =
    outline && !outline.root && issue ? { description: issue.message, path: entry.path } : undefined;

  return (
    <div className="h-full w-full" data-testid="preview-xml">
      <XmlTreePanel
        key={`${entry.path}:${entry.modified}`}
        root={outline?.root ?? null}
        fileName={entry.name}
        source={source ?? undefined}
        sourceLoading={sourceLoading}
        sourceError={sourceError}
        encoding={encoding}
        truncated={outline?.truncated ?? false}
        banners={banners}
        hideHeader
        loading={loading}
        binaryNotice={binaryNotice}
        errorLine={issue?.kind === 'parse' ? issue.line : undefined}
        onViewChange={(next) => {
          if (next === 'source') loadSource();
        }}
        onNotify={onToast}
        className="border-l-0"
      />
    </div>
  );
}