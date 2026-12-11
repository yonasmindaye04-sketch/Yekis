import { describe, expect, it } from "vitest";
import {
  CreateJobInput,
  CreateProposalInput,
  UpdateJobInput,
} from "../src/schemas.js";

const milestone = (amountMinor: number, dueDate = "2027-01-10") => ({
  title: "Delivery",
  amount: { amountMinor, currency: "ETB" as const },
  dueDate,
});

const job = (overrides: Record<string, unknown> = {}) => ({
  title: "Build an inventory dashboard",
  category: "WEB_APP_DEVELOPMENT",
  description: "A description comfortably longer than the schema minimum.",
  budgetMin: { amountMinor: 100_000, currency: "ETB" },
  budgetMax: { amountMinor: 300_000, currency: "ETB" },
  proposedMilestones: [milestone(200_000)],
  deadline: "2027-01-31",
  ...overrides,
});

describe("brief and proposal milestone validation", () => {
  it("accepts a job whose suggested plan sits inside the budget range", () => {
    expect(CreateJobInput.safeParse(job()).success).toBe(true);
  });

  it("rejects a job whose suggested plan is below or above the budget range", () => {
    const below = CreateJobInput.safeParse(
      job({ proposedMilestones: [milestone(50_000)] }),
    );
    const above = CreateJobInput.safeParse(
      job({ proposedMilestones: [milestone(400_000)] }),
    );
    expect(below.success).toBe(false);
    expect(above.success).toBe(false);
  });

  it("allows any number of milestones as long as the total fits", () => {
    const many = CreateJobInput.safeParse(
      job({
        proposedMilestones: [
          milestone(50_000),
          milestone(75_000),
          milestone(75_000),
          milestone(100_000),
        ],
      }),
    );
    expect(many.success).toBe(true);
  });

  it("treats every UpdateJobInput field as optional but rejects an empty patch", () => {
    expect(UpdateJobInput.safeParse({ title: "A clearer title" }).success).toBe(
      true,
    );
    expect(UpdateJobInput.safeParse({}).success).toBe(false);
  });

  it("requires the proposal breakdown to add up to the quote exactly", () => {
    const proposal = (quotedMinor: number, plannedMinor: number[]) => ({
      jobId: "cm0job0000000000000000000",
      coverLetter: "A detailed delivery approach for this project.",
      quotedAmount: { amountMinor: quotedMinor, currency: "ETB" as const },
      estimatedDays: 21,
      milestoneBreakdown: plannedMinor.map((amount) => milestone(amount)),
    });

    expect(
      CreateProposalInput.safeParse(proposal(200_000, [100_000, 100_000]))
        .success,
    ).toBe(true);
    expect(
      CreateProposalInput.safeParse(proposal(200_000, [100_000, 99_999]))
        .success,
    ).toBe(false);
  });
});
