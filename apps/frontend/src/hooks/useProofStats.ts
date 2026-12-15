// === USE PROOF STATISTICS ================================================
//
// The hook behind the proof-statistics surface.
//
// WHAT IT DOES
// Reads the platform's own figures — the money currently held in escrow, the
// money refunded to clients, the milestones completed — from the one service
// that computes them.
//
// WHAT IT DELIBERATELY DOES NOT DO
//   * It never invents a figure. There is no fallback number, no placeholder
//     zero and no "demo" value. The demo store is not allowed to answer this
//     endpoint at all, because a fabricated platform statistic is exactly
//     the thing this feature exists to prevent.
//   * It never shows a statistic below its threshold. The server does not
//     send those, and the surface hides what it is not given.
//   * It never throws at the caller. A failure is an empty list, and the
//     surface disappears. Nothing is shown in its place.
//   * It never asks when there is no session. The figures are for signed-in
//     members; an anonymous visitor gets nothing.
// ==========================================================================

import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { ProofStatKey } from "../components/proof/proofStatsCopy";

export interface ProofStat {
  key: ProofStatKey;
  unit: "ETB" | "COUNT";
  value: number;
  displayValue: string;
  /** Exactly what was counted, as defined by the service that computed it. */
  definition?: string;
  asOf: string;
}

export interface UseProofStatsResult {
  stats: ProofStat[];
  /** When the underlying ledger was true, or null when there is nothing. */
  asOf: string | null;
  loading: boolean;
}

export function useProofStats(): UseProofStatsResult {
  const [stats, setStats] = useState<ProofStat[]>([]);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    // No session, no request. The route is authenticated, so asking without
    // a token would only produce a 401.
    if (!api.getToken()) {
      setStats([]);
      setAsOf(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const result = await api.getProofStats();
      const received = Array.isArray(result?.stats) ? result.stats : [];
      setStats(received as ProofStat[]);
      setAsOf(result?.asOf ?? null);
    } catch {
      // Unavailable is not something the member needs to be told about: the
      // strip disappears and nothing takes its place.
      setStats([]);
      setAsOf(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { stats, asOf, loading };
}
