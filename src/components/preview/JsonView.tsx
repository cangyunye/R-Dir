import { useEffect, useState } from 'react';

import { JsonTreePanel, type JsonPanelBanner } from './json/json-tree';
import { readTextFile } from '@/lib/api';
import { buildJsonTree, parseJsonDocument, type IndexedJsonTree, type JsonParseResult } from '@/lib/json-tree';
import { useT } from '@/lib/LanguageProvider';
import type { FileEntry } from '@/lib/types';

type Loaded =
  | { status: 'loading' }
  | { status: 'failed' }
  | {
      status: 'ready';
      source: string;
      parsed: JsonParseResult;
      tree: IndexedJsonTree | null;
      encoding: string;
      lossy: boolean;
    };

/**
 * JSON 树形预览（v0.58）：read_text_file → 前端解析/建树 → JsonTreePanel。
 * 预览上限 2MB 在 PreviewBody 把关；解析失败回退原文 + 顶部错误条，不阻塞预览栏。
 */
export function JsonView({
  entry,
  onToast,
}: {
  entry: FileEntry;
  onToast?: (message: string) => void;
}) {
  const t = useT();
  const [state, setState] = useState<Loaded>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    readTextFile(entry.path)
      .then((result) => {
        if (cancelled) return;
        const source = result.text.charCodeAt(0) === 0xfeff ? result.text.slice(1) : result.text;
        const parsed = parseJsonDocument(source, {
          jsonc: entry.extension.toLowerCase() === 'jsonc',
        });
        const tree = parsed.ok ? buildJsonTree(parsed.value) : null;
        setState({
          status: 'ready',
          source,
          parsed,
          tree,
          encoding: result.encoding ?? 'UTF-8',
          lossy: result.lossy,
        });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [entry.path, entry.modified, entry.extension]);

  if (state.status === 'loading') {
    return <JsonTreePanel tree={null} source="" pretty="" parseError={null} loading className="border-0" />;
  }
  if (state.status === 'failed') {
    return <JsonTreePanel tree={null} source="" pretty="" parseError={null} failed className="border-0" />;
  }

  const { source, parsed, tree, encoding, lossy } = state;
  const banners: JsonPanelBanner[] = [];

  if (!parsed.ok && parsed.error) {
    const location = parsed.error.line
      ? t('（第 {line} 行，第 {column} 列）', {
          line: parsed.error.line,
          column: parsed.error.column ?? 1,
        })
      : '';
    banners.push({
      kind: 'error',
      text: t('JSON 解析失败：{message}{location}', {
        message: parsed.error.message,
        location,
      }),
      action: t('查看原文'),
    });
  }
  if (tree?.truncated) {
    banners.push({
      kind: 'warn',
      text: t('结构较大，仅显示前 {n} 个节点', { n: '50,000' }),
      action: t('查看原文'),
    });
  }
  // .jsonc 本来就允许注释/尾逗号；只有 .json 严格失败后才提示宽松解析
  if (parsed.relaxed && entry.extension.toLowerCase() !== 'jsonc') {
    banners.push({ kind: 'info', text: t('已按宽松 JSON 解析（忽略注释 / 尾逗号）') });
  }
  if (encoding !== 'UTF-8') {
    banners.push({ kind: 'info', text: t('已按 {enc} 解码', { enc: encoding }) });
  }
  if (lossy) {
    banners.push({
      kind: 'info',
      text: t('文件含非 {enc} 字节，按近似字符显示', { enc: encoding }),
    });
  }

  return (
    <div className="h-full w-full">
      <JsonTreePanel
        tree={tree}
        source={source}
        pretty={parsed.pretty}
        parseError={parsed.error?.message ?? null}
        banners={banners}
        onNotify={onToast}
        className="border-0"
      />
    </div>
  );
}
