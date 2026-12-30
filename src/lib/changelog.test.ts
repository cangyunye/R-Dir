import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseChangelog } from "./changelog";

const CANONICAL = `# 更新日志

## v0.72.0 (2026-12-30)

> 一句话摘要。

### 新增
- **设置标签页**：设置改为标签栏中的伪标签。

### 优化
- **加载更快**：缓存优先。

### 修复
- **弹窗宽度**：三按钮不再掉行。

### 开发
- 版本号同步与测试。

## v0.71.0 (2026-12-29)

> 旧版摘要。

- **修复：鼠标侧键失效**。改用 mouseup 事件。
  - **补充**：兼容 macOS。
- **性能：列表渲染**——只重渲染变化行。
- **移除 Git 状态列**：详情列表不再渲染状态列。
- 测试：前端 393 通过。
- **版本**：0.71.0。
`;

const LEGACY = `## v0.24.0 (2026-10-10)

- **修复：地址栏问题**：输入法候选回车误提交。
- 测试：若干。
- **新特性：快速跳转**：fzf 风格浮层。
`;

describe("parseChangelog", () => {
  it("解析新范式 ### 分组并按版本倒序", () => {
    const vs = parseChangelog(CANONICAL);
    expect(vs.map((v) => v.version)).toEqual(["0.72.0", "0.71.0"]);
    const top = vs[0];
    expect(top.date).toBe("2026-12-30");
    expect(top.summary).toBe("一句话摘要。");
    expect(top.sections.map((s) => s.kind)).toEqual(["added", "improved", "fixed"]);
    expect(top.sections[0].items[0]).toMatchObject({
      title: "设置标签页",
      body: "设置改为标签栏中的伪标签。",
    });
    // 开发分组不进入应用内数据
    expect(top.sections.some((s) => s.kind === ("dev" as never))).toBe(false);
    expect(JSON.stringify(top)).not.toContain("版本号同步");
  });

  it("兼容旧格式：分类前缀、嵌套子项、纯文本测试行被过滤", () => {
    const vs = parseChangelog(CANONICAL);
    const old = vs[1];
    expect(old.summary).toBe("旧版摘要。");
    const kinds = Object.fromEntries(old.sections.map((s) => [s.kind, s.items]));
    expect(kinds.fixed?.[0]).toMatchObject({ title: "鼠标侧键失效" });
    expect(kinds.fixed?.[0].body).toContain("mouseup");
    expect(kinds.fixed?.[0].body).toContain("兼容 macOS");
    expect(kinds.improved?.[0]).toMatchObject({ title: "列表渲染" });
    expect(kinds.other?.[0]).toMatchObject({ title: "移除 Git 状态列" });
    expect(JSON.stringify(old)).not.toContain("测试：");
    expect(JSON.stringify(old)).not.toContain("版本");
  });

  it("旧格式按粗体关键词归类（无 ###）", () => {
    const [v] = parseChangelog(LEGACY);
    expect(v.sections.map((s) => s.kind)).toEqual(["added", "fixed"]);
    expect(v.sections[1].items[0]).toMatchObject({
      title: "地址栏问题",
      body: "输入法候选回车误提交。",
    });
    expect(v.summary).toBeNull();
  });

  it("真实 CHANGELOG.md 冒烟：版本齐全、最近版本有摘要、无开发项泄漏", () => {
    const md = readFileSync(resolve(process.cwd(), "CHANGELOG.md"), "utf8");
    const vs = parseChangelog(md);
    expect(vs.length).toBeGreaterThan(50);
    expect(vs[0].version).toBe("0.73.0");
    expect(vs[0].date).toBeTruthy();
    expect(vs[0].summary).toBeTruthy();
    expect(vs[0].sections.length).toBeGreaterThan(0);
    // 最近 5 个版本全部有日期 & 解析结果非空
    for (const v of vs.slice(0, 5)) {
      expect(v.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(v.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // 历史里「测试」「版本」工程项不应出现在应用内条目
    const recent = JSON.stringify(vs.slice(0, 5));
    expect(recent).not.toMatch(/"title":"(测试|版本|验证|本地构建|语言包)/);
  });
});
