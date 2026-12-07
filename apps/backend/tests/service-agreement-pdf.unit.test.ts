import { describe, expect, it } from "vitest";
import { generateServiceAgreementPdf } from "../src/modules/contracts/serviceAgreement.template.js";

/**
 * The standard PDF fonts are WinAnsi-only. Before this was handled, a word of
 * Amharic or a single emoji in a job brief made pdf-lib throw inside
 * drawText(), which aborted the whole contract creation — the accepted
 * proposal then had no Service Agreement at all.
 *
 * The template now replaces only the characters the font cannot encode, so
 * the agreement is still produced. These tests pin that behaviour: rendering
 * never rejects for text the platform actually receives.
 */
const BASE = {
  contractId: "job-test-1",
  clientEmail: "client@test.et",
  freelancerEmail: "freelancer@test.et",
  generatedAt: new Date("2026-12-08T09:00:00.000Z"),
};

function pdfMagic(buffer: Buffer): string {
  return buffer.subarray(0, 4).toString("ascii");
}

describe("Service Agreement PDF rendering", () => {
  it("renders a brief written in Amharic instead of failing", async () => {
    const pdf = await generateServiceAgreementPdf({
      ...BASE,
      jobTitle: "የድረ-ገጽ ግንባታ እና ንድፍ",
      jobDescription:
        "ሰላም! I need a marketing site built with a bilingual template. Fixed price, two weeks.",
      milestones: [
        {
          title: "የመጀመሪያ እቅድ",
          amountMinor: 500000,
          dueDate: new Date("2027-01-10T00:00:00.000Z"),
        },
      ],
      totalAmountMinor: 500000,
    });

    expect(pdfMagic(pdf)).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("renders emoji and other characters outside the standard encoding", async () => {
    const pdf = await generateServiceAgreementPdf({
      ...BASE,
      jobTitle: "Landing page 🚀 launch",
      jobDescription:
        "Build the launch page — 3 sections — with a newsletter form. 🎯 Signs: 完成, مرحبا, naïve.",
      milestones: [
        {
          title: "Launch page ✅",
          amountMinor: 250000,
          dueDate: new Date("2027-01-05T00:00:00.000Z"),
        },
      ],
      totalAmountMinor: 250000,
    });

    expect(pdfMagic(pdf)).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it("still renders a plain ASCII agreement", async () => {
    const pdf = await generateServiceAgreementPdf({
      ...BASE,
      jobTitle: "Web development",
      jobDescription: "Build a five page marketing site with a contact form.",
      milestones: [
        {
          title: "Design and build",
          amountMinor: 900000,
          dueDate: new Date("2027-01-20T00:00:00.000Z"),
        },
      ],
      totalAmountMinor: 900000,
    });

    expect(pdfMagic(pdf)).toBe("%PDF");
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
