// The proof-statistics strip.
//
// The one behaviour worth pinning down: below the publication threshold the
// strip renders NOTHING. Not an empty card, not a dash, not a zero — an
// empty card reads as "the platform holds no money in escrow", which is a
// different statement from "we do not publish figures until there are enough
// of them to mean something".
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { useProofStatsMock } = vi.hoisted(() => ({
  useProofStatsMock: vi.fn(),
}));

vi.mock("../src/hooks/useProofStats", () => ({
  useProofStats: useProofStatsMock,
}));

import { ProofStatsStrip } from "../src/components/proof/ProofStatsStrip";
import { PROOF_STATS_COPY } from "../src/components/proof/proofStatsCopy";

const copy = PROOF_STATS_COPY.en;

function render() {
  return renderToStaticMarkup(<ProofStatsStrip />);
}

describe("ProofStatsStrip", () => {
  it("renders nothing when the server published no figure", () => {
    useProofStatsMock.mockReturnValue({ stats: [], asOf: null, loading: false });
    expect(render()).toBe("");
  });

  it("renders nothing while the figures are loading", () => {
    useProofStatsMock.mockReturnValue({ stats: [], asOf: null, loading: true });
    expect(render()).toBe("");
  });

  it("renders the figure and its label when there is one", () => {
    useProofStatsMock.mockReturnValue({
      stats: [
        {
          key: "escrow_held",
          unit: "ETB",
          value: 50_000_000,
          displayValue: "ETB 500,000",
          asOf: "2026-12-12T00:00:00.000Z",
        },
      ],
      asOf: "2026-12-12T00:00:00.000Z",
      loading: false,
    });

    const html = render();
    expect(html).toContain("ETB 500,000");
    expect(html).toContain(copy.labels.escrow_held);
    expect(html).toContain(copy.title);
    // The definition is shown, so the figure cannot be read as a broader claim
    // than it is. The mock does not send one, so the localized fallback wins.
    expect(html).toContain(copy.definitions.escrow_held);
  });

  it("prefers the definition the server computed the figure from", () => {
    useProofStatsMock.mockReturnValue({
      stats: [
        {
          key: "escrow_held",
          unit: "ETB",
          value: 50_000_000,
          displayValue: "ETB 500,000",
          definition: "Server definition for this figure.",
          asOf: "2026-12-12T00:00:00.000Z",
        },
      ],
      asOf: "2026-12-12T00:00:00.000Z",
      loading: false,
    });

    expect(render()).toContain("Server definition for this figure.");
  });

  it("labels every figure it shows", () => {
    useProofStatsMock.mockReturnValue({
      stats: [
        {
          key: "escrow_held",
          unit: "ETB",
          value: 50_000_000,
          displayValue: "ETB 500,000",
          asOf: "2026-12-12T00:00:00.000Z",
        },
        {
          key: "milestones_completed",
          unit: "COUNT",
          value: 42,
          displayValue: "42",
          asOf: "2026-12-12T00:00:00.000Z",
        },
      ],
      asOf: "2026-12-12T00:00:00.000Z",
      loading: false,
    });

    const html = render();
    expect(html).toContain(copy.labels.escrow_held);
    expect(html).toContain(copy.labels.milestones_completed);
    expect(html).toContain("42");
  });

  it("does not promise a rate, a saving or a member count", () => {
    useProofStatsMock.mockReturnValue({
      stats: [
        {
          key: "escrow_held",
          unit: "ETB",
          value: 50_000_000,
          displayValue: "ETB 500,000",
          asOf: "2026-12-12T00:00:00.000Z",
        },
      ],
      asOf: "2026-12-12T00:00:00.000Z",
      loading: false,
    });

    const html = render();
    // "members in good standing" is a definition of the population, not a
    // member count. A fabricated count would look like "12,000 members".
    expect(html).not.toMatch(/%|\bsaved\b|\bsuccess rate\b|\d[\d,.]*\s+members\b/i);
  });
});
