/* ────────────────────────────────────────────────────────────────────────
   KycQueue.tsx — identity review queue and case workspace.
   GET  /kyc/review-queue · GET /kyc/:userId/history
   POST /kyc/:userId/review · GET /kyc/documents/:id/url
   Hotkeys: ↑↓ navigate · A approve · R focus reason.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Eye,
  FileWarning,
  Loader2,
  Maximize2,
  PencilLine,
  RefreshCw,
  Search,
  ShieldCheck,
  TriangleAlert,
  UserCheck,
  XCircle,
} from "lucide-react";
import { dt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import type { KycDecision, KycItem } from "../opsTypes";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  Pill,
  isTyping,
  useHotkeys,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { WbCheck, WbFact, WbKpi, WbNotice } from "../components/workbench";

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

  const openCase = (id: string) => {
    setSelId(id);
    setReason("");
    setCustom("");
  };

  const closeCase = () => {
    setSelId(null);
    setReason("");
    setCustom("");
  };

  const renderCase = (k: KycItem) => {
    const d = { ...k, history: history[k.id] ?? k.history };
    const canReview = selCanReview;
    return (
      <div className="ops-wb-case">
        <header className="ops-wb-case-head">
          <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#kyc-queue"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  KYC Reviews
                </a>
              </li>
              <li>
                <a
                  href={`#kyc-${d.id}`}
                  aria-current="page"
                  onClick={(event) => event.preventDefault()}
                >
                  {d.name || d.email}
                </a>
              </li>
            </ol>
          </nav>
          <div className="ops-wb-case-title-row">
            <div className="ops-wb-case-heading">
              <h1 className="ops-wb-case-title">{d.name || d.email}</h1>
              <div className="ops-wb-case-labels">
                <Pill s={d.status} />
                <span className="ops-wb-chip">{d.tier.replace("_", " ")} request</span>
                <span className="ops-wb-row-sub mono">{d.ucid}</span>
              </div>
            </div>
            <div className="ops-wb-case-aside">
              <span className="ops-wb-case-aside-value">{d.tier.replace("_", " ")}</span>
              <span className="ops-wb-case-aside-label">Requested tier</span>
            </div>
          </div>
        </header>

        <div className="ops-wb-case-grid">
          <div className="ops-wb-case-main">
            <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="kyc-info-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="kyc-info-title" className="ops-wb-card-title">
                    Applicant &amp; extracted information
                  </h2>
                  <p className="ops-wb-card-sub">
                    {d.email} · Submitted {dt(d.updated)}
                  </p>
                </div>
                <div className="ops-wb-card-actions">
                  <Pill s={d.status} />
                </div>
              </div>
              <div className="ops-wb-facts">
                <WbFact label="Tier request" value={d.tier.replace("_", " ")} />
                <WbFact label="Fayda number" value={<span className="mono">{d.doc || "—"}</span>} />
                {d.tier !== "TIER_1" ? (
                  <>
                    <WbFact label="TIN" value={<span className="mono">{d.tin ?? "—"}</span>} />
                    <WbFact
                      label="Business registration"
                      value={<span className="mono">{d.biz ?? "—"}</span>}
                    />
                  </>
                ) : null}
                {d.dob ? (
                  <WbFact label="Date of birth" value={<span className="mono">{d.dob}</span>} />
                ) : null}
                {d.phone ? (
                  <WbFact label="Account phone" value={<span className="mono">{d.phone}</span>} />
                ) : null}
                {d.accountName && d.accountName !== d.name ? (
                  <WbFact label="Account profile name" value={d.accountName} />
                ) : null}
              </div>
            </section>

            <section className="ops-wb-card" aria-labelledby="kyc-checks-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="kyc-checks-title" className="ops-wb-card-title">
                    Automated checks
                  </h2>
                  <p className="ops-wb-card-sub">
                    Fayda, PEP screening, duplicate identity and routing signals.
                  </p>
                </div>
              </div>
              <div className="ops-wb-checks">
                {d.faydaA ? (
                  d.faydaS ? (
                    <WbCheck tone="ok" icon={CheckCircle2}>
                      Fayda Verified
                    </WbCheck>
                  ) : (
                    <WbCheck tone="fail" icon={XCircle}>
                      Fayda Failed
                    </WbCheck>
                  )
                ) : (
                  <WbCheck tone="none" icon={Clock}>
                    Fayda Unattempted
                  </WbCheck>
                )}
                {d.pep ? (
                  <WbCheck tone="fail" icon={TriangleAlert}>
                    PEP Match
                  </WbCheck>
                ) : null}
                {d.dup ? (
                  <WbCheck tone="fail" icon={TriangleAlert}>
                    Duplicate Flag
                  </WbCheck>
                ) : null}
                {!d.pep && !d.dup ? (
                  <WbCheck tone="ok" icon={CheckCircle2}>
                    No AML flags
                  </WbCheck>
                ) : null}
              </div>
              {d.flag && !d.dup ? (
                <WbNotice tone="warn" icon={TriangleAlert} strong="Routed to you:">
                  {d.flag.replace(/[_-]/g, " ").toLowerCase()}
                </WbNotice>
              ) : null}
            </section>

            <section className="ops-wb-card" aria-labelledby="kyc-evidence-title">
              <div className="ops-wb-card-head">
                <div>
                  <h2 id="kyc-evidence-title" className="ops-wb-card-title">
                    Submitted evidence &amp; card vs filled check
                  </h2>
                  <p className="ops-wb-card-sub">
                    Inspect the printed ID number and name on the photo directly against the filled values.
                  </p>
                </div>
                {d.docs.length > 0 ? (
                  <div className="ops-wb-card-actions">
                    <Button variant="info" subtle size="sm" onClick={() => openDocs(previewIdx)}>
                      <Maximize2 size={13} /> Zoom / Rotate
                    </Button>
                  </div>
                ) : null}
              </div>
              {d.docs.length === 0 ? (
                <div className="ops-wb-note ops-wb-note-warn">
                  No ID photos or supporting documents attached to this record.
                </div>
              ) : (
                <div className="ops-wb-kyc-split">
                  <div className="ops-wb-kyc-preview">
                    <div className="ops-wb-kyc-tabs" role="tablist" aria-label="Submitted documents">
                      {d.docs.map((doc, i) => (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={i === previewIdx}
                          className={`ops-wb-doc-tab${i === previewIdx ? " active" : ""}`}
                          key={doc.id}
                          onClick={() => setPreviewIdx(i)}
                        >
                          <Eye size={14} aria-hidden="true" /> {doc.t}
                        </button>
                      ))}
                    </div>
                    <div className="ops-wb-kyc-frame">
                      {previewLoading ? (
                        <div className="ops-wb-kyc-loading">
                          <Loader2 size={16} className="spin" /> Loading uploaded photo…
                        </div>
                      ) : previewErr ? (
                        <div role="alert" className="ops-wb-kyc-error">
                          <FileWarning size={20} aria-hidden="true" />
                          <div className="ops-wb-kyc-error-title">{previewErr}</div>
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
                          className="ops-wb-kyc-pdf"
                          src={previewUrl}
                          title={d.docs[previewIdx]?.t ?? "KYC PDF"}
                        />
                      ) : previewUrl ? (
                        <img
                          className="ops-wb-kyc-img"
                          src={previewUrl}
                          alt={d.docs[previewIdx]?.t ?? "Uploaded KYC document"}
                          onClick={() => openDocs(previewIdx)}
                          onError={() =>
                            setPreviewErr("The uploaded file could not be rendered as an image.")
                          }
                        />
                      ) : null}
                    </div>
                    <div className="ops-wb-kyc-note">
                      Inspect the printed ID number and name on the photo directly against the filled values on
                      the right. Click image to zoom &amp; rotate.
                    </div>
                  </div>

                  <div className="ops-wb-kyc-compare">
                    <div className="ops-wb-card-head">
                      <div>
                        <h3 className="ops-wb-card-title">Filled Applicant Details</h3>
                        <p className="ops-wb-card-sub">Values from the signup profile.</p>
                      </div>
                      {canReview ? (
                        <div className="ops-wb-card-actions">
                          <Button
                            variant="info"
                            subtle
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              if (editingAccuracy) {
                                setEditingAccuracy(false);
                                setVerifiedFullName(d.name ?? "");
                                setVerifiedDocNumber(d.doc && d.doc !== "—" ? d.doc : "");
                              } else {
                                setEditingAccuracy(true);
                              }
                            }}
                          >
                            <PencilLine size={12} />{" "}
                            {editingAccuracy ? "Cancel edit" : "Correct to match card"}
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {editingAccuracy ? (
                      <div className="ops-wb-kyc-edit">
                        <div>
                          <label htmlFor="kyc-verify-name">Full Name on Card</label>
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
                          <label htmlFor="kyc-verify-doc">Fayda / Document Number on Card</label>
                          <input
                            id="kyc-verify-doc"
                            className="inp mono"
                            value={verifiedDocNumber}
                            maxLength={64}
                            onChange={(e) => setVerifiedDocNumber(e.target.value)}
                            placeholder="Exact number printed on card"
                          />
                        </div>
                        <div className="ops-wb-kyc-warn">
                          Any edited values are saved to the KYC record and logged in the audit trail when you
                          click Approve.
                        </div>
                      </div>
                    ) : (
                      <div className="ops-wb-kyc-fields">
                        <div>
                          <div className="ops-wb-kyc-label">Filled Full Name</div>
                          <div className="ops-wb-kyc-value">{d.name || "—"}</div>
                        </div>
                        <div>
                          <div className="ops-wb-kyc-label">Filled Fayda / ID Number</div>
                          <div className="mono ops-wb-kyc-value">{d.doc || "—"}</div>
                        </div>
                        <div>
                          <div className="ops-wb-kyc-label">Filled Date of Birth</div>
                          <div className="mono ops-wb-kyc-value">{d.dob || "—"}</div>
                        </div>
                        {d.accountName && d.accountName !== d.name ? (
                          <div>
                            <div className="ops-wb-kyc-label">Account Profile Name</div>
                            <div className="ops-wb-kyc-value">{d.accountName}</div>
                          </div>
                        ) : null}
                        {d.phone ? (
                          <div>
                            <div className="ops-wb-kyc-label">Account Phone</div>
                            <div className="mono ops-wb-kyc-value">{d.phone}</div>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>

          <div className="ops-wb-case-side">
            <section className="ops-wb-card" aria-labelledby="kyc-history-title">
              <div className="ops-wb-card-head">
                <h2 id="kyc-history-title" className="ops-wb-card-title">
                  Review history
                </h2>
              </div>
              {historyErr ? <div className="ops-wb-note ops-wb-note-warn">{historyErr}</div> : null}
              {d.history.length ? (
                <dl className="ops-wb-rows">
                  {d.history.map((h, i) => (
                    <div className="ops-wb-row" key={i}>
                      <dt>
                        {h.d} · <span className="mono">{h.by}</span>
                        <div className="ops-wb-row-sub">{dt(h.at)}</div>
                        {h.reason ? (
                          <div className="ops-wb-row-sub">Reason: {h.reason}</div>
                        ) : null}
                      </dt>
                      <dd className="ops-wb-muted">{h.d}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="ops-wb-card-sub">No previous decisions on this application.</p>
              )}
            </section>

            <section className="ops-wb-card" aria-labelledby="kyc-guide-title">
              <div className="ops-wb-card-head">
                <h2 id="kyc-guide-title" className="ops-wb-card-title">
                  Decision guide
                </h2>
              </div>
              <p className="ops-wb-card-sub">
                Approving verifies the tier and records any corrected name or number. Asking for a clearer
                photo returns the case to the member. Rejecting requires a reason from the list.
              </p>
              <div className="ops-wb-note ops-wb-note-gap">
                Unsubmitted records cannot be approved or rejected until evidence is attached.
              </div>
            </section>
          </div>
        </div>

        <div className="ops-wb-decision" role="region" aria-label="KYC decision">
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-fields">
              <div>
                <label htmlFor="kyc-reason" className="ops-wb-kyc-label">
                  Rejection reason
                </label>
                <select
                  className="sel"
                  id="kyc-reason"
                  aria-label="Select rejection reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="">— Select rejection reason (press R) —</option>
                  {KYC_REASONS.map((v) => (
                    <option value={v} key={v}>
                      {v.split(".")[0]}
                    </option>
                  ))}
                  <option value="custom">Custom reason…</option>
                </select>
              </div>
              {reason === "custom" ? (
                <div>
                  <label htmlFor="kyc-custom-reason" className="ops-wb-kyc-label">
                    Custom rejection reason
                  </label>
                  <input
                    id="kyc-custom-reason"
                    className="inp"
                    placeholder="Type custom rejection reason…"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                  />
                </div>
              ) : null}
            </div>
          </div>
          <div className="ops-wb-decision-row">
            <div className="ops-wb-decision-copy">
              <strong>Decision</strong>
              {!selCanReview ? (
                <span>
                  No submitted KYC evidence — unsubmitted records cannot be approved or rejected.
                </span>
              ) : (
                <span>Confirm the decision before it is written to the audit trail.</span>
              )}
            </div>
            <div className="ops-wb-decision-actions">
              {/* Was `disabled={busy || !(sel.pep || sel.dup)}`, which meant a
                  reviewer could only reject PEP and duplicate cases — a plain
                  blurry-photo rejection was impossible from the queue. */}
              <Button
                variant="warning"
                disabled={busy || !selCanReview}
                onClick={() => setConfirmDecision("CLEARER")}
              >
                Ask for Clearer Photo
              </Button>
              <Button
                variant="danger"
                disabled={busy || !selCanReview}
                onClick={() => setConfirmDecision("REJECTED")}
              >
                Reject <span className="kbd ops-kbd-solid">R</span>
              </Button>
              <Button
                variant="success"
                disabled={busy || !selCanReview}
                title="Press A"
                onClick={() => setConfirmDecision("VERIFIED")}
              >
                <Check size={15} /> Approve <span className="kbd ops-kbd-solid">A</span>
              </Button>
            </div>
          </div>
          <div className="ops-wb-kbd-hint">
            <span className="kbd">↑</span> <span className="kbd">↓</span> navigate queue ·{" "}
            <span className="kbd">A</span> confirm approve · <span className="kbd">R</span> confirm reject ·{" "}
            <span className="kbd">Esc</span> close viewer / dialog
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fade ops-wb-page">
      {selId ? (
        detail ? (
          renderCase(detail)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#kyc-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      KYC Reviews
                    </a>
                  </li>
                </ol>
              </nav>
            </header>
            {loading ? (
              <LoadingBox label="Loading case…" />
            ) : (
              <div className="ops-wb-card">
                <Empty
                  icon={UserCheck}
                  title="This KYC application could not be found"
                  description="It may have been decided on another page or outside the current status filter. Return to the queue and search for it."
                  action={
                    <button type="button" className="btn btn-outline" onClick={closeCase}>
                      Back to queue
                    </button>
                  }
                />
              </div>
            )}
          </div>
        )
      ) : (
        <>
          <div className="ops-wb-head">
            <div className="ops-wb-head-copy">
              <h1 className="page-title">KYC Reviews</h1>
              <p className="ops-wb-sub">
                Identity verification queue — {total.toLocaleString()}{" "}
                {status === "UNDER_REVIEW"
                  ? "pending review"
                  : status
                    ? status.toLowerCase().replace("_", " ")
                    : "applications"}
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" onClick={reload}>
                <RefreshCw size={14} /> Refresh
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="KYC queue summary">
            <WbKpi
              label="Matching applications"
              tone="info"
              icon={ShieldCheck}
              value={total.toLocaleString()}
              foot="Server total for this filter"
              chip={status === "" ? "All submitted" : status.replace(/_/g, " ")}
              chipTone={status === "" ? "neutral" : "info"}
              active={status === ""}
              title="Show all KYC applications"
              onClick={() => {
                setStatus("");
                closeCase();
              }}
            />
            <WbKpi
              label="On this page"
              tone="warn"
              icon={Clock}
              value={String(rows.length)}
              foot="Loaded in this view"
              chip={total > 0 ? `of ${total.toLocaleString()}` : null}
              chipTone="neutral"
              active={status === "UNDER_REVIEW"}
              title="Filter to pending KYC reviews"
              onClick={() => {
                setStatus("UNDER_REVIEW");
                closeCase();
              }}
            />
            <WbKpi
              label="PEP matches"
              tone="danger"
              icon={TriangleAlert}
              value={String(rows.filter((k) => k.pep).length)}
              foot="Require enhanced review"
              chip={rows.some((k) => k.pep) ? "Review" : "Clear"}
              chipTone={rows.some((k) => k.pep) ? "danger" : "success"}
              title="Focus applicant with PEP screening alert"
              onClick={() => {
                const p = rows.find((k) => k.pep);
                if (p) openCase(p.id);
              }}
            />
            <WbKpi
              label="With documents"
              tone="success"
              icon={FileWarning}
              value={String(rows.filter((k) => k.docs.length > 0).length)}
              foot="Evidence ready to inspect"
              chip="Inspect"
              chipTone="success"
              title="Focus applicant with identity documents ready for inspection"
              onClick={() => {
                const d = rows.find((k) => k.docs.length > 0);
                if (d) openCase(d.id);
              }}
            />
          </div>

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search KYC applications"
                placeholder="Search name, Fayda ID, email, phone or UCID…"
                value={page.search}
                onChange={(e) => page.setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={status}
                onChange={(v) => {
                  setStatus(v);
                  closeCase();
                }}
                options={["UNDER_REVIEW", "VERIFIED", "REJECTED"]}
                allLabel="All submitted"
                label="KYC status"
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh KYC queue"
                title="Refresh KYC queue"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? (
            <WbNotice tone="danger" icon={TriangleAlert}>
              {error}
            </WbNotice>
          ) : null}

          <div className="ops-wb-queue">
            <OpsTable
              bare
              heads={["Applicant", "Tier", "Checks", "Documents", "Updated", "Status", ""]}
              foot={
                <Pager
                  page={page.page}
                  pages={page.pages}
                  total={total}
                  onPage={page.setPage}
                  unit="applications"
                />
              }
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty
                      icon={ShieldCheck}
                      title="No KYC applications in this view"
                      description="Choose another status or clear the search to find identity reviews."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((k) => (
                  <tr key={k.id} className="clickable" onClick={() => openCase(k.id)}>
                    <td>
                      <div className="ops-wb-row-main">{k.name || k.email}</div>
                      <div className="ops-wb-row-sub">
                        {k.name ? `${k.email} · ` : ""}
                        <span className="mono">{k.ucid}</span>
                      </div>
                    </td>
                    <td className="ops-wb-cell-nowrap">{k.tier.replace("_", " ")}</td>
                    <td>
                      <div className="ops-wb-inline-pills">
                        {k.pep ? (
                          <span className="ops-wb-check ops-wb-check-fail">
                            <TriangleAlert size={12} aria-hidden="true" />
                            <span>PEP</span>
                          </span>
                        ) : null}
                        {k.dup ? (
                          <span className="ops-wb-check ops-wb-check-fail">
                            <TriangleAlert size={12} aria-hidden="true" />
                            <span>Duplicate</span>
                          </span>
                        ) : null}
                        {!k.pep && !k.dup ? (
                          <span className="ops-wb-check ops-wb-check-none">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            <span>No flags</span>
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="ops-wb-cell-nowrap">
                      {k.docs.length > 0 ? `${k.docs.length} attached` : "None"}
                    </td>
                    <td className="ops-wb-cell-nowrap">{dt(k.updated)}</td>
                    <td>
                      <Pill s={k.status} />
                    </td>
                    <td className="ops-wb-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          openCase(k.id);
                        }}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </OpsTable>
          </div>
        </>
      )}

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
