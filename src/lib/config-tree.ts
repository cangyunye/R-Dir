/**
 * R-Dir · YAML / TOML 结构树解析（v0.61）。
 *
 * JSON 预览的树结构、搜索与折叠逻辑是格式无关的（json-tree.ts），这里只负责
 * 把 YAML / TOML 文本解析成普通 JS 值，再交给 buildJsonTree 建索引：
 * - YAML：yaml.parseAllDocuments，支持多文档（根节点变为数组）、锚点/merge；
 * - TOML：smol-toml，TOML 1.0；日期类型统一转 ISO 字符串，避免被当成空对象。
 * 解析失败返回可读消息与行列号；预览仍可切到原文，不阻塞预览栏。
 */
import { parse as parseToml } from 'smol-toml';
import { parseAllDocuments } from 'yaml';

import {
  buildJsonTree,
  type IndexedJsonTree,
  type JsonParseError,
} from './json-tree';

export type ConfigFormat = 'yaml' | 'toml';

export type ConfigParseResult = {
  ok: boolean;
  value?: unknown;
  error?: JsonParseError;
};

function stripBom(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  const stop = Math.max(0, Math.min(text.length, offset));
  for (let index = 0; index < stop; index += 1) {
    if (text[index] === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

/** YAML 错误消息带代码帧：只保留第一行并去掉重复的行列尾注 */
function cleanYamlMessage(message: string): string {
  return message
    .split('\n')[0]
    .replace(/\s+at line \d+, column \d+:?$/i, '')
    .trim();
}

/** 解析 YAML：多文档自动包成数组；空文档返回 null */
export function parseYamlDocument(source: string): ConfigParseResult {
  const clean = stripBom(source);
  try {
    const documents = parseAllDocuments(clean, {
      merge: true,
      prettyErrors: false,
    });
    if (documents.length === 0) return { ok: true, value: null };

    for (const document of documents) {
      const first = document.errors[0];
      if (!first) continue;
      const position = first.linePos?.[0];
      const start = first.pos?.[0];
      const derived = position ? null : typeof start === 'number' ? lineColumnAt(clean, start) : null;
      return {
        ok: false,
        error: {
          message: cleanYamlMessage(first.message) || 'YAML syntax error',
          line: position?.line ?? derived?.line,
          column: position?.col ?? derived?.column,
        },
      };
    }

    const values = documents.map((document) => document.toJS({ maxAliasCount: 100 }));
    return {
      ok: true,
      value: values.length === 1 ? values[0] : values,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: { message: cleanYamlMessage(message) || 'YAML parse error' },
    };
  }
}

/** 解析 TOML（TOML 1.0）；smol-toml 的错误带 line/column */
export function parseTomlDocument(source: string): ConfigParseResult {
  const clean = stripBom(source);
  try {
    return { ok: true, value: parseToml(clean) };
  } catch (error) {
    const detail = error as { message?: unknown; line?: unknown; column?: unknown };
    const message = typeof detail.message === 'string' ? detail.message : String(error);
    const firstLine = message.split('\n').find((line) => line.trim()) ?? message;
    return {
      ok: false,
      error: {
        message: firstLine.replace(/^Invalid TOML document:\s*/i, '').trim() || 'TOML syntax error',
        line: typeof detail.line === 'number' ? detail.line : undefined,
        column: typeof detail.column === 'number' ? detail.column : undefined,
      },
    };
  }
}

/**
 * 统一成 JSON 友好值：Date → ISO 字符串，普通对象/数组复制为纯对象/数组。
 * 递归别名（YAML 自引用）用当前路径栈拦截，避免无限递归。
 */
export function normalizeStructuredValue(
  value: unknown,
  stack: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  if (Array.isArray(value)) {
    if (stack.has(value)) return '[Circular]';
    stack.add(value);
    const next = value.map((item) => normalizeStructuredValue(item, stack));
    stack.delete(value);
    return next;
  }
  if (value && typeof value === 'object') {
    if (stack.has(value)) return '[Circular]';
    stack.add(value);
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      next[key] = normalizeStructuredValue(item, stack);
    }
    stack.delete(value);
    return next;
  }
  return value;
}

/** 解析结果 → 树索引：YAML/TOML 共用 JSON 树的节点/搜索/展开逻辑 */
export function buildConfigTree(value: unknown): IndexedJsonTree {
  return buildJsonTree(normalizeStructuredValue(value));
}
