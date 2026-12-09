import { ChevronRight } from 'lucide-react';

import { useT } from '@/lib/LanguageProvider';
import {
  BASE_PAD,
  CHEVRON,
  CHEVRON_GAP,
  INDENT,
  ROW_HEIGHT,
  highlightRanges,
  jsonValueText,
  type JsonNode,
} from '@/lib/json-tree';
import { cn } from '@/lib/utils';

function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightRanges(text, query).map((part, index) =>
        part.hit ? (
          <mark key={index} className="jv-mark">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

export type JsonTreeRowProps = {
  node: JsonNode;
  open: boolean;
  selected: boolean;
  hit: boolean;
  current: boolean;
  filtering: boolean;
  query: string;
  /** 根节点展开/折叠按钮的可读名（JSON / YAML / TOML） */
  formatName?: string;
  onToggle: (node: JsonNode) => void;
  onSelect: (node: JsonNode) => void;
  onContextMenu: (event: React.MouseEvent, node: JsonNode) => void;
};

/**
 * 一行 = 26px。缩进用左侧 guides（每 16px 一条淡竖线），
 * 容器带 chevron，数组下标 [i]、对象 key、按类型着色的值、子项计数徽标。
 */
export function JsonTreeRow({
  node,
  open,
  selected,
  hit,
  current,
  filtering,
  query,
  formatName = 'JSON',
  onToggle,
  onSelect,
  onContextMenu,
}: JsonTreeRowProps) {
  const t = useT();
  const isContainer = node.type === 'object' || node.type === 'array';
  const expandable = isContainer && node.childCount > 0;

  const chevron = (
    <ChevronRight className={cn('size-3 transition-transform duration-150', open && 'rotate-90')} />
  );

  return (
    <div
      id={'jrow-' + node.id}
      role="treeitem"
      aria-level={node.depth + 1}
      aria-selected={selected}
      aria-expanded={expandable ? open : undefined}
      data-node={node.id}
      data-hit={hit ? '' : undefined}
      data-current={current ? '' : undefined}
      data-selected={selected ? '' : undefined}
      title={node.path}
      onClick={() => onSelect(node)}
      onDoubleClick={() => {
        if (expandable && !filtering) onToggle(node);
      }}
      onContextMenu={(event) => onContextMenu(event, node)}
      className="jv-row flex items-center gap-1 pr-3 font-mono text-[13px] whitespace-nowrap"
      style={{ height: ROW_HEIGHT, paddingLeft: BASE_PAD }}
    >
      <span className="jv-guides shrink-0 self-stretch" style={{ width: node.depth * INDENT }} aria-hidden />

      {expandable ? (
        filtering ? (
          <span
            aria-hidden
            className="flex shrink-0 items-center justify-center rounded-[3px] text-muted-foreground"
            style={{ width: CHEVRON, height: CHEVRON, marginRight: CHEVRON_GAP }}
          >
            {chevron}
          </span>
        ) : (
          <button
            type="button"
            aria-label={open ? t('折叠 {key}', { key: String(node.key ?? formatName) }) : t('展开 {key}', { key: String(node.key ?? formatName) })}
            aria-expanded={open}
            onClick={(event) => {
              event.stopPropagation();
              onToggle(node);
            }}
            className="jv-twisty flex shrink-0 items-center justify-center rounded-[3px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            style={{ width: CHEVRON, height: CHEVRON, marginRight: CHEVRON_GAP }}
          >
            {chevron}
          </button>
        )
      ) : (
        <span
          aria-hidden
          className="shrink-0"
          style={{ width: CHEVRON, marginRight: CHEVRON_GAP }}
        />
      )}

      <span className="flex min-w-0 flex-1 items-center gap-1">
        {node.key !== null ? (
          node.isIndex ? (
            <span className="jv-index shrink-0">
              [<Marked text={String(node.key)} query={query} />]
            </span>
          ) : (
            <span className="flex shrink-0 items-center" style={{ maxWidth: '44%' }}>
              <span className="jv-key min-w-0 overflow-hidden text-ellipsis">
                <Marked text={String(node.key)} query={query} />
              </span>
              <span className="jv-punct">:</span>
            </span>
          )
        ) : null}

        {isContainer ? (
          <span className="jv-punct shrink-0">
            {node.type === 'array' ? '[' : '{'}
            {expandable && !open ? ' … ' : ' '}
            {node.type === 'array' ? ']' : '}'}
          </span>
        ) : (
          <span className={cn('jv-val min-w-0 flex-1 overflow-hidden text-ellipsis', 'jv-' + node.type)}>
            <Marked text={jsonValueText(node)} query={query} />
          </span>
        )}
      </span>

      {isContainer ? (
        <span className="jv-badge shrink-0">
          {node.childCount} {t('项')}
        </span>
      ) : null}
    </div>
  );
}
