import { ChevronRight } from 'lucide-react';
import { memo } from 'react';

import { useT } from '@/lib/LanguageProvider';

import {
  BASE_PAD,
  CHEVRON,
  CHEVRON_GAP,
  INDENT,
  ROW_HEIGHT,
  highlightRanges,
  type TreeRow,
} from '@/lib/xml-tree';
import { cn } from '@/lib/utils';

const LEAF_SNIPPET_MAX = 40;

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightRanges(text, query).map((part, index) =>
        part.hit ? (
          <mark
            key={index}
            className="rounded-[2px] bg-[var(--xml-hit-bg)] text-[var(--xml-hit-fg)]"
          >
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

export type TreeRowProps = {
  row: TreeRow;
  selected: boolean;
  query: string;
  onToggle: (nodeId: number) => void;
  onSelect: (row: TreeRow) => void;
  onContextMenu: (event: React.MouseEvent, row: TreeRow) => void;
};

/**
 * 一行 = 26px。元素行带 chevron（叶子留空位保持对齐）；
 * 属性行缩进比所属元素多一层、无 chevron、以淡色 @ 开头。
 */
export const TreeRowView = memo(function TreeRowView({
  row,
  selected,
  query,
  onToggle,
  onSelect,
  onContextMenu,
}: TreeRowProps) {
  const t = useT();

  if (row.kind === 'attr') {
    const { attr, node } = row;
    const isNamespaced = attr.name === 'xmlns' || attr.name.startsWith('xmlns:');
    return (
      <div
        role="treeitem"
        aria-selected={selected}
        aria-level={node.depth + 2}
        data-row={row.rowId}
        tabIndex={-1}
        onClick={() => onSelect(row)}
        onContextMenu={(event) => onContextMenu(event, row)}
        className={cn(
          'relative flex items-center pr-2 font-mono text-xs whitespace-nowrap',
          'text-[var(--xml-text)] hover:bg-muted',
          selected && 'bg-[var(--xml-selection)] before:absolute before:top-0 before:left-0 before:h-full before:w-[2px] before:bg-[var(--xml-selection-bar)]',
        )}
        style={{ height: ROW_HEIGHT, paddingLeft: BASE_PAD + (node.depth + 1) * INDENT }}
      >
        <span className="min-w-0 flex-1 truncate">
          <span className="text-[var(--xml-punct)]">@</span>
          <span className={isNamespaced ? 'text-muted-foreground' : 'text-[var(--xml-attr)]'}>
            <Marked text={attr.name} query={query} />
          </span>
          <span className="text-[var(--xml-punct)]">=</span>
          <span
            className={cn(
              'inline-block max-w-[45%] overflow-hidden align-bottom text-ellipsis whitespace-nowrap',
              isNamespaced ? 'text-muted-foreground' : 'text-[var(--xml-value)]',
            )}
            title={attr.value}
          >
            <span className="text-[var(--xml-punct)]">&quot;</span>
            <Marked text={attr.value} query={query} />
            <span className="text-[var(--xml-punct)]">&quot;</span>
          </span>
        </span>
      </div>
    );
  }

  const { node, open } = row;
  const hasChildren = node.children.length > 0;
  const expandable = hasChildren || node.attrs.length > 0;
  const snippet =
    node.text.length > LEAF_SNIPPET_MAX ? `${node.text.slice(0, LEAF_SNIPPET_MAX)}…` : node.text;

  return (
    <div
      role="treeitem"
      aria-selected={selected}
      aria-level={node.depth + 1}
      aria-expanded={expandable ? open : undefined}
      data-row={row.rowId}
      tabIndex={-1}
      onClick={() => onSelect(row)}
      onContextMenu={(event) => onContextMenu(event, row)}
      className={cn(
        'relative flex items-center pr-2 font-mono text-xs whitespace-nowrap',
        'text-[var(--xml-text)] hover:bg-muted',
        selected && 'bg-[var(--xml-selection)] before:absolute before:top-0 before:left-0 before:h-full before:w-[2px] before:bg-[var(--xml-selection-bar)]',
      )}
      style={{ height: ROW_HEIGHT, paddingLeft: BASE_PAD + node.depth * INDENT }}
    >
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? t('折叠 {tag}', { tag: node.tag }) : t('展开 {tag}', { tag: node.tag })}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(node.id);
          }}
          className="flex shrink-0 items-center justify-center rounded-[3px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          style={{ width: CHEVRON, height: CHEVRON, marginRight: CHEVRON_GAP }}
        >
          <ChevronRight
            className={cn('size-3 transition-transform duration-[120ms] ease-out', open && 'rotate-90')}
          />
        </button>
      ) : (
        <span aria-hidden style={{ width: CHEVRON, marginRight: CHEVRON_GAP }} className="shrink-0" />
      )}

      <span className="flex min-w-0 flex-1 items-center">
        <span className="shrink-0">
          <span className="text-[var(--xml-punct)]">&lt;</span>
          <span className="text-[var(--xml-tag)]">
            <Marked text={node.tag} query={query} />
          </span>
          <span className="text-[var(--xml-punct)]">&gt;</span>
        </span>

        {!open && hasChildren ? (
          <span className="ml-1.5 shrink-0 font-mono text-[10px] text-muted-foreground">
            {node.children.length}
          </span>
        ) : null}

        {snippet ? (
          <span className="ml-1.5 min-w-0 truncate text-[11px] text-[var(--xml-text)]" title={node.text}>
            <span className="text-[var(--xml-punct)]">&quot;</span>
            <Marked text={snippet} query={query} />
            <span className="text-[var(--xml-punct)]">&quot;</span>
          </span>
        ) : null}
      </span>
    </div>
  );
});
