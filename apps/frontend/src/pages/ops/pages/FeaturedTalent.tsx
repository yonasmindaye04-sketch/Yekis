import { useCallback, useEffect, useState } from "react";
import { Pin, RefreshCw, Sparkles } from "lucide-react";
import { api } from "../../../api/client";
import { opsApi } from "../opsApi";
import {
  Card,
  Empty,
  ErrorBox,
  LoadingBox,
  OpsTable,
  PageHead,
  Pill,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

const SKILL_CATEGORIES = [
  "DEVELOPMENT",
  "DESIGN",
  "MARKETING",
  "WRITING",
  "TRANSLATION",
  "DATA_ENTRY",
  "VIDEO_AUDIO",
  "BUSINESS",
  "ENGINEERING",
  "OTHER",
] as const;

interface FeaturedCardRow {
  id: string;
  ucid: string;
  displayName: string;
  totalJobsCompleted: number;
  ratingAverage: number | null;
  reason: string;
  primarySkill: { nameEn: string; category: string } | null;
}

export default function FeaturedTalent() {
  const ui = useOpsUi();
  const toast = useToast();
  const [userId, setUserId] = useState("");
  const [category, setCategory] = useState<(typeof SKILL_CATEGORIES)[number]>("OTHER");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const [featured, setFeatured] = useState<FeaturedCardRow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const loadFeatured = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      const res = await api.getFeaturedTalent();
      const rows = Array.isArray(res) ? (res as FeaturedCardRow[]) : [];
      setFeatured(rows);
    } catch (e) {
      setListError(e instanceof Error ? e.message : "Could not load featured talent carousel");
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeatured();
  }, [loadFeatured]);

  const pin = async () => {
    if (!userId.trim() || busy) return;
    setBusy(true);
    try {
      await opsApi.pinFeaturedUser(userId.trim(), category, notes.trim() || undefined);
      toast("Freelancer pinned to featured carousel.");
      setUserId("");
      setNotes("");
      await loadFeatured();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not pin freelancer");
    } finally {
      setBusy(false);
    }
  };

  const refreshCarousel = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await opsApi.refreshFeaturedCarousel();
      toast("Featured carousel refreshed.");
      await loadFeatured();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not refresh featured carousel");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fade">
      <PageHead
        title="Featured Talent"
        sub="Manage the people promoted on the public landing page."
        right={
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void refreshCarousel()}
          >
            <RefreshCw size={14} /> Refresh carousel
          </button>
        }
      />
      <Card className="card-pad" style={{ maxWidth: 720 }}>
        <div className="sec-title" style={{ marginBottom: 4 }}>
          Pin a freelancer
        </div>
        <p className="muted" style={{ marginBottom: 12 }}>
          Enter either the user ID or UCID from the Users directory. Pinning is recorded in the audit log.
        </p>
        <div className="field">
          <label className="field-l" htmlFor="ft-user-id">
            <span>Freelancer User ID or UCID</span>
          </label>
          <input
            id="ft-user-id"
            className="inp mono"
            placeholder="User ID (cuid) or UCID (e.g. YEK-...)"
            value={userId}
            maxLength={100}
            onChange={(e) => setUserId(e.target.value)}
          />
        </div>
        <div className="grid g2" style={{ gap: 10, marginTop: 10 }}>
          <div className="field">
            <label className="field-l" htmlFor="ft-category">
              <span>Skill Category</span>
            </label>
            <select
              id="ft-category"
              className="sel"
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as (typeof SKILL_CATEGORIES)[number])
              }
            >
              {SKILL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-l" htmlFor="ft-notes">
              <span>Internal note (optional)</span>
              <em>{notes.length}/500</em>
            </label>
            <input
              id="ft-notes"
              className="inp"
              placeholder="Reason for featuring this freelancer…"
              value={notes}
              maxLength={500}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
          <button
            type="button"
            className="btn btn-tone-success"
            disabled={busy || !userId.trim()}
            onClick={() => void pin()}
          >
            <Pin size={14} /> Pin freelancer
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void refreshCarousel()}
          >
            <RefreshCw size={14} /> Rebuild carousel cache
          </button>
        </div>
      </Card>

      <div style={{ marginTop: 20 }}>
        <div className="sec-title" style={{ marginBottom: 10 }}>
          <Sparkles size={16} /> Current Featured Carousel ({featured.length})
        </div>
        {listError ? (
          <ErrorBox error={listError} reload={() => void loadFeatured()} />
        ) : listLoading && featured.length === 0 ? (
          <LoadingBox />
        ) : (
          <OpsTable heads={["Freelancer", "UCID", "Category", "Rating / Jobs", "Source"]}>
            {featured.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <Empty
                    icon={Sparkles}
                    title="No featured freelancers yet"
                    description="Pin a freelancer above to add them to the active public carousel."
                  />
                </td>
              </tr>
            ) : (
              featured.map((f) => (
                <tr
                  key={f.id}
                  className={ui.can("users") ? "clickable" : undefined}
                  onClick={() => ui.can("users") && ui.navigate("users", f.id)}
                >
                  <td>
                    <div className="cell-main">{f.displayName}</div>
                    <div className="cell-sub mono">{f.id}</div>
                  </td>
                  <td className="mono">{f.ucid}</td>
                  <td>
                    {f.primarySkill?.category
                      ? f.primarySkill.category.replace(/_/g, " ")
                      : "OTHER"}
                  </td>
                  <td className="mono">
                    {f.ratingAverage != null ? f.ratingAverage.toFixed(1) : "—"} ·{" "}
                    {f.totalJobsCompleted} jobs
                  </td>
                  <td>
                    <Pill s={f.reason} />
                  </td>
                </tr>
              ))
            )}
          </OpsTable>
        )}
      </div>
    </div>
  );
}
