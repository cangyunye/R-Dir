import { describe, expect, it } from 'vitest';

import {
  buildConfigTree,
  normalizeStructuredValue,
  parseTomlDocument,
  parseYamlDocument,
} from './config-tree';

describe('parseYamlDocument', () => {
  it('对象 / 数组 / 标量：解析为普通 JS 值', () => {
    const result = parseYamlDocument(
      'name: r-dir\nserver:\n  host: 127.0.0.1\n  ports: [80, 443]\nactive: true\n',
    );
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      name: 'r-dir',
      server: { host: '127.0.0.1', ports: [80, 443] },
      active: true,
    });
  });

  it('多文档：根值为数组，保序', () => {
    const result = parseYamlDocument('a: 1\n---\nb: 2\n');
    expect(result.ok).toBe(true);
    expect(result.value).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('锚点 / merge：展开为实际值', () => {
    const result = parseYamlDocument(
      'base: &base\n  host: localhost\n  port: 80\nsite:\n  <<: *base\n  port: 8080\n',
    );
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      base: { host: 'localhost', port: 80 },
      site: { host: 'localhost', port: 8080 },
    });
  });

  it('BOM 剥离；空文档 → null', () => {
    expect(parseYamlDocument('\uFEFFa: 1').value).toEqual({ a: 1 });
    expect(parseYamlDocument('').value).toBeNull();
  });

  it('语法错误：可读消息 + 行列号', () => {
    const result = parseYamlDocument('a: [1, 2\n');
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('Flow sequence');
    // yaml 把未闭合 flow 序列定位到文件末尾（带换行时为第 2 行）
    expect(result.error?.line).toBe(2);
    expect(result.error?.column).toBeGreaterThan(0);
  });

  it('重复 key 等结构错误不会被吞掉', () => {
    const result = parseYamlDocument('a: 1\na: 2\n');
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('Map keys must be unique');
  });
});

describe('parseTomlDocument', () => {
  it('表 / 数组表 / 基础类型', () => {
    const result = parseTomlDocument(
      'title = "R-Dir"\n[server]\nhost = "127.0.0.1"\nports = [80, 443]\n\n[[users]]\nname = "guest"\n',
    );
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      title: 'R-Dir',
      server: { host: '127.0.0.1', ports: [80, 443] },
      users: [{ name: 'guest' }],
    });
  });

  it('日期类型统一转 ISO 字符串（避免建树时变成空对象）', () => {
    const result = parseTomlDocument('date = 1979-05-27T07:32:00Z\n');
    expect(result.ok).toBe(true);
    const normalized = normalizeStructuredValue(result.value) as { date: string };
    expect(normalized.date).toBe('1979-05-27T07:32:00.000Z');
  });

  it('语法错误：可读消息 + 行列号', () => {
    const result = parseTomlDocument('[server]\nhost =\n');
    expect(result.ok).toBe(false);
    expect(result.error?.message.length).toBeGreaterThan(0);
    expect(result.error?.message).not.toContain('\n');
    expect(result.error?.line).toBe(2);
    expect(result.error?.column).toBeGreaterThan(0);
  });
});

describe('buildConfigTree / normalizeStructuredValue', () => {
  it('复用 JSON 树：路径、子项数与默认展开', () => {
    const tree = buildConfigTree({ server: { users: [{ name: 'guest' }] }, flag: true });
    expect(tree.root.path).toBe('$');
    expect(tree.root.children.map((node) => node.path)).toEqual(['$.server', '$.flag']);
    expect(tree.root.children[0].children[0].path).toBe('$.server.users');
    expect(tree.count).toBe(6);
  });

  it('Date 与循环引用：Date 转字符串、自引用降级为 [Circular]', () => {
    const value: { when: Date; self?: unknown } = { when: new Date('2024-01-02T03:04:05Z') };
    value.self = value;
    const normalized = normalizeStructuredValue(value) as { when: string; self: unknown };
    expect(normalized.when).toBe('2024-01-02T03:04:05.000Z');
    expect(normalized.self).toBe('[Circular]');
  });

  it('普通对象复制为纯对象（TOML null prototype 也能建树）', () => {
    const source = parseTomlDocument('a = 1\n');
    const tree = buildConfigTree(source.value);
    expect(tree.root.children[0].key).toBe('a');
    expect(tree.root.children[0].value).toBe(1);
  });
});
