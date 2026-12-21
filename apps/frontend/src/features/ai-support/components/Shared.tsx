import type { ReactNode } from "react";

import {
  AlertCircle,
  Inbox,
  RefreshCw,
} from "lucide-react";

import type { DateRange } from "../api/contracts";

interface PageHeaderProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

export function PageHeader({
  title,
  description,
  actions,
}: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {title}
        </h1>

        <p className="ai-muted mt-1 text-sm">
          {description}
        </p>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}

export function MetricCard({
  title,
  value,
  description,
  icon,
}: {
  title: string;
  value: string;
  description?: string;
  icon?: ReactNode;
}) {
  return (
    <section className="ai-card p-5">
      <div className="flex items-center justify-between">
        <span className="ai-muted text-sm">
          {title}
        </span>

        <span className="ai-accent">
          {icon}
        </span>
      </div>

      <div className="mt-4 text-3xl font-semibold tracking-tight">
        {value}
      </div>

      {description && (
        <p className="ai-muted mt-2 text-xs">
          {description}
        </p>
      )}
    </section>
  );
}

export function DateRangeSelector({
  value,
  onChange,
}: {
  value: DateRange;
  onChange: (next: DateRange) => void;
}) {
  const ranges: DateRange[] = ["7d", "30d", "90d"];

  return (
    <div
      className="ai-card inline-flex p-1"
      role="group"
      aria-label="Date range"
    >
      {ranges.map((range) => {
        const active = value === range;
        return (
          <button
            key={range}
            type="button"
            onClick={() => onChange(range)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
              active
                ? "bg-[var(--ai-primary-soft)] text-[var(--ai-primary)]"
                : "ai-muted hover:text-[var(--ai-text)]"
            }`}
            aria-pressed={active}
          >
            {range}
          </button>
        );
      })}
    </div>
  );
}

export function StatusBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "success" | "warning" | "danger" | "info" | "neutral";
}) {
  const styles: Record<string, string> = {
    success: "text-[var(--ai-success)] font-semibold",
    warning: "text-[var(--ai-warning)] font-semibold",
    danger: "text-[var(--ai-danger)] font-semibold",
    info: "text-[var(--ai-info)] font-semibold",
    neutral: "text-[var(--ai-muted)] font-semibold",
  };

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs ${styles[tone]}`}
      role="status"
      aria-label={label}
    >
      {label}
    </span>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="ai-card flex flex-col items-center justify-center p-10 text-center">
      <Inbox className="ai-muted h-10 w-10" aria-hidden="true" />
      <h2 className="mt-3 text-base font-semibold">{title}</h2>
      <p className="ai-muted mt-1 max-w-md text-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      className="ai-card flex flex-col items-center justify-center p-8 text-center"
      role="alert"
    >
      <AlertCircle
        className="h-9 w-9 text-[var(--ai-danger)]"
        aria-hidden="true"
      />
      <p className="mt-3 text-sm font-medium">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="ai-control mt-4"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}

export function LoadingState({
  label = "Loading...",
}: {
  label?: string;
}) {
  return (
    <div className="ai-card flex items-center justify-center gap-3 p-10">
      <RefreshCw
        className="ai-accent h-5 w-5 animate-spin"
        aria-hidden="true"
      />
      <span className="ai-muted text-sm">{label}</span>
    </div>
  );
}
