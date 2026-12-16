// === PROOF STATISTICS ROUTES =============================================
//
// The read side of the proof-stat service.
//
// AUTHENTICATION
// These figures are for signed-in members, not for the public site. The
// numbers describe how the platform is behaving for the people inside it, and
// there is no reason to serve them to an anonymous visitor. The route
// therefore requires a session like every other member-facing route.
//
// WHAT A CALLER GETS
// Only the statistics that cleared their threshold, with the publishable
// (bucketed) value and the moment the ledger was true. A statistic below its
// threshold is simply absent from the list — the client hides it rather than
// showing a rounded-down approximation of nothing.
// ==========================================================================

import { Router } from "express";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import { getPublishedProofStats } from "../../lib/proof/proofStats.js";

export const proofRouter = Router();

proofRouter.get("/stats", requireAuth, async (_req: AuthedRequest, res) => {
  try {
    const result = await getPublishedProofStats();
    return res.json({ stats: result.stats, asOf: result.asOf });
  } catch (error) {
    // The statistics are a nice-to-have; a failure must never look like
    // "there is nothing to show" without a trace. The client treats this the
    // same way it treats an empty list — it shows nothing — but the log says
    // why.
    logger.error({ err: error }, "Proof statistics could not be read");
    return res.status(503).json({ error: "PROOF_STATS_UNAVAILABLE" });
  }
});
