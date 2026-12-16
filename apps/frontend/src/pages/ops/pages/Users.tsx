/* ────────────────────────────────────────────────────────────────────────
   Users.tsx — account browser with server-side search, role filter, inline
   profile detail and moderation actions.
   GET /admin/users · GET /admin/users/:userId
   POST /admin/users/:id/suspend · /unsuspend · /force-kyc-rereview
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  UserX,
  Users as UsersIcon,
} from "lucide-react";
import { dt, fmt, opsApi, opsListApi, withUserDetail } from "../opsApi";
import { useListPage } from "../opsList";
import { USER_ROLES } from "../opsConst";
import { useOpsUi } from "../opsUiContext";
import type { User } from "../opsTypes";
import {
  Card,
  Empty,
  ErrorBox,
  FilterSelect,
  Kv,
  LoadingBox,
  OpsTable,
  PageHead,
  Pager,
  Pill,
  useToast,
  Button,
} from "../components/ui";

export default function UsersPage({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [role, setRole] = useState("");
  const [detailId, setDetailId] = useState<string | null>(focusId ?? null);

  const list = useListPage<User>(
    (p) => opsListApi.users({ ...p, role }),
    25,
    [role],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } = list;

  /* Wallet balance and activity counters live on a separate summary route,
     so they load when the profile is opened rather than for every row. */
  const [detail, setDetail] = useState<User | null>(null);
  const [detailRaw, setDetailRaw] = useState<Awaited<ReturnType<typeof opsApi.userDetail>> | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [modBusy, setModBusy] = useState(false);
  const [suspendPromptOpen, setSuspendPromptOpen] = useState(false);
  const [suspendReason, setSuspendReason] = useState("");
  const rowsRef = useRef(rows);
  const detailIdRef = useRef(detailId);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  useEffect(() => {
    detailIdRef.current = detailId;
  }, [detailId]);

  const openDetail = useCallback(async (id: string) => {
    const switchingUser = detailIdRef.current !== id;
    setDetailId(id);
    if (switchingUser) {
      setDetail(null);
      setSuspendPromptOpen(false);
      setSuspendReason("");
    }
    setDetailBusy(true);
    setDetailErr(null);
    try {
      const raw = await opsApi.userDetail(id);
      setDetailRaw(raw);
      const row = rowsRef.current.find((u) => u.id === id);
      if (row) {
        setDetail(withUserDetail(row, raw));
      } else if (raw?.user) {
        const fallbackRow: User = {
          id: raw.user.id,
          ucid: raw.user.ucid ?? `YEK-${raw.user.id.slice(-4).toUpperCase()}`,
          email: raw.user.email,
          phone: raw.user.phone,
          name: raw.user.displayName ?? "",
          role: raw.user.role ?? "FREELANCER",
          kyc: "PENDING",
          created: raw.user.createdAtIso ?? raw.user.createdAt ?? new Date().toISOString(),
          suspended: Boolean(raw.user.isSuspended),
          completeness: raw.user.profileCompleteness ?? 0,
          wallet: 0,
          act: { jobs: 0, props: 0, cClient: 0, cFree: 0, gigs: 0, orders: 0 },
        };
        setDetail(withUserDetail(fallbackRow, raw));
      }
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not load profile");
    } finally {
      setDetailBusy(false);
    }
  }, []);

  const closeDetail = useCallback(() => {
    setDetailId(null);
    setDetail(null);
    setDetailRaw(null);
    setDetailErr(null);
    setSuspendPromptOpen(false);
    setSuspendReason("");
  }, []);

  useEffect(() => {
    if (!focusId) return;
    if (detailIdRef.current !== focusId || !detail) {
      void openDetail(focusId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, openDetail]);

  const canSuspend = !ui.account || ui.hasPermission("users.suspend");
  const canForceKyc = !ui.account || ui.hasPermission("kyc.review");

  const moderate = async (u: User, action: "suspend" | "unsuspend" | "rereview") => {
    if (modBusy) return;
    if (action === "suspend" && suspendReason.trim().length < 5) {
      toast("A reason of at least 5 characters is required.");
      return;
    }
    setModBusy(true);
    try {
      if (action === "suspend") {
        await opsApi.suspendUser(u.id, suspendReason.trim());
        setSuspendPromptOpen(false);
        setSuspendReason("");
        setDetail((prev) => (prev && prev.id === u.id ? { ...prev, suspended: true } : prev));
        toast(`${u.email} suspended.`);
      } else if (action === "unsuspend") {
        await opsApi.unsuspendUser(u.id);
        setDetail((prev) => (prev && prev.id === u.id ? { ...prev, suspended: false } : prev));
        toast(`${u.email} reinstated.`);
      } else {
        const r = await opsApi.forceKycRereview(u.id);
        toast(
          r.nextReviewDueAt
            ? `KYC re-review scheduled for ${dt(r.nextReviewDueAt)}.`
            : "KYC re-review requested.",
        );
      }
      reload();
      if (detailIdRef.current === u.id) await openDetail(u.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Action failed");
    } finally {
      setModBusy(false);
    }
  };

  if (detailId) {
    if (detailBusy && !detail) {
      return (
        <div className="fade">
          <button type="button" className="back-link" onClick={closeDetail}>
            <ChevronLeft size={15} /> Back to users
          </button>
          <LoadingBox />
        </div>
      );
    }
    if (detailErr)
      return (
        <div className="fade">
          <button type="button" className="back-link" onClick={closeDetail}>
            <ChevronLeft size={15} /> Back to users
          </button>
          <ErrorBox error={detailErr} reload={() => void openDetail(detailId)} />
        </div>
      );
    if (!detail) return null;
    const recentConversations = detailRaw?.recentConversations ?? [];
    const recentAudit = detailRaw?.recentAudit ?? [];
    const isStaffAccount = Boolean(detail.staffRole);
    return (
      <div className="fade">
        <button type="button" className="back-link" onClick={closeDetail}>
          <ChevronLeft size={15} /> Back to users
        </button>
        <Card className="card-pad">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
              <div className="avatar" style={{ width: 52, height: 52, fontSize: 16 }}>
                {(detail.name.trim() || detail.email).slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, color: "var(--ops-text-3)", textTransform: "uppercase", letterSpacing: ".08em" }}>User Profile</div>
                <h2 style={{ fontSize: 20, margin: "3px 0 2px", letterSpacing: "-.02em", fontWeight: 800 }}>{detail.name.trim() || detail.email}</h2>
                <div style={{ fontSize: 12.5, color: "var(--ops-text-2)" }}>
                  {detail.email} · {detail.phone} · UCID <span className="mono">{detail.ucid}</span> · ID <span className="mono">{detail.id}</span>
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <Pill s={detail.role} />
              {detail.staffRole ? <Pill s={detail.staffRole} /> : null}
              {detail.suspended ? <Pill s="SUSPENDED" /> : null}
            </div>
          </div>

          <div className="grid g4" style={{ marginTop: 20 }}>
            <div className="kv"><div className="kv-k">Wallet Balance</div><div className="kv-v">{fmt(detail.wallet)}</div></div>
            <div className="kv"><div className="kv-k">KYC Status</div><div className="kv-v" style={{ fontSize: 14, paddingTop: 4 }}><Pill s={detail.kyc} /></div></div>
            <div className="kv"><div className="kv-k">Profile Completeness</div><div className="kv-v">{detail.completeness}%</div></div>
            <div className="kv"><div className="kv-k">Joined</div><div className="kv-v">{dt(detail.created)}</div></div>
          </div>

          <div className="kv" style={{ marginTop: 14 }}>
            <div className="kv-k" style={{ marginBottom: 10 }}>Activity</div>
            <div style={{ display: "flex", gap: 26, flexWrap: "wrap", fontSize: 13, color: "var(--ops-text-2)" }}>
              <span>Jobs posted: <b style={{ color: "var(--ops-text)" }}>{detail.act.jobs}</b></span>
              <span>Proposals: <b style={{ color: "var(--ops-text)" }}>{detail.act.props}</b></span>
              <span>Contracts (client): <b style={{ color: "var(--ops-text)" }}>{detail.act.cClient}</b></span>
              <span>Contracts (freelancer): <b style={{ color: "var(--ops-text)" }}>{detail.act.cFree}</b></span>
              <span>Gigs: <b style={{ color: "var(--ops-text)" }}>{detail.act.gigs}</b></span>
              <span>Orders: <b style={{ color: "var(--ops-text)" }}>{detail.act.orders}</b></span>
            </div>
          </div>

          <div className="sec-title" style={{ marginTop: 22 }}>Moderation</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {detail.suspended ? (
              <Button
                size="sm"
                disabled={modBusy || !canSuspend || isStaffAccount}
                title={
                  isStaffAccount
                    ? "Manage staff account status in Staff & Roles"
                    : !canSuspend
                      ? "Requires users.suspend permission"
                      : undefined
                }
                onClick={() => void moderate(detail, "unsuspend")}
              >
                <UserCheck size={13} /> Reinstate account
              </Button>
            ) : (
              <Button
                variant="destructive"
                size="sm"
                disabled={modBusy || !canSuspend || isStaffAccount}
                title={
                  isStaffAccount
                    ? "Staff accounts must be suspended from Staff & Roles"
                    : !canSuspend
                      ? "Requires users.suspend permission"
                      : undefined
                }
                onClick={() => setSuspendPromptOpen((v) => !v)}
              >
                <UserX size={13} /> Suspend account
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={modBusy || !canForceKyc}
              title={!canForceKyc ? "Requires kyc.review permission" : undefined}
              onClick={() => void moderate(detail, "rereview")}
            >
              <ShieldAlert size={13} /> Force KYC re-review
            </Button>
          </div>
          {suspendPromptOpen && !detail.suspended && !isStaffAccount ? (
            <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", maxWidth: 560 }}>
              <label htmlFor="user-suspend-reason" className="sr-only">
                Suspension reason
              </label>
              <input
                id="user-suspend-reason"
                className="inp"
                style={{ flex: 1, minWidth: 240 }}
                maxLength={500}
                disabled={modBusy}
                placeholder={`Suspension reason for ${detail.email} (min 5 chars)…`}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
              />
              <Button
                variant="destructive"
                size="sm"
                disabled={modBusy}
                onClick={() => void moderate(detail, "suspend")}
              >
                Confirm Suspend
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={modBusy}
                onClick={() => { setSuspendPromptOpen(false); setSuspendReason(""); }}
              >
                Cancel
              </Button>
            </div>
          ) : null}
          {detailRaw ? <>
            <div className="sec-title" style={{ marginTop: 22 }}>Recent support conversations</div>
            {recentConversations.length ? recentConversations.map((c) => <div className="q-sub" key={c.id} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0" }}><span>{c.subject} · {c.status}</span><span>{dt(c.updatedAt)}</span></div>) : <div className="muted">No support conversations.</div>}
            <div className="sec-title" style={{ marginTop: 22 }}>Recent account activity</div>
            {recentAudit.length ? recentAudit.map((a) => <div className="q-sub" key={a.id} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0" }}><span>{a.eventType} · {a.entityType}</span><span>{dt(a.createdAt)}</span></div>) : <div className="muted">No audit activity recorded for this user.</div>}
          </> : null}
          <div className="kbd-hint" style={{ marginTop: 8 }}>
            Suspension requires <span className="mono">users.suspend</span>; forcing re-review requires{" "}
            <span className="mono">kyc.review</span>. Both are enforced server-side and audited.
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="fade">
      <PageHead title="Users" sub="Browse platform accounts, KYC state and activity" />
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kv k="Matching accounts" v={total.toLocaleString()} />
        <Kv k="On this page" v={String(rows.length)} />
        <Kv k="Suspended" v={String(rows.filter((u) => u.suspended).length)} warn />
        <Kv k="KYC verified" v={String(rows.filter((u) => u.kyc === "VERIFIED").length)} />
      </div>
      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search users by email, phone, name or UCID"
            placeholder="Search email, phone, name or UCID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <FilterSelect value={role} onChange={setRole} options={USER_ROLES} allLabel="All roles" label="Role" />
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
          heads={["User", "Contact", "Role", "KYC", "Status", "Joined", ""]}
          foot={<Pager page={page} pages={pages} total={total} onPage={setPage} unit="accounts" />}
        >
          {rows.length === 0 ? (
            <tr><td colSpan={7}><Empty
                icon={UsersIcon}
                title="No users found"
                description="Try another email, phone, name, UCID, or role to find an account."
              /></td></tr>
          ) : (
            rows.map((u) => (
              <tr
                key={u.id}
                className="clickable"
                tabIndex={0}
                onClick={() => void openDetail(u.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void openDetail(u.id);
                  }
                }}
              >
                <td><div className="cell-main">{u.name.trim() || u.email}</div><div className="cell-sub mono">{u.ucid}</div></td>
                <td><div style={{ fontSize: 12.5 }} className="cell-wrap">{u.email}</div><div className="cell-sub">{u.phone}</div></td>
                <td><Pill s={u.role} /></td>
                <td><Pill s={u.kyc} /></td>
                <td><Pill s={u.suspended ? "SUSPENDED" : "ACTIVE"} /></td>
                <td style={{ color: "var(--ops-text-2)" }}>{dt(u.created)}</td>
                <td style={{ color: "var(--ops-text-3)" }}><ChevronRight size={15} /></td>
              </tr>
            ))
          )}
        </OpsTable>
      )}
    </div>
  );
}
