import { cn } from "../../utils/cn";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Badge, Card, type Tone } from "../Shared";
import { MiniSparkline } from "../charts/ChartKit";

export function PageHeader({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("px-4 pt-5 sm:px-6", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold leading-[1.2] tracking-[-0.025em] text-[var(--tx-primary)]">
            {title}
          </h2>
          {description && (
            <p className="mt-1 max-w-2xl text-[13px] leading-[19px] text-[var(--tx-tertiary)]">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-1">{actions}</div>
        )}
      </div>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function Section({
  title,
  description,
  action,
  children,
  className,
  dense = false,
}: {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  dense?: boolean;
}) {
  return (
    <section className={cn("min-w-0", className)}>
      {(title || action) && (
        <div className="mb-3 flex items-end justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h3 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--tx-primary)]">
                {title}
              </h3>
            )}
            {description && (
              <p className="mt-1 text-[12px] leading-[16px] text-[var(--tx-secondary)]">{description}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={dense ? "" : "space-y-3"}>{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  unit,
  delta,
  deltaLabel,
  trend = "up",
  spark,
  sparkKey,
  sparkColor,
  icon,
  tone = "neutral",
  footnote,
  className,
  onClick,
}: {
  label: string;
  value: string | number;
  unit?: string;
  delta?: number;
  deltaLabel?: string;
  trend?: "up" | "down" | "flat";
  spark?: any[];
  sparkKey?: string;
  sparkColor?: string;
  icon?: React.ReactNode;
  tone?: Tone;
  footnote?: string;
  className?: string;
  onClick?: () => void;
}) {
  // Ops Console KPI icon tiles keep a saturated background + white glyph in
  // both themes; geometry and tile colour are theme-invariant.
  const tileColor =
    tone === "accent" || tone === "success"
      ? "#059669"
      : tone === "danger"
        ? "#e11d48"
        : tone === "warning"
          ? "#d97706"
          : tone === "info"
            ? "#0284c7"
            : tone === "purple"
              ? "#7c3aed"
              : "#3f3f46";

  const DeltaIcon = trend === "up" ? ArrowUpRight : trend === "down" ? ArrowDownRight : Minus;
  const deltaColor =
    trend === "flat"
      ? "var(--tx-tertiary)"
      : trend === "up"
        ? "var(--st-success)"
        : "var(--st-danger)";
  const hasFooter = delta !== undefined || Boolean(deltaLabel) || Boolean(footnote);

  const Comp: any = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      className={cn(
        "group relative flex min-h-[136px] flex-col overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-5 text-left shadow-[var(--sh-card)] transition-colors",
        onClick && "hover:border-[var(--bd-strong)] hover:bg-[var(--bg-raised)]",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="pt-0.5 text-[12px] font-medium leading-[1.35] text-[var(--tx-tertiary)]">
          {label}
        </span>
        {icon && (
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-white [&_svg]:h-[18px] [&_svg]:w-[18px]"
            style={{ background: tileColor }}
          >
            {icon}
          </span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-baseline gap-x-1 gap-y-0.5">
        <span className="text-[24px] font-bold leading-[1.2] tracking-[-0.025em] tabular-nums text-[var(--tx-primary)]">
          {value}
        </span>
        {unit && (
          <span className="text-[12.5px] font-medium text-[var(--tx-tertiary)]">{unit}</span>
        )}
      </div>

      {spark && sparkKey && (
        <div className="pointer-events-none -mb-1 mt-2 h-6 w-full opacity-70">
          <MiniSparkline
            data={spark}
            dataKey={sparkKey}
            color={sparkColor ?? "var(--ac-primary)"}
            height={24}
          />
        </div>
      )}

      {hasFooter && (
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-2 gap-y-1 border-t border-[var(--bd-subtle)] pt-3 text-[11.5px] leading-[1.4] text-[var(--tx-tertiary)]">
          <span className="min-w-0">{deltaLabel ?? footnote ?? ""}</span>
          {delta !== undefined && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 font-semibold tabular-nums"
              style={{ color: deltaColor }}
            >
              <DeltaIcon className="h-3.5 w-3.5" />
              {Math.abs(delta)}%
            </span>
          )}
        </div>
      )}
    </Comp>
  );
}

export function InlineStat({
  label,
  value,
  tone,
  className,
}: {
  label: string;
  value: string | number;
  tone?: Tone;
  className?: string;
}) {
  const color =
    tone === "accent"
      ? "var(--ac-text)"
      : tone === "success"
        ? "var(--st-success)"
        : tone === "danger"
          ? "var(--st-danger)"
          : tone === "warning"
            ? "var(--st-warning)"
          : tone === "info"
            ? "var(--st-info)"
            : tone === "purple"
              ? "var(--st-purple)"
              : "var(--tx-primary)";
  return (
    <div className={cn("min-w-0", className)}>
      <p className="truncate text-[11.5px] text-[var(--tx-tertiary)]">{label}</p>
      <p className="mt-0.5 text-[15px] font-semibold tabular-nums" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

export function FilterBar({
  children,
  className,
  right,
}: {
  children: React.ReactNode;
  className?: string;
  right?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-2 shadow-[var(--sh-card)]",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
      {right && <div className="flex shrink-0 flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function LegendRow({
  items,
  className,
}: {
  items: { label: string; color: string; value?: string | number }[];
  className?: string;
}) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5", className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5 text-[11.5px]">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: i.color }} />
          <span className="text-[var(--tx-secondary)]">{i.label}</span>
          {i.value !== undefined && (
            <span className="font-semibold tabular-nums text-[var(--tx-primary)]">{i.value}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function HealthPill({
  status,
  children,
}: {
  status:
    | "healthy"
    | "stale"
    | "archive"
    | "failed"
    | "processing"
    | "indexed"
    | "draft";
  children?: React.ReactNode;
}) {
  const map: Record<string, { tone: Tone; label: string }> = {
    healthy: { tone: "success", label: "Healthy" },
    indexed: { tone: "success", label: "Indexed" },
    stale: { tone: "warning", label: "Stale" },
    archive: { tone: "neutral", label: "Archived" },
    failed: { tone: "danger", label: "Failed" },
    processing: { tone: "info", label: "Processing" },
    // A drafted article is written for review and is not retrievable until a
    // staff member publishes it.
    draft: { tone: "warning", label: "Draft" },
  };
  const m = map[status];
  return (
    <Badge tone={m.tone} dot>
      {children ?? m.label}
    </Badge>
  );
}

export { Card };
