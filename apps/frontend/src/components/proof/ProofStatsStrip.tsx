// === PROOF STATISTICS STRIP =============================================
//
// The member-facing surface of the platform's own figures.
//
// THE ONE RULE
// Below the publication threshold there is NOTHING to show, so the strip
// disappears completely. It does not render an empty card, a dash, a zero or
// a placeholder — an empty card reads as "the platform has no money in
// escrow", which is a different statement from "we do not publish figures
// until there are enough of them to mean something".
//
// The same rule holds when the service is unavailable or the member is not
// signed in: the strip is simply not there.
//
// The figures themselves are computed by one backend service from the
// double-entry ledger, exclude staff/demo/test accounts, are aggregate-only,
// are rounded down, and carry the date the ledger was true.
// ==========================================================================

import { useI18n } from "../../i18n";
import { useProofStats } from "../../hooks/useProofStats";
import { PROOF_STATS_COPY } from "./proofStatsCopy";

function formatAsOf(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ProofStatsStrip() {
  const { stats, asOf } = useProofStats();
  const { language } = useI18n();
  const copy = PROOF_STATS_COPY[language];

  // Nothing published, nothing shown.
  if (stats.length === 0) return null;

  return (
    <section className="sh-card sh-proof-strip" aria-label={copy.title}>
      <div className="sh-card-header">
        <div>
          <h2 className="sh-card-title">{copy.title}</h2>
          <p className="sh-card-desc">{copy.desc}</p>
        </div>
        {asOf && <span className="sh-cell-meta">{copy.asOf(formatAsOf(asOf))}</span>}
      </div>

      <ul className="sh-proof-list">
        {stats.map((stat) => (
          <li key={stat.key} className="sh-proof-item">
            <span className="sh-proof-value sh-tabular">{stat.displayValue}</span>
            <span className="sh-proof-label">{copy.labels[stat.key]}</span>
            <span className="sh-proof-definition sh-cell-meta">
              {stat.definition ?? copy.definitions[stat.key]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
