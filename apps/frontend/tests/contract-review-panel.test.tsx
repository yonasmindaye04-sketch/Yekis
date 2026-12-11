import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContractReviewPanel, RatingStars } from "../src/components/reviews/ContractReviewPanel";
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

describe("RatingStars", () => {
  function stars(value: number | null) {
    return renderToStaticMarkup(
      <RatingStars
        value={value}
        onChange={() => undefined}
        name="rating"
        starLabel={copy.starLabel}
      />,
    );
  }

  /**
   * The regression. The fill used to come from `.contract-review-star
   * input:checked ~ svg`, and because every star sits in its own <label> that
   * selector could only reach the one star holding the checked input, so a
   * 3-star choice painted a single star. Each value must fill exactly that
   * many stars, in order.
   */
  it("fills every star up to the chosen value, not only the chosen one", () => {
    for (let value = 1; value <= 5; value += 1) {
      const html = stars(value);
      expect(html.match(/is-filled/g)?.length, `value ${value}`).toBe(value);
    }
  });

  it("fills the first stars in order, never a later one on its own", () => {
    // A 3-star row is "<filled><filled><filled><empty><empty>", so the third
    // label carries is-filled and the fourth does not.
    const html = stars(3);
    const labels = html.split("<label").slice(1);
    const filledPerLabel = labels.map((chunk) => chunk.includes("is-filled"));

    expect(filledPerLabel).toEqual([true, true, true, false, false]);
  });

  it("fills nothing before a value is chosen", () => {
    expect(stars(null)).not.toContain("is-filled");
  });

  it("still checks exactly one radio, so the form submits the chosen value", () => {
    const html = stars(3);

    expect(html.match(/checked=""/g)?.length).toBe(1);
    expect(html).toContain('value="3"');
  });
});
