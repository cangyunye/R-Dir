export type XmlSourceToken = {
  text: string;
  kind: 'punct' | 'tag' | 'attr' | 'value' | 'comment' | 'text';
};

/** 逐字符扫描，只产出三种语法色 + 标点/注释，不把源码高亮带进树的语义里 */
export function tokenizeXmlLine(line: string): XmlSourceToken[] {
  const tokens: XmlSourceToken[] = [];
  const push = (kind: XmlSourceToken['kind'], text: string) => {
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

export const XML_SOURCE_CLASS: Record<XmlSourceToken['kind'], string> = {
  punct: 'sx-punct',
  tag: 'sx-tag',
  attr: 'sx-attr',
  value: 'sx-value',
  comment: 'sx-comment',
  text: 'sx-text',
};