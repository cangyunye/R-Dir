import { Copy } from 'lucide-react';

import { useT } from '@/lib/LanguageProvider';
import { cn } from '@/lib/utils';

export type JsonStatusBarProps = {
  path: string | null;
  canCopyKey: boolean;
  canCopyValue: boolean;
  onCopyPath: () => void;
  onCopyKey: () => void;
  onCopyValue: () => void;
  onCopySubtree: () => void;
  compact: boolean;
};

const copyBtn =
  'flex h-5 shrink-0 items-center rounded-[4px] border border-border px-1.5 text-[10.5px] whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40';

/** 状态栏：选中路径 + 复制 path/key/值/子树（对齐原型底栏）。 */
export function JsonStatusBar({
  path,
  canCopyKey,
  canCopyValue,
  onCopyPath,
  onCopyKey,
  onCopyValue,
  onCopySubtree,
  compact,
}: JsonStatusBarProps) {
  const t = useT();
  const shown = path ?? '$';

  return (
    <footer className="flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-border bg-card px-2 py-0.5 text-[10px] text-muted-foreground">
      {!compact ? <span className="shrink-0">{t('路径')}</span> : null}
      <code
        className="min-w-[60px] flex-1 truncate rounded-[4px] bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground"
        title={shown}
      >
        {shown}
      </code>
      <button
        type="button"
        aria-label={t('复制路径')}
        title={t('复制路径')}
        disabled={!path}
        onClick={onCopyPath}
        className="flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <Copy className="size-3" />
      </button>

      <div className="flex shrink-0 items-center gap-1">
        <button type="button" disabled={!canCopyKey} onClick={onCopyKey} className={copyBtn}>
          {t('复制 key')}
        </button>
        <button type="button" disabled={!canCopyValue} onClick={onCopyValue} className={cn(copyBtn)}>
          {t('复制值')}
        </button>
        <button type="button" disabled={!canCopyValue} onClick={onCopySubtree} className={cn(copyBtn)}>
          {t('复制子树')}
        </button>
      </div>
    </footer>
  );
}
