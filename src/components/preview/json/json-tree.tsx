import { AlertTriangle, FileJson2, Info, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ContextMenu, type ContextMenuItem } from '../xml/context-menu';
import { JsonSourceView } from './json-source-view';
import { JsonStatusBar } from './tree-status-bar';
import { JsonToolbar } from './tree-toolbar';
import { JsonTreeRow } from './tree-row';
import {
  EXPAND_ALL_LIMIT,
  ROW_HEIGHT,
  allExpandableIds,
  defaultExpandedJson,
  flattenJson,
  jsonCopySubtree,
  jsonCopyValue,
  nodeById,
  searchJson,
  type IndexedJsonTree,
  type JsonNode,
  type JsonRow,
} from '@/lib/json-tree';
import { useT } from '@/lib/LanguageProvider';
import { hasOpenModalLayer } from '@/lib/modal-stack';
import { cn } from '@/lib/utils';
import { DEFAULT_VIEWPORT_H, visibleRange } from '@/lib/virtual-scroll';

export type JsonPanelBanner = {
  kind: 'warn' | 'error' | 'info';
  text: string;
  /** 右侧动作（例如「查看原文」） */
  action?: string;
};

export type StructuredFormat = 'JSON' | 'YAML' | 'TOML';

export type JsonTreePanelProps = {
  tree: IndexedJsonTree | null;
  source: string;
  pretty: string;
  parseError: string | null;
  /** 顶部标签 / 文案中的格式名；YAML/TOML 复用同一套树与搜索逻辑 */
  format?: StructuredFormat;
  /** 原文态语法：JSON 即时高亮，YAML/TOML 走 hljs */
  sourceLanguage?: 'json' | 'yaml' | 'toml';
  /** 右下角复制动作文案（YAML/TOML 为「复制原文」） */
  copyLabel?: string;
  /** e2e/测试定位；YAML/TOML 分别用 preview-yaml / preview-toml */
  testId?: string;
  banners?: JsonPanelBanner[];
  loading?: boolean;
  failed?: boolean;
  onNotify?: (message: string) => void;
  className?: string;
  /** v0.63 全屏态与工具条切换（缺省 = 不出全屏按钮，如搜索面板内预览） */
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
};

/**
 * JSON 树形预览主体（v0.58）：两行工具条 / 提示条 / 树或原文 / 状态栏 / 右键菜单。
 * 解析与建树在 JsonView 侧完成；本组件只负责展开、搜索过滤、命中跳转与复制。
 */
export function JsonTreePanel({
  tree,
  source,
  pretty,
  parseError,
  format = 'JSON',
  sourceLanguage = 'json',
  copyLabel,
  testId = 'preview-json',
  banners = [],
  loading = false,
  failed = false,
  onNotify,
  className,
  fullscreen = false,
  onToggleFullscreen,
}: JsonTreePanelProps) {
  const t = useT();
  const [view, setView] = useState<'tree' | 'source'>(parseError ? 'source' : 'tree');
  const [expanded, setExpanded] = useState<Set<number>>(() =>
    tree ? defaultExpandedJson(tree.root) : new Set<number>(),
  );
  const [selected, setSelected] = useState<number | null>(tree?.root.id ?? null);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'filter' | 'highlight'>('filter');
  const [hitIndex, setHitIndex] = useState(0);
  const [menu, setMenu] = useState<{ open: boolean; x: number; y: number; node: JsonNode | null }>({
    open: false,
    x: 0,
    y: 0,
    node: null,
  });

  const containerRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(DEFAULT_VIEWPORT_H);
  const [narrow, setNarrow] = useState(false);
  const pendingScrollRef = useRef<number | null>(null);

  // v0.63 全屏快捷键全局生效：浏览列表/网格时（焦点不在面板内）也能 mod+Enter 切换。
  // 弹层（对话框/搜索面板）与打开的菜单让位；其他输入框（地址栏/重命名）里的
  // mod+Enter 不抢键。面板内部的按键由 section 的 onKeyDown 处理并阻止冒泡。
  useEffect(() => {
    if (!onToggleFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (hasOpenModalLayer()) return;
      if (
        document.querySelector(
          '[data-slot="context-menu-content"],[data-slot="dropdown-menu-content"],[data-radix-popper-content-wrapper]',
        )
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      onToggleFullscreen();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onToggleFullscreen]);

  // 换文件 / 重新解析后重置视图状态，避免上一份 JSON 的展开与搜索串进来。
  useEffect(() => {
    setExpanded(tree ? defaultExpandedJson(tree.root) : new Set<number>());
    setSelected(tree?.root.id ?? null);
    setQuery('');
    setMode('filter');
    setHitIndex(0);
    setMenu((previous) => ({ ...previous, open: false, node: null }));
    setView(parseError ? 'source' : 'tree');
    setScrollTop(0);
    if (treeRef.current) treeRef.current.scrollTop = 0;
  }, [tree, parseError, format]);

  const hitResult = useMemo(
    () => (tree ? searchJson(tree.root, query) : { hits: [] as JsonNode[], visible: new Set<number>() }),
    [tree, query],
  );
  const hits = hitResult.hits;
  const hitIds = useMemo(() => new Set(hits.map((hit) => hit.id)), [hits]);

  useEffect(() => {
    setHitIndex((current) => (hits.length ? Math.min(current, hits.length - 1) : 0));
  }, [hits.length]);

  const current = hits[hitIndex] ?? null;
  const filtering = !!query.trim() && mode === 'filter';

  const rows = useMemo(
    () =>
      tree
        ? flattenJson(
            tree.root,
            { expanded, query, mode, current },
            hitResult.visible,
          )
        : [],
    [tree, expanded, query, mode, current, hitResult.visible],
  );

  const selectedNode = useMemo(
    () => (tree && selected !== null ? nodeById(tree.root, selected) : null),
    [tree, selected],
  );

  // 折叠 / 过滤导致选中行被隐藏时，退到最近的可见祖先。
  useEffect(() => {
    if (!tree || selected === null) return;
    if (rows.some((row) => row.node.id === selected)) return;
    let cursor: JsonNode | null = nodeById(tree.root, selected);
    while (cursor && !rows.some((row) => row.node.id === cursor!.id)) cursor = cursor.parent;
    const fallback = cursor ?? rows[0]?.node ?? null;
    if (fallback && fallback.id !== selected) setSelected(fallback.id);
    else if (!fallback) setSelected(null);
  }, [rows, selected, tree]);

  // 窄抽屉：工具条动作收成图标，状态栏隐藏「路径」标签。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => setNarrow(element.clientWidth > 0 && element.clientWidth < 430);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 虚拟滚动：固定 26px 行高，只渲染可视区 ± 缓冲。
  useEffect(() => {
    const element = treeRef.current;
    if (!element) return;
    setViewportH(element.clientHeight || DEFAULT_VIEWPORT_H);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setViewportH(element.clientHeight || DEFAULT_VIEWPORT_H));
    observer.observe(element);
    return () => observer.disconnect();
  }, [tree, view]);

  const viewport = useMemo(
    () => visibleRange(rows.length, scrollTop, viewportH),
    [rows.length, scrollTop, viewportH],
  );
  const visibleRows = rows.slice(viewport.start, viewport.end);

  const scrollToNode = useCallback(
    (nodeId: number) => {
      const element = treeRef.current;
      if (!element) return;
      const index = rows.findIndex((row) => row.node.id === nodeId);
      if (index < 0) return;
      const top = index * ROW_HEIGHT;
      const bottom = top + ROW_HEIGHT;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (bottom > element.scrollTop + element.clientHeight) {
        element.scrollTop = bottom - element.clientHeight + 2;
      }
    },
    [rows],
  );

  useEffect(() => {
    const nodeId = pendingScrollRef.current;
    if (nodeId === null || view !== 'tree') return;
    const frame = requestAnimationFrame(() => {
      scrollToNode(nodeId);
      pendingScrollRef.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [rows, view, selected, scrollToNode]);

  const copy = useCallback(
    async (text: string, doneMessage: string) => {
      try {
        await navigator.clipboard.writeText(text);
        onNotify?.(doneMessage);
      } catch {
        onNotify?.(t('复制失败，请手动选择'));
      }
    },
    [onNotify, t],
  );

  const changeView = (next: 'tree' | 'source') => {
    if (next === 'tree' && !tree) return;
    setView(next);
    if (next === 'source') setScrollTop(0);
  };

  const handleQuery = (next: string) => {
    setQuery(next);
    setHitIndex(0);
    const nextHits = tree ? searchJson(tree.root, next).hits : [];
    const first = nextHits[0]?.id ?? (next.trim() ? null : tree?.root.id ?? null);
    setSelected(first);
    pendingScrollRef.current = first;
  };

  const jump = (delta: number) => {
    if (!hits.length) return;
    const target = (hitIndex + delta + hits.length) % hits.length;
    setHitIndex(target);
    setSelected(hits[target].id);
    pendingScrollRef.current = hits[target].id;
  };

  const toggleNode = (node: JsonNode) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(node.id)) next.delete(node.id);
      else next.add(node.id);
      return next;
    });
  };

  const expandAll = () => {
    if (!tree) return;
    const ids = allExpandableIds(tree.root);
    setExpanded(new Set(ids.slice(0, EXPAND_ALL_LIMIT)));
    if (ids.length > EXPAND_ALL_LIMIT) {
      onNotify?.(t('已展开前 {n} 个节点', { n: EXPAND_ALL_LIMIT.toLocaleString('zh-CN') }));
    }
  };

  const collapseAll = () => {
    if (!tree) return;
    setExpanded(new Set([tree.root.id]));
    if (treeRef.current) treeRef.current.scrollTop = 0;
    setScrollTop(0);
  };

  const copySelected = (kind: 'key' | 'value' | 'path' | 'subtree') => {
    if (!selectedNode) return;
    switch (kind) {
      case 'key':
        if (selectedNode.key !== null) void copy(String(selectedNode.key), t('key 已复制'));
        break;
      case 'value':
        void copy(jsonCopyValue(selectedNode), t('值已复制'));
        break;
      case 'path':
        void copy(selectedNode.path, t('路径已复制'));
        break;
      case 'subtree':
        void copy(jsonCopySubtree(selectedNode), t('子树已复制'));
        break;
    }
  };

  const copyFormatted = () => {
    if (!tree) {
      onNotify?.(
        format === 'JSON'
          ? t('JSON 解析失败，无法格式化')
          : t('{format} 解析失败，无法复制', { format }),
      );
      return;
    }
    void copy(pretty, format === 'JSON' ? t('格式化 JSON 已复制') : t('原文已复制'));
  };

  const moveTo = (row: JsonRow | undefined) => {
    if (!row) return;
    setSelected(row.node.id);
    requestAnimationFrame(() => scrollToNode(row.node.id));
  };

  const openMenu = (event: React.MouseEvent, node: JsonNode) => {
    event.preventDefault();
    event.stopPropagation();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    // 根 zoom（--rdir-zoom）下 clientX 已缩放、面板内 left/top 未缩放，按比例折回。
    const scale = container.offsetWidth ? rect.width / container.offsetWidth : 1;
    setSelected(node.id);
    setMenu({
      open: true,
      x: (event.clientX - rect.left) / (scale || 1),
      y: (event.clientY - rect.top) / (scale || 1),
      node,
    });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      event.stopPropagation();
      searchRef.current?.focus();
      searchRef.current?.select();
      return;
    }
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      searchRef.current?.focus();
      return;
    }

    const index = rows.findIndex((row) => row.node.id === selected);
    const currentRow = index >= 0 ? rows[index] : null;
    const page = Math.max(1, Math.floor(viewportH / ROW_HEIGHT));
    let handled = true;

    switch (event.key) {
      case 'ArrowDown':
        moveTo(rows[Math.min(rows.length - 1, index + 1)] ?? rows[0]);
        break;
      case 'ArrowUp':
        moveTo(rows[Math.max(0, index - 1)] ?? rows[0]);
        break;
      case 'Home':
        moveTo(rows[0]);
        break;
      case 'End':
        moveTo(rows[rows.length - 1]);
        break;
      case 'PageDown':
        moveTo(rows[Math.min(rows.length - 1, index + page)]);
        break;
      case 'PageUp':
        moveTo(rows[Math.max(0, index - page)]);
        break;
      case 'ArrowRight':
        if (!currentRow) return;
        if (currentRow.node.childCount > 0 && !filtering) {
          if (!currentRow.open) toggleNode(currentRow.node);
          else moveTo(rows[index + 1]);
        }
        break;
      case 'ArrowLeft':
        if (!currentRow) return;
        if (!filtering && currentRow.node.childCount > 0 && currentRow.open) {
          toggleNode(currentRow.node);
        } else if (currentRow.node.parent) {
          moveTo(rows.find((row) => row.node.id === currentRow.node.parent!.id));
        }
        break;
      case 'Enter':
        // v0.63 mod+Enter = 全屏切换，交给面板 section 处理（这里不消费）
        if (event.ctrlKey || event.metaKey) {
          handled = false;
          break;
        }
        if (hits.length) jump(event.shiftKey ? -1 : 1);
        else if (currentRow && !filtering) toggleNode(currentRow.node);
        break;
      case 'Escape':
        if (query) {
          handleQuery('');
        } else {
          handled = false;
        }
        break;
      case 'ContextMenu':
        if (currentRow) {
          const treeElement = treeRef.current;
          const container = containerRef.current;
          const rowElement = treeElement?.querySelector<HTMLElement>('[data-node="' + currentRow.node.id + '"]');
          if (treeElement && container && rowElement) {
            const rowRect = rowElement.getBoundingClientRect();
            const containerRect = container.getBoundingClientRect();
            const scale = container.offsetWidth ? containerRect.width / container.offsetWidth : 1;
            setMenu({
              open: true,
              x: (rowRect.left - containerRect.left + 40) / (scale || 1),
              y: (rowRect.top - containerRect.top + 18) / (scale || 1),
              node: currentRow.node,
            });
          }
        }
        break;
      case ' ':
        // 空格是应用级「开/关预览」快捷键，树里不抢。
        handled = false;
        break;
      default:
        handled = false;
    }

    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const menuItems: ContextMenuItem[] = useMemo(() => {
    const node = menu.node;
    if (!node) return [];
    return [
      { id: 'copy-key', label: t('复制 key'), disabled: node.key === null },
      { id: 'copy-value', label: t('复制值') },
      { id: 'copy-path', label: t('复制路径') },
      { id: '__separator__', separator: true },
      { id: 'copy-subtree', label: format === 'JSON' ? t('复制子树为格式化 JSON') : t('复制子树为 JSON') },
      { id: '__separator__', separator: true },
      { id: 'view-source', label: t('在原文中查看') },
    ];
  }, [menu.node, format, t]);

  const handleMenuSelect = (id: string) => {
    const node = menu.node;
    if (!node) return;
    if (id === 'view-source') {
      changeView('source');
      return;
    }
    if (id === 'copy-key') void copy(String(node.key), t('key 已复制'));
    if (id === 'copy-value') void copy(jsonCopyValue(node), t('值已复制'));
    if (id === 'copy-path') void copy(node.path, t('路径已复制'));
    if (id === 'copy-subtree') void copy(jsonCopySubtree(node), t('子树已复制'));
    requestAnimationFrame(() => treeRef.current?.focus({ preventScroll: true }));
  };

  const orderedBanners = useMemo(() => {
    const priority: Record<JsonPanelBanner['kind'], number> = { error: 0, warn: 1, info: 2 };
    return [...banners].sort((a, b) => priority[a.kind] - priority[b.kind]).slice(0, 2);
  }, [banners]);

  const noMatch = !!tree && !!query.trim() && hits.length === 0 && !loading;
  const canTree = !!tree && !parseError;
  const selectedRendered = selected !== null && visibleRows.some((row) => row.node.id === selected);

  return (
    <section
      ref={containerRef}
      data-testid={testId}
      className={cn(
        'json-view relative flex h-full flex-col overflow-hidden bg-background text-foreground',
        className,
      )}
      aria-label={t('{format} 预览', { format })}
      onKeyDown={(event) => {
        // v0.63 全屏切换：mod+Enter（与 v0.55 批量改名/搜索面板全屏键位一致）
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && onToggleFullscreen) {
          event.preventDefault();
          event.stopPropagation();
          onToggleFullscreen();
        }
      }}
    >
      <JsonToolbar
        view={view}
        onViewChange={changeView}
        canTree={canTree}
        query={query}
        onQueryChange={handleQuery}
        searchRef={searchRef}
        total={tree?.count ?? 0}
        hitIndex={hitIndex}
        hitTotal={hits.length}
        onPrevHit={() => jump(-1)}
        onNextHit={() => jump(1)}
        mode={mode}
        onModeChange={(next) => setMode(next)}
        onExpandAll={expandAll}
        onCollapseAll={collapseAll}
        onCopyFormatted={copyFormatted}
        copyLabel={copyLabel}
        compact={narrow}
        fullscreen={fullscreen}
        onToggleFullscreen={onToggleFullscreen}
      />

      {orderedBanners.length ? (
        <div className="grid shrink-0 gap-1 px-2 pt-1">
          {orderedBanners.map((banner) => (
            <div
              key={banner.kind + '-' + banner.text}
              className={cn(
                'flex min-h-7 items-center gap-1.5 rounded-[4px] px-2 py-1 text-[11px] leading-4',
                banner.kind === 'warn' && 'bg-[var(--json-warn-bg)] text-[var(--json-warn-fg)]',
                banner.kind === 'error' && 'bg-[var(--json-error-bg)] text-[var(--json-error-fg)]',
                banner.kind === 'info' && 'bg-muted text-muted-foreground',
              )}
            >
              {banner.kind === 'info' ? (
                <Info className="size-3 shrink-0" />
              ) : (
                <AlertTriangle className="size-3 shrink-0" />
              )}
              <span className="min-w-0 flex-1">{banner.text}</span>
              {banner.action ? (
                <button
                  type="button"
                  onClick={() => changeView('source')}
                  className="shrink-0 text-[11px] underline underline-offset-2"
                >
                  {banner.action}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1">
        {failed ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <FileJson2 className="size-6 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('{format} 读取失败', { format })}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {t('文件可能已被移动、删除，或当前没有读取权限。')}
            </p>
          </div>
        ) : loading ? (
          <div className="py-1.5" aria-hidden>
            {[0, 1, 1, 2, 2, 3, 1, 2].map((depth, index) => (
              <div key={index} className="flex h-[26px] items-center" style={{ paddingLeft: 10 + depth * 16 }}>
                <span
                  className="h-2 animate-pulse rounded-[3px] bg-muted"
                  style={{ width: [92, 128, 74, 150, 108, 86, 132, 64][index] }}
                />
              </div>
            ))}
          </div>
        ) : view === 'source' ? (
          <JsonSourceView source={source} pretty={pretty} parseError={!!parseError} language={sourceLanguage} />
        ) : !tree ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <FileJson2 className="size-6 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('无法以树形预览')}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {t('{format} 解析失败，已切换到原文视图。', { format })}
            </p>
            <button
              type="button"
              onClick={() => changeView('source')}
              className="mt-1 h-[26px] rounded-md border border-border px-2.5 text-xs hover:bg-muted"
            >
              {t('查看原文')}
            </button>
          </div>
        ) : noMatch ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <Search className="size-5 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('没有匹配的键或值')}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {t('换个关键字，或按 Esc 清除搜索')}
            </p>
            <button
              type="button"
              onClick={() => {
                handleQuery('');
                searchRef.current?.focus();
              }}
              className="mt-1 h-[26px] rounded-md border border-border px-2.5 text-xs hover:bg-muted"
            >
              {t('清除搜索')}
            </button>
          </div>
        ) : (
          <div
            ref={treeRef}
            role="tree"
            aria-label={t('{format} 结构树', { format })}
            aria-activedescendant={selectedRendered ? 'jrow-' + selected : undefined}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            className="jv-scroll h-full overflow-x-hidden overflow-y-auto pb-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {viewport.padTop > 0 ? <div style={{ height: viewport.padTop }} /> : null}
            {visibleRows.map((row) => (
              <JsonTreeRow
                key={row.node.id}
                node={row.node}
                open={row.open}
                selected={row.node.id === selected}
                hit={hitIds.has(row.node.id)}
                current={current?.id === row.node.id}
                filtering={filtering}
                query={query}
                formatName={format}
                onToggle={toggleNode}
                onSelect={(node) => {
                  setSelected(node.id);
                  treeRef.current?.focus({ preventScroll: true });
                }}
                onContextMenu={openMenu}
              />
            ))}
            {viewport.padBottom > 0 ? <div style={{ height: viewport.padBottom }} /> : null}
          </div>
        )}
      </div>

      <JsonStatusBar
        path={selectedNode?.path ?? null}
        canCopyKey={selectedNode !== null && selectedNode.key !== null}
        canCopyValue={selectedNode !== null}
        onCopyPath={() => copySelected('path')}
        onCopyKey={() => copySelected('key')}
        onCopyValue={() => copySelected('value')}
        onCopySubtree={() => copySelected('subtree')}
        compact={narrow}
      />

      <ContextMenu
        open={menu.open}
        x={menu.x}
        y={menu.y}
        items={menuItems}
        containerWidth={containerRef.current?.clientWidth ?? 400}
        containerHeight={containerRef.current?.clientHeight ?? 720}
        onSelect={handleMenuSelect}
        onClose={() => {
          setMenu((previous) => ({ ...previous, open: false }));
          treeRef.current?.focus({ preventScroll: true });
        }}
      />
    </section>
  );
}
