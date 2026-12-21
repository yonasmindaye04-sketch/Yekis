/* ────────────────────────────────────────────────────────────────────────
   KycQueue.tsx — identity review queue (list + detail).
   GET  /kyc/review-queue · GET /kyc/:userId/history
   POST /kyc/:userId/review · GET /kyc/documents/:id/url
   Hotkeys: ↑↓ navigate · A approve · R focus reason.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Eye, FileWarning, Loader2, Maximize2, PencilLine, RefreshCw, Search, ShieldCheck, UserCheck } from "lucide-react";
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
  "Fayda ID number on uploaded card does not match submitted number.",
  "Name on document does not match submitted name.",
  "Photo is unclear, blurry, or cropped. Please re-upload a clear image.",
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
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMime, setPreviewMime] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [previewReloadTick, setPreviewReloadTick] = useState(0);
  const [editingAccuracy, setEditingAccuracy] = useState(false);
  const [verifiedFullName, setVerifiedFullName] = useState("");
  const [verifiedDocNumber, setVerifiedDocNumber] = useState("");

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

  useEffect(() => {
    setPreviewIdx(0);
    setEditingAccuracy(false);
    setVerifiedFullName(sel?.name ?? "");
    setVerifiedDocNumber(sel?.doc && sel.doc !== "—" ? sel.doc : "");
  }, [selId, sel?.name, sel?.doc]);

  const activeDocId = detail?.docs[previewIdx]?.id ?? null;

  useEffect(() => {
    if (!activeDocId) {
      setPreviewUrl(null);
      setPreviewMime(null);
      setPreviewErr(null);
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    let cleanupBlob: (() => void) | null = null;
    setPreviewLoading(true);
    setPreviewErr(null);
    setPreviewUrl(null);
    setPreviewMime(null);

    opsApi
      .kycDocumentBlob(activeDocId)
      .then((res) => {
        if (!alive) {
          res.cleanup();
          return;
        }
        cleanupBlob = res.cleanup;
        setPreviewMime(res.contentType);
        setPreviewUrl(res.blobUrl);
      })
      .catch((e: unknown) => {
        if (alive) {
          setPreviewErr(
            e instanceof Error ? e.message : "Could not load uploaded document photo.",
          );
        }
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });

    return () => {
      alive = false;
      cleanupBlob?.();
    };
  }, [activeDocId, previewReloadTick]);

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
        r = KYC_REASONS[2];
      if (decision === "REJECTED" && !r) {
        toast("Please provide a rejection reason.");
        return false;
      }
      const trimmedName = verifiedFullName.trim();
      const trimmedDoc = verifiedDocNumber.trim();
      const corrections =
        decision === "VERIFIED" && editingAccuracy
          ? {
              ...(trimmedName && trimmedName !== sel.name
                ? { verifiedFullName: trimmedName }
                : {}),
              ...(trimmedDoc && trimmedDoc !== sel.doc
                ? { verifiedDocumentNumber: trimmedDoc }
                : {}),
            }
          : undefined;
      if (decision === "VERIFIED" && editingAccuracy) {
        if (trimmedName.length < 2) {
          toast("Verified full name must be at least 2 characters.");
          return false;
        }
        if (trimmedDoc.length < 4) {
          toast("Verified Fayda / ID number must be at least 4 characters.");
          return false;
        }
      }
      setBusy(true);
      try {
        await opsApi.kycDecide(sel.id, decision, r || undefined, corrections);
        toast(
          decision === "VERIFIED"
            ? `${trimmedName || sel.name || sel.email} verified for ${sel.tier.replace("_", " ")}.`
            : decision === "CLEARER"
              ? "Clearer photo requested from user."
              : "Application rejected.",
        );
        setSelId(null);
        setReason("");
        setCustom("");
        setEditingAccuracy(false);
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
    [sel, reason, custom, editingAccuracy, verifiedFullName, verifiedDocNumber, reload, toast, ui],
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
    const effectiveName = editingAccuracy && verifiedFullName.trim() ? verifiedFullName.trim() : sel.name;
    const effectiveDoc = editingAccuracy && verifiedDocNumber.trim() ? verifiedDocNumber.trim() : sel.doc;
    ui.openViewer(
      sel.docs.map((d) => ({
        ...d,
        name: effectiveName,
        accountName: sel.accountName,
        doc: effectiveDoc,
        dob: sel.dob ?? undefined,
        tin: sel.tin ?? undefined,
      })),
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
      <div className="grid g4 ops-mb-12">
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
              <Empty
                icon={ShieldCheck}
                title="No KYC applications in this view"
                description="Choose another status or clear the search to find identity reviews."
              />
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
                  <div className="ops-muted-sm ops-mt-2">{k.email}</div>
                ) : null}
                <div className="q-sub">
                  <span className="subject">{k.tier.replace("_", " ")} Request</span>
                  <Pill s={k.status} />
                </div>
                {k.pep || k.dup ? (
                  <div className="ops-checks-line">
                    <span className="check fail ops-check-sm">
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
              <div className="ops-row-between">
                <h3>Identity Review</h3>
                <Pill s={detail.status} />
              </div>
              <div className="qd-meta">
                User: {detail.email} · UCID <span className="mono">{detail.ucid}</span> · {detail.name}
              </div>
            </div>
            <div className="qd-body">
              <div className="sec-title ops-mt-0">Extracted Information</div>
              <div className="info-grid">
                <div className="kv"><div className="kv-k">Tier Request</div><div className="kv-v kv-v-sm">{detail.tier.replace("_", " ")}</div></div>
                <div className="kv"><div className="kv-k">Fayda Number</div><div className="kv-v kv-v-sm mono">{detail.doc}</div></div>
                {detail.tier !== "TIER_1" ? (
                  <>
                    <div className="kv"><div className="kv-k">TIN</div><div className="kv-v kv-v-sm mono">{detail.tin ?? "—"}</div></div>
                    <div className="kv"><div className="kv-k">Business Reg</div><div className="kv-v kv-v-sm mono">{detail.biz ?? "—"}</div></div>
                  </>
                ) : null}
              </div>
              <div className="sec-title ops-mt-20">Automated Checks</div>
              <ChecksRow faydaA={detail.faydaA} faydaS={detail.faydaS} pep={detail.pep} dup={detail.dup} />
              {detail.flag && !detail.dup ? (
                <div className="ops-checks-line">
                  <span className="check warn ops-check-sm">
                    Routed to you: {detail.flag.replace(/[_-]/g, " ").toLowerCase()}
                  </span>
                </div>
              ) : null}
              <div className="sec-title ops-mt-20">Submitted Evidence &amp; Card vs Filled Check</div>
              {detail.docs.length === 0 ? (
                <div className="ops-muted-sm ops-mt-6">
                  No ID photos or supporting documents attached to this record.
                </div>
              ) : (
                <div className="kyc-review-split">
                  <div className="kyc-inline-card">
                    <div className="ops-row-between">
                      <div className="doc-tiles">
                        {detail.docs.map((d, i) => (
                          <button
                            type="button"
                            className={`doc-tile ${i === previewIdx ? "active" : ""}`}
                            key={d.id}
                            onClick={() => setPreviewIdx(i)}
                          >
                            <Eye size={14} /> {d.t}
                          </button>
                        ))}
                      </div>
                      <Button variant="info" subtle size="sm" onClick={() => openDocs(previewIdx)}>
                        <Maximize2 size={13} /> Zoom / Rotate
                      </Button>
                    </div>
                    <div className="kyc-inline-frame">
                      {previewLoading ? (
                        <div className="ops-kyc-loading">
                          <Loader2 size={16} className="spin" /> Loading uploaded photo…
                        </div>
                      ) : previewErr ? (
                        <div role="alert" className="ops-kyc-preview-error">
                          <FileWarning size={20} />
                          <div className="ops-kyc-preview-error-title">{previewErr}</div>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setPreviewReloadTick((n) => n + 1)}
                          >
                            <RefreshCw size={12} /> Retry load
                          </Button>
                        </div>
                      ) : previewUrl && previewMime === "application/pdf" ? (
                        <iframe
                          className="kyc-inline-pdf"
                          src={previewUrl}
                          title={detail.docs[previewIdx]?.t ?? "KYC PDF"}
                        />
                      ) : previewUrl ? (
                        <img
                          className="kyc-inline-img"
                          src={previewUrl}
                          alt={detail.docs[previewIdx]?.t ?? "Uploaded KYC document"}
                          onClick={() => openDocs(previewIdx)}
                          onError={() => setPreviewErr("The uploaded file could not be rendered as an image.")}
                        />
                      ) : null}
                    </div>
                    <div className="ops-kyc-note">
                      Inspect the printed ID number and name on the photo directly against the filled values on the right. Click image to zoom &amp; rotate.
                    </div>
                  </div>

                  <div className="kyc-compare-card">
                    <div className="ops-kyc-card-head">
                      <strong className="ops-kyc-card-title">
                        Filled Applicant Details
                      </strong>
                      {selCanReview ? (
                        <Button
                          variant="info"
                          subtle
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            if (editingAccuracy) {
                              setEditingAccuracy(false);
                              setVerifiedFullName(detail.name ?? "");
                              setVerifiedDocNumber(detail.doc && detail.doc !== "—" ? detail.doc : "");
                            } else {
                              setEditingAccuracy(true);
                            }
                          }}
                        >
                          <PencilLine size={12} /> {editingAccuracy ? "Cancel edit" : "Correct to match card"}
                        </Button>
                      ) : null}
                    </div>

                    {editingAccuracy ? (
                      <div className="ops-kyc-edit">
                        <div>
                          <label htmlFor="kyc-verify-name">
                            Full Name on Card
                          </label>
                          <input
                            id="kyc-verify-name"
                            className="inp"
                            value={verifiedFullName}
                            maxLength={160}
                            onChange={(e) => setVerifiedFullName(e.target.value)}
                            placeholder="Exact full name printed on card"
                          />
                        </div>
                        <div>
                          <label htmlFor="kyc-verify-doc">
                            Fayda / Document Number on Card
                          </label>
                          <input
                            id="kyc-verify-doc"
                            className="inp mono"
                            value={verifiedDocNumber}
                            maxLength={64}
                            onChange={(e) => setVerifiedDocNumber(e.target.value)}
                            placeholder="Exact number printed on card"
                          />
                        </div>
                        <div className="ops-kyc-warn">
                          Any edited values are saved to the KYC record and logged in the audit trail when you click Approve.
                        </div>
                      </div>
                    ) : (
                      <div className="ops-kyc-fields">
                        <div>
                          <div className="ops-kyc-label">Filled Full Name</div>
                          <div className="ops-kyc-value">{detail.name || "—"}</div>
                        </div>
                        <div>
                          <div className="ops-kyc-label">Filled Fayda / ID Number</div>
                          <div className="mono ops-kyc-value">{detail.doc || "—"}</div>
                        </div>
                        <div>
                          <div className="ops-kyc-label">Filled Date of Birth</div>
                          <div className="mono ops-kyc-value">{detail.dob || "—"}</div>
                        </div>
                        {detail.accountName && detail.accountName !== detail.name ? (
                          <div>
                            <div className="ops-kyc-label">Account Profile Name</div>
                            <div className="ops-kyc-value">{detail.accountName}</div>
                          </div>
                        ) : null}
                        {detail.phone ? (
                          <div>
                            <div className="ops-kyc-label">Account Phone</div>
                            <div className="mono ops-kyc-value">{detail.phone}</div>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {historyErr ? (
                <div className="ops-kyc-note ops-mt-12">
                  {historyErr}
                </div>
              ) : null}
              {detail.history.length ? (
                <>
                  <div className="sec-title ops-mt-20">Review History</div>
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
              <div className="ops-queue-actions">
                <select
                  className="sel"
                  id="kyc-reason"
                  aria-label="Select rejection reason"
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
                <Button variant="danger" disabled={busy || !selCanReview} onClick={() => setConfirmDecision("REJECTED")}>
                  Reject{" "}
                  <span className="kbd ops-kbd-solid">
                    R
                  </span>
                </Button>
                <Button variant="warning" disabled={busy || !selCanReview} onClick={() => setConfirmDecision("CLEARER")}>
                  Ask for Clearer Photo
                </Button>
                <Button variant="success" disabled={busy || !selCanReview} title="Press A" onClick={() => setConfirmDecision("VERIFIED")}>
                  <Check size={15} /> Approve{" "}
                  <span className="kbd ops-kbd-solid">
                    A
                  </span>
                </Button>
              </div>
              {!selCanReview ? (
                <div className="ops-queue-note">
                  No submitted KYC evidence — unsubmitted records cannot be approved or rejected.
                </div>
              ) : null}
              {reason === "custom" ? (
                <div className="ops-mt-10">
                  <input className="inp" placeholder="Type custom rejection reason…" value={custom} onChange={(e) => setCustom(e.target.value)} />
                </div>
              ) : null}
              <div className="kbd-hint ops-mt-10">
                <span className="kbd">↑</span> <span className="kbd">↓</span> navigate queue ·{" "}
                <span className="kbd">A</span> confirm approve · <span className="kbd">R</span> confirm reject ·{" "}
                <span className="kbd">Esc</span> close viewer / dialog
              </div>
            </div>
          </Card>
        ) : (
          <Card className="queue-detail">
            <div className="empty-detail">
              <Empty
                icon={UserCheck}
                title="Select a record to review"
                description="Choose an application from the queue to inspect its evidence, automated checks and decision history. Use ↑ ↓ to move between records."
              />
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
            ? `${editingAccuracy && verifiedFullName.trim() ? verifiedFullName.trim() : detail.name || detail.email} (${detail.email}) · ${detail.tier.replace("_", " ")} · Card/Fayda No: ${editingAccuracy && verifiedDocNumber.trim() ? verifiedDocNumber.trim() : detail.doc}`
            : undefined
        }
        tone={
          confirmDecision === "REJECTED"
            ? "danger"
            : confirmDecision === "CLEARER"
              ? "warning"
              : "success"
        }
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
