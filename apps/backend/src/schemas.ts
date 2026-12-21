import { z } from "zod";

/**
 * These schemas are the single source of truth for shapes shared between
 * the backend API, the Next.js web frontend, and (later) the Telegram Mini App.
 *
 * This module used to live in the `packages/schemas` workspace package and be
 * imported as "@marketplace/schemas". That package was removed when the
 * workspace was flattened, but the backend imports were left behind, so the
 * server could no longer boot. The module now lives here, next to the code
 * that consumes it.
 */

// ---------- Enums (kept as const arrays so Zod + Prisma stay in sync) ----------

export const UserRole = z.enum(["CLIENT", "FREELANCER", "BOTH"]);
export type UserRole = z.infer<typeof UserRole>;

export const KycTier = z.enum(["TIER_1", "TIER_2", "TIER_3"]);
export type KycTier = z.infer<typeof KycTier>;

export const KycStatus = z.enum(["PENDING", "UNDER_REVIEW", "VERIFIED", "REJECTED"]);
export type KycStatus = z.infer<typeof KycStatus>;

export const EscrowState = z.enum([
  "PAYMENT_PENDING",
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "ACCEPTED",
  "RELEASED",
  "DISPUTED",
  "REFUNDED",
  "PARTIAL_REFUND",
]);
export type EscrowState = z.infer<typeof EscrowState>;

export const DisputeStage = z.enum([
  "NONE",
  "STAGE_1_NEGOTIATION",
  "STAGE_2_EVIDENCE",
  "STAGE_3_MEDIATION",
  "STAGE_4_ARBITRATION",
  "RESOLVED",
]);
export type DisputeStage = z.infer<typeof DisputeStage>;

export const DisputeCategory = z.enum([
  "NON_DELIVERY",
  "LATE_DELIVERY",
  "QUALITY_ISSUE",
  "SCOPE_CREEP",
  "NON_PAYMENT",
  "COMMUNICATION_BREAKDOWN",
]);
export type DisputeCategory = z.infer<typeof DisputeCategory>;

// PAY-002: Approved payment architecture: Telebirr, CBE Birr, and Safaricom M-Pesa.
export const PaymentProvider = z.enum(["TELEBIRR", "CBE_BIRR", "M_PESA"]);
export type PaymentProvider = z.infer<typeof PaymentProvider>;

// Launch categories ΓÇö locked in Phase 0. Keep this list here so the whole
// stack (job posting form, search filters, admin panel) reads from one place.
export const LaunchCategory = z.enum([
  "WEB_APP_DEVELOPMENT",
  "GRAPHIC_DESIGN",
  "DIGITAL_MARKETING",
  "CONTENT_WRITING",
  "TRANSLATION",
  "DATA_ENTRY",
  "VIDEO_PRODUCTION",
  "ACCOUNTING_BOOKKEEPING",
  "LEGAL_RESEARCH",
  "DATA_ANALYTICS",
]);
export type LaunchCategory = z.infer<typeof LaunchCategory>;

export const KycDocumentType = z.enum([
  "NATIONAL_ID",
  "PASSPORT",
  "DRIVERS_LICENSE",
  "SELFIE_LIVENESS",
  "TIN_CERTIFICATE",
  "BUSINESS_REGISTRATION",
]);
export type KycDocumentType = z.infer<typeof KycDocumentType>;

export const StaffRole = z.enum(["COMPLIANCE_OFFICER", "ADMIN"]);
export type StaffRole = z.infer<typeof StaffRole>;

// ---------- Money ----------
// Always store and pass amounts as integer minor units (ETB cents) to avoid
// floating-point drift on financial calculations. Convert to display birr
// only at the presentation layer.

/**
 * Ceiling for any single money amount, in minor units.
 *
 * Every amount column in this schema is a Postgres `Int`, whose maximum is
 * 2,147,483,647. Nothing in the money chain declared that limit, so a value
 * above it passed validation and then failed at the database ΓÇö after the
 * provider had already been asked to create a real payment order. The route
 * returned 500 and the order existed.
 *
 * This is the storage ceiling, not a product limit. It is the largest value
 * that can be stored losslessly, which makes it the defensible cap to enforce
 * in a schema. A business cap (a maximum top-up, a maximum payout) is a
 * separate decision and belongs with the product, not in the type.
 */
export const MAX_MONEY_MINOR = 2_147_483_647;

/**
 * A monetary amount that can be persisted: a whole number of minor units,
 * within the range of the underlying column.
 *
 * Use this instead of an ad-hoc `z.number().int()`. The float case matters as
 * much as the ceiling: a fractional amount passes `int()` checks written as
 * `typeof x === "number"` and `x > 0`, and then cannot be written to an `Int`
 * column at all.
 */
export const AmountMinor = z.number().int().min(0).max(MAX_MONEY_MINOR);

export const Money = z.object({
  amountMinor: AmountMinor, // e.g. 150000 = 1,500.00 ETB
  currency: z.literal("ETB"),
});
export type Money = z.infer<typeof Money>;

// ---------- Auth ----------

export const RegisterInput = z.object({
  email: z.string().email(),
  // The number is the payout destination, so an account that will move money
  // needs one. It is optional because an account can also be created from an
  // address alone (the Mini App's email sign-up), and such an account is given
  // the reserved placeholder number the federated sign-ins use — the `+2510`
  // block no operator is allocated, so no real subscriber's number is written
  // into the PII store and nothing can collide with a live subscriber.
  phone: z
    .string()
    .regex(
      /^\+251(?:\d{9}|0\d{6})$/,
      "Must be a valid Ethiopian phone number (+251XXXXXXXXX)",
    )
    .optional(),
  password: z.string().min(10),
  languagePreference: z.enum(["am", "en", "om", "ti"]),
  role: UserRole,
  dateOfBirth: z.string().date(), // ISO date ΓÇö checked server-side against capacity gate
  consents: z.object({
    // Required, no opt-out (PDPP Arts. 8 & 11 ΓÇö freely given, specific, unbundled)
    kycDataProcessing: z.literal(true),
    financialDataProcessing: z.literal(true),
    platformNotifications: z.boolean().default(false),
    marketingCommunications: z.boolean().default(false),
    analytics: z.boolean().default(false),
  }),
});
export type RegisterInput = z.infer<typeof RegisterInput>;

export const LoginInput = z.object({
  email: z.string().optional(),
  phone: z.string().optional(),
  identifier: z.string().optional(),
  password: z.string().min(1, "Password is required"),
}).refine((data) => Boolean(data.email || data.phone || data.identifier), {
  message: "Email or phone number is required.",
});
export type LoginInput = z.infer<typeof LoginInput>;

// ---------- Jobs & Proposals ----------

export const JobStatus = z.enum(["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);
export type JobStatus = z.infer<typeof JobStatus>;

export const ProposalStatus = z.enum([
  "SUBMITTED",
  "SHORTLISTED",
  "ACCEPTED",
  "REJECTED",
  "WITHDRAWN",
]);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

export const MilestonePlanItem = z.object({
  title: z.string().min(3),
  amount: Money,
  dueDate: z.string().date(),
});
export type MilestonePlanItem = z.infer<typeof MilestonePlanItem>;

const JobDetailsInput = z.object({
  title: z.string().min(5).max(120),
  category: LaunchCategory,
  description: z.string().min(20).max(5000),
  budgetMin: Money,
  budgetMax: Money,
  proposedMilestones: z.array(MilestonePlanItem).min(1),
  deadline: z.string().date(),
});

export const CreateJobInput = JobDetailsInput.refine(
  (data) => data.budgetMax.amountMinor >= data.budgetMin.amountMinor,
  {
    message: "budgetMax must be greater than or equal to budgetMin.",
    path: ["budgetMax"],
  },
).refine(
  (data) => {
    const planMinor = data.proposedMilestones.reduce(
      (sum, milestone) => sum + milestone.amount.amountMinor,
      0,
    );
    return (
      planMinor >= data.budgetMin.amountMinor &&
      planMinor <= data.budgetMax.amountMinor
    );
  },
  {
    message:
      "The suggested milestone plan must add up to an amount inside the budget range.",
    path: ["proposedMilestones"],
  },
);
export type CreateJobInput = z.infer<typeof CreateJobInput>;

/**
 * A partial edit of an open brief. The service merges this with the stored
 * row before validating the combined budget range and milestone plan, so a
 * caller may change only the title or only one milestone amount.
 */
export const UpdateJobInput = JobDetailsInput.partial().refine(
  (data) => Object.keys(data).length > 0,
  { message: "Provide at least one field to update." },
);
export type UpdateJobInput = z.infer<typeof UpdateJobInput>;

export const JobSearchQuery = z.object({
  category: LaunchCategory.optional(),
  status: JobStatus.optional().default("OPEN"),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(50).default(20),
});
export type JobSearchQuery = z.infer<typeof JobSearchQuery>;

export const CreateProposalInput = z
  .object({
    jobId: z.string().cuid(),
    coverLetter: z.string().min(20).max(3000),
    quotedAmount: Money,
    estimatedDays: z.number().int().positive(),
    milestoneBreakdown: z.array(MilestonePlanItem).min(1),
    attachmentPaths: z.array(z.string()).optional(),
  })
  .refine(
    (data) => {
      const planMinor = data.milestoneBreakdown.reduce(
        (sum, milestone) => sum + milestone.amount.amountMinor,
        0,
      );
      return planMinor === data.quotedAmount.amountMinor;
    },
    {
      message:
        "The milestone breakdown must add up to the quoted amount exactly.",
      path: ["milestoneBreakdown"],
    },
  );
export type CreateProposalInput = z.infer<typeof CreateProposalInput>;

export const ProposalDecisionInput = z.object({
  decision: z.enum(["SHORTLISTED", "ACCEPTED", "REJECTED"]),
});
export type ProposalDecisionInput = z.infer<typeof ProposalDecisionInput>;

// ---------- Escrow / Payments ----------

export const FundEscrowInput = z.object({
  contractId: z.string().cuid(),
  milestoneId: z.string().cuid(),
  provider: PaymentProvider,
});
export type FundEscrowInput = z.infer<typeof FundEscrowInput>;

// Generic webhook envelope ΓÇö each provider's actual payload gets verified
// and normalized into this shape before touching business logic.
export const PaymentWebhookEvent = z.object({
  provider: PaymentProvider,
  providerTransactionId: z.string(),
  status: z.enum(["SUCCESS", "FAILED", "PENDING"]),
  amount: Money,
  rawPayload: z.record(z.unknown()),
});
export type PaymentWebhookEvent = z.infer<typeof PaymentWebhookEvent>;

// ---------- Wallet Top-Up (manual receipt review) ----------

export const TopUpStatus = z.enum(["PENDING", "APPROVED", "REJECTED", "FLAGGED"]);
export type TopUpStatus = z.infer<typeof TopUpStatus>;

// Metadata accompanying the multipart receipt upload ΓÇö same pattern as
// SubmitKycDocumentInput.
export const SubmitTopUpInput = z.object({
  provider: PaymentProvider,
  amountMinor: AmountMinor.positive(),
  // Trim first: "   " is not a reference, and " REF " must be stored as "REF"
  // so the duplicate guard compares the value the user meant to type.
  referenceNumber: z.string().trim().min(3).max(100),
});
export type SubmitTopUpInput = z.infer<typeof SubmitTopUpInput>;

/**
 * A user-initiated withdrawal from their platform wallet.
 *
 * `payoutAccountIdentifier` is still free-form here (phone or bank account) ΓÇö
 * the hardening plan's T2.4 replaces it with a reference to a stored
 * PayoutMethod row so a withdrawal can only ever go to an account the user
 * added earlier and which has finished its cooling-off period.
 */
export const WithdrawInput = z.object({
  provider: PaymentProvider,
  amountMinor: AmountMinor.positive(),
  payoutAccountIdentifier: z.string().min(4).max(100),
  /**
   * The SMS approval code for THIS payout, issued by
   * POST /api/v1/escrow/wallet/withdraw/otp.
   *
   * Required, because the Roadmap makes two-factor approval mandatory for
   * withdrawals and a bank transfer to a phone number is precisely the action
   * a stolen session wants to make.
   */
  otpCode: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code we sent you."),
});
export type WithdrawInput = z.infer<typeof WithdrawInput>;

export const TopUpReviewDecisionInput = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    rejectionReason: z.string().min(5).max(500).optional(),
  })
  .refine((data) => data.decision !== "REJECTED" || !!data.rejectionReason, {
    message: "rejectionReason is required when rejecting.",
  });
export type TopUpReviewDecisionInput = z.infer<typeof TopUpReviewDecisionInput>;

// The reject ENDPOINT's own input. The outcome comes from the URL
// (`POST /topups/:id/reject`), so the client has no say in it: `decision` is
// rejected outright rather than trusted. This schema is `strict()` so a body
// carrying `decision: "APPROVED"` cannot talk the endpoint into approving.
export const TopUpRejectInput = z
  .object({
    rejectionReason: z.string().min(5).max(500),
  })
  .strict();
export type TopUpRejectInput = z.infer<typeof TopUpRejectInput>;

export const FlagTopUpInput = z.object({
  reason: z.string().min(10).max(1000),
});
export type FlagTopUpInput = z.infer<typeof FlagTopUpInput>;

// Staff resolution of a provider payment that arrived after the top-up was
// rejected. The decision itself (credit or dismiss) comes from the route, never
// from this body — only the free-text justification is accepted here.
export const TopUpResolveInput = z
  .object({
    note: z.string().min(5).max(1000),
  })
  .strict();
export type TopUpResolveInput = z.infer<typeof TopUpResolveInput>;

// ---------- TMS (Transaction Monitoring / AML) ----------

export const TransactionFlagType = z.enum(["STRUCTURING", "VELOCITY", "ROUND_AMOUNTS", "PASS_THROUGH", "WALLET_MISMATCH", "STAFF_FLAGGED"]);
export type TransactionFlagType = z.infer<typeof TransactionFlagType>;

export const TransactionFlagStatus = z.enum(["PENDING_REVIEW", "STR_FILED", "DISMISSED"]);
export type TransactionFlagStatus = z.infer<typeof TransactionFlagStatus>;

export const FileStrInput = z.object({
  reviewNotes: z.string().min(10).max(2000),
  strReferenceNumber: z.string().min(1).max(200),
  // Master Design ┬º11.4: a filed STR means suspicion is confirmed ΓÇö
  // "freeze funds, suspend the account, preserve records." The Compliance
  // Officer opts in explicitly; the suspension is audited separately.
  suspendAccount: z.boolean().default(false),
});
export type FileStrInput = z.infer<typeof FileStrInput>;

export const DismissFlagInput = z.object({
  reviewNotes: z.string().min(10).max(2000),
});
export type DismissFlagInput = z.infer<typeof DismissFlagInput>;

// ---------- KYC ----------

// Step 1: submit Tier 1 documents. The actual file bytes go via multipart
// upload to a dedicated endpoint ΓÇö this schema covers the metadata that
// accompanies it, matched to the uploaded file by documentType.
export const SubmitKycDocumentInput = z.object({
  documentType: KycDocumentType,
});
export type SubmitKycDocumentInput = z.infer<typeof SubmitKycDocumentInput>;

// Step 2 (optional, gates Tier 2 / withdrawal eligibility)
export const UpgradeToTier2Input = z.object({
  tin: z.string().min(5).optional(),
  businessRegNumber: z.string().min(3).optional(),
});
export type UpgradeToTier2Input = z.infer<typeof UpgradeToTier2Input>;

// Compliance Officer / Admin manual review decision
export const KycReviewDecisionInput = z.object({
  decision: z.enum(["VERIFIED", "REJECTED"]),
  rejectionReason: z.string().min(5).max(500).optional(),
  verifiedFullName: z.string().trim().min(2).max(160).optional(),
  verifiedDocumentNumber: z.string().trim().min(4).max(64).optional(),
}).refine((data) => data.decision !== "REJECTED" || !!data.rejectionReason, {
  message: "rejectionReason is required when rejecting.",
});
export type KycReviewDecisionInput = z.infer<typeof KycReviewDecisionInput>;

export const KycStatusResponse = z.object({
  tier: KycTier,
  status: KycStatus,
  nextReviewDueAt: z.string().datetime().nullable(),
  rejectionReason: z.string().nullable(),
  documentsSubmitted: z.array(KycDocumentType),
});
export type KycStatusResponse = z.infer<typeof KycStatusResponse>;

// ---------- Disputes ----------

export const RaiseDisputeInput = z.object({
  contractId: z.string().cuid(),
  milestoneId: z.string().cuid(),
  category: DisputeCategory,
  description: z.string().min(20).max(3000),
});
export type RaiseDisputeInput = z.infer<typeof RaiseDisputeInput>;

export const SubmitEvidenceInput = z.object({
  statement: z.string().min(10).max(5000),
  isInternal: z.boolean().optional(),
});
export type SubmitEvidenceInput = z.infer<typeof SubmitEvidenceInput>;

export const DisputeResolutionOutcome = z.enum([
  "RELEASE_TO_FREELANCER",
  "REFUND_TO_CLIENT",
  "PARTIAL_SPLIT",
]);
export type DisputeResolutionOutcome = z.infer<typeof DisputeResolutionOutcome>;

function hasValidSplitInput(data: {
  outcome: DisputeResolutionOutcome;
  freelancerShareMinor?: number;
  freelancerSharePct?: number;
}): { ok: boolean; message: string } {
  const hasMinor = data.freelancerShareMinor !== undefined;
  const hasPct = data.freelancerSharePct !== undefined;
  if (data.outcome === "PARTIAL_SPLIT") {
    if (hasMinor && hasPct) {
      return {
        ok: false,
        message: "Provide either freelancerSharePct or freelancerShareMinor, not both.",
      };
    }
    if (!hasMinor && !hasPct) {
      return {
        ok: false,
        message:
          "Either freelancerSharePct or freelancerShareMinor is required when outcome is PARTIAL_SPLIT.",
      };
    }
    return { ok: true, message: "" };
  }
  if (hasMinor || hasPct) {
    return {
      ok: false,
      message: "Split share fields are only allowed when outcome is PARTIAL_SPLIT.",
    };
  }
  return { ok: true, message: "" };
}

export const MediatorResolutionInput = z
  .object({
    outcome: DisputeResolutionOutcome,
    recommendation: z.string().min(10).max(2000),
    // Required and only meaningful when outcome === "PARTIAL_SPLIT". Exactly
    // one of freelancerShareMinor or freelancerSharePct may be provided.
    freelancerShareMinor: z.number().int().nonnegative().optional(),
    freelancerSharePct: z.number().int().min(0).max(100).optional(),
  })
  .superRefine((data, ctx) => {
    const check = hasValidSplitInput(data);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.message });
    }
  });
export type MediatorResolutionInput = z.infer<typeof MediatorResolutionInput>;

export const SplitPreviewInput = z
  .object({
    outcome: DisputeResolutionOutcome.default("PARTIAL_SPLIT"),
    freelancerShareMinor: z.number().int().nonnegative().optional(),
    freelancerSharePct: z.number().int().min(0).max(100).optional(),
  })
  .superRefine((data, ctx) => {
    const check = hasValidSplitInput(data);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.message });
    }
  });
export type SplitPreviewInput = z.infer<typeof SplitPreviewInput>;

/**
 * F-05 ΓÇö applying an external arbitration award.
 *
 * Previously this shape was redefined inline in dispute.routes.ts WITHOUT the
 * PARTIAL_SPLIT refine that MediatorResolutionInput has. Two routes with the same
 * contract disagreed, and the award route accepted `outcome: "PARTIAL_SPLIT"`
 * with no `freelancerShareMinor`. The service then computed
 * `clientShare = amountMinor - undefined` => NaN, so neither `NaN > 0` branch
 * fired: the escrow was marked PARTIAL_REFUND and NOBODY was paid. One
 * definition, exported from here, so the two routes cannot drift again.
 */
export const ArbitrationAwardInput = z
  .object({
    awardReferenceNumber: z.string().min(3).max(200),
    outcome: DisputeResolutionOutcome,
    recommendation: z.string().min(10).max(2000),
    freelancerShareMinor: z.number().int().nonnegative().optional(),
    freelancerSharePct: z.number().int().min(0).max(100).optional(),
  })
  .superRefine((data, ctx) => {
    const check = hasValidSplitInput(data);
    if (!check.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.message });
    }
  });
export type ArbitrationAwardInput = z.infer<typeof ArbitrationAwardInput>;

// ---------- Portfolio ----------
//
// F-17: both schemas are `.strict()`. The routes used to pass the raw request
// body straight into Prisma, which meant a caller could set `userId` (reassign
// their own item to another account), `id`, `createdAt` or `updatedAt`. Unknown
// keys are now rejected outright rather than silently stripped, so a client
// sending a stale field gets told instead of getting a surprise.
//
// Lengths mirror the Prisma column widths (portfolio.prisma:815-818) so a value
// that would be truncated by Postgres is rejected at the edge instead.

const PortfolioUrl = z.string().url().max(500);

/** Fields a client may set when creating a portfolio item. */
export const CreatePortfolioItemInput = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    thumbnailUrl: PortfolioUrl.optional(),
    projectUrl: PortfolioUrl.optional(),
    displayOrder: z.number().int().optional(),
  })
  .strict();
export type CreatePortfolioItemInput = z.infer<typeof CreatePortfolioItemInput>;

/** Fields a client may change on an existing item. All optional; unknown keys rejected. */
export const UpdatePortfolioItemInput = z
  .object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    thumbnailUrl: PortfolioUrl.optional(),
    projectUrl: PortfolioUrl.optional(),
    displayOrder: z.number().int().optional(),
  })
  .strict();
export type UpdatePortfolioItemInput = z.infer<typeof UpdatePortfolioItemInput>;

// ---------- Profile Studio ----------
//
// The profile studio stores a curated, versioned presentation document rather
// than arbitrary HTML/CSS. These schemas are the shared contract between the
// live renderer, the editor and the API; every collection is bounded so a
// malformed payload cannot exhaust the database or the public renderer.
// Media URLs must be platform-uploaded references (`/api/v1/users/studio/media/<id>`)
// or absolute http(s) URLs supplied only during a one-way migration of old
// portfolio thumbnails. Uploads are resolved and ownership-checked server-side.

export const ProfileStudioTemplate = z.enum([
  "classic",
  "showcase",
  "minimal",
  "studio",
  "professional",
]);
export const ProfileStudioAccent = z.enum([
  "green",
  "blue",
  "indigo",
  "violet",
  "rose",
  "amber",
  "teal",
  "terracotta",
  "slate",
  "mono",
]);
export const ProfileStudioCoverPreset = z.enum([
  "none",
  "aurora",
  "mesh",
  "horizon",
  "architecture",
  "solid",
  "custom",
]);
export const PROFILE_STUDIO_SECTION_IDS = [
  "about",
  "featured",
  "portfolio",
  "skills",
  "services",
  "experience",
  "education",
  "certifications",
  "languages",
  "reviews",
] as const;
export const ProfileStudioSectionId = z.enum(PROFILE_STUDIO_SECTION_IDS);
export const ProfileStudioContentSection = z.enum([
  "about",
  "services",
  "experience",
  "education",
  "certifications",
  "languages",
]);

export const StudioMediaSchema = z
  .object({
    id: z.string().min(1).max(120),
    url: z.string().min(1).max(500),
    alt: z.string().max(300).default(""),
  })
  .strict();
export type StudioMediaInput = z.infer<typeof StudioMediaSchema>;

export const StudioProjectSchema = z
  .object({
    id: z.string().min(1).max(120),
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(300),
    description: z.string().max(4000).default(""),
    category: z.string().max(80).default(""),
    role: z.string().max(100).default(""),
    tools: z.string().max(300).default(""),
    challenge: z.string().max(1500).default(""),
    solution: z.string().max(1500).default(""),
    outcome: z.string().max(1500).default(""),
    featured: z.boolean().default(false),
    cover: StudioMediaSchema.optional(),
    gallery: z.array(StudioMediaSchema).max(10).default([]),
  })
  .strict();
export type StudioProjectInput = z.infer<typeof StudioProjectSchema>;

const StudioContentSchema = z
  .object({
    about: z.string().max(3000).default(""),
    services: z.string().max(2000).default(""),
    experience: z.string().max(2000).default(""),
    education: z.string().max(2000).default(""),
    certifications: z.string().max(2000).default(""),
    languages: z.string().max(2000).default(""),
  })
  .strict();

const StudioSectionsSchema = z
  .array(
    z.object({
      id: ProfileStudioSectionId,
      visible: z.boolean(),
    }),
  )
  .max(10)
  .superRefine((sections, ctx) => {
    const ids = sections.map((s) => s.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each profile section may appear only once.",
      });
    }
    const reviews = sections.find((s) => s.id === "reviews");
    if (reviews && !reviews.visible) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Client reviews stay visible and cannot be hidden.",
        path: ["sections"],
      });
    }
  });

export const ProfileStudioDraftSchema = z
  .object({
    version: z.literal(1),
    template: ProfileStudioTemplate,
    accent: ProfileStudioAccent,
    density: z.enum(["compact", "balanced", "spacious"]),
    typography: z.enum(["modern", "editorial", "technical"]),
    avatarShape: z.enum(["circle", "rounded"]),
    mediaShape: z.enum(["sharp", "soft", "rounded"]),
    portfolioLayout: z.enum(["grid", "list", "featured"]),
    headline: z.string().max(120).default(""),
    cover: z
      .object({
        preset: ProfileStudioCoverPreset,
        height: z.enum(["small", "medium", "large"]),
        position: z.number().int().min(0).max(100),
        media: StudioMediaSchema.optional(),
      })
      .strict()
      .superRefine((cover, ctx) => {
        if (cover.preset === "custom" && !cover.media) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "A custom cover needs an uploaded image.",
            path: ["media"],
          });
        }
      }),
    content: StudioContentSchema,
    sections: StudioSectionsSchema,
    projects: z.array(StudioProjectSchema).max(20),
  })
  .strict()
  .superRefine((draft, ctx) => {
    if (draft.projects.filter((p) => p.featured).length > 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Maximum of three featured projects.",
        path: ["projects"],
      });
    }
    const ids = new Set(draft.sections.map((s) => s.id));
    for (const required of PROFILE_STUDIO_SECTION_IDS) {
      if (!ids.has(required)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Section "${required}" is required.`,
          path: ["sections"],
        });
      }
    }
  });
export type ProfileStudioDraftInput = z.infer<typeof ProfileStudioDraftSchema>;

export const ProfileStudioSaveInput = z
  .object({
    draft: ProfileStudioDraftSchema,
  })
  .strict();
export type ProfileStudioSaveInput = z.infer<typeof ProfileStudioSaveInput>;

export const ProfileStudioPublishInput = z
  .object({
    revision: z.number().int().positive(),
    note: z.string().max(200).optional(),
  })
  .strict();
export type ProfileStudioPublishInput = z.infer<typeof ProfileStudioPublishInput>;

// ---------- Gigs (Fiverr-style service packages) ----------
// See docs/GIG_MODEL_PLAN.md. Amounts are integer minor units (ETB cents).

export const GigPackageTier = z.enum(["BASIC", "STANDARD", "PREMIUM"]);
export type GigPackageTier = z.infer<typeof GigPackageTier>;

export const GigStatus = z.enum(["DRAFT", "ACTIVE", "PAUSED", "REJECTED", "ARCHIVED"]);
export type GigStatus = z.infer<typeof GigStatus>;

const GigFaqItem = z.object({ question: z.string().min(1), answer: z.string().min(1) });
const GigRequirement = z.object({
  label: z.string().min(1),
  type: z.enum(["text", "textarea", "choice"]).default("text"),
  required: z.boolean().default(true),
  options: z.array(z.string()).optional(),
});

export const GigPackageInput = z.object({
  tier: GigPackageTier,
  title: z.string().min(2).max(120),
  description: z.string().min(5).max(2000),
  deliveryDays: z.number().int().min(1).max(365),
  revisionsIncluded: z.number().int().min(0).max(20).default(1),
  priceMinor: z.number().int().positive(),
  addOns: z.array(z.object({ label: z.string().min(1), priceMinor: z.number().int().nonnegative() })).optional(),
});
export type GigPackageInput = z.infer<typeof GigPackageInput>;

export const CreateGigInput = z.object({
  title: z.string().min(5).max(120),
  category: LaunchCategory,
  description: z.string().min(20).max(5000),
  tags: z.array(z.string().min(1).max(50)).max(20),
  requirements: z.array(GigRequirement).max(20),
  faqJson: z.array(GigFaqItem).max(30).optional(),
  thumbnailUrl: z.string().url().max(500).optional(),
  mediaUrls: z.array(z.string().url()).max(20).optional(),
  autoAcceptOrders: z.boolean().default(true),
  maxRevisions: z.number().int().min(0).max(20).default(2),
  packages: z.array(GigPackageInput).min(1).max(3),
});
export type CreateGigInput = z.infer<typeof CreateGigInput>;

export const UpdateGigInput = CreateGigInput.partial().omit({ packages: true });
export type UpdateGigInput = z.infer<typeof UpdateGigInput>;

/**
 * Public gig discovery query.
 *
 * Deliberately has no `status` field. This schema parses an unauthenticated
 * request, so accepting GigStatus here let any caller list DRAFT / REJECTED /
 * ARCHIVED listings ΓÇö including freelancerId, title and price ΓÇö by passing
 * `?status=DRAFT`. Public discovery has exactly one legal answer, ACTIVE,
 * which searchGigs() now hard-codes rather than reading from the query.
 * Staff needing other statuses should use an admin-scoped endpoint.
 */
export const GigSearchQuery = z.object({
  category: LaunchCategory.optional(),
  q: z.string().max(120).optional(),
  minPriceMinor: z.coerce.number().int().nonnegative().optional(),
  maxPriceMinor: z.coerce.number().int().nonnegative().optional(),
  page: z.coerce.number().positive().default(1),
  pageSize: z.coerce.number().positive().max(50).default(20),
});
export type GigSearchQuery = z.infer<typeof GigSearchQuery>;

export const CreateGigOrderInput = z.object({
  packageId: z.string().cuid(),
  requirementsAnswer: z.record(z.string(), z.any()).optional(),
});
export type CreateGigOrderInput = z.infer<typeof CreateGigOrderInput>;

// Mirrors the Prisma `GigOrderStatus` enum, so a list filter can never name a
// state the table does not have.
export const GigOrderStatus = z.enum([
  "PENDING_PAYMENT",
  "ESCROW_HELD",
  "WORK_IN_PROGRESS",
  "SUBMITTED_FOR_REVIEW",
  "DISPUTED",
  "COMPLETED",
  "CANCELLED",
]);
export type GigOrderStatus = z.infer<typeof GigOrderStatus>;

export const GigOrderListQuery = z.object({
  status: GigOrderStatus.optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
});
export type GigOrderListQuery = z.infer<typeof GigOrderListQuery>;

export const SubmitGigDeliveryInput = z.object({
  deliverableUrl: z.string().max(2000).optional(),
});
export type SubmitGigDeliveryInput = z.infer<typeof SubmitGigDeliveryInput>;

export const RequestGigRevisionInput = z.object({
  note: z.string().min(5).max(2000),
});
export type RequestGigRevisionInput = z.infer<typeof RequestGigRevisionInput>;

export const CreateGigReviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  categoryRatings: z.object({
    communication: z.number().int().min(1).max(5),
    quality: z.number().int().min(1).max(5),
    deadline: z.number().int().min(1).max(5),
    valueForMoney: z.number().int().min(1).max(5),
  }),
  comment: z.string().max(2000).optional(),
});
export type CreateGigReviewInput = z.infer<typeof CreateGigReviewInput>;
