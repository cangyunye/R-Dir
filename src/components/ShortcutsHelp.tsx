import { useMemo } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ACTIONS, bindingOf, formatBinding } from "@/lib/keymap";
import { useT } from "@/lib/LanguageProvider";
import { useModalLayer } from "@/hooks/useModalLayer";

/**
 * 快捷键一览（v0.54）：F1 / ⋮ 菜单打开的只读键位表，与设置 → 快捷键、命令面板
 * 同源（ACTIONS 注册表 + 当前生效键位，含自定义改键）；改键仍在设置。
 * 分组按行数贪心均衡拆成两列（组内顺序与注册表一致），尺寸按 --rdir-zoom 折算
 * （portal 弹层在根 zoom 下视口被放大，同命令面板）。
 */
export function ShortcutsHelp({
  open,
  onOpenChange,
  keymapVersion,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** keymap.ts 自定义键位版本号：改键后重算展示（bindingOf 读模块级状态，非响应式） */
  keymapVersion: number;
}) {
  const t = useT();

  // v0.34.1 弹层栈登记：Esc 由 Radix 处理，登记只为让下层弹层（设置等）让位
  useModalLayer("shortcuts-help", 50, open);

  const columns = useMemo(() => {
    // 组内行按注册表顺序保持；分组按首次出现顺序，贪心分到行数较少的一列
    const groups = [...new Set(ACTIONS.map((a) => a.group))].map((group) => ({
      group,
      rows: ACTIONS.filter((a) => a.group === group).map((a) => ({
        id: a.id,
        label: t(a.label),
        keys: formatBinding(bindingOf(a)),
      })),
    }));
    const cols: typeof groups[] = [[], []];
    const sizes = [0, 0];
    for (const g of groups) {
      const i = sizes[0] <= sizes[1] ? 0 : 1;
      cols[i].push(g);
      sizes[i] += g.rows.length + 1; // +1：组标题占位
    }
    return cols;
    // keymapVersion：改键后 bindingOf 结果变化，重算
  }, [t, keymapVersion]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={{
          width: "calc(min(760px, 94vw) / var(--rdir-zoom, 1))",
          maxHeight: "calc(82vh / var(--rdir-zoom, 1))",
        }}
        className="top-[8%] flex translate-y-0 flex-col gap-0 overflow-hidden p-0"
        // 弹层打开时全局分发已暂停（modalActive），F1 关闭在此就地处理
        onKeyDown={(e) => {
          if (e.key === "F1") {
            e.preventDefault();
            onOpenChange(false);
          }
        }}
      >
        <DialogTitle className="shrink-0 border-b px-4 py-3 text-sm font-semibold">
          {t("快捷键一览")}
        </DialogTitle>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="grid items-start gap-x-8 gap-y-4 md:grid-cols-2">
            {columns.map((col, ci) => (
              <div key={ci} className="flex flex-col gap-4">
                {col.map((g) => (
                  <div key={g.group} role="group" aria-label={t(g.group)}>
                    <div className="mb-1 text-xs font-semibold tracking-wide">{t(g.group)}</div>
                    <div className="flex flex-col">
                      {g.rows.map((r) => (
                        <div
                          key={r.id}
                          data-shortcut-row=""
                          className="flex items-center gap-3 rounded-sm px-1.5 py-1 text-xs"
                        >
                          <span className="min-w-0 truncate text-muted-foreground">{r.label}</span>
                          <kbd className="ml-auto shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-foreground">
                            {r.keys}
                          </kbd>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
