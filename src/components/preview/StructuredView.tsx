import { useEffect, useState } from 'react';

import { JsonTreePanel, type JsonPanelBanner, type StructuredFormat } from './json/json-tree';
import { readTextFile } from '@/lib/api';
import { buildConfigTree, parseTomlDocument, parseYamlDocument, type ConfigParseResult } from '@/lib/config-tree';
import {
  buildJsonTree,
  parseJsonDocument,
  type IndexedJsonTree,
  type JsonParseResult,
} from '@/lib/json-tree';
import { useT } from '@/lib/LanguageProvider';
import type { FileEntry } from '@/lib/types';

export type StructuredKind = 'json' | 'yaml' | 'toml';

type Parsed = JsonParseResult | ConfigParseResult;

type Loaded =
  | { status: 'loading' }
  | { status: 'failed' }
  | {
      status: 'ready';
      source: string;
      parsed: Parsed;
      tree: IndexedJsonTree | null;
      encoding: string;
      lossy: boolean;
    };

const FORMAT_LABEL: Record<StructuredKind, StructuredFormat> = {
  json: 'JSON',
  yaml: 'YAML',
  toml: 'TOML',
};

/**
 * 结构化文本预览（v0.58 JSON / v0.61 YAML、TOML）：
 * read_text_file → 前端解析/建树 → JsonTreePanel（树形折叠、搜索过滤/高亮、原文切换）。
 * 预览上限 2MB 在 PreviewBody 把关；解析失败回退原文 + 顶部错误条，不阻塞预览栏。
 */
export function StructuredView({
  entry,
  format,
  onToast,
}: {
  entry: FileEntry;
  format: StructuredKind;
  onToast?: (message: string) => void;
}) {
  const t = useT();
  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const label = FORMAT_LABEL[format];

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    readTextFile(entry.path)
      .then((result) => {
        if (cancelled) return;
        const source = result.text.charCodeAt(0) === 0xfeff ? result.text.slice(1) : result.text;
        let parsed: Parsed;
        let tree: IndexedJsonTree | null = null;

        if (format === 'json') {
          parsed = parseJsonDocument(source, {
            jsonc: entry.extension.toLowerCase() === 'jsonc',
          });
          tree = parsed.ok ? buildJsonTree(parsed.value) : null;
        } else {
          parsed = format === 'yaml' ? parseYamlDocument(source) : parseTomlDocument(source);
          tree = parsed.ok ? buildConfigTree(parsed.value) : null;
        }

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
  }, [entry.path, entry.modified, entry.extension, format]);

  const testId = 'preview-' + format;

  if (state.status === 'loading') {
    return (
      <JsonTreePanel
        tree={null}
        source=""
        pretty=""
        parseError={null}
        format={label}
        testId={testId}
        loading
        className="border-0"
      />
    );
  }
  if (state.status === 'failed') {
    return (
      <JsonTreePanel
        tree={null}
        source=""
        pretty=""
        parseError={null}
        format={label}
        testId={testId}
        failed
        className="border-0"
      />
    );
  }

  const { source, parsed, tree, encoding, lossy } = state;
  const pretty = 'pretty' in parsed ? parsed.pretty : source;
  const banners: JsonPanelBanner[] = [];
  const fileExt = entry.extension.toLowerCase();

  if (!parsed.ok && parsed.error) {
    const location = parsed.error.line
      ? t('（第 {line} 行，第 {column} 列）', {
          line: parsed.error.line,
          column: parsed.error.column ?? 1,
        })
      : '';
    banners.push({
      kind: 'error',
      text: t('{format} 解析失败：{message}{location}', {
        format: label,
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
  if (format === 'json' && 'relaxed' in parsed && parsed.relaxed && fileExt !== 'jsonc') {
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
        pretty={pretty}
        parseError={parsed.error?.message ?? null}
        format={label}
        sourceLanguage={format}
        copyLabel={format === 'json' ? undefined : t('复制原文')}
        testId={testId}
        banners={banners}
        onNotify={onToast}
        className="border-0"
      />
    </div>
  );
}

/** JSON 树形预览（v0.58） */
export function JsonView({
  entry,
  onToast,
}: {
  entry: FileEntry;
  onToast?: (message: string) => void;
}) {
  return <StructuredView entry={entry} format="json" onToast={onToast} />;
}

/** YAML 树形预览（v0.61，含多文档） */
export function YamlView({
  entry,
  onToast,
}: {
  entry: FileEntry;
  onToast?: (message: string) => void;
}) {
  return <StructuredView entry={entry} format="yaml" onToast={onToast} />;
}

/** TOML 树形预览（v0.61） */
export function TomlView({
  entry,
  onToast,
}: {
  entry: FileEntry;
  onToast?: (message: string) => void;
}) {
  return <StructuredView entry={entry} format="toml" onToast={onToast} />;
}
