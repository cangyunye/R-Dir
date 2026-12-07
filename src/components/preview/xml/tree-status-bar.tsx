import { useT } from '@/lib/LanguageProvider';

export type TreeStatusBarProps = {
  /** 选中节点的路径；为空时显示节点总数 */
  path: string | null;
  count: number;
  depth: number;
  encoding: string;
  truncated?: boolean;
};

/** 24px 状态栏：左 选中路径或节点数 · 右 深度 · 编码 · 已截断 */
export function TreeStatusBar({ path, count, depth, encoding, truncated }: TreeStatusBarProps) {
  const t = useT();
  const left = path ?? `${count.toLocaleString('zh-CN')} ${t('个节点')}`;

  return (
    <footer className="flex h-6 items-center gap-1.5 border-t border-border bg-background px-2 text-[10px] leading-6 text-muted-foreground">
      <span className="min-w-0 flex-1 truncate font-mono" title={left}>
        {left}
      </span>
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        <span>
          {count > 0 ? `${t('深度')} ${depth} · ` : ''}
          {encoding}
        </span>
        {truncated ? (
          <span className="rounded-[3px] bg-[var(--xml-warn-bg)] px-1 text-[9.5px] leading-[14px] text-[var(--xml-warn-fg)]">
            {t('已截断')}
          </span>
        ) : null}
      </span>
    </footer>
  );
}
