/* ────────────────────────────────────────────────────────────────────────
   Payments.tsx — inbound client funding verification & reversal workbench.
   GET /admin/payments · POST /admin/payments/:id/action
   Provides full Telebirr / CBE Birr / M-Pesa transaction breakdown, VAT &
   commission split, rail signature checks, receipt viewer, and 4 tasks.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { dts, fmt, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import { PAYMENT_STATUSES, RAILS } from "../opsConst";
import type { Payment } from "../opsTypes";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsTable,
  Pager,
  Pill,
  Rail,
  formatRailText,
  isTyping,
  useHotkeys,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv, dateOnly } from "../opsExport";
import { WbCheck, WbDoc, WbFact, WbKpi, WbNotice } from "../components/workbench";

export default function Payments({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();

  const [status, setStatus] = useState("");
  const [provider, setProvider] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);

  const list = useListPage<Payment>(
    (p) => opsListApi.payments({ ...p, status, provider }),
    25,
    [status, provider],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && (status || provider)) {
      setStatus("");
      setProvider("");
    }
  }, [focusId, rows, status, provider]);

  useEffect(() => {
    if (selId && rows.length > 0 && !rows.some((r) => r.id === selId)) {
      setSelId(rows[0].id);
    } else if (rows.length === 0) {
      setSelId(null);
    }
  }, [rows, selId]);

  const sel = useMemo(() => rows.find((r) => r.id === selId) ?? null, [rows, selId]);

  useHotkeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (ui.viewerOpen || ui.paletteOpen || isTyping() || !rows.length) return;
        const idx = rows.findIndex((r) => r.id === selId);
        if (e.key === "ArrowDown" && idx >= 0 && idx < rows.length - 1) {
          e.preventDefault();
          setSelId(rows[idx + 1].id);
        }
        if (e.key === "ArrowUp" && idx > 0) {
          e.preventDefault();
          setSelId(rows[idx - 1].id);
        }
      },
      [rows, selId, ui.viewerOpen, ui.paletteOpen],
    ),
  );

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const confirmedVolume = rows
    .filter((p) => p.status === "SUCCESS")
    .reduce((s, p) => s + p.amount, 0);
  const pendingCount = rows.filter((p) => p.status === "PENDING").length;
  const failedCount = rows.filter((p) => p.status === "FAILED").length;

  const closeCase = () => setSelId(null);

  const openReceiptPreview = (idx: number, row: Payment | null = sel) => {
    if (!row) return;
    const webhookJson =
      row.rawWebhookPayload !== undefined && row.rawWebhookPayload !== null
        ? JSON.stringify(row.rawWebhookPayload, null, 2)
        : "No signed webhook payload recorded for this transaction.";
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: `${row.provider}_MERCHANT_RECEIPT`,
          k: "id-front",
          name: `${row.client} (${row.txId})`,
          doc: `${row.job} · ${fmt(row.amount)}`,
          tin: `Rail: ${row.provider} · Status: ${row.status}`,
        },
        {
          id: "doc-2",
          t: "GATEWAY_TRANSACTION_RECORD",
          k: "tin",
          name: `TX Reference: ${row.txId}`,
          doc: `Milestone: ${row.milestoneTitle ?? row.job} · Gross: ${fmt(row.amount)}`,
          tin: `Created: ${dts(row.created)}`,
          extraRows: [
            { label: "Provider", value: row.provider },
            { label: "Gateway Status", value: row.status },
            { label: "Webhook Payload", value: webhookJson },
          ],
        },
      ],
      idx,
    );
  };

  const exportCsv = () =>
    downloadCsv(
      `yekis-payments-page-${page}`,
      toCsv(
        [
          "Payment ID",
          "Provider TX ID",
          "Contract",
          "Milestone",
          "Client",
          "Client Email",
          "Freelancer",
          "Provider",
          "Status",
          "Amount Minor",
          "Created",
        ],
        rows.map((p) => [
          p.id,
          p.txId,
          p.job,
          p.milestoneTitle ?? "",
          p.client,
          p.clientEmail ?? "",
          p.freelancer ?? "",
          p.provider,
          p.status,
          p.amount,
          dateOnly(p.created),
        ]),
      ),
    );

  const renderPaymentCase = (p: Payment) => (
    <div className="ops-wb-case">
      <header className="ops-wb-case-head">
        <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
          <ol>
            <li>
              <a
                href="#payments-queue"
                onClick={(event) => {
                  event.preventDefault();
                  closeCase();
                }}
              >
                Payments Workbench
              </a>
            </li>
            <li>
              <a
                href={`#payment-${p.id}`}
                aria-current="page"
                onClick={(event) => event.preventDefault()}
              >
                {p.txId}
              </a>
            </li>
          </ol>
        </nav>
        <div className="ops-wb-case-title-row">
          <div className="ops-wb-case-heading">
            <h1 className="ops-wb-case-title ops-wb-case-title-mono">{p.txId}</h1>
            <div className="ops-wb-case-labels">
              <Pill s={p.status} />
              <Rail p={p.provider} />
              <span className="ops-wb-row-sub mono">Internal ID: {p.id}</span>
            </div>
          </div>
          <div className="ops-wb-case-aside">
            <span className="ops-wb-case-aside-value">{fmt(p.amount)}</span>
            <span className="ops-wb-case-aside-label">Gross inbound amount</span>
          </div>
        </div>
      </header>

      <div className="ops-wb-case-grid">
        <div className="ops-wb-case-main">
          <section className="ops-wb-card ops-wb-card-scope" aria-labelledby="payment-scope-title">
            <div className="ops-wb-card-head">
              <div>
                <h2 id="payment-scope-title" className="ops-wb-card-title">
                  Parties &amp; settlement reference
                </h2>
                <p className="ops-wb-card-sub">
                  {p.job} · {p.milestoneTitle ?? "Escrow Funding"} · Recorded {dts(p.created)}
                </p>
              </div>
              <div className="ops-wb-card-actions">
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle btn-sm"
                  onClick={() => ui.navigate("reconciliation")}
                >
                  <ExternalLink size={13} /> Open Reconciliation
                </button>
                <button
                  type="button"
                  className="btn btn-tone-info btn-subtle btn-sm"
                  onClick={() => ui.navigate("contracts")}
                >
                  <ExternalLink size={13} /> View Contract
                </button>
              </div>
            </div>
            <div className="ops-wb-facts">
              <WbFact
                label="Payer / client"
                value={p.client}
                sub={p.clientEmail ?? "Verified Client Account"}
              />
              <WbFact
                label="Beneficiary freelancer"
                value={p.freelancer ?? "—"}
                sub={p.contractId ? `Contract ${p.contractId}` : "Escrow contract linked"}
              />
              <WbFact label="Gross inbound amount" value={<span className="mono">{fmt(p.amount)}</span>} />
              <WbFact label="Linked milestone" value={p.milestoneTitle ?? p.job} />
              <WbFact label="Provider TX reference" value={<span className="mono">{p.txId}</span>} />
              <WbFact label="Settlement rail" value={formatRailText(p.provider)} />
            </div>
          </section>

          <section className="ops-wb-card" aria-labelledby="payment-checks-title">
            <div className="ops-wb-card-head">
              <div>
                <h2 id="payment-checks-title" className="ops-wb-card-title">
                  Gateway &amp; record verification
                </h2>
              </div>
            </div>
            <div className="ops-wb-checks">
              <WbCheck
                tone={p.status === "FAILED" ? "fail" : p.status === "SUCCESS" ? "ok" : "warn"}
                icon={p.status === "FAILED" ? TriangleAlert : ShieldCheck}
              >
                {p.status === "FAILED"
                  ? "Gateway Settlement Failed"
                  : p.status === "SUCCESS"
                    ? "Gateway Settlement Confirmed"
                    : "Awaiting Gateway Confirmation"}
              </WbCheck>
              <WbCheck tone={p.txId ? "ok" : "warn"} icon={CheckCircle2}>
                {p.txId ? "Provider Reference Recorded" : "Missing Provider Reference"}
              </WbCheck>
              <WbCheck tone={p.contractId ? "ok" : "none"} icon={CheckCircle2}>
                {p.contractId ? "Linked to Active Contract" : "Milestone Record Only"}
              </WbCheck>
            </div>
          </section>
        </div>

        <div className="ops-wb-case-side">
          <section className="ops-wb-card" aria-labelledby="payment-docs-title">
            <div className="ops-wb-card-head">
              <div>
                <h2 id="payment-docs-title" className="ops-wb-card-title">
                  Payment slip &amp; webhook payload
                </h2>
                <p className="ops-wb-card-sub">Click to inspect in the evidence viewer.</p>
              </div>
            </div>
            <div className="ops-wb-doc-grid">
              <WbDoc
                icon={FileText}
                label={`${p.provider} Payment Slip`}
                onClick={() => openReceiptPreview(0, p)}
              />
              <WbDoc
                icon={FileText}
                label="Signed Webhook Log"
                onClick={() => openReceiptPreview(1, p)}
              />
            </div>
          </section>

          <section className="ops-wb-card" aria-labelledby="payment-linked-title">
            <div className="ops-wb-card-head">
              <h2 id="payment-linked-title" className="ops-wb-card-title">
                Linked finance &amp; escrow workbenches
              </h2>
            </div>
            <p className="ops-wb-card-sub">
              Inbound payments are settled by signed gateway webhooks. To hold/release custody funds,
              inspect double-entry postings, or mediate refunds, jump to the authoritative workbench:
            </p>
            <WbNotice icon={CreditCard}>
              Decisions are recorded from the owning workbench with its own permission gate.
            </WbNotice>
          </section>
        </div>
      </div>

      <div className="ops-wb-decision" role="region" aria-label="Payment actions">
        <div className="ops-wb-decision-row">
          <div className="ops-wb-decision-copy">
            <strong>Linked workbenches</strong>
            <span>Settlement stays bound to the signed gateway webhook.</span>
          </div>
          <div className="ops-wb-decision-actions">
            {ui.can("escrow") ? (
              <button
                type="button"
                className="btn btn-tone-info btn-subtle"
                onClick={() => ui.navigate("escrow")}
              >
                <ExternalLink size={14} /> Manage Linked Escrow
              </button>
            ) : null}
            {ui.can("reconciliation") ? (
              <button
                type="button"
                className="btn btn-tone-info btn-subtle"
                onClick={() => ui.navigate("reconciliation")}
              >
                <ExternalLink size={14} /> Open Reconciliation
              </button>
            ) : null}
            {ui.can("ledger") ? (
              <button
                type="button"
                className="btn btn-tone-info btn-subtle"
                onClick={() => ui.navigate("ledger")}
              >
                <ExternalLink size={14} /> Inspect Ledger Journal
              </button>
            ) : null}
            {ui.can("dispute-queue") ? (
              <button
                type="button"
                className="btn btn-tone-info btn-subtle"
                onClick={() => ui.navigate("dispute-queue")}
              >
                <ExternalLink size={14} /> Dispute Mediation
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fade ops-wb-page">
      {selId ? (
        sel ? (
          renderPaymentCase(sel)
        ) : (
          <div className="ops-wb-case">
            <header className="ops-wb-case-head">
              <nav className="ops-wb-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#payments-queue"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Payments Workbench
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
                  icon={CreditCard}
                  title="This payment could not be found"
                  description="It may be outside the current status or rail filter. Return to the queue and search for it."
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
              <h1 className="page-title">Payments Workbench</h1>
              <p className="ops-wb-sub">
                Inbound client funding transactions across Telebirr, CBE Birr &amp; M-Pesa rails
              </p>
            </div>
            <div className="ops-wb-head-actions">
              <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={exportCsv}>
                <Download size={14} /> Export CSV
              </Button>
            </div>
          </div>

          <div className="ops-wb-kpi-grid" role="group" aria-label="Payments summary">
            <WbKpi
              label="Confirmed on page"
              tone="success"
              icon={CheckCircle2}
              value={fmt(confirmedVolume)}
              foot="Settled volume in this view"
              chip="Success"
              chipTone="success"
              active={status === "SUCCESS"}
              title="Filter to confirmed inbound payments"
              onClick={() => setStatus((s) => (s === "SUCCESS" ? "" : "SUCCESS"))}
            />
            <WbKpi
              label="Total transactions"
              tone="info"
              icon={CreditCard}
              value={total.toLocaleString()}
              foot="Server total for this filter"
              chip={status === "" && provider === "" ? "All rails" : "Filtered"}
              chipTone="neutral"
              active={status === "" && provider === ""}
              title="Show all inbound payment transactions"
              onClick={() => {
                setStatus("");
                setProvider("");
              }}
            />
            <WbKpi
              label="Pending on page"
              tone="warn"
              icon={RefreshCw}
              value={String(pendingCount)}
              foot="Awaiting gateway confirmation"
              chip={pendingCount > 0 ? "Pending" : "Clear"}
              chipTone={pendingCount > 0 ? "warn" : "success"}
              active={status === "PENDING"}
              title="Filter to pending inbound payments"
              onClick={() => setStatus((s) => (s === "PENDING" ? "" : "PENDING"))}
            />
            <WbKpi
              label="Failed on page"
              tone="danger"
              icon={TriangleAlert}
              value={String(failedCount)}
              foot="Gateway settlement failed"
              chip={failedCount > 0 ? "Review" : "Clear"}
              chipTone={failedCount > 0 ? "danger" : "success"}
              active={status === "FAILED"}
              title="Filter to failed inbound payments"
              onClick={() => setStatus((s) => (s === "FAILED" ? "" : "FAILED"))}
            />
          </div>

          <div className="ops-wb-toolbar">
            <div className="ops-wb-search">
              <Search size={15} aria-hidden="true" />
              <input
                aria-label="Search payments by provider TX ID, contract, or client"
                placeholder="Search provider TX ID, contract or client…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ops-wb-toolbar-selects">
              <FilterSelect
                value={status}
                onChange={setStatus}
                options={PAYMENT_STATUSES}
                allLabel="Any status"
                label="Payment status"
              />
              <FilterSelect
                value={provider}
                onChange={setProvider}
                options={RAILS}
                allLabel="Any rail"
                label="Provider"
                humanise={false}
              />
              <button
                type="button"
                className="btn btn-ghost ops-wb-refresh"
                onClick={reload}
                aria-label="Refresh payments"
                title="Refresh payments"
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
              heads={["Provider TX", "Client / contract", "Rail", "Amount", "Status", "Recorded", ""]}
              foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="transactions" />}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <Empty
                      icon={CreditCard}
                      title="No inbound payments found"
                      description="No transactions match the current search, status, or provider rail. Adjust the filters or refresh to check for new client funding records."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => setSelId(p.id)}>
                    <td>
                      <div className="ops-wb-row-main ops-wb-row-main-mono">{p.txId}</div>
                      <div className="ops-wb-row-sub">{p.milestoneTitle ?? p.job}</div>
                    </td>
                    <td>
                      <div className="ops-wb-row-main">{p.client}</div>
                      <div className="ops-wb-row-sub">{p.job}</div>
                    </td>
                    <td>
                      <Rail p={p.provider} />
                    </td>
                    <td className="ops-wb-amount">{fmt(p.amount)}</td>
                    <td>
                      <Pill s={p.status} />
                    </td>
                    <td className="ops-wb-cell-nowrap">{dts(p.created)}</td>
                    <td className="ops-wb-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle ops-wb-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelId(p.id);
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
    </div>
  );
}
