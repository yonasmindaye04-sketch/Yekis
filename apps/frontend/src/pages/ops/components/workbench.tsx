/* ────────────────────────────────────────────────────────────────────────
   workbench.tsx — shared presentational pieces for the two-screen Ops
   Console workbenches (queue + case workspace). The visual language is the
   one established by Risk & Fraud, Profile Reports, Support Desk and Dispute
   Mediation; the class names are scoped under .ops-root in ops-console.css.
   ──────────────────────────────────────────────────────────────────────── */

import type { ReactNode } from "react";
import { Eye, FileText } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type WbTone = "warn" | "danger" | "success" | "info" | "violet";

export function WbKpi({
  label,
  tone,
  icon: Icon,
  value,
  foot,
  chip,
  chipTone = "neutral",
  active,
  title,
  onClick,
}: {
  label: string;
  tone: WbTone;
  icon: LucideIcon;
  value: ReactNode;
  foot?: string;
  chip?: string | null;
  chipTone?: "neutral" | "info" | "danger" | "success" | "warn";
  active?: boolean;
  title?: string;
  onClick?: () => void;
}) {
  const className = `ops-wb-kpi ops-wb-kpi-${tone}${active ? " is-active" : ""}`;
  const inner = (
    <>
      <span className={`ops-wb-kpi-band ops-wb-kpi-band-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
      </span>
      <span className="ops-wb-kpi-value">{value}</span>
      {foot || chip ? (
        <span className="ops-wb-kpi-foot">
          <span>{foot}</span>
          {chip ? (
            <span className={`ops-wb-chip ops-wb-chip-${chipTone}`}>{chip}</span>
          ) : null}
        </span>
      ) : null}
    </>
  );
  if (!onClick) {
    return (
      <div className={className} title={title}>
        {inner}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      aria-pressed={typeof active === "boolean" ? active : undefined}
      title={title}
    >
      {inner}
    </button>
  );
}

export function WbCheck({
  tone = "ok",
  icon: Icon,
  children,
}: {
  tone?: "ok" | "warn" | "fail" | "none";
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span className={`ops-wb-check ops-wb-check-${tone}`}>
      {Icon ? <Icon size={13} aria-hidden="true" /> : null}
      <span>{children}</span>
    </span>
  );
}

export function WbDoc({
  label,
  onClick,
  icon: Icon = FileText,
}: {
  label: string;
  onClick: () => void;
  icon?: LucideIcon;
}) {
  return (
    <button type="button" className="ops-wb-doc" onClick={onClick}>
      <span className="ops-wb-doc-ico">
        <Icon size={19} aria-hidden="true" />
      </span>
      <span className="ops-wb-doc-lbl">{label}</span>
      <span className="ops-wb-doc-tag">
        <Eye size={10} aria-hidden="true" /> Inspect
      </span>
    </button>
  );
}

export function WbNotice({
  tone = "info",
  icon: Icon,
  strong,
  children,
}: {
  tone?: "info" | "warn" | "danger" | "success";
  icon?: LucideIcon;
  strong?: ReactNode;
  children?: ReactNode;
}) {
  const toneClass = tone === "info" ? "" : ` ops-wb-notice-${tone}`;
  return (
    <div className={`ops-wb-notice${toneClass}`}>
      {Icon ? (
        <span className="ops-wb-notice-ico" aria-hidden="true">
          <Icon size={16} />
        </span>
      ) : null}
      <div className="ops-wb-notice-copy">
        {strong ? <strong>{strong}</strong> : null}
        {strong && children ? " " : null}
        {children}
      </div>
    </div>
  );
}

export function WbFact({
  label,
  value,
  sub,
  wide,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  wide?: boolean;
  tone?: "info" | "success" | "danger" | "warn";
}) {
  const valueClass = tone
    ? `ops-wb-fact-value ops-wb-fact-value-${tone}`
    : "ops-wb-fact-value";
  return (
    <div className={`ops-wb-fact${wide ? " ops-wb-fact-wide" : ""}`}>
      <span className="ops-wb-fact-label">{label}</span>
      <span className={valueClass}>{value}</span>
      {sub ? <span className="ops-wb-fact-sub">{sub}</span> : null}
    </div>
  );
}
