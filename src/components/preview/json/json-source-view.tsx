import { useEffect, useMemo, useState } from 'react';

import { MAX_SOURCE_CHARS } from '@/lib/json-tree';
import { highlightJsonSource } from '@/lib/json-source';
import { highlightCode } from '@/lib/highlight';
import { useT } from '@/lib/LanguageProvider';

export type SourceLanguage = 'json' | 'yaml' | 'toml';

export type JsonSourceViewProps = {
  /** 原始文件文本（解析失败时原样展示） */
  source: string;
  /** 解析成功后的格式化文本（仅 JSON 使用） */
  pretty: string;
  parseError: boolean;
  /** 原文语法：JSON 走即时正则高亮；YAML/TOML 走 hljs 渐进高亮 */
  language?: SourceLanguage;
};

/**
 * 原文态：JSON 解析成功显示 pretty JSON（即时正则高亮）；
 * YAML/TOML 显示原始文本（hljs 渐进高亮，失败回退纯文本）；
 * 解析失败时一律显示原始文本，不猜格式。
 * 大于 256KB 只渲染前一段，避免一次性生成过多 span / 文本节点。
 */
export function JsonSourceView({ source, pretty, parseError, language = 'json' }: JsonSourceViewProps) {
  const t = useT();
  const isJson = language === 'json';
  const text = isJson && !parseError ? pretty : source;
  const truncated = text.length > MAX_SOURCE_CHARS;
  const shown = truncated ? text.slice(0, MAX_SOURCE_CHARS) : text;

  const jsonHtml = useMemo(
    () => (isJson && !parseError ? highlightJsonSource(shown) : ''),
    [isJson, parseError, shown],
  );

  const [codeHtml, setCodeHtml] = useState<string | null>(null);
  useEffect(() => {
    setCodeHtml(null);
    if (isJson || parseError) return;
    let cancelled = false;
    const lang = language === 'yaml' ? 'yaml' : 'ini';
    highlightCode(shown, lang).then((html) => {
      if (!cancelled) setCodeHtml(html);
    });
    return () => {
      cancelled = true;
    };
  }, [isJson, parseError, language, shown]);

  const preClass = 'json-source m-0 font-mono text-xs leading-5 whitespace-pre text-foreground';

  return (
    <div data-json-source data-source-lang={language} className="h-full overflow-auto bg-background px-3 py-2">
      {parseError ? (
        <pre className={preClass}>{shown}</pre>
      ) : isJson ? (
        <pre
          className={preClass}
          dangerouslySetInnerHTML={{ __html: jsonHtml }}
        />
      ) : codeHtml ? (
        <pre
          className={preClass + ' codehl'}
          dangerouslySetInnerHTML={{ __html: codeHtml }}
        />
      ) : (
        <pre className={preClass}>{shown}</pre>
      )}
      {truncated ? (
        <div className="mt-2 border-t border-border pt-1.5 text-[10px] text-muted-foreground">
          {t('原文较大，仅显示前 256 KB；完整内容请用外部应用打开。')}
        </div>
      ) : null}
    </div>
  );
}
