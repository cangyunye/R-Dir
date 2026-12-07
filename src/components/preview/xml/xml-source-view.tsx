import { useT } from '@/lib/LanguageProvider';
import { cn } from '@/lib/utils';

type Token = { text: string; kind: 'punct' | 'tag' | 'attr' | 'value' | 'comment' | 'text' };

/** 逐字符扫描，只产出三种语法色 + 标点/注释，不把源码高亮带进树的语义里 */
export function tokenizeXmlLine(line: string): Token[] {
  const tokens: Token[] = [];
  const push = (kind: Token['kind'], text: string) => {
    if (text) tokens.push({ kind, text });
  };
  let i = 0;
  while (i < line.length) {
    if (line.startsWith('<?', i)) {
      const end = line.indexOf('?>', i);
      const stop = end < 0 ? line.length : end + 2;
      push('punct', line.slice(i, stop));
      i = stop;
      continue;
    }
    if (line.startsWith('<!--', i)) {
      const end = line.indexOf('-->', i);
      const stop = end < 0 ? line.length : end + 3;
      push('comment', line.slice(i, stop));
      i = stop;
      continue;
    }
    if (line[i] === '<') {
      const closing = line[i + 1] === '/';
      push('punct', closing ? '</' : '<');
      i += closing ? 2 : 1;
      const tag = /^[A-Za-z_][\w.:-]*/.exec(line.slice(i));
      if (tag) {
        push('tag', tag[0]);
        i += tag[0].length;
      }
      while (i < line.length && line[i] !== '>') {
        const ch = line[i];
        if (ch === ' ' || ch === '\t') {
          push('text', ch);
          i += 1;
          continue;
        }
        if (ch === '/') {
          push('punct', '/');
          i += 1;
          continue;
        }
        if (ch === '"') {
          const end = line.indexOf('"', i + 1);
          const stop = end < 0 ? line.length : end + 1;
          push('value', line.slice(i, stop));
          i = stop;
          continue;
        }
        const attr = /^[A-Za-z_:][\w.:-]*/.exec(line.slice(i));
        if (attr) {
          push('attr', attr[0]);
          i += attr[0].length;
          if (line[i] === '=') {
            push('punct', '=');
            i += 1;
          }
          continue;
        }
        push('text', ch);
        i += 1;
      }
      if (line[i] === '>') {
        push('punct', '>');
        i += 1;
      }
      continue;
    }
    const next = line.indexOf('<', i);
    const stop = next < 0 ? line.length : next;
    push('text', line.slice(i, stop));
    i = stop;
  }
  return tokens;
}

const KIND_CLASS: Record<Token['kind'], string> = {
  punct: 'text-[var(--xml-punct)]',
  tag: 'text-[var(--xml-tag)]',
  attr: 'text-[var(--xml-attr)]',
  value: 'text-[var(--xml-value)]',
  comment: 'text-muted-foreground italic',
  text: 'text-[var(--xml-text)]',
};

export type XmlSourceViewProps = {
  source: string;
  /** 解析中断所在行（1 起），高亮该行 */
  errorLine?: number;
};

const MAX_SOURCE_LINES = 5000;

/** 源码态：左侧行号、右侧高亮文本；长行换行而不是横向滚动。 */
export function XmlSourceView({ source, errorLine }: XmlSourceViewProps) {
  const t = useT();
  const allLines = source.split('\n');
  const lines = allLines.slice(0, MAX_SOURCE_LINES);
  const truncated = allLines.length > MAX_SOURCE_LINES;

  return (
    <div data-xml-source className="h-full overflow-auto bg-background py-1.5 font-mono text-xs leading-5">
      {lines.map((line, index) => {
        const no = index + 1;
        const isError = no === errorLine;
        return (
          <div
            key={no}
            data-error-line={isError ? '' : undefined}
            className={cn(
              'flex items-start',
              isError && 'bg-[color-mix(in_srgb,var(--xml-warn-fg)_14%,transparent)] shadow-[inset_2px_0_0_var(--xml-warn-fg)]',
            )}
          >
            <span className="w-[38px] shrink-0 select-none pr-2.5 text-right text-[10.5px] text-muted-foreground">
              {no}
            </span>
            <code className="min-w-0 flex-1 pr-3 break-words whitespace-pre-wrap">
              {tokenizeXmlLine(line).map((token, tokenIndex) => (
                <span key={tokenIndex} className={KIND_CLASS[token.kind]}>
                  {token.text}
                </span>
              ))}
            </code>
          </div>
        );
      })}
      {truncated ? (
        <div className="flex items-center gap-1.5 border-t border-border px-2.5 py-2 text-[10px] text-muted-foreground">
          {t('源码较大，仅显示前 {n} 行；完整内容请用外部应用打开。', { n: MAX_SOURCE_LINES.toLocaleString('zh-CN') })}
        </div>
      ) : null}
    </div>
  );
}
