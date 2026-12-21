import { useEffect, useState } from "react";
import { Archive, Check, FileText, Pause, RefreshCw, Search, X } from "lucide-react";
import { dt, fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import type { RawGigModeration } from "../opsBackend";
import {
  Button,
  Card,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  PageHead,
  Pager,
  Pill,
  useToast,
} from "../components/ui";

export default function GigModeration({ focusId }: { focusId?: string }) {
  const toast = useToast();
  const [status, setStatus] = useState("DRAFT");
  const [selected, setSelected] = useState<string | null>(focusId ?? null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useListPage<RawGigModeration>(
    (p) => opsListApi.gigs({ ...p, status }),
    25,
    [status],
  );
  const active = list.rows.find((g) => g.id === selected) ?? null;

  useEffect(() => {
    if (!focusId) return;
    setSelected(focusId);
    setReason("");
    if (list.rows.length > 0 && !list.rows.some((g) => g.id === focusId) && status !== "") {
      setStatus("");
    }
  }, [focusId, list.rows, status]);

  const decide = async (next: "ACTIVE" | "REJECTED" | "PAUSED" | "ARCHIVED") => {
    if (!active || busy) return;
    if (next === "REJECTED" && reason.trim().length < 10) {
      toast("Add a rejection reason of at least 10 characters.");
      return;
    }
    setBusy(true);
    try {
      await opsApi.moderateGig(active.id, next, reason.trim() || undefined);
      const label =
        next === "ACTIVE"
          ? "Gig approved and published."
          : next === "REJECTED"
            ? "Gig rejected."
            : next === "PAUSED"
              ? "Gig paused."
              : "Gig archived.";
      toast(label);
      setSelected(null);
      setReason("");
      list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not update gig");
    } finally {
      setBusy(false);
    }
  };

  if (list.loading && list.rows.length === 0) return <LoadingBox />;
  if (list.error && list.rows.length === 0) return <ErrorBox error={list.error} reload={list.reload} />;

  return (
    <div className="fade">
      <PageHead
        title="Gig Moderation"
        sub="Review listings before they become visible to clients."
        right={
          <Button variant="outline" onClick={list.reload}>
            <RefreshCw size={14} /> Refresh
          </Button>
        }
      />
      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search gigs by title or freelancer"
            placeholder="Search title or freelancer…"
            value={list.search}
            onChange={(e) => list.setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={status}
          onChange={(v) => {
            setStatus(v);
            setSelected(null);
            setReason("");
          }}
          options={["DRAFT", "ACTIVE", "REJECTED", "PAUSED", "ARCHIVED"]}
          allLabel="All statuses"
          label="Gig status"
        />
      </div>
      <div className="queue-wrap">
        <div className="queue-list">
          {list.rows.length === 0 ? (
            <Card className="card-pad" style={{ padding: 36, textAlign: "center" }}>
              <Empty
                icon={FileText}
                title="No gigs in this queue"
                description="Choose another status or clear the search to find listings awaiting moderation."
              />
            </Card>
          ) : (
            list.rows.map((gig) => (
              <button
                type="button"
                key={gig.id}
                className={`q-card ${selected === gig.id ? "selected" : ""}`}
                onClick={() => {
                  setSelected(gig.id);
                  setReason("");
                }}
              >
                <div className="q-head">
                  <strong>{gig.title}</strong>
                  <Pill s={gig.status} />
                </div>
                <div className="q-sub">
                  <span className="subject">
                    {gig.freelancer.displayName || gig.freelancer.email}
                  </span>
                  <span className="q-date">
                    {dt(gig.updatedAt)}
                  </span>
                </div>
                <div className="q-sub" style={{ marginTop: 5 }}>
                  {gig.category.replaceAll("_", " ")}
                </div>
              </button>
            ))
          )}
          <Pager
            page={list.page}
            pages={list.pages}
            total={list.total}
            onPage={list.setPage}
            unit="gigs"
          />
        </div>
        <Card className="queue-detail">
          {active ? (
            <>
              <div className="qd-head">
                <h3 style={{ margin: 0 }}>{active.title}</h3>
                <div className="qd-meta">
                  {active.freelancer.email} · <Pill s={active.status} />
                </div>
              </div>
              <div className="qd-body">
                <p>{active.description}</p>
                <p>
                  <strong>Category:</strong> {active.category.replaceAll("_", " ")}
                </p>
                <p>
                  <strong>Packages:</strong>{" "}
                  {active.packages
                    .map((p) => `${p.tier} ${fmt(p.priceMinor)} / ${p.deliveryDays}d`)
                    .join(" · ") || "None"}
                </p>
                <label htmlFor="gig-mod-reason" className="lbl">
                  Moderation reason or internal note (min 10 chars to reject)
                </label>
                <textarea
                  id="gig-mod-reason"
                  className="inp-t"
                  rows={4}
                  placeholder="Reason for rejection or internal moderation note…"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                  <Button
                    variant="success"
                    disabled={busy || active.status === "ACTIVE"}
                    onClick={() => void decide("ACTIVE")}
                  >
                    <Check size={14} /> Approve &amp; publish
                  </Button>
                  <Button
                    variant="warning"
                    disabled={busy || active.status === "PAUSED"}
                    onClick={() => void decide("PAUSED")}
                  >
                    <Pause size={14} /> Pause
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || active.status === "ARCHIVED"}
                    onClick={() => void decide("ARCHIVED")}
                  >
                    <Archive size={14} /> Archive
                  </Button>
                  <Button
                    variant="danger"
                    disabled={busy || active.status === "REJECTED"}
                    onClick={() => void decide("REJECTED")}
                  >
                    <X size={14} /> Reject
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <div className="empty-detail">
              <Empty
                icon={FileText}
                title="Select a gig to review"
                description="Choose a submission from the queue to read its packages, media and seller history before approving or rejecting it."
              />
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
