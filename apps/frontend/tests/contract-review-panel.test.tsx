import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContractReviewPanel } from "../src/components/reviews/ContractReviewPanel";
import type { Contract } from "../src/api/client";
import { WORKFLOW_WORKSPACE_COPY } from "../src/workflowWorkspaceCopy";

const copy = WORKFLOW_WORKSPACE_COPY.en.reviews;

function contract(overrides: Partial<Contract>): Contract {
  return {
    id: "ctr-1",
    clientId: "usr-client",
    freelancerId: "usr-freelancer",
    status: "EXECUTED",
    job: { id: "job-1", title: "Telebirr checkout", status: "OPEN" },
    milestones: [],
    ...overrides,
  } as Contract;
}

function render(value: Contract) {
  return renderToStaticMarkup(
    <ContractReviewPanel
      contract={value}
      copy={copy}
      onSubmitted={() => undefined}
    />,
  );
}

describe("ContractReviewPanel", () => {
  it("renders nothing before a milestone is released and nothing was written", () => {
    expect(render(contract({ reviewEligible: false, myReview: null }))).toBe("");
  });

  it("offers a native required radio group for the rating", () => {
    const html = render(contract({ reviewEligible: true, myReview: null }));

    // Five star radios, all carrying `required` so the browser blocks an
    // empty submission and points at it with its own validation UI.
    expect(html.match(/type="radio"/g)?.length).toBe(5);
    expect(html.match(/required=""/g)?.length).toBe(5);
    expect(html).toContain(copy.ratingLegend);
    expect(html).toContain("contract-review-textarea");
  });

  it("labels every star for screen readers", () => {
    const html = render(contract({ reviewEligible: true, myReview: null }));

    for (let star = 1; star <= 5; star += 1) {
      expect(html).toContain(copy.starLabel(star));
    }
  });

  it("hides the counterparty review while the blind is still on", () => {
    const html = render(
      contract({
        reviewEligible: true,
        myReview: {
          id: "rev-mine",
          rating: 4,
          comment: "Solid delivery.",
          createdAt: "2026-12-01T00:00:00.000Z",
        },
        counterpartyReview: null,
        counterpartyReviewPending: true,
      }),
    );

    expect(html).toContain(copy.yourReviewTitle);
    expect(html).toContain(copy.counterpartyPending);
    expect(html).not.toContain(copy.submitBtn);
  });

  it("shows the revealed counterparty review alongside the viewer\u2019s own", () => {
    const html = render(
      contract({
        reviewEligible: true,
        myReview: {
          id: "rev-mine",
          rating: 5,
          comment: "Clear briefs, quick approvals.",
          createdAt: "2026-12-01T00:00:00.000Z",
        },
        counterpartyReview: {
          id: "rev-theirs",
          rating: 4,
          comment: "Reliable and on schedule.",
          createdAt: "2026-12-02T00:00:00.000Z",
        },
        counterpartyReviewPending: false,
      }),
    );

    expect(html).toContain(copy.theirRating(4));
    expect(html).toContain("Reliable and on schedule.");
  });
});
