/* ────────────────────────────────────────────────────────────────────────
   KycQueue.tsx — identity review queue (list + detail).
   GET  /kyc/review-queue · GET /kyc/:userId/history
   POST /kyc/:userId/review · GET /kyc/documents/:id/url
   Hotkeys: ↑↓ navigate · A approve · R focus reason.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Eye, RefreshCw, Search, ShieldCheck, UserCheck } from "lucide-react";
import { dt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import type { KycDecision, KycItem } from "../opsTypes";
import {
  Card,
  ChecksRow,
  Empty,
  ErrorBox,
  FilterSelect,
  Kv,
  LoadingBox,
  OpsActionModal,
  PageHead,
  Pager,
  Pill,
  isTyping,
  useHotkeys,
  useToast,
  Button,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

const KYC_REASONS = [
  "Photo is unclear, blurry, or cropped. Please re-upload a clear image.",
  "Name on document does not match submitted name.",
  "Document appears to be expired.",
];

export default function KycQueue({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [status, setStatus] = useState("UNDER_REVIEW");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);
  const [reason, setReason] = useState("");
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<KycDecision | null>(null);

  const page = useListPage<KycItem>(
    (p) => opsListApi.kycQueue({ ...p, status: status || undefined }),
    25,
    [status],
  );
  const { rows, total, loading, error, reload } = page;

  /* Review history lives on its own route; load it for the open record. */
  const [history, setHistory] = useState<Record<string, KycItem["history"]>>({});
  const [historyErr, setHistoryErr] = useState<string | null>(null);

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    setReason("");
    setCustom("");
    if (rows.length > 0 && !rows.some((k) => k.id === focusId) && status !== "") {
      setStatus("");
    }
  }, [focusId, rows, status]);

  const sel = rows.find((k) => k.id === selId) ?? null;
  const selCanReview = Boolean(
    sel &&
      sel.status !== "PENDING" &&
      (sel.status === "UNDER_REVIEW" ||
        sel.docs.length > 0 ||
        sel.doc !== "—" ||
        sel.tin ||
        sel.biz ||
        sel.faydaA),
  );

  /* History arrives from its own route, so merge it back onto the record the
     DETAIL pane renders.

     It must not be merged onto the list. The list column previously rendered
     an array built from `sel` alone, which meant it held zero cards until
     something was selected — and nothing could be selected because there were
     no cards to click. The queue was therefore permanently empty for every
     status, filter and date, while the stat tiles (which read `rows`/`total`)
     still showed real numbers. The list column renders `rows`; hotkeys
     navigate `rows`. */
  const detail = useMemo(
    () => (sel ? { ...sel, history: history[sel.id] ?? sel.history } : null),
    [sel, history],
  );

  /* Fetch the selected applicant's decision history once per selection. */
  useEffect(() => {
    if (!selId) {
      setHistoryErr(null);
      return;
    }
    let alive = true;
    setHistoryErr(null);
    void opsApi
      .kycHistory(selId)
      .then((events) => {
        if (!alive) return;
        setHistory((prev) => ({
          ...prev,
          [selId]: events.map((e) => ({
            d: e.decision,
            by: e.staffUserId,
            at: e.createdAt,
            reason: e.reason ?? undefined,
          })),
        }));
      })
      .catch(() => {
        if (alive) setHistoryErr("Audit history could not be loaded.");
      });
    return () => {
      alive = false;
    };
  }, [selId]);

  const decide = useCallback(
    async (decision: KycDecision, reasonOverride?: string): Promise<boolean> => {
      if (!sel) return false;
      let r = reasonOverride ?? reason;
      if (r === "custom") r = custom.trim();
      if (decision === "CLEARER")
        r = KYC_REASONS[0];
      if (decision === "REJECTED" && !r) {
        toast("Please provide a rejection reason.");
        return false;
      }
      setBusy(true);
      try {
        await opsApi.kycDecide(sel.id, decision, r || undefined);
        toast(
          decision === "VERIFIED"
            ? `${sel.name || sel.email} verified for ${sel.tier.replace("_", " ")}.`
            : decision === "CLEARER"
              ? "Clearer photo requested from user."
              : "Application rejected.",
        );
        setSelId(null);
        setReason("");
        setCustom("");
        reload();
        ui.refreshBadges();
        return true;
      } catch (e) {
        toast(e instanceof Error ? e.message : "Decision failed");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [sel, reason, custom, reload, toast, ui],
  );

  useHotkeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (ui.viewerOpen || ui.paletteOpen || confirmDecision || isTyping() || !rows.length) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const idx = rows.findIndex((k) => k.id === selId);
        if (e.key === "ArrowDown" && idx >= 0 && idx < rows.length - 1) {
          e.preventDefault();
          setSelId(rows[idx + 1].id);
          setReason("");
          setCustom("");
        }
        if (e.key === "ArrowUp" && idx > 0) {
          e.preventDefault();
          setSelId(rows[idx - 1].id);
          setReason("");
          setCustom("");
        }
        if ((e.key === "a" || e.key === "A") && sel && selCanReview) {
          e.preventDefault();
          setConfirmDecision("VERIFIED");
        }
        if ((e.key === "r" || e.key === "R") && sel && selCanReview) {
          e.preventDefault();
          setConfirmDecision("REJECTED");
        }
      },
      [rows, selId, sel, selCanReview, confirmDecision, ui.viewerOpen, ui.paletteOpen],
    ),
  );

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const openDocs = (i: number) => {
    if (!sel) return;
    ui.openViewer(
      sel.docs.map((d) => ({ ...d, name: sel.name, doc: sel.doc, tin: sel.tin ?? undefined })),
      i,
    );
  };

  return (
    <div className="fade">
      <PageHead
        title="KYC Reviews"
        sub={`Identity verification queue — ${total.toLocaleString()} ${status === "UNDER_REVIEW" ? "pending review" : status ? status.toLowerCase().replace("_", " ") : "applications"}`}
        right={
          <Button variant="outline" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />
      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Matching applications"
          v={total.toLocaleString()}
          active={status === ""}
          title="Show all KYC applications"
          onClick={() => {
            setStatus("");
            setSelId(null);
          }}
        />
        <Kv
          k="On this page"
          v={String(rows.length)}
          active={status === "UNDER_REVIEW"}
          title="Filter to pending KYC reviews"
          onClick={() => {
            setStatus("UNDER_REVIEW");
            setSelId(null);
          }}
        />
        <Kv
          k="PEP matches"
          v={String(rows.filter((k) => k.pep).length)}
          warn={rows.some((k) => k.pep)}
          title="Focus applicant with PEP screening alert"
          onClick={() => {
            const p = rows.find((k) => k.pep);
            if (p) setSelId(p.id);
          }}
        />
        <Kv
          k="With documents"
          v={String(rows.filter((k) => k.docs.length > 0).length)}
          title="Focus applicant with identity documents ready for inspection"
          onClick={() => {
            const d = rows.find((k) => k.docs.length > 0);
            if (d) setSelId(d.id);
          }}
        />
      </div>
      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search KYC applications"
            placeholder="Search name, Fayda ID, email, phone or UCID…"
            value={page.search}
            onChange={(e) => page.setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={status}
          onChange={(v) => {
            setStatus(v);
            setSelId(null);
          }}
          options={["UNDER_REVIEW", "VERIFIED", "REJECTED"]}
          allLabel="All submitted"
          label="KYC status"
        />
        <Button variant="outline" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      <div className="queue-wrap">
        <div className="queue-list">
          {rows.length === 0 ? (
            <Card className="card-pad" style={{ padding: "36px 16px", textAlign: "center" }}>
              <Empty icon={ShieldCheck}>No KYC applications in this view.</Empty>
            </Card>
          ) : (
            rows.map((k) => (
              <button
                type="button"
                key={k.id}
                className={`q-card ${selId === k.id ? "selected" : ""}`}
                onClick={() => {
                  setSelId(k.id);
                  setReason("");
                  setCustom("");
                }}
              >
                <div className="q-head">
                  <strong>{k.name || k.email}</strong>
                  <span className="q-date">{dt(k.updated)}</span>
                </div>
                {k.name ? (
                  <div style={{ fontSize: 12, color: "var(--ops-text-2)", marginTop: 2 }}>
                    {k.email}
                  </div>
                ) : null}
                <div className="q-sub">
                  <span className="subject">{k.tier.replace("_", " ")} Request</span>
                  <Pill s={k.status} />
                </div>
                {k.pep || k.dup ? (
                  <div style={{ marginTop: 7 }}>
                    <span className="check fail" style={{ fontSize: 11 }}>
                      {k.pep ? "PEP match" : "Duplicate identity"}
                    </span>
                  </div>
                ) : null}
              </button>
            ))
          )}
          <Pager
            page={page.page}
            pages={page.pages}
            total={total}
            onPage={page.setPage}
            unit="applications"
          />
        </div>

        {detail ? (
          <Card className="queue-detail">
            <div className="qd-head">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h3>Identity Review</h3>
                <Pill s={detail.status} />
              </div>
              <div className="qd-meta">
                User: {detail.email} · UCID <span className="mono">{detail.ucid}</span> · {detail.name}
              </div>
            </div>
            <div className="qd-body">
              <div className="sec-title" style={{ marginTop: 0 }}>Extracted Information</div>
              <div className="info-grid">
                <div className="kv"><div className="kv-k">Tier Request</div><div className="kv-v" style={{ fontSize: 14 }}>{detail.tier.replace("_", " ")}</div></div>
                <div className="kv"><div className="kv-k">Fayda Number</div><div className="kv-v mono" style={{ fontSize: 14 }}>{detail.doc}</div></div>
                {detail.tier !== "TIER_1" ? (
                  <>
                    <div className="kv"><div className="kv-k">TIN</div><div className="kv-v mono" style={{ fontSize: 14 }}>{detail.tin ?? "—"}</div></div>
                    <div className="kv"><div className="kv-k">Business Reg</div><div className="kv-v mono" style={{ fontSize: 14 }}>{detail.biz ?? "—"}</div></div>
                  </>
                ) : null}
              </div>
              <div className="sec-title" style={{ marginTop: 20 }}>Automated Checks</div>
              <ChecksRow faydaA={detail.faydaA} faydaS={detail.faydaS} pep={detail.pep} dup={detail.dup} />
              {detail.flag && !detail.dup ? (
                <div style={{ marginTop: 8 }}>
                  <span className="check warn" style={{ fontSize: 12 }}>
                    Routed to you: {detail.flag.replace(/[_-]/g, " ").toLowerCase()}
                  </span>
                </div>
              ) : null}
              <div className="sec-title" style={{ marginTop: 20 }}>Submitted Evidence</div>
              <div className="doc-tiles">
                {detail.docs.map((d, i) => (
                  <button type="button" className="doc-tile" key={d.id} onClick={() => openDocs(i)}>
                    <Eye size={14} /> {d.t}
                  </button>
                ))}
              </div>
              {historyErr ? (
                <div style={{ marginTop: 12, fontSize: 12, color: "var(--ops-text-3)" }}>
                  {historyErr}
                </div>
              ) : null}
              {detail.history.length ? (
                <>
                  <div className="sec-title" style={{ marginTop: 20 }}>Review History</div>
                  {detail.history.map((h, i) => (
                    <div className="hist-item" key={i}>
                      <b>{h.d}</b> by <span className="mono">{h.by}</span> · {dt(h.at)}
                      {h.reason ? <div className="hist-reason">Reason: {h.reason}</div> : null}
                    </div>
                  ))}
                </>
              ) : null}
            </div>
            <div className="qd-actions">
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <select
                  className="sel"
                  id="kyc-reason"
                  aria-label="Select rejection reason"
                  style={{ flex: "1 1 220px", minWidth: 0 }}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="">— Select rejection reason (press R) —</option>
                  {KYC_REASONS.map((v) => (
                    <option value={v} key={v}>{v.split(".")[0]}</option>
                  ))}
                  <option value="custom">Custom reason…</option>
                </select>
                {/* Was `disabled={busy || !(sel.pep || sel.dup)}`, which meant a
                    reviewer could only reject PEP and duplicate cases — a plain
                    blurry-photo rejection was impossible from the queue. */}
                <Button variant="destructive" disabled={busy || !selCanReview} onClick={() => setConfirmDecision("REJECTED")}>
                  Reject{" "}
                  <span className="kbd" style={{ background: "rgba(255,255,255,.25)", borderColor: "rgba(255,255,255,.4)", color: "#fff" }}>
                    R
                  </span>
                </Button>
                <Button variant="outline" disabled={busy || !selCanReview} onClick={() => setConfirmDecision("CLEARER")}>
                  Ask for Clearer Photo
                </Button>
                <Button disabled={busy || !selCanReview} title="Press A" onClick={() => setConfirmDecision("VERIFIED")}>
                  <Check size={15} /> Approve{" "}
                  <span className="kbd" style={{ background: "rgba(255,255,255,.25)", borderColor: "rgba(255,255,255,.4)", color: "#fff" }}>
                    A
                  </span>
                </Button>
              </div>
              {!selCanReview ? (
                <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--ops-amber)" }}>
                  No submitted KYC evidence — unsubmitted records cannot be approved or rejected.
                </div>
              ) : null}
              {reason === "custom" ? (
                <div style={{ marginTop: 10 }}>
                  <input className="inp" placeholder="Type custom rejection reason…" value={custom} onChange={(e) => setCustom(e.target.value)} />
                </div>
              ) : null}
              <div className="kbd-hint" style={{ marginTop: 10 }}>
                <span className="kbd">↑</span> <span className="kbd">↓</span> navigate queue ·{" "}
                <span className="kbd">A</span> confirm approve · <span className="kbd">R</span> confirm reject ·{" "}
                <span className="kbd">Esc</span> close viewer / dialog
              </div>
            </div>
          </Card>
        ) : (
          <Card className="queue-detail">
            <div className="empty-detail">
              <UserCheck size={40} style={{ color: "var(--ops-text-3)" }} />
              <p>Select a record to review.</p>
              <span className="kbd-hint">
                Tip: use <span className="kbd">↑</span> <span className="kbd">↓</span> arrows to navigate the queue
              </span>
            </div>
          </Card>
        )}
      </div>

      <OpsActionModal
        open={Boolean(confirmDecision && detail)}
        title={
          confirmDecision === "VERIFIED"
            ? "Confirm KYC Approval"
            : confirmDecision === "CLEARER"
              ? "Request Clearer Photo"
              : "Confirm KYC Rejection"
        }
        description={
          detail
            ? `${detail.name || detail.email} (${detail.email}) · ${detail.tier.replace("_", " ")} · Doc ${detail.doc}`
            : undefined
        }
        tone={confirmDecision === "REJECTED" ? "danger" : "primary"}
        confirmLabel={
          confirmDecision === "VERIFIED"
            ? "Confirm Approval"
            : confirmDecision === "CLEARER"
              ? "Request Clearer Photo"
              : "Confirm Rejection"
        }
        busy={busy}
        fields={
          confirmDecision === "REJECTED"
            ? [
                {
                  name: "reason",
                  label: "Rejection Reason",
                  placeholder: "Explain why this KYC submission cannot be verified…",
                  initialValue: reason === "custom" ? custom : reason,
                  multiline: true,
                  required: true,
                  minLength: 5,
                  maxLength: 500,
                },
              ]
            : []
        }
        onConfirm={async ({ values }) => {
          const d = confirmDecision;
          if (!d) return;
          const ok = await decide(d, d === "REJECTED" ? values.reason : undefined);
          if (ok) setConfirmDecision(null);
        }}
        onCancel={() => !busy && setConfirmDecision(null)}
      />
    </div>
  );
}
