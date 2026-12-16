/* ────────────────────────────────────────────────────────────────────────
   AuditLogs.tsx — immutable audit trail.
   GET /admin/audit-logs (audit.view). The route has no date filter and no
   server-side text search, so the query narrows the loaded page; paging is
   server-side.
   ──────────────────────────────────────────────────────────────────────── */

import { FileText, RefreshCw, Search } from "lucide-react";
import { dts, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import type { RawAuditLog } from "../opsBackend";
import {
  Button,
  Empty,
  ErrorBox,
  Kv,
  LoadingBox,
  OpsTable,
  PageHead,
  Pager,
  Pill,
} from "../components/ui";

export default function AuditLogs() {
  const list = useListPage<RawAuditLog>(opsListApi.auditLogs);
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  return (
    <div className="fade">
      <PageHead
        title="Audit Logs"
        sub="Append-only record of privileged actions across the platform"
      />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kv k="Total entries" v={total.toLocaleString()} />
        <Kv k="On this page" v={String(rows.length)} />
        <Kv
          k="With an amount"
          v={String(rows.filter((r) => r.amountMinor != null).length)}
        />
        <Kv k="Staff actors" v={String(rows.filter((r) => r.actorRole).length)} />
      </div>
      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search audit logs by event, entity, action, actor or user ID"
            placeholder="Search event, entity, action, actor or user ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button variant="outline" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>
      {error && rows.length === 0 ? (
        <ErrorBox error={error} reload={reload} />
      ) : loading && rows.length === 0 ? (
        <LoadingBox />
      ) : (
        <OpsTable
          heads={["Event", "Entity", "Action", "Actor", "Amount", "IP", "When"]}
          foot={
            <Pager page={page} pages={pages} total={total} onPage={setPage} unit="entries" />
          }
        >
          {rows.length === 0 ? (
            <tr>
              <td colSpan={7}>
                <Empty
                  icon={FileText}
                  title="No audit entries match"
                  description="Try a broader search or refresh the log to check for new privileged actions."
                />
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <div className="cell-main">{r.eventType.replace(/_/g, " ")}</div>
                  <div className="cell-sub mono">{r.id}</div>
                </td>
                <td style={{ fontSize: 12.5 }}>
                  <div>{r.entityType}</div>
                  <div className="cell-sub mono">{r.entityId}</div>
                </td>
                <td>
                  {r.action ? (
                    <Pill s={r.action} />
                  ) : (
                    <span style={{ color: "var(--ops-text-3)" }}>—</span>
                  )}
                </td>
                <td style={{ fontSize: 12.5 }}>{r.actorRole ?? "—"}</td>
                <td className="amount">
                  {r.amountMinor != null ? (r.amountMinor / 100).toLocaleString() : "—"}
                </td>
                <td className="mono" style={{ fontSize: 12 }}>
                  {r.ipAddress ?? "—"}
                </td>
                <td style={{ color: "var(--ops-text-2)", fontSize: 12.5 }}>
                  {dts(r.createdAt)}
                </td>
              </tr>
            ))
          )}
        </OpsTable>
      )}
      <div className="kbd-hint" style={{ marginTop: 10 }}>
        Server-side search matches <span className="mono">eventType</span>,{" "}
        <span className="mono">entityType</span>, <span className="mono">entityId</span>,{" "}
        <span className="mono">action</span>, <span className="mono">actorRole</span>, and{" "}
        <span className="mono">userId</span>.
      </div>
    </div>
  );
}
