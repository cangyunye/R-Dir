import { AlertTriangle, Binary, FileCode2, Info, PanelRightClose, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ContextMenu, type ContextMenuItem } from './context-menu';
import { TreeRowView } from './tree-row';
import { TreeStatusBar } from './tree-status-bar';
import { TreeToolbar } from './tree-toolbar';
import { XmlSourceView } from './xml-source-view';
import {
  EXPAND_ALL_LIMIT,
  allExpandableIds,
  defaultExpanded,
  flattenRows,
  indexTree,
  nodeById,
  nodePath,
  searchHits,
  type TreeRow,
} from '@/lib/xml-tree';
import { useT } from '@/lib/LanguageProvider';
import { cn } from '@/lib/utils';
import { DEFAULT_VIEWPORT_H, ROW_HEIGHT, visibleRange } from '@/lib/virtual-scroll';
import type { XmlNodeWire } from '@/lib/types';

export type PanelBanner = {
  kind: 'warn' | 'error' | 'info';
  text: string;
  /** 传入后右侧出现动作按钮，例如「查看源码」 */
  action?: string;
};

export type XmlTreePanelProps = {
  /** 后端 xml_outline 返回的节点；null = 二进制/读取失败/空 XML */
  root: XmlNodeWire | null;
  fileName?: string;
  /** 源码态文本；由外层在切到源码时懒读，避免 outline 携带整份 XML */
  source?: string;
  sourceLoading?: boolean;
  sourceError?: string;
  encoding?: string;
  /** 结构较大被截断：状态栏追加「已截断」并配琥珀提示 */
  truncated?: boolean;
  banners?: PanelBanner[];
  /** 预览栏/居中窗已有头部时隐藏本组件头部，避免重复文件名 */
  hideHeader?: boolean;
  loading?: boolean;
  /** 非文本文件：不伪造树，给出文本打开出口 */
  binaryNotice?: { description: string; path: string };
  /** 解析中断行号（1 起），源码态高亮 */
  errorLine?: number;
  /** 切到源码时通知外层懒读 readTextFile */
  onViewChange?: (view: 'tree' | 'source') => void;
  onClose?: () => void;
  onNotify?: (message: string) => void;
  className?: string;
};

/**
 * XML 树形预览主体（v0.57）：头部（可选）/ 工具栏 / 提示条 / 树或源码 / 状态栏 / 右键菜单。
 * 数据由 `xml_outline` 提供；本组件只负责索引、扁平化、搜索与交互，不解析原文。
 */
export function XmlTreePanel({
  root,
  fileName = 'XML',
  source,
  sourceLoading = false,
  sourceError,
  encoding = 'UTF-8',
  truncated = false,
  banners = [],
  hideHeader = false,
  loading = false,
  binaryNotice,
  errorLine,
  onViewChange,
  onClose,
  onNotify,
  className,
}: XmlTreePanelProps) {
  const t = useT();
  const indexed = useMemo(() => (root ? indexTree(root) : null), [root]);

  const [view, setView] = useState<'tree' | 'source'>('tree');
  const [expanded, setExpanded] = useState<Set<number>>(() =>
    indexed ? defaultExpanded(indexed.root) : new Set<number>(),
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [nodesOnly, setNodesOnly] = useState(false);
  const [hitIndex, setHitIndex] = useState(0);
  const [menu, setMenu] = useState<{ open: boolean; x: number; y: number; row: TreeRow | null }>({
    open: false,
    x: 0,
    y: 0,
    row: null,
  });

  const containerRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(DEFAULT_VIEWPORT_H);
  const [narrow, setNarrow] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  /** 搜索/跳转后待滚动行：等 rows 更新完再按新行号滚（闭包里的旧 rows 找不到新命中）。 */
  const pendingScrollRef = useRef<string | null>(null);

  // 换文件（root 身份变化）时重置展开/搜索/选中，避免上一份 XML 的状态串到下一份。
  useEffect(() => {
    setExpanded(indexed ? defaultExpanded(indexed.root) : new Set<number>());
    setSelected(null);
    setQuery('');
    setNodesOnly(false);
    setHitIndex(0);
    setMenu((previous) => ({ ...previous, open: false, row: null }));
  }, [indexed]);

  const hits = useMemo(
    () => (indexed ? searchHits(indexed.root, query, nodesOnly) : []),
    [indexed, query, nodesOnly],
  );

  const rows = useMemo(
    () => (indexed ? flattenRows(indexed.root, { expanded, nodesOnly, query }, hits) : []),
    [indexed, expanded, nodesOnly, query, hits],
  );

  useEffect(() => {
    setHitIndex((current) => (hits.length ? Math.min(current, hits.length - 1) : 0));
  }, [hits.length]);

  // 窄抽屉（R-Dir 预览栏默认 360）：工具栏搜索折叠成图标，点开后在第二行展开。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const isNarrow = element.clientWidth > 0 && element.clientWidth < 430;
      setNarrow(isNarrow);
      if (!isNarrow) setSearchOpen(false);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (narrow && query.trim()) setSearchOpen(true);
  }, [narrow, query]);

  // 20k 节点上限下必须虚拟滚动：固定 26px 行高，只渲染可视区 ± 缓冲。
  useEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    setViewportH(tree.clientHeight || DEFAULT_VIEWPORT_H);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setViewportH(tree.clientHeight || DEFAULT_VIEWPORT_H));
    observer.observe(tree);
    return () => observer.disconnect();
  }, [indexed, view]);

  const viewport = useMemo(
    () => visibleRange(rows.length, scrollTop, viewportH),
    [rows.length, scrollTop, viewportH],
  );
  const visibleRows = rows.slice(viewport.start, viewport.end);

  const selection = useMemo(() => {
    if (!selected || !indexed) return null;
    const match = /^e(\d+)(?:a(\d+))?$/.exec(selected);
    if (!match) return null;
    const node = nodeById(indexed.root, Number(match[1]));
    if (!node) return null;
    return { node, attrIndex: match[2] ? Number(match[2]) : null };
  }, [selected, indexed]);

  const statusPath = useMemo(() => {
    if (!selection) return null;
    if (selection.attrIndex == null) return nodePath(selection.node);
    const attr = selection.node.attrs[selection.attrIndex];
    return `${nodePath(selection.node)}${attr ? ` › @${attr.name}` : ''}`;
  }, [selection]);

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        onNotify?.(t('已复制'));
      } catch {
        onNotify?.(t('复制失败，请手动选择'));
      }
    },
    [onNotify],
  );

  const changeView = useCallback(
    (next: 'tree' | 'source') => {
      setView(next);
      onViewChange?.(next);
    },
    [onViewChange],
  );

  /** 选中行滚入视区（搜索/键盘用；虚拟滚动下行可能未挂载，按行号算位置）。 */
  const scrollToRow = useCallback(
    (rowId: string) => {
      const tree = treeRef.current;
      if (!tree) return;
      const index = rows.findIndex((row) => row.rowId === rowId);
      if (index < 0) return;
      const top = index * ROW_HEIGHT;
      const bottom = top + ROW_HEIGHT;
      if (top < tree.scrollTop) tree.scrollTop = top;
      else if (bottom > tree.scrollTop + tree.clientHeight) {
        tree.scrollTop = bottom - tree.clientHeight + 2;
      }
    },
    [rows],
  );

  // rows 更新后再执行待滚动（搜索命中可能刚刚被 forced 展开）。
  useEffect(() => {
    const rowId = pendingScrollRef.current;
    if (!rowId || view !== 'tree') return;
    const frame = requestAnimationFrame(() => {
      scrollToRow(rowId);
      pendingScrollRef.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [rows, view, selected, scrollToRow]);

  const handleQuery = (next: string) => {
    setQuery(next);
    setHitIndex(0);
    const nextHits = indexed ? searchHits(indexed.root, next, nodesOnly) : [];
    const first = nextHits[0]?.rowId ?? null;
    setSelected(first);
    pendingScrollRef.current = first;
  };

  const jump = (delta: number) => {
    if (!hits.length) return;
    const next = (hitIndex + delta + hits.length) % hits.length;
    setHitIndex(next);
    const rowId = hits[next].rowId;
    setSelected(rowId);
    pendingScrollRef.current = rowId;
  };

  const toggleNode = (nodeId: number) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const toggleNodesOnly = () => {
    setNodesOnly((previous) => {
      const next = !previous;
      if (next && selection?.attrIndex != null) setSelected(`e${selection.node.id}`);
      return next;
    });
  };

  const expandAll = () => {
    if (!indexed) return;
    const ids = allExpandableIds(indexed.root);
    setExpanded(new Set(ids.slice(0, EXPAND_ALL_LIMIT)));
    if (ids.length > EXPAND_ALL_LIMIT) onNotify?.(t('已展开前 {n} 个节点', { n: EXPAND_ALL_LIMIT.toLocaleString('zh-CN') }));
  };

  const collapseAll = () => {
    if (!indexed) return;
    setExpanded(new Set([indexed.root.id]));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    const index = rows.findIndex((row) => row.rowId === selected);
    const current = index >= 0 ? rows[index] : null;

    const move = (row: TreeRow | undefined) => {
      if (!row) return;
      setSelected(row.rowId);
      requestAnimationFrame(() => scrollToRow(row.rowId));
    };

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        move(rows[Math.min(rows.length - 1, index + 1)] ?? rows[0]);
        break;
      case 'ArrowUp':
        event.preventDefault();
        move(rows[Math.max(0, index - 1)] ?? rows[0]);
        break;
      case 'Home':
        event.preventDefault();
        move(rows[0]);
        break;
      case 'End':
        event.preventDefault();
        move(rows[rows.length - 1]);
        break;
      case 'ArrowRight':
        if (!current || current.kind !== 'element') return;
        event.preventDefault();
        if (!current.open) toggleNode(current.node.id);
        else move(rows[index + 1]);
        break;
      case 'ArrowLeft':
        if (!current) return;
        event.preventDefault();
        if (current.kind === 'element' && current.open) {
          toggleNode(current.node.id);
        } else if (current.node.parent) {
          move(rows.find((row) => row.rowId === `e${current.node.parent!.id}`));
        }
        break;
      default:
        break;
    }
  };

  const openMenu = (event: React.MouseEvent, row: TreeRow) => {
    event.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    // 根 zoom（--rdir-zoom）下 clientX 已缩放、面板内 left/top 未缩放，按比例折回。
    const scale = container.offsetWidth ? rect.width / container.offsetWidth : 1;
    setSelected(row.rowId);
    setMenu({
      open: true,
      x: (event.clientX - rect.left) / (scale || 1),
      y: (event.clientY - rect.top) / (scale || 1),
      row,
    });
  };

  const menuItems: ContextMenuItem[] = useMemo(() => {
    const row = menu.row;
    if (!row) return [];
    if (row.kind === 'attr') {
      return [
        { id: 'copy-attr-value', label: t('复制属性值'), hint: '⌘C' },
        { id: 'copy-attr-pair', label: t('复制 name=value') },
        { id: 'copy-attr-name', label: t('复制属性名') },
        { id: '__separator__', separator: true },
        { id: 'view-source', label: t('在源码中查看') },
      ];
    }
    return [
      { id: 'copy-tag', label: t('复制标签名'), hint: '⌘C' },
      { id: 'copy-path', label: t('复制节点路径') },
      { id: 'copy-text', label: t('复制文本'), disabled: !row.node.text },
      { id: '__separator__', separator: true },
      { id: 'view-source', label: t('在源码中查看') },
    ];
  }, [menu.row]);

  const handleMenuSelect = (id: string) => {
    const row = menu.row;
    if (!row) return;
    if (id === 'view-source') {
      changeView('source');
      return;
    }
    if (row.kind === 'attr') {
      if (id === 'copy-attr-value') void copy(row.attr.value);
      if (id === 'copy-attr-pair') void copy(`${row.attr.name}="${row.attr.value}"`);
      if (id === 'copy-attr-name') void copy(row.attr.name);
      return;
    }
    if (id === 'copy-tag') void copy(row.node.tag);
    if (id === 'copy-path') void copy(nodePath(row.node, '/'));
    if (id === 'copy-text') void copy(row.node.text);
    requestAnimationFrame(() => treeRef.current?.focus({ preventScroll: true }));
  };

  const orderedBanners = useMemo(() => {
    const priority: Record<PanelBanner['kind'], number> = { error: 0, warn: 1, info: 2 };
    return [...banners].sort((a, b) => priority[a.kind] - priority[b.kind]).slice(0, 2);
  }, [banners]);

  // 源码态定位中断行（XmlSourceView 给滚动容器与错误行挂了 data 属性）。
  useEffect(() => {
    if (view !== 'source' || !errorLine) return;
    const frame = requestAnimationFrame(() => {
      const scroll = containerRef.current?.querySelector<HTMLElement>('[data-xml-source]');
      const error = scroll?.querySelector<HTMLElement>('[data-error-line]');
      if (!scroll || !error) return;
      scroll.scrollTop = Math.max(
        0,
        error.offsetTop - scroll.offsetTop - (scroll.clientHeight - error.offsetHeight) / 2,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [view, errorLine, source]);

  const noMatch = !!indexed && !!query.trim() && hits.length === 0 && !loading;

  return (
    <section
      ref={containerRef}
      className={cn(
        'relative flex h-full flex-col overflow-hidden border-l border-border bg-background text-foreground',
        className,
      )}
      aria-label={t('XML 预览')}
    >
      {!hideHeader ? (
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-2.5">
          <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-xs font-medium" title={fileName}>
            {fileName}
          </span>
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{encoding}</span>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('收起预览')}
              title={t('收起预览')}
              className="flex size-[22px] shrink-0 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <PanelRightClose className="size-[15px]" />
            </button>
          ) : null}
        </header>
      ) : null}

      <div className="shrink-0">
        <TreeToolbar
          view={view}
          onViewChange={changeView}
          query={query}
          onQueryChange={handleQuery}
          hitIndex={hitIndex}
          hitTotal={hits.length}
          onPrevHit={() => jump(-1)}
          onNextHit={() => jump(1)}
          nodesOnly={nodesOnly}
          onToggleNodesOnly={toggleNodesOnly}
          onExpandAll={expandAll}
          onCollapseAll={collapseAll}
          narrow={narrow}
          searchOpen={searchOpen}
          onSearchOpen={() => setSearchOpen(true)}
          onSearchClose={() => setSearchOpen(false)}
        />
      </div>

      {orderedBanners.length ? (
        <div className="grid shrink-0 gap-1 px-2 pt-1">
          {orderedBanners.map((banner) => (
            <div
              key={`${banner.kind}-${banner.text}`}
              className={cn(
                'flex min-h-7 items-center gap-1.5 rounded-[4px] px-2 py-1 text-[11px] leading-4',
                banner.kind === 'warn' && 'bg-[var(--xml-warn-bg)] text-[var(--xml-warn-fg)]',
                banner.kind === 'error' && 'bg-[var(--xml-error-bg)] text-[var(--xml-error-fg)]',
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
        {view === 'source' ? (
          sourceLoading ? (
            <div className="grid h-full place-items-center text-xs text-muted-foreground">
              {t('读取源码…')}
            </div>
          ) : sourceError ? (
            <div className="grid h-full place-items-center px-6 text-center text-xs text-muted-foreground">
              {sourceError}
            </div>
          ) : (
            <XmlSourceView source={source ?? ''} errorLine={errorLine} />
          )
        ) : binaryNotice ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <Binary className="size-6 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('无法以树形预览')}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {binaryNotice.description}
            </p>
            <div className="mt-1 flex gap-2">
              <button
                type="button"
                onClick={() => changeView('source')}
                className="h-[26px] rounded-md bg-primary px-2.5 text-xs text-primary-foreground"
              >
                {t('以文本方式打开')}
              </button>
              <button
                type="button"
                onClick={() => void copy(binaryNotice.path)}
                className="h-[26px] rounded-md border border-border px-2.5 text-xs hover:bg-muted"
              >
                {t('复制文件路径')}
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="py-1.5" aria-hidden>
            {[0, 1, 1, 2, 2, 3, 1, 2].map((depth, index) => (
              <div key={index} className="flex h-[26px] items-center" style={{ paddingLeft: 8 + depth * 14 }}>
                <span
                  className="h-2 animate-pulse rounded-[3px] bg-muted"
                  style={{ width: [92, 128, 74, 150, 108, 86, 132, 64][index] }}
                />
              </div>
            ))}
          </div>
        ) : !indexed ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <FileCode2 className="size-6 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('无法以树形预览')}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {t('没有可显示的元素节点。')}
            </p>
          </div>
        ) : noMatch ? (
          <div className="grid h-full place-items-center gap-2 p-6 text-center">
            <Search className="size-5 text-muted-foreground" />
            <p className="text-[12.5px] font-medium">{t('没有匹配的节点')}</p>
            <p className="max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
              {t('当前视图里没有「{query}」的标签、属性或文本。', { query })}
            </p>
            <button
              type="button"
              onClick={() => handleQuery('')}
              className="mt-1 h-[26px] rounded-md border border-border px-2.5 text-xs hover:bg-muted"
            >
              {t('清除搜索')}
            </button>
          </div>
        ) : (
          <div
            ref={treeRef}
            role="tree"
            aria-label={t('XML 结构树')}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            className="h-full overflow-x-hidden overflow-y-auto pt-1 pb-2 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {viewport.padTop > 0 ? <div style={{ height: viewport.padTop }} /> : null}
            {visibleRows.map((row) => (
              <TreeRowView
                key={row.rowId}
                row={row}
                selected={row.rowId === selected}
                query={query}
                onToggle={toggleNode}
                onSelect={(next) => {
                  setSelected(next.rowId);
                  // 行是 div；点击后把焦点交给树容器，↑↓/←→ 立即可用。
                  treeRef.current?.focus({ preventScroll: true });
                }}
                onContextMenu={openMenu}
              />
            ))}
            {viewport.padBottom > 0 ? <div style={{ height: viewport.padBottom }} /> : null}
          </div>
        )}
      </div>

      <TreeStatusBar
        path={statusPath}
        count={indexed?.count ?? 0}
        depth={indexed?.depth ?? 0}
        encoding={encoding}
        truncated={truncated}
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