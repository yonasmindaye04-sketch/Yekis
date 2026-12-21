/* ────────────────────────────────────────────────────────────────────────
   AuditLogs.tsx — immutable audit trail.
   GET /admin/audit-logs (audit.view). Search and paging are server-side;
   the API also supports from/to date bounds that this console does not yet
   expose as controls.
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

function metadataString(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function auditTargetId(row: RawAuditLog): string | null {
  return (
    metadataString(row.metadata, "targetUserId") ??
    (row.entityType === "User" ? row.entityId : null)
  );
}

function auditReason(row: RawAuditLog): string | null {
  return metadataString(row.metadata, "reason");
}

export default function AuditLogs() {
  const list = useListPage<RawAuditLog>(opsListApi.auditLogs);
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  return (
    <div className="fade">
      <PageHead
        title="Audit Logs"
        sub="Append-only record of privileged actions across the platform"
      />
      <div className="grid g4 ops-mb-16">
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
            aria-label="Search audit logs by event, entity, action, actor, user ID or IP address"
            placeholder="Search event, entity, action, actor, user ID or IP…"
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
          heads={["Event", "Entity", "Action", "Actor", "Evidence", "Amount", "IP", "When"]}
          foot={
            <Pager page={page} pages={pages} total={total} onPage={setPage} unit="entries" />
          }
        >
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8}>
                <Empty
                  icon={FileText}
                  title="No audit entries match"
                  description="Try a broader search or refresh the log to check for new privileged actions."
                />
              </td>
            </tr>
          ) : (
            rows.map((r) => {
              const targetId = auditTargetId(r);
              const reason = auditReason(r);
              return (
              <tr key={r.id}>
                <td>
                  <div className="cell-main">{r.eventType.replace(/_/g, " ")}</div>
                  <div className="cell-sub mono">{r.id}</div>
                </td>
                <td className="ops-cell-sm">
                  <div>{r.entityType}</div>
                  <div className="cell-sub mono">{r.entityId}</div>
                </td>
                <td>
                  {r.action ? (
                    <Pill s={r.action} />
                  ) : (
                    <span className="ops-tone-muted">—</span>
                  )}
                </td>
                <td className="ops-cell-sm">{r.actorRole ?? "—"}</td>
                <td className="ops-cell-sm ops-evidence-cell">
                  {targetId ? (
                    <div>
                      <span className="cell-sub">Target</span>{" "}
                      <span className="mono">{targetId}</span>
                    </div>
                  ) : null}
                  {reason ? (
                    <div className={`ops-text-cell${targetId ? " ops-mt-4" : ""}`}>
                      <span className="cell-sub">Reason</span>{" "}
                      <span>{reason}</span>
                    </div>
                  ) : null}
                  {!targetId && !reason ? (
                    <span className="ops-tone-muted">—</span>
                  ) : null}
                </td>
                <td className="amount">
                  {r.amountMinor != null ? (r.amountMinor / 100).toLocaleString() : "—"}
                </td>
                <td className="mono ops-cell-xs">
                  {r.ipAddress ?? "—"}
                </td>
                <td className="ops-tone-secondary ops-cell-sm">
                  {dts(r.createdAt)}
                </td>
              </tr>
              );
            })
          )}
        </OpsTable>
      )}
      <div className="kbd-hint ops-mt-10">
        Server-side search matches <span className="mono">eventType</span>,{" "}
        <span className="mono">entityType</span>, <span className="mono">entityId</span>,{" "}
        <span className="mono">action</span>, <span className="mono">actorRole</span>,{" "}
        <span className="mono">userId</span>, and <span className="mono">ipAddress</span>.
        Deletion targets and mandatory reasons appear in the Evidence column.
      </div>
    </div>
  );
}
