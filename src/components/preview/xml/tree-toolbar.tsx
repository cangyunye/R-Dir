import {
  ArrowDown,
  ArrowUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Filter,
  Search,
  X,
} from 'lucide-react';

import { useT } from '@/lib/LanguageProvider';
import { cn } from '@/lib/utils';

export type TreeToolbarProps = {
  view: 'tree' | 'source';
  onViewChange: (view: 'tree' | 'source') => void;
  query: string;
  onQueryChange: (query: string) => void;
  hitIndex: number;
  hitTotal: number;
  onPrevHit: () => void;
  onNextHit: () => void;
  nodesOnly: boolean;
  onToggleNodesOnly: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  /** 窄抽屉（R-Dir 预览栏默认 360）：搜索折叠成图标，点开后在第二行展开 */
  narrow?: boolean;
  searchOpen?: boolean;
  onSearchOpen?: () => void;
  onSearchClose?: () => void;
};

const iconButton =
  'flex size-[22px] shrink-0 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

/** 36px 工具栏：左 视图分段 · 中 搜索（窄抽屉折叠） · 右 展开/收起 + 只看节点 */
export function TreeToolbar({
  view,
  onViewChange,
  query,
  onQueryChange,
  hitIndex,
  hitTotal,
  onPrevHit,
  onNextHit,
  nodesOnly,
  onToggleNodesOnly,
  onExpandAll,
  onCollapseAll,
  narrow = false,
  searchOpen = false,
  onSearchOpen,
  onSearchClose,
}: TreeToolbarProps) {
  const t = useT();
  const showHits = hitTotal > 0;
  const showSearchRow = narrow && searchOpen;

  const searchBox = (autoFocus: boolean) => (
    <div
      className={cn(
        'flex h-6 min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-muted-foreground focus-within:border-ring',
        narrow ? 'max-w-none flex-1' : 'max-w-[220px] flex-1',
      )}
    >
      <Search className="size-3 shrink-0" />
      <input
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder={t('搜索标签、属性或文本')}
        aria-label={t('搜索标签、属性或文本')}
        className="h-5 min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
      />
      {query ? (
        <button
          type="button"
          aria-label={t('清除搜索')}
          onClick={() => onQueryChange('')}
          className="flex size-[18px] shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );

  const hitsBox = showHits ? (
    <div className="flex shrink-0 items-center gap-px font-mono text-[10px] tabular-nums text-muted-foreground">
      <span className="px-1 whitespace-nowrap">
        {hitIndex + 1} / {hitTotal}
      </span>
      <button type="button" onClick={onPrevHit} aria-label={t('上一个匹配')} className={cn(iconButton, 'size-[18px]')}>
        <ArrowUp className="size-3" />
      </button>
      <button type="button" onClick={onNextHit} aria-label={t('下一个匹配')} className={cn(iconButton, 'size-[18px]')}>
        <ArrowDown className="size-3" />
      </button>
    </div>
  ) : null;

  return (
    <div className={cn('relative border-b border-border', showSearchRow ? 'pb-1' : '')}>
      <div className="flex h-9 items-center gap-2 px-2">
        <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5">
          {(['tree', 'source'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => onViewChange(value)}
              className={cn(
                'h-5 rounded-[4px] px-2 text-xs leading-5',
                view === value ? 'bg-[var(--xml-selection)] text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'tree' ? t('树') : t('源码')}
            </button>
          ))}
        </div>

        {!narrow ? searchBox(false) : null}
        {!narrow ? hitsBox : null}

        {narrow ? (
          <button
            type="button"
            onClick={onSearchOpen}
            aria-label={t('搜索')}
            title={t('搜索')}
            className={cn(iconButton, searchOpen && 'bg-muted text-foreground')}
          >
            <Search className="size-[15px]" />
          </button>
        ) : null}

        <span className="min-w-1 flex-1" />

        <button type="button" onClick={onExpandAll} aria-label={t('展开全部')} title={t('展开全部')} className={iconButton}>
          <ChevronsUpDown className="size-[15px]" />
        </button>
        <button type="button" onClick={onCollapseAll} aria-label={t('收起全部')} title={t('收起全部')} className={iconButton}>
          <ChevronsDownUp className="size-[15px]" />
        </button>

        <button
          type="button"
          aria-pressed={nodesOnly}
          onClick={onToggleNodesOnly}
          className={cn(
            'flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px]',
            nodesOnly
              ? 'border-transparent bg-[var(--xml-selection)] text-[var(--xml-selection-bar)]'
              : 'border-border text-muted-foreground hover:border-ring hover:text-foreground',
          )}
        >
          <Filter className="size-3" />
          <span>{t('只看节点')}</span>
        </button>
      </div>

      {showSearchRow ? (
        <div className="flex h-8 items-center gap-2 px-2">
          {searchBox(true)}
          {hitsBox}
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              onSearchClose?.();
            }}
            aria-label={t('关闭搜索')}
            title={t('关闭搜索')}
            className={iconButton}
          >
            <X className="size-[15px]" />
          </button>
        </div>
      ) : null}
    </div>
  );
}