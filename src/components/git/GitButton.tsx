import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

/**
 * Git 视图专用按钮（v0.66，对齐 Open Design 原型的口径）：primary / soft / outline /
 * ghost 四档为主，xs / sm 两档高度。独立于 ui/button——原型的 soft（洗色）档与
 * 更紧凑的高度只在 Git 视图里出现，不动全局按钮的既有形态。
 * 过渡走 .git-tr（素 = 瞬时，雅 = 平滑）。
 */
type Variant = "primary" | "secondary" | "outline" | "ghost" | "soft" | "danger";
type Size = "xs" | "sm" | "md" | "iconSm" | "icon";

const VARIANTS: Record<Variant, string> = {
  primary:
    "border border-transparent bg-primary text-primary-foreground hover:bg-primary/90 active:bg-primary/85",
  secondary:
    "border border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
  outline:
    "border border-border bg-background text-foreground hover:bg-muted hover:border-input",
  ghost:
    "border border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
  soft: "border border-transparent bg-accent text-accent-foreground hover:bg-accent/80",
  danger: "border border-transparent bg-destructive text-white hover:bg-destructive/90",
};

const SIZES: Record<Size, string> = {
  xs: "h-7 gap-1 rounded-md px-2 text-[11px]",
  sm: "h-8 gap-1.5 rounded-md px-2.5 text-xs",
  md: "h-9 gap-2 rounded-md px-3.5 text-[13px]",
  iconSm: "h-7 w-7 rounded-md p-0",
  icon: "h-8 w-8 rounded-md p-0",
};

export interface GitButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  ref?: Ref<HTMLButtonElement>;
}

export function GitButton({
  variant = "secondary",
  size = "sm",
  className,
  type = "button",
  ref,
  ...props
}: GitButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "git-tr inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:pointer-events-none disabled:opacity-45",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
}
