import {
  ArrowDown,
  ArrowUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Maximize2,
  Minimize2,
  Search,
  X,
} from 'lucide-react';

import { isMac } from '@/lib/keymap';
import { useT } from '@/lib/LanguageProvider';
import { cn } from '@/lib/utils';

export type JsonToolbarProps = {
  view: 'tree' | 'source';
  onViewChange: (view: 'tree' | 'source') => void;
  canTree: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  total: number;
  hitIndex: number;
  hitTotal: number;
  onPrevHit: () => void;
  onNextHit: () => void;
  mode: 'filter' | 'highlight';
  onModeChange: (mode: 'filter' | 'highlight') => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onCopyFormatted: () => void;
  /** 右下角复制动作文案：JSON = 复制格式化，YAML/TOML = 复制原文 */
  copyLabel?: string;
  compact: boolean;
  /** v0.63 全屏态与切换（缺省 = 不出按钮） */
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
};

const iconBtn =
  'flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40';

function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string; title?: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={option.disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-5 rounded-[4px] px-1.5 text-[11px] leading-5 whitespace-nowrap transition-colors',
            value === option.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
            option.disabled && 'cursor-not-allowed opacity-40',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** 两行工具条：上行搜索 + 计数/命中跳转；下行视图/搜索模式/展开复制。 */
export function JsonToolbar({
  view,
  onViewChange,
  canTree,
  query,
  onQueryChange,
  searchRef,
  total,
  hitIndex,
  hitTotal,
  onPrevHit,
  onNextHit,
  mode,
  onModeChange,
  onExpandAll,
  onCollapseAll,
  onCopyFormatted,
  copyLabel,
  compact,
  fullscreen = false,
  onToggleFullscreen,
}: JsonToolbarProps) {
  const t = useT();
  const trimmed = query.trim();
  const hasHits = hitTotal > 0;

  const countText = !trimmed
    ? t('共 {n} 项', { n: total.toLocaleString('zh-CN') })
    : hasHits
      ? t('共 {n} 项 · 命中 {i}/{total}', {
          n: total.toLocaleString('zh-CN'),
          i: hitIndex + 1,
          total: hitTotal,
        })
      : t('共 {n} 项 · 无命中', { n: total.toLocaleString('zh-CN') });

  const action = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled = false,
    title = label,
  ) => (
    <button
      type="button"
      aria-label={title}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-6 shrink-0 items-center gap-1 rounded-md border border-transparent px-1.5 text-[11px] whitespace-nowrap text-muted-foreground transition-colors',
        'hover:border-border hover:bg-muted hover:text-foreground',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
        'disabled:pointer-events-none disabled:opacity-40',
      )}
    >
      {icon}
      {!compact ? <span>{label}</span> : null}
    </button>
  );

  return (
    <div className="shrink-0 border-b border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pt-1.5 pb-1">
        <div className="jv-search flex h-7 min-w-[140px] flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-muted-foreground focus-within:border-ring">
          <Search className="size-3 shrink-0" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                // mod+Enter 留给全屏切换（冒泡到面板 section），其余 Enter 作命中跳转
                if (event.metaKey || event.ctrlKey) return;
                event.preventDefault();
                event.stopPropagation();
                if (trimmed) (event.shiftKey ? onPrevHit : onNextHit)();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (query) onQueryChange('');
                else event.currentTarget.blur();
              }
            }}
            placeholder={t('搜索键、值…')}
            aria-label={t('搜索键或值')}
            className="h-5 min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground"
            autoComplete="off"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              aria-label={t('清除搜索')}
              title={t('清除搜索')}
              onClick={() => {
                onQueryChange('');
                searchRef.current?.focus();
              }}
              className="flex size-[18px] shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>

        <span
          className={cn(
            'shrink-0 font-mono text-[10.5px] whitespace-nowrap tabular-nums',
            trimmed ? 'text-foreground' : 'text-muted-foreground',
          )}
          aria-live="polite"
        >
          {countText}
        </span>

        <div className="flex shrink-0 items-center gap-px">
          <button
            type="button"
            aria-label={t('上一个命中')}
            title={t('上一个命中（Shift + Enter）')}
            disabled={!hasHits}
            onClick={onPrevHit}
            className={iconBtn}
          >
            <ArrowUp className="size-3" />
          </button>
          <button
            type="button"
            aria-label={t('下一个命中')}
            title={t('下一个命中（Enter）')}
            disabled={!hasHits}
            onClick={onNextHit}
            className={iconBtn}
          >
            <ArrowDown className="size-3" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 px-2 pb-1.5">
        <Segmented
          value={view}
          onChange={onViewChange}
          ariaLabel={t('显示方式')}
          options={[
            { value: 'tree', label: t('树形'), disabled: !canTree },
            { value: 'source', label: t('原文') },
          ]}
        />

        {!compact ? <span className="mx-0.5 h-4 w-px shrink-0 bg-border" aria-hidden /> : null}

        <Segmented
          value={mode}
          onChange={onModeChange}
          ariaLabel={t('搜索方式')}
          options={[
            {
              value: 'filter',
              label: t('过滤'),
              title: t('只显示命中节点与完整祖先链'),
              disabled: !canTree,
            },
            {
              value: 'highlight',
              label: t('全树高亮'),
              title: t('保留完整树结构，仅高亮命中'),
              disabled: !canTree,
            },
          ]}
        />

        <span className="min-w-1 flex-1" />

        {action(t('展开全部'), <ChevronsUpDown className="size-3.5" />, onExpandAll, !canTree)}
        {action(t('折叠全部'), <ChevronsDownUp className="size-3.5" />, onCollapseAll, !canTree)}
        {action(copyLabel ?? t('复制格式化'), <Copy className="size-3.5" />, onCopyFormatted, !canTree)}
        {onToggleFullscreen
          ? action(
              fullscreen ? t('退出全屏') : t('全屏'),
              fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />,
              onToggleFullscreen,
              false,
              `${fullscreen ? t('退出全屏') : t('全屏')}（${isMac ? '⌘↩' : 'Ctrl+↩'}）`,
            )
          : null}
      </div>
    </div>
  );
}
