import type { CSSProperties, ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type GitIconProps = Omit<ComponentProps<LucideIcon>, "ref"> & {
  icon: LucideIcon;
  /** 渲染像素尺寸，统一由 --git-icon-size 控制 */
  size?: number;
};

/** Git 视图内所有功能图标的统一出口：Lucide 线性图标 + 同一描边宽度 + 有界尺寸（.git-icon） */
export function GitIcon({
  icon: Glyph,
  size = 16,
  className,
  strokeWidth = 1.75,
  style,
  ...rest
}: GitIconProps) {
  return (
    <Glyph
      aria-hidden="true"
      focusable="false"
      className={cn("git-icon", className)}
      style={{ "--git-icon-size": `${size}px`, ...style } as CSSProperties}
      strokeWidth={strokeWidth}
      {...rest}
    />
  );
}
