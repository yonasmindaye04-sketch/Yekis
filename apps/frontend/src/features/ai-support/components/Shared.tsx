import { cn } from "../utils/cn";
import { useTheme } from "./theme/ThemeProvider";

export type Tone =
  | "neutral"
  | "success"
  | "warning"
  | "danger"
  | "info"
  | "purple"
  | "accent";

const badgeToneClass: Record<Tone, string> = {
  neutral: "text-[var(--ai-muted)]",
  success: "text-[var(--ai-success)]",
  warning: "text-[var(--ai-warning)]",
  danger: "text-[var(--ai-danger)]",
  info: "text-[var(--ai-info)]",
  purple: "text-[var(--st-purple)]",
  accent: "text-[var(--ai-accent)]",
};

const toneVar: Record<Tone, { color: string; soft: string }> = {
  neutral: { color: "var(--st-neutral)", soft: "var(--st-neutral-soft)" },
  success: { color: "var(--st-success)", soft: "var(--st-success-soft)" },
  warning: { color: "var(--st-warning)", soft: "var(--st-warning-soft)" },
  danger: { color: "var(--st-danger)", soft: "var(--st-danger-soft)" },
  info: { color: "var(--st-info)", soft: "var(--st-info-soft)" },
  purple: { color: "var(--st-purple)", soft: "var(--st-purple-soft)" },
  accent: { color: "var(--ac-text)", soft: "var(--ac-soft)" },
};

export function toneColor(t: Tone) {
  return toneVar[t].color;
}
export function toneSoft(t: Tone) {
  return toneVar[t].soft;
}

/* ---------------------------------- Badge --------------------------------- */

export function Badge({
  children,
  tone = "neutral",
  dot = false,
  className,
}: {
  children: React.ReactNode;
  tone?: Tone;
  dot?: boolean;
  className?: string;
}) {
  const t = toneVar[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-0.5 text-[11px] font-semibold leading-5 whitespace-nowrap",
        badgeToneClass[tone],
        className,
      )}
    >
      {dot && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ background: t.color }}
        />
      )}
      {children}
    </span>
  );
}

/* --------------------------------- StatusDot -------------------------------- */

export function StatusDot({
  tone = "neutral",
  pulse = false,
  className,
}: {
  tone?: Tone;
  pulse?: boolean;
  className?: string;
}) {
  const t = toneVar[tone];
  return (
    <span className={cn("relative inline-flex h-2 w-2 shrink-0", className)}>
      {pulse && (
        <span
          className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
          style={{ background: t.color }}
        />
      )}
      <span
        className="relative inline-flex h-2 w-2 rounded-full"
        style={{ background: t.color }}
      />
    </span>
  );
}

/* ---------------------------------- Button --------------------------------- */

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type BtnSize = "xs" | "sm" | "md" | "lg";

const btnSize: Record<BtnSize, string> = {
  xs: "h-[26px] px-2 text-[11.5px] gap-1 rounded-md",
  sm: "h-[30px] px-2.5 text-[12px] gap-1.5 rounded-lg",
  md: "h-[34px] px-3 text-[12px] gap-1.5 rounded-lg",
  lg: "h-[38px] px-3.5 text-[13px] gap-2 rounded-lg",
};

export function Button({
  children,
  variant = "secondary",
  size = "md",
  icon,
  iconRight,
  className,
  loading = false,
  disabled,
  ...rest
}: {
  children?: React.ReactNode;
  variant?: BtnVariant;
  size?: BtnSize;
  icon?: React.ReactNode;
  iconRight?: React.ReactNode;
  className?: string;
  loading?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const styles: Record<BtnVariant, string> = {
    primary:
      "border border-transparent bg-[var(--ac-primary)] text-[var(--ac-primary-fg)] font-semibold hover:bg-[var(--ac-primary-hover)] active:brightness-95",
    secondary:
      "border border-[var(--bd-default)] bg-[var(--bg-surface)] font-semibold text-[var(--tx-secondary)] shadow-[var(--sh-card)] hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)]",
    ghost:
      "font-medium text-[var(--tx-secondary)] hover:bg-[var(--bd-subtle)] hover:text-[var(--tx-primary)]",
    subtle:
      "border border-transparent bg-[var(--bg-inset)] font-medium text-[var(--tx-secondary)] hover:border-[var(--bd-default)] hover:text-[var(--tx-primary)]",
    danger:
      "border border-[var(--bd-default)] bg-[var(--bg-surface)] font-semibold text-[var(--st-danger)] shadow-[var(--sh-card)] hover:border-[var(--st-danger)] hover:bg-[var(--st-danger-soft)]",
  };

  return (
    <button
      className={cn(
        "inline-flex select-none items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,filter] duration-150",
        "disabled:pointer-events-none disabled:opacity-45",
        btnSize[size],
        styles[variant],
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Spinner size={size === "lg" ? 16 : 14} /> : icon}
      {children}
      {iconRight}
    </button>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="animate-spin"
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeOpacity="0.25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ----------------------------------- Card ---------------------------------- */

export function Card({
  children,
  className,
  padded = true,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "bg-[var(--bg-surface)] border-[var(--bd-default)] shadow-[var(--sh-card)] rounded-xl border",
        padded && "p-5",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  action,
  icon,
  className,
  compact = false,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b border-[var(--bd-subtle)]",
        compact ? "px-5 py-3" : "px-5 py-3.5",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {icon && (
          <span className="mt-0.5 shrink-0 text-[var(--tx-tertiary)]">{icon}</span>
        )}
        <div className="min-w-0">
          <h3 className="truncate text-[14px] font-semibold tracking-[-0.01em] text-[var(--tx-primary)]">
            {title}
          </h3>
          {description && (
            <p className="mt-0.5 text-[12px] leading-4 text-[var(--tx-tertiary)]">
              {description}
            </p>
          )}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ----------------------------------- Input --------------------------------- */

export function Field({
  label,
  hint,
  error,
  required,
  children,
  className,
  htmlFor,
}: {
  label?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      {label && (
        <label
          htmlFor={htmlFor}
          className="flex items-center gap-1 text-[12px] font-medium text-[var(--tx-secondary)]"
        >
          {label}
          {required && <span className="text-[var(--st-danger)]">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-[11.5px] leading-4 text-[var(--st-danger)]">{error}</p>
      ) : hint ? (
        <p className="text-[11.5px] leading-4 text-[var(--tx-tertiary)]">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputBase =
  "w-full rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[13px] text-[var(--tx-primary)] transition-colors placeholder:text-[var(--tx-disabled)] hover:border-[var(--bd-strong)] focus:border-[var(--ac-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--ac-soft)] disabled:cursor-not-allowed disabled:opacity-55";

export function Input({
  className,
  invalid,
  ...rest
}: { invalid?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        inputBase,
        "h-9 px-3 py-0",
        invalid && "border-[var(--st-danger)] focus:border-[var(--st-danger)] focus:ring-[var(--st-danger-soft)]",
        className,
      )}
      {...rest}
    />
  );
}

export function Textarea({
  className,
  invalid,
  ...rest
}: { invalid?: boolean } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        inputBase,
        "scroll-thin min-h-[80px] resize-y px-3 py-2 leading-5",
        invalid && "border-[var(--st-danger)]",
        className,
      )}
      {...rest}
    />
  );
}

export function Select({
  className,
  children,
  ...rest
}: { children: React.ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={cn(
          inputBase,
          "h-9 appearance-none px-3 py-0 pr-8",
          className,
        )}
        {...rest}
      >
        {children}
      </select>
      <svg
        className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tx-tertiary)]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </div>
  );
}

export function SearchInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cn("relative", className)}>
      <svg
        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tx-tertiary)]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.2-3.2" />
      </svg>
      <input
        type="search"
        className={cn(inputBase, "h-9 py-0 pl-9 pr-3")}
        {...rest}
      />
    </div>
  );
}

/* ---------------------------------- Switch --------------------------------- */

export function Switch({
  checked,
  onChange,
  disabled,
  label,
  size = "md",
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "md";
}) {
  const dims =
    size === "sm"
      ? { w: "w-8", h: "h-[18px]", knob: "h-3.5 w-3.5", on: "translate-x-[14px]" }
      : { w: "w-9", h: "h-5", knob: "h-4 w-4", on: "translate-x-4" };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full border transition-colors duration-150 disabled:opacity-45",
        dims.w,
        dims.h,
        checked
          ? "border-transparent bg-[var(--ac-primary)]"
          : "border-[var(--bd-strong)] bg-[var(--bg-overlay)]",
      )}
    >
      <span
        className={cn(
          "absolute left-0.5 rounded-full bg-white shadow-sm transition-transform duration-150",
          dims.knob,
          checked ? dims.on : "translate-x-0",
        )}
        style={checked ? { background: "var(--ac-primary-fg)" } : undefined}
      />
    </button>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  badge,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  badge?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-medium text-[var(--tx-primary)]">
            {label}
          </span>
          {badge}
        </div>
        {description && (
          <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--tx-tertiary)]">
            {description}
          </p>
        )}
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} label={String(label)} />
    </div>
  );
}

/* ---------------------------------- Tabs ----------------------------------- */

export function Tabs({
  tabs,
  value,
  onChange,
  size = "md",
  className,
}: {
  tabs: { id: string; label: React.ReactNode; count?: number }[];
  value: string;
  onChange: (id: string) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn("no-scrollbar flex items-center gap-1 overflow-x-auto", className)}
    >
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors",
              size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[13px]",
              active
                ? "bg-[var(--bg-surface)] font-semibold text-[var(--tx-primary)] shadow-[var(--sh-card)] ring-1 ring-inset ring-[var(--bd-default)]"
                : "text-[var(--tx-tertiary)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-secondary)]",
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span
                className={cn(
                  "text-[10.5px] font-bold tabular-nums",
                  active ? "text-[var(--ac-text)]" : "text-[var(--tx-tertiary)]",
                )}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------- Segmented -------------------------------- */

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: { value: T; label: React.ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5",
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-semibold transition-colors",
              active
                ? "bg-[var(--bg-surface)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------- Table ---------------------------------- */

export function Table({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("scroll-thin w-full overflow-x-auto", className)}>
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  );
}

export function Th({
  children,
  className,
  align = "left",
  sortable,
  sorted,
  onSort,
}: {
  children?: React.ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  sorted?: "asc" | "desc" | false;
  onSort?: () => void;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "border-b border-[var(--bd-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[var(--tx-tertiary)]",
        align === "right" && "text-right",
        align === "center" && "text-center",
        align === "left" && "text-left",
        className,
      )}
    >
      {sortable ? (
        <button
          onClick={onSort}
          className={cn(
            "inline-flex items-center gap-1 hover:text-[var(--tx-secondary)]",
            align === "right" && "flex-row-reverse",
          )}
        >
          {children}
          <svg
            viewBox="0 0 24 24"
            className={cn(
              "h-3 w-3",
              sorted ? "opacity-100" : "opacity-40",
            )}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {sorted === "asc" ? <path d="m6 15 6-6 6 6" /> : <path d="m6 9 6 6 6-6" />}
          </svg>
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export function Td({
  children,
  className,
  align = "left",
  ...rest
}: {
  children?: React.ReactNode;
  className?: string;
  align?: "left" | "right" | "center";
} & React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "border-b border-[var(--bd-subtle)] px-3.5 py-2.5 text-[12.5px] text-[var(--tx-secondary)]",
        align === "right" && "text-right",
        align === "center" && "text-center",
        className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}

/* -------------------------------- EmptyState ------------------------------- */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact = false,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "px-6 py-10" : "px-6 py-16",
        className,
      )}
    >
      {icon && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--bd-default)] bg-[var(--bg-inset)] text-[var(--tx-tertiary)]">
          {icon}
        </div>
      )}
      <p className="text-[13px] font-semibold text-[var(--tx-primary)]">{title}</p>
      {description && (
        <p className="mt-1 max-w-sm text-[12.5px] leading-5 text-[var(--tx-tertiary)]">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* --------------------------------- Skeleton -------------------------------- */

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "animate-pulse rounded-md bg-[var(--bd-subtle)]",
        className,
      )}
    />
  );
}

/* ---------------------------------- Avatar --------------------------------- */

export function Avatar({
  name,
  size = 32,
  square = false,
  className,
  tone,
}: {
  name: string;
  size?: number;
  square?: boolean;
  className?: string;
  tone?: string;
}) {
  const initials = name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const hue = Array.from(name).reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold",
        square ? "rounded-lg" : "rounded-full",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.36)),
        background: tone ?? `hsl(${hue} 45% 42%)`,
        color: "rgba(255,255,255,0.94)",
      }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

/* ---------------------------------- Tooltip -------------------------------- */

export function Tooltip({
  label,
  children,
  side = "top",
}: {
  label: string;
  children: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
}) {
  const pos = {
    top: "bottom-full left-1/2 -translate-x-1/2 mb-1.5",
    bottom: "top-full left-1/2 -translate-x-1/2 mt-1.5",
    left: "right-full top-1/2 -translate-y-1/2 mr-1.5",
    right: "left-full top-1/2 -translate-y-1/2 ml-1.5",
  }[side];
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 hidden whitespace-nowrap rounded-md border border-[var(--bd-default)] bg-[var(--bg-overlay)] px-2 py-1 text-[11px] font-medium text-[var(--tx-primary)] shadow-[var(--sh-pop)] group-hover/tt:block",
          pos,
        )}
      >
        {label}
      </span>
    </span>
  );
}

/* --------------------------------- Progress -------------------------------- */

export function Progress({
  value,
  tone = "accent",
  className,
  size = "md",
}: {
  value: number;
  tone?: Tone;
  className?: string;
  size?: "sm" | "md";
}) {
  const t = toneVar[tone];
  return (
    <div
      className={cn(
        "w-full overflow-hidden rounded-full bg-[var(--bd-subtle)]",
        size === "sm" ? "h-1" : "h-1.5",
        className,
      )}
      role="progressbar"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: t.color }}
      />
    </div>
  );
}

/* --------------------------------- Meter ----------------------------------- */

export function Meter({
  value,
  max = 100,
  tone = "accent",
  label,
  suffix,
}: {
  value: number;
  max?: number;
  tone?: Tone;
  label?: string;
  suffix?: string;
}) {
  const pct = (value / max) * 100;
  return (
    <div className="flex items-center gap-2">
      <Progress value={pct} tone={tone} size="sm" className="flex-1" />
      <span className="w-14 shrink-0 text-right text-[11.5px] font-medium tabular-nums text-[var(--tx-secondary)]">
        {label ?? value}
        {suffix}
      </span>
    </div>
  );
}

/* ---------------------------------- Kbd ------------------------------------ */

export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-[20px] items-center justify-center rounded border border-[var(--bd-default)] bg-[var(--bg-inset)] px-1 font-sans text-[10.5px] font-medium text-[var(--tx-tertiary)]">
      {children}
    </kbd>
  );
}

/* --------------------------------- Divider --------------------------------- */

export function Divider({ className, vertical = false }: { className?: string; vertical?: boolean }) {
  return (
    <div
      role="separator"
      className={cn(
        vertical ? "h-full w-px" : "h-px w-full",
        "border-[var(--bd-subtle)]",
        vertical ? "bg-[var(--bd-subtle)]" : "bg-[var(--bd-subtle)]",
        className,
      )}
    />
  );
}

/* -------------------------------- Callout ---------------------------------- */

export function Callout({
  tone = "info",
  title,
  children,
  icon,
  className,
}: {
  tone?: Tone;
  title?: string;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}) {
  const t = toneVar[tone];
  return (
    <div
      className={cn(
        "flex gap-2.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] p-3 shadow-[var(--sh-card)]",
        className,
      )}
    >
      {icon && (
        <span className="mt-px shrink-0" style={{ color: t.color }}>
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {title && (
          <p className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
            {title}
          </p>
        )}
        {children && (
          <div className="text-[12px] leading-[18px] text-[var(--tx-secondary)]">{children}</div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Theme Toggle ------------------------------- */

export function ThemeToggleButton({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      onClick={toggle}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      className={cn(
        "inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[var(--bd-default)] bg-[var(--bg-surface)] text-[var(--tx-secondary)] shadow-[var(--sh-card)] transition-colors hover:border-[var(--bd-strong)] hover:bg-[var(--bg-inset)] hover:text-[var(--tx-primary)]",
        className,
      )}
    >
      {theme === "dark" ? (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
        </svg>
      )}
    </button>
  );
}
