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
    <div className={cn("px-4 pt-6 sm:px-6 sm:pt-6", className)}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[20px] font-bold tracking-[-0.02em] text-[var(--tx-primary)]">
            {title}
          </h2>
          {description && (
            <p className="mt-1 max-w-2xl text-[13px] leading-[18px] text-[var(--tx-secondary)]">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children && <div className="mt-5">{children}</div>}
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
              <h3 className="text-[15px] font-bold tracking-[-0.01em] text-[var(--tx-primary)]">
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
  const toneColor =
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
                : "var(--tx-tertiary)";

  const DeltaIcon = trend === "up" ? ArrowUpRight : trend === "down" ? ArrowDownRight : Minus;
  const deltaColor =
    trend === "flat"
      ? "var(--tx-tertiary)"
      : trend === "up"
        ? "var(--st-success)"
        : "var(--st-danger)";

  const Comp: any = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      className={cn(
        "bg-[var(--bg-surface)] border-[var(--bd-default)] shadow-[var(--sh-card)] group relative flex flex-col overflow-hidden rounded-xl border p-5 text-left transition-colors",
        onClick && "hover:border-[var(--bd-strong)] hover:bg-[var(--bg-raised)]",
        spark && sparkKey && "pb-[48px]",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex min-w-0 items-start gap-1.5">
          {icon && (
            <span className="mt-px shrink-0" style={{ color: toneColor }}>
              {icon}
            </span>
          )}
          <span className="text-[11.5px] font-medium leading-[15px] text-[var(--tx-secondary)]">
            {label}
          </span>
        </div>
        {delta !== undefined && (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold tabular-nums"
            style={{ color: deltaColor }}
          >
            <DeltaIcon className="h-3.5 w-3.5" />
            {Math.abs(delta)}%
          </span>
        )}
      </div>

      <div className="mt-2 flex items-baseline gap-1">
        <span className="text-[24px] font-semibold leading-none tracking-[-0.025em] tabular-nums text-[var(--tx-primary)]">
          {value}
        </span>
        {unit && (
          <span className="text-[12.5px] font-medium text-[var(--tx-tertiary)]">{unit}</span>
        )}
      </div>

      {(deltaLabel || footnote) && (
        <p className="mt-1.5 truncate text-[11.5px] text-[var(--tx-tertiary)]">
          {deltaLabel ?? footnote}
        </p>
      )}

      {spark && sparkKey && (
        // Bottom padding keeps the KPI value/footnote from colliding with the
        // absolutely positioned sparkline that sits at the card's bottom edge.
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-9 opacity-70">
          <MiniSparkline data={spark} dataKey={sparkKey} color={sparkColor ?? "var(--ac-primary)"} height={36} />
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
        "flex flex-wrap items-center gap-2 rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] p-2",
        className,
      )}
    >
      <div className="flex flex-1 flex-wrap items-center gap-2">{children}</div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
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
  status: "healthy" | "stale" | "archive" | "failed" | "processing" | "indexed";
  children?: React.ReactNode;
}) {
  const map: Record<string, { tone: Tone; label: string }> = {
    healthy: { tone: "success", label: "Healthy" },
    indexed: { tone: "success", label: "Indexed" },
    stale: { tone: "warning", label: "Stale" },
    archive: { tone: "neutral", label: "Archived" },
    failed: { tone: "danger", label: "Failed" },
    processing: { tone: "info", label: "Processing" },
  };
  const m = map[status];
  return (
    <Badge tone={m.tone} dot>
      {children ?? m.label}
    </Badge>
  );
}

export { Card };
