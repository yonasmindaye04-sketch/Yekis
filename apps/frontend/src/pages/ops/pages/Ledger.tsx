/* ────────────────────────────────────────────────────────────────────────
   Ledger.tsx — double-entry journal detail with chart of accounts rail.
   GET /admin/ledger · GET /admin/ledger/journals
   Keeps server-paginated journal discovery, focusId deep-linking, voucher
   inspection and CSV exports while presenting a single journal for audit.
   ──────────────────────────────────────────────────────────────────────── */

import { useEffect, useMemo, useState } from "react";
import { BookOpen, RefreshCw, Search } from "lucide-react";
import { opsApi, opsListApi, useApi } from "../opsApi";
import { useListPage } from "../opsList";
import { JOURNAL_TYPES } from "../opsConst";
import type { Account, JournalEntry, LedgerBundle } from "../opsTypes";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  Pager,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";
import { toCsv, downloadCsv } from "../opsExport";

const ACCOUNT_TYPE_LABELS: Record<Account["type"], string> = {
  ASSET: "Asset",
  LIABILITY: "Liability",
  EQUITY: "Equity",
  REVENUE: "Revenue",
  EXPENSE: "Expense",
};

const FRIENDLY_ACCOUNT_LABELS: Record<string, string> = {
  "1000-ASSET-TELEBIRR": "Telebirr settlement",
  "1010-ASSET-CBE": "CBE settlement",
  "1020-ASSET-MPESA": "M-Pesa settlement",
  "2000-LIABILITY-ESCROW": "Milestone escrow pool",
  "2050-LIABILITY-WITHHOLDING-ERA": "Withholding tax payable",
  "2060-LIABILITY-VAT-PAYABLE": "VAT payable",
  "4000-REVENUE-PLATFORM-FEES": "Commission revenue",
  "4010-REVENUE-DISBURSEMENT-FEES": "Disbursement fee revenue",
};

type LedgerBalanceRow = {
  key: string;
  label: string;
  title: string;
  typeLabel: string;
  balanceMinor: number;
  negative: boolean;
};

function formatMinor(minor: number, forceDecimals = false): string {
  const safe = Number.isFinite(minor) ? minor : 0;
  const negative = safe < 0;
  const hasFraction = Math.abs(safe % 100) !== 0;
  const digits = forceDecimals || hasFraction ? 2 : 0;
  const amount = (Math.abs(safe) / 100).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: 2,
  });
  return negative ? `-${amount}` : amount;
}

function formatJournalDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function referenceTypeLabel(ref: string): string {
  return ref
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/^./, (first) => first.toUpperCase());
}

function accountCodePrefix(code: string): string {
  return code.split("-")[0] || code;
}

function friendlyAccountLabel(code: string, fallbackName?: string): string {
  const known = FRIENDLY_ACCOUNT_LABELS[code];
  if (known) return known;
  if (code.startsWith("2100-USER-")) {
    const userId = code.replace("2100-USER-", "");
    if (userId) return userId.includes("-") ? `${userId} wallet` : `Wallet ${userId}`;
  }
  return fallbackName || code;
}

export default function Ledger({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();

  const summary = useApi<LedgerBundle>(opsApi.ledger);
  const [refType, setRefType] = useState("");
  const [selId, setSelId] = useState<string | null>(focusId ?? null);

  const journals = useListPage<JournalEntry>(
    (p) => opsListApi.ledgerJournals({ ...p, referenceType: refType }),
    25,
    [refType],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = journals;

  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    if (rows.length > 0 && !rows.some((r) => r.id === focusId) && refType !== "") {
      setRefType("");
    }
  }, [focusId, rows, refType]);

  useEffect(() => {
    if (focusId && rows.some((r) => r.id === focusId)) return;
    if (rows.length > 0 && (!selId || !rows.some((r) => r.id === selId))) {
      setSelId(rows[0].id);
    } else if (rows.length === 0) {
      setSelId(null);
    }
  }, [rows, selId, focusId]);

  const bundle = summary.data;

  const balanceRows = useMemo<LedgerBalanceRow[]>(() => {
    if (!bundle) return [];
    const coreAccounts = [...bundle.accounts]
      .filter((account) => !account.code.startsWith("2100-USER-"))
      .sort((a, b) => a.code.localeCompare(b.code));
    const walletAccounts = bundle.accounts.filter((account) =>
      account.code.startsWith("2100-USER-"),
    );
    const result: LedgerBalanceRow[] = coreAccounts.map((account) => ({
      key: account.code,
      label: friendlyAccountLabel(account.code, account.name),
      title: `${account.code} · ${account.name}`,
      typeLabel: ACCOUNT_TYPE_LABELS[account.type],
      balanceMinor: account.bal,
      negative: account.bal < 0,
    }));

    if (walletAccounts.length > 0) {
      const walletNet = walletAccounts.reduce((sum, account) => sum + account.bal, 0);
      const firstWallet = walletAccounts[0];
      result.push({
        key: "wallet-net",
        label: `${walletAccounts.length.toLocaleString()} user wallet${
          walletAccounts.length === 1 ? "" : "s"
        } (net)`,
        title: `Combined balance across ${walletAccounts.length.toLocaleString()} user wallet accounts`,
        typeLabel: ACCOUNT_TYPE_LABELS[firstWallet.type],
        balanceMinor: walletNet,
        negative: walletNet < 0,
      });

      const negativeWallets = [...walletAccounts]
        .filter((account) => account.bal < 0)
        .sort((a, b) => a.bal - b.bal);
      for (const account of negativeWallets) {
        result.push({
          key: account.code,
          label: friendlyAccountLabel(account.code, account.name),
          title: `${account.code} · ${account.name}`,
          typeLabel: ACCOUNT_TYPE_LABELS[account.type],
          balanceMinor: account.bal,
          negative: true,
        });
      }
    }

    return result;
  }, [bundle]);

  const sel = useMemo(
    () => rows.find((row) => row.id === selId) ?? rows[0] ?? null,
    [rows, selId],
  );
  const legs = sel?.entries ?? [];
  const discrepancyMinor = sel ? Math.abs(sel.dr - sel.cr) : 0;
  const statusKey = discrepancyMinor === 0 ? "BALANCED" : "UNBALANCED";

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  const openVoucher = () => {
    if (!sel) return;
    ui.openViewer(
      [
        {
          id: "doc-1",
          t: "DOUBLE_ENTRY_JOURNAL_VOUCHER",
          k: "license",
          name: `Journal ${sel.id} (${sel.ref})`,
          doc: sel.desc,
          tin: `Debits: ETB ${formatMinor(sel.dr)} = Credits: ETB ${formatMinor(sel.cr)}`,
        },
      ],
      0,
    );
  };

  const exportCsv = () => {
    if (sel && legs.length > 0) {
      downloadCsv(
        `ledger-journal-${sel.id}`,
        toCsv(
          ["Journal ID", "Account Code", "Account Name", "Type", "Debit Minor", "Credit Minor"],
          legs.map((leg) => [sel.id, leg.code, leg.name, leg.type, leg.dr, leg.cr]),
        ),
      );
      return;
    }
    downloadCsv(
      `yekis-ledger-journals-page-${page}`,
      toCsv(
        ["Journal ID", "Description", "Reference Type", "Debits Minor", "Credits Minor", "Posted At"],
        rows.map((journal) => [
          journal.id,
          journal.desc,
          journal.ref,
          journal.dr,
          journal.cr,
          journal.posted,
        ]),
      ),
    );
  };

  const balancesContent = bundle ? (
    <section className="ledger-card ledger-balances-card" aria-labelledby="ledger-balances-title">
      <h2 id="ledger-balances-title" className="ledger-card-title">
        Current account balances
      </h2>
      {balanceRows.length > 0 ? (
        <div
          className="ledger-table-wrap"
          tabIndex={0}
          role="region"
          aria-labelledby="ledger-balances-title"
        >
          <table className="ledger-table ledger-balances-table">
            <thead>
              <tr>
                <th scope="col">Account</th>
                <th scope="col">Type</th>
                <th scope="col" className="ledger-num">
                  Balance (ETB)
                </th>
              </tr>
            </thead>
            <tbody>
              {balanceRows.map((row) => (
                <tr
                  key={row.key}
                  className={row.negative ? "ledger-balance-row-negative" : undefined}
                >
                  <th scope="row" title={row.title}>
                    <span className="ledger-balance-name">{row.label}</span>
                  </th>
                  <td data-label="Type">{row.typeLabel}</td>
                  <td data-label="Balance (ETB)" className="ledger-num">
                    {formatMinor(row.balanceMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="ledger-inline-empty">No ledger accounts returned yet.</p>
      )}
      <div
        className={`ledger-integrity ${
          bundle.integrity.bal ? "ledger-integrity-ok" : "ledger-integrity-bad"
        }`}
      >
        <span className="ledger-integrity-label">Ledger integrity</span>
        <span className="ledger-integrity-state">
          {bundle.integrity.bal ? "Balanced" : "Mismatch"}
        </span>
        <span className="ledger-integrity-meta">
          {formatMinor(bundle.integrity.dr)} DR · {formatMinor(bundle.integrity.cr)} CR ·{" "}
          {bundle.integrity.entries.toLocaleString()} entries ·{" "}
          {bundle.integrity.journals.toLocaleString()} journals
        </span>
      </div>
    </section>
  ) : summary.error ? (
    <ErrorBox error={summary.error} reload={summary.reload} />
  ) : (
    <LoadingBox label="Loading account balances…" />
  );

  return (
    <div className="fade ledger-page">
      <header className="ledger-topbar">
        <nav className="ledger-breadcrumb" aria-label="Ledger breadcrumb">
          <span>Ledger</span>
          <span className="ledger-breadcrumb-sep" aria-hidden="true">
            /
          </span>
          <span className="ledger-breadcrumb-current">
            {sel
              ? `${referenceTypeLabel(sel.ref)} · ${formatJournalDate(sel.posted)}`
              : "No journal selected"}
          </span>
        </nav>
        <div className="ledger-topbar-total" aria-label="Journal total">
          <span className="ledger-currency">ETB</span>
          <strong>{sel ? formatMinor(sel.dr) : "—"}</strong>
        </div>
      </header>

      <div className="ledger-title-row">
        <h1 className="ledger-title">{sel ? sel.desc : "Platform Ledger"}</h1>
        {sel ? (
          <span
            className={`ledger-status ${
              discrepancyMinor === 0 ? "ledger-status-balanced" : "ledger-status-unbalanced"
            }`}
            data-status={statusKey}
          >
            {statusKey === "BALANCED" ? "Balanced" : "Unbalanced"}
          </span>
        ) : null}
      </div>

      <section className="ledger-toolbar" aria-label="Journal navigation">
        <div className="ledger-toolbar-main">
          <div className="ledger-picker">
            <BookOpen size={14} aria-hidden="true" />
            <select
              className="ledger-journal-select"
              aria-label="Select journal entry"
              value={sel?.id ?? ""}
              onChange={(event) => setSelId(event.target.value)}
              disabled={rows.length === 0}
            >
              {rows.length === 0 ? <option value="">No journals match</option> : null}
              {rows.map((journal) => (
                <option key={journal.id} value={journal.id}>
                  {journal.desc}
                </option>
              ))}
            </select>
          </div>
          <div className="ledger-search">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="Search ledger journals by description, reference ID, or idempotency key"
              placeholder="Search description, reference ID or idempotency key…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="ledger-filter">
            <FilterSelect
              value={refType}
              onChange={setRefType}
              options={JOURNAL_TYPES}
              allLabel="All journal types"
              label="Journal type"
            />
          </div>
          <button
            type="button"
            className="ledger-refresh-btn"
            title="Refresh ledger"
            aria-label="Refresh ledger journals"
            onClick={() => {
              summary.reload();
              reload();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        {rows.length > 0 ? (
          <Pager page={page} pages={pages} total={total} onPage={setPage} unit="journals" />
        ) : null}
      </section>

      {rows.length === 0 ? (
        <div className="ledger-grid">
          <div className="ledger-main">
            <div className="ledger-card ledger-empty-card">
              <Empty
                icon={BookOpen}
                title="No journal entries match"
                description="Try another search or select all journal types to inspect the ledger."
              />
            </div>
          </div>
          <aside className="ledger-side" aria-label="Current account balances">
            {balancesContent}
          </aside>
        </div>
      ) : (
        <>
          <div className="ledger-grid">
            <div className="ledger-main">
              {sel ? (
                <section
                  className="ledger-card ledger-entries-card"
                  aria-labelledby="ledger-entries-title"
                >
                  <h2 id="ledger-entries-title" className="ledger-card-title">
                    Journal entries
                  </h2>
                  {legs.length > 0 ? (
                    <div
                      className="ledger-table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-labelledby="ledger-entries-title"
                    >
                      <table className="ledger-table ledger-entries-table">
                        <thead>
                          <tr>
                            <th scope="col">Account</th>
                            <th scope="col">Type</th>
                            <th scope="col" className="ledger-num">
                              Debit (ETB)
                            </th>
                            <th scope="col" className="ledger-num">
                              Credit (ETB)
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {legs.map((leg, index) => (
                            <tr key={`${leg.code}-${index}`}>
                              <th scope="row" title={`${leg.code} · ${leg.name}`}>
                                <span className="ledger-account-cell">
                                  <span className="ledger-account-code mono">
                                    {accountCodePrefix(leg.code)}
                                  </span>
                                  <span className="ledger-account-sep" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="ledger-account-name">
                                    {friendlyAccountLabel(leg.code, leg.name)}
                                  </span>
                                </span>
                              </th>
                              <td data-label="Type">{ACCOUNT_TYPE_LABELS[leg.type]}</td>
                              <td data-label="Debit (ETB)" className="ledger-num">
                                {leg.dr > 0 ? formatMinor(leg.dr) : "—"}
                              </td>
                              <td data-label="Credit (ETB)" className="ledger-num">
                                {leg.cr > 0 ? formatMinor(leg.cr) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr>
                            <th scope="row" colSpan={2}>
                              Total
                            </th>
                            <td data-label="Debit (ETB)" className="ledger-num">
                              {formatMinor(sel.dr, true)}
                            </td>
                            <td data-label="Credit (ETB)" className="ledger-num">
                              {formatMinor(sel.cr, true)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  ) : (
                    <div className="ledger-inline-empty">
                      <p>No itemized debit/credit legs were returned for this journal.</p>
                      <div className="ledger-empty-totals">
                        <span>
                          Debits <strong>{formatMinor(sel.dr, true)}</strong>
                        </span>
                        <span>
                          Credits <strong>{formatMinor(sel.cr, true)}</strong>
                        </span>
                      </div>
                    </div>
                  )}
                </section>
              ) : null}

              {sel ? (
                <section
                  className="ledger-card ledger-references-card"
                  aria-labelledby="ledger-references-title"
                >
                  <h2 id="ledger-references-title" className="ledger-card-title">
                    References
                  </h2>
                  <dl className="ledger-ref-list">
                    <div className="ledger-ref-row">
                      <dt>Journal ID:</dt>
                      <dd className="mono">{sel.id}</dd>
                    </div>
                    <div className="ledger-ref-row">
                      <dt>Source:</dt>
                      <dd className="mono">{sel.refId ?? sel.id}</dd>
                    </div>
                    <div className="ledger-ref-row">
                      <dt>Idempotency key:</dt>
                      <dd className="mono">{sel.idempotencyKey ?? "Not recorded"}</dd>
                    </div>
                  </dl>
                </section>
              ) : null}
            </div>

            <aside className="ledger-side" aria-label="Current account balances">
              {balancesContent}
            </aside>
          </div>

          {sel ? (
            <footer className="ledger-action-bar" aria-label="Ledger journal actions">
              <div className="ledger-action-bar-inner">
                {ui.can("reconciliation") ? (
                  <Button
                    variant="info"
                    subtle
                    size="sm"
                    onClick={() => ui.navigate("reconciliation")}
                  >
                    Open reconciliation queue
                  </Button>
                ) : null}
                <Button
                  variant="info"
                  subtle
                  size="sm"
                  disabled={rows.length === 0}
                  onClick={exportCsv}
                >
                  Export CSV
                </Button>
                <Button variant="info" subtle size="sm" disabled={!sel} onClick={openVoucher}>
                  View signed voucher
                </Button>
              </div>
            </footer>
          ) : null}
        </>
      )}
    </div>
  );
}
