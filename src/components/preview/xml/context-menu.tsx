import { useEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

export type ContextMenuItem =
  | { id: string; label: string; hint?: string; disabled?: boolean }
  | { id: '__separator__'; separator: true };

export type ContextMenuProps = {
  open: boolean;
  /** 相对预览面板的坐标 */
  x: number;
  y: number;
  items: ContextMenuItem[];
  containerWidth: number;
  containerHeight: number;
  onSelect: (id: string) => void;
  onClose: () => void;
};

const MENU_WIDTH = 180;
const EDGE = 6;

/**
 * 180px 宽、28px 行高。样式对齐应用现有右键菜单；
 * 工程内已接入 shadcn ContextMenu 时，可直接换成 Radix 版本，条目内容复用同一份 items。
 */
export function ContextMenu({
  open,
  x,
  y,
  items,
  containerWidth,
  containerHeight,
  onSelect,
  onClose,
}: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = Array.from(
        ref.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [],
      );
      if (!items.length) return;
      event.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(current + step + items.length) % items.length].focus();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const first = ref.current?.querySelector<HTMLButtonElement>('button:not([disabled])');
    first?.focus();
  }, [open]);

  if (!open) return null;

  const left = Math.min(Math.max(EDGE, x), Math.max(EDGE, containerWidth - MENU_WIDTH - EDGE));
  const height = items.length * 28 + 8;
  const top = Math.min(Math.max(EDGE, y), Math.max(EDGE, containerHeight - height - EDGE));

  return (
    <div
      ref={ref}
      role="menu"
      className="absolute z-40 w-[180px] rounded-md border border-border bg-background p-1 shadow-[0_10px_26px_-8px_rgb(9_9_11/0.22),0_2px_6px_rgb(9_9_11/0.08)]"
      style={{ left, top }}
    >
      {items.map((item, index) =>
        'separator' in item ? (
          <div key={'sep-' + index} className="my-1 h-px bg-border" role="separator" />
        ) : (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onSelect(item.id);
              onClose();
            }}
            className={cn(
              'flex h-7 w-full items-center justify-between gap-2 rounded-[4px] px-2 text-left text-xs',
              item.disabled
                ? 'cursor-default text-muted-foreground'
                : 'text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            )}
          >
            <span>{item.label}</span>
            {item.hint ? <span className="font-mono text-[10px] text-muted-foreground">{item.hint}</span> : null}
          </button>
        ),
      )}
    </div>
  );
}
