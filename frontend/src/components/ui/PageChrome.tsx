import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./utils";

interface PageCommandBarProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
}

export function PageCommandBar({ children, className, ...props }: PageCommandBarProps) {
  return (
    <header
      className={cx(
        "flex h-9 shrink-0 items-center gap-2.5 overflow-x-auto border-b border-border bg-surface-1 px-3",
        className
      )}
      {...props}
    >
      {children}
    </header>
  );
}

interface PageCommandTitleProps {
  title: string;
  meta?: ReactNode;
  className?: string;
}

export function PageCommandTitle({ title, meta, className }: PageCommandTitleProps) {
  return (
    <div className={cx("flex shrink-0 items-baseline gap-1.5", className)}>
      <h2 className="sign text-[12px] font-semibold uppercase tracking-[0.06em] text-foreground">
        {title}
      </h2>
      {meta !== undefined && (
        <span className="font-mono text-[11px] tabular-nums text-muted">{meta}</span>
      )}
    </div>
  );
}

interface PageMetricProps {
  label: string;
  value: ReactNode;
  color?: string;
}

export function PageMetric({ label, value, color }: PageMetricProps) {
  return (
    <div className="flex items-baseline gap-1.5 px-3 first:pl-0 last:pr-0">
      <span className="sign text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
        {label}
      </span>
      <span
        className="font-mono text-[13px] font-semibold tabular-nums text-foreground"
        style={color ? { color } : undefined}
      >
        {value}
      </span>
    </div>
  );
}

interface PageToolbarProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function PageToolbar({ children, className, ...props }: PageToolbarProps) {
  return (
    <div
      className={cx(
        "flex h-9 min-w-0 shrink-0 items-center gap-2 overflow-x-auto border-b border-border bg-surface-1 px-3",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
