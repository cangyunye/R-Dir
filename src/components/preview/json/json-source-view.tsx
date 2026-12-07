import { useMemo } from 'react';

import { MAX_SOURCE_CHARS } from '@/lib/json-tree';
import { highlightJsonSource } from '@/lib/json-source';
import { useT } from '@/lib/LanguageProvider';

export type JsonSourceViewProps = {
  /** 原始文件文本（解析失败时原样展示） */
  source: string;
  /** 解析成功后的格式化文本 */
  pretty: string;
  parseError: boolean;
};

/**
 * 原文态：解析成功显示 pretty JSON（即时正则高亮）；失败显示原始文本（不高亮）。
 * 大于 256KB 只渲染前一段，避免一次性生成过多 span / 文本节点。
 */
export function JsonSourceView({ source, pretty, parseError }: JsonSourceViewProps) {
  const t = useT();
  const text = parseError ? source : pretty;
  const truncated = text.length > MAX_SOURCE_CHARS;
  const shown = truncated ? text.slice(0, MAX_SOURCE_CHARS) : text;
  const html = useMemo(
    () => (parseError ? '' : highlightJsonSource(shown)),
    [parseError, shown],
  );

  return (
    <div data-json-source className="h-full overflow-auto bg-background px-3 py-2">
      {parseError ? (
        <pre className="m-0 font-mono text-xs leading-5 whitespace-pre text-foreground">{shown}</pre>
      ) : (
        <pre
          className="json-source m-0 font-mono text-xs leading-5 whitespace-pre text-foreground"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
      {truncated ? (
        <div className="mt-2 border-t border-border pt-1.5 text-[10px] text-muted-foreground">
          {t('原文较大，仅显示前 256 KB；完整内容请用外部应用打开。')}
        </div>
      ) : null}
    </div>
  );
}
