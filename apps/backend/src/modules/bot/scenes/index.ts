// Scene registration barrel file
import { Bot } from "grammy";
import {
  conversations,
  createConversation,
  Conversation,
  ConversationFlavor,
} from "@grammyjs/conversations";
import { BotContext } from "../types.js";
import {
  startScene,
  advanceScene,
  clearScene,
} from "../middleware/sceneTimeout.middleware.js";
import { env } from "../../../config/env.js";
import { prisma } from "../../../lib/prisma.js";
import { recordAuditEvent } from "../../../lib/audit.js";
import { logger } from "../../../lib/logger.js";
import { objectStoreClient } from "../../../lib/objectStore.js";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import type { Api } from "grammy";
import { DisputeCategory } from "@prisma/client";
import { submitProposal, DuplicateProposalError, SelfBidError } from "../../jobs/proposals.service.js";
import { ForbiddenRoleError, InvalidJobStateError } from "../../jobs/jobs.service.js";
import { raiseDispute, InvalidEscrowStateForDisputeError } from "../../disputes/dispute.service.js";
import { submitTopUp, TopUpDuplicateReferenceError } from "../../topups/topup.service.js";
import {
  withdrawFromWallet,
  ActiveContractWithdrawalBlockedError,
  InsufficientBalanceError,
  WithdrawalComplianceHoldError,
} from "../../escrow/escrow.service.js";
import {
  requestWithdrawalOtp,
  WithdrawalOtpInvalidError,
  WithdrawalOtpRequiredError,
  WithdrawalPhoneMissingError,
} from "../../escrow/withdrawalOtp.service.js";
import { WithdrawalHeldForReviewError } from "../../tms/tms.service.js";
import { PhoneCodeRateLimitedError } from "../../auth/phone-verification.service.js";

type TelegramClient = Api;

/**
 * The Bot API refuses to serve files above 20 MB, so a bigger photo can never
 * be fetched no matter how long we wait. Fail with a reason instead.
 */
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

type MyConversation = Conversation<BotContext, BotContext>;
type MyContext = BotContext;

export function registerScenes(bot: Bot<BotContext>) {
  bot.use(createConversation(kycUploadScene, "kyc_upload"));
  bot.use(createConversation(proposeScene, "propose"));
  bot.use(createConversation(withdrawScene, "withdraw"));
  bot.use(createConversation(topupScene, "topup"));
  bot.use(createConversation(disputeRaiseScene, "dispute_raise"));
  bot.use(createConversation(staffKycReviewScene, "staff_kyc_review"));
  bot.use(createConversation(staffTopupReviewScene, "staff_topup_review"));
  bot.use(createConversation(staffMediationScene, "staff_mediation"));
}

function getLargestPhoto(
  photos: readonly { file_id: string }[] | undefined,
): string | undefined {
  if (!photos || photos.length === 0) return undefined;
  return photos[photos.length - 1]!.file_id;
}

export async function kycUploadScene(conversation: MyConversation, ctx: MyContext) {
  const docType = ctx.session.sceneData?.docType;

  if (!docType) {
    await ctx.reply(ctx.t("kyc_invalid_doc_type"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(ctx.t(`kyc_upload_${docType}`));
  const msg = await conversation.waitFor("message:photo");

  const fileId = getLargestPhoto(msg.message.photo);
  if (!fileId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  const mimeType = "image/jpeg";

  if (!ctx.session.userId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  const kycRecord = await prisma.kycRecord.findUnique({
    where: { userId: ctx.session.userId },
  });

  if (!kycRecord) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  let storagePath: string;
  try {
    const buffer = await fetchTelegramPhoto(ctx.api, fileId);
    // Same key layout as the web upload (kyc-documents/<userId>/<type>/…), so
    // a reviewer's signed URL works for both.
    storagePath = await putObject(
      `kyc-documents/${ctx.session.userId}/${docType.toLowerCase()}/${randomUUID()}`,
      buffer,
      mimeType,
    );
  } catch (error) {
    logger.error({ error, docType }, "Telegram KYC photo upload failed");
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  await prisma.kycDocument.create({
    data: {
      kycRecordId: kycRecord.id,
      documentType: docType.toUpperCase() as any,
      storagePath,
    },
  });

  await prisma.kycRecord.update({
    where: { userId: ctx.session.userId },
    data: { status: "UNDER_REVIEW" },
  });

  await recordAuditEvent({
    userId: ctx.session.userId,
    eventType: "KYC_DOCUMENT_UPLOADED",
    entityType: "KycDocument",
    entityId: "",
    metadata: { documentType: docType, source: "telegram" },
  });

  await ctx.reply(ctx.t("kyc_submitted"));
  clearScene(ctx);
}

export async function proposeScene(conversation: MyConversation, ctx: MyContext) {
  const jobId = ctx.session.sceneData?.jobId;

  if (!jobId) {
    await ctx.reply(ctx.t("propose_no_job"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(ctx.t("propose_cover_letter_prompt"));
  const coverLetterMsg = await conversation.waitFor("message:text");
  const coverLetter = coverLetterMsg.message.text;

  // Matches CreateProposalInput: min 20, max 3000. The scene used to cap at
  // 2000 and accept any short string, so a one-word cover letter passed three
  // screens and then failed schema validation instead of being caught here.
  if (coverLetter.length < 20) {
    await ctx.reply(ctx.t("propose_cover_letter_too_short"));
    clearScene(ctx);
    return;
  }

  if (coverLetter.length > 3000) {
    await ctx.reply(ctx.t("propose_cover_letter_too_long"));
    clearScene(ctx);
    return;
  }

  advanceScene(ctx, { coverLetter });

  await ctx.reply(ctx.t("propose_amount_prompt"));
  const amountMsg = await conversation.waitFor("message:text");
  const amount = parseFloat(amountMsg.message.text);

  if (isNaN(amount) || amount < 100 || amount > 10_000_000) {
    await ctx.reply(ctx.t("propose_invalid_amount"));
    clearScene(ctx);
    return;
  }

  advanceScene(ctx, { amount });

  await ctx.reply(ctx.t("propose_days_prompt"));
  const daysMsg = await conversation.waitFor("message:text");
  const estimatedDays = parseInt(daysMsg.message.text, 10);

  if (isNaN(estimatedDays) || estimatedDays < 1 || estimatedDays > 365) {
    await ctx.reply(ctx.t("propose_invalid_days"));
    clearScene(ctx);
    return;
  }

  advanceScene(ctx, { estimatedDays });

  await ctx.reply(ctx.t("propose_confirm", { amount }), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: ctx.t("confirm_yes"), callback_data: "propose:confirm:yes" },
          { text: ctx.t("confirm_no"), callback_data: "propose:confirm:no" },
        ],
      ],
    },
  });

  const confirmMsg = await conversation.waitFor("callback_query:data");
  const confirmed = confirmMsg.callbackQuery.data === "propose:confirm:yes";

  if (!confirmed) {
    await ctx.reply(ctx.t("propose_cancelled"));
    clearScene(ctx);
    return;
  }

  try {
    // This used to reply "propose_success" with a fabricated id,
    // `PROP-${Date.now()}`, and write nothing at all: no proposal row, no audit
    // event, no notification to the client. A freelancer was told their
    // proposal had been submitted and the client never saw it.
    const freelancer = await prisma.user.findUnique({
      where: { id: ctx.session.userId! },
      select: { role: true },
    });

    const proposal = await submitProposal({
      freelancerId: ctx.session.userId!,
      freelancerRole: freelancer?.role ?? "CLIENT",
      input: {
        jobId,
        coverLetter,
        quotedAmount: {
          amountMinor: Math.round(amount * 100),
          currency: "ETB",
        },
        estimatedDays,
        // The chat scene asks for a total and a day count, not a milestone
        // split, so the job is quoted as a single milestone due at the end of
        // the quoted window. The web flow lets a freelancer add several.
        milestoneBreakdown: [
          {
            title: ctx.t("propose_single_milestone_title"),
            amount: {
              amountMinor: Math.round(amount * 100),
              currency: "ETB",
            },
            dueDate: new Date(Date.now() + estimatedDays * 86_400_000)
              .toISOString()
              .slice(0, 10),
          },
        ],
      },
    });

    await ctx.reply(ctx.t("propose_success", { proposalId: proposal.id }));
    logger.info(
      { proposalId: proposal.id, jobId, freelancerId: ctx.session.userId },
      "Telegram proposal submitted",
    );
  } catch (error) {
    // Known refusals (own job, job closed, already applied) are the member's
    // problem to fix, not a bug: say which one instead of "something failed".
    if (error instanceof SelfBidError) {
      await ctx.reply(ctx.t("propose_own_job"));
    } else if (error instanceof DuplicateProposalError) {
      await ctx.reply(ctx.t("propose_duplicate"));
    } else if (error instanceof ForbiddenRoleError) {
      await ctx.reply(ctx.t("propose_not_freelancer"));
    } else if (error instanceof InvalidJobStateError) {
      await ctx.reply(ctx.t("propose_job_closed"));
    } else {
      logger.error({ error, jobId }, "Failed to submit proposal");
      await ctx.reply(ctx.t("propose_error"));
    }
  }
  clearScene(ctx);
}

export async function withdrawScene(conversation: MyConversation, ctx: MyContext) {
  // The tier check used to read `ctx.session.kycTier`, which nothing ever sets:
  // every member was asked to complete Tier 2 and no withdrawal was possible,
  // so the fake success below was unreachable. The real tier lives on the KYC
  // record, and the gate mirrors `requireKycVerified` on
  // `POST /escrow/wallet/withdraw`.
  if (!ctx.session.userId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  const kyc = await prisma.kycRecord.findUnique({
    where: { userId: ctx.session.userId },
    select: { tier: true, status: true },
  });

  // Mirrors `requireKycVerified` in middleware/hardBlock.ts: no record or a
  // record that is not VERIFIED is refused outright, and only then is the tier
  // compared. `tier` is a non-nullable KycTier, so there is no null case.
  const requiredTier = env.TIN_FEATURE_ENABLED ? "TIER_2" : "TIER_1";
  const tierOrder = { TIER_1: 1, TIER_2: 2, TIER_3: 3 } as const;

  if (!kyc || kyc.status !== "VERIFIED" || tierOrder[kyc.tier] < tierOrder[requiredTier]) {
    await ctx.reply(ctx.t("errors_tier2_required"));
    clearScene(ctx);
    return;
  }

  // ── Step-up freshness ────────────────────────────────────────────────────
  //
  // Telegram does not prove account ownership: the Bot API hands `from.id` to
  // anyone who opens the bot. `STRONG_AUTH_METHODS` in modules/auth/
  // auth-methods.ts therefore excludes Telegram, and the web's
  // `requireFreshAuth` on `POST /escrow/wallet/withdraw` demands BOTH recency
  // AND a strong factor — so that gate is unsatisfiable from a bot session.
  //
  // The two protections are therefore applied separately here. The SMS code
  // below is this path's strong factor: it lands on the number on file, and
  // `withdrawFromWallet` verifies and consumes it in the same transaction as
  // the debit. This check supplies the other half — recency — from a proof of
  // ownership we could observe (BotSession.ownerVerifiedAt). Without it a
  // payout could be approved on a session left open for days, which is exactly
  // what the web's 300-second window exists to prevent.
  //
  // This is NOT `requireFreshAuth` and must not be described as if it were:
  // it is strictly weaker, because it can only ever be as strong as the code
  // that follows it.
  const OWNER_VERIFICATION_MAX_AGE_MS = 15 * 60 * 1000;
  const ownerVerifiedAge =
    typeof ctx.session.ownerVerifiedAt === "number"
      ? Date.now() - ctx.session.ownerVerifiedAt
      : Number.POSITIVE_INFINITY;

  if (ownerVerifiedAge > OWNER_VERIFICATION_MAX_AGE_MS) {
    await ctx.reply(ctx.t("wallet_withdraw_step_up_required"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(ctx.t("wallet_withdraw_amount"));
  const amountMsg = await conversation.waitFor("message:text");
  const amount = parseFloat(amountMsg.message.text.replace(/,/g, ""));

  if (isNaN(amount) || amount < 100) {
    await ctx.reply(ctx.t("wallet_invalid_amount"));
    clearScene(ctx);
    return;
  }

  const amountMinor = Math.round(amount * 100);
  advanceScene(ctx, { amountMinor });

  await ctx.reply(ctx.t("wallet_withdraw_destination"), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Telebirr", callback_data: "withdraw:dest:TELEBIRR" },
          { text: "CBE Birr", callback_data: "withdraw:dest:CBE_BIRR" },
        ],
        [{ text: ctx.t("confirm_no"), callback_data: "withdraw:dest:cancel" }],
      ],
    },
  });

  const destMsg = await conversation.waitFor("callback_query:data");
  const chosen = destMsg.callbackQuery.data.split(":")[2] || "";

  if (chosen === "cancel") {
    await ctx.reply(ctx.t("propose_cancelled"));
    clearScene(ctx);
    return;
  }

  const provider = chosen === "CBE_BIRR" ? "CBE_BIRR" : "TELEBIRR";
  advanceScene(ctx, { provider });

  // The payout destination is the verified number on the account, and the SMS
  // code goes to that same number. Asking for the number here would let a
  // member type someone else's, which the wallet-mismatch check would then
  // flag as a compliance event — so the scene quotes the number on file and
  // only asks for the code.
  const account = await prisma.user.findUnique({
    where: { id: ctx.session.userId },
    select: { phone: true, phoneVerifiedAt: true },
  });

  if (!account?.phone || !account.phoneVerifiedAt) {
    await ctx.reply(ctx.t("wallet_withdraw_phone_required"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(
    ctx.t("wallet_withdraw_confirm", { amount: amountMinor / 100, provider }),
    {
      reply_markup: {
        inline_keyboard: [
          [
            { text: ctx.t("confirm_yes"), callback_data: "withdraw:confirm:yes" },
            { text: ctx.t("confirm_no"), callback_data: "withdraw:dest:cancel" },
          ],
        ],
      },
    },
  );

  const confirmMsg = await conversation.waitFor("callback_query:data");
  if (confirmMsg.callbackQuery.data !== "withdraw:confirm:yes") {
    await ctx.reply(ctx.t("propose_cancelled"));
    clearScene(ctx);
    return;
  }

  try {
    // Two-factor approval, the same order the SPA uses: the code is requested
    // AFTER the amount and destination are settled, so it approves this payout
    // and not a hypothetical one.
    const challenge = await requestWithdrawalOtp(ctx.session.userId);

    await ctx.reply(
      ctx.t("wallet_withdraw_otp_prompt", { phone: maskPhone(account.phone) }),
    );

    // The local development client cannot read an SMS; `devCode` is only ever
    // returned when config/env.ts says disclosure is allowed, never on a
    // reachable host.
    if (challenge.devCode) {
      await ctx.reply(ctx.t("wallet_withdraw_otp_dev", { code: challenge.devCode }));
    }

    const otpMsg = await conversation.waitFor("message:text");
    const otpCode = otpMsg.message.text.trim();

    if (!/^\d{6}$/.test(otpCode)) {
      await ctx.reply(ctx.t("wallet_withdraw_otp_invalid"));
      clearScene(ctx);
      return;
    }

    // The service re-checks the phone, the in-flight contract, the open
    // dispute, the compliance hold, the balance, the identity match and the
    // code, in that order, and does the debit, the audit row and the payout
    // record in one transaction. This scene adds no rule of its own.
    await withdrawFromWallet({
      userId: ctx.session.userId,
      amountMinor,
      provider: provider === "CBE_BIRR" ? "CBE_BIRR" : "TELEBIRR",
      payoutAccountIdentifier: account.phone,
      otpCode,
    });

    // The code was verified against the number on file, so ownership was just
    // proved for the second time on this session. Record it, so a member who
    // withdraws twice in a row does not have to re-link.
    ctx.session.ownerVerifiedAt = Date.now();

    await ctx.reply(ctx.t("wallet_withdraw_success"));
  } catch (error) {
    // Each refusal is something the member can act on, so each gets its own
    // message instead of "something went wrong".
    if (error instanceof WithdrawalOtpInvalidError) {
      await ctx.reply(ctx.t("wallet_withdraw_otp_invalid"));
    } else if (error instanceof WithdrawalOtpRequiredError) {
      await ctx.reply(ctx.t("wallet_withdraw_otp_required"));
    } else if (error instanceof WithdrawalPhoneMissingError) {
      await ctx.reply(ctx.t("wallet_withdraw_phone_required"));
    } else if (error instanceof ActiveContractWithdrawalBlockedError) {
      await ctx.reply(ctx.t("wallet_withdraw_blocked"));
    } else if (error instanceof WithdrawalComplianceHoldError) {
      await ctx.reply(ctx.t("wallet_withdraw_compliance_hold"));
    } else if (error instanceof InsufficientBalanceError) {
      await ctx.reply(ctx.t("wallet_insufficient_balance"));
    } else if (error instanceof WithdrawalHeldForReviewError) {
      await ctx.reply(ctx.t("wallet_withdraw_held"));
    } else if (error instanceof PhoneCodeRateLimitedError) {
      await ctx.reply(ctx.t("wallet_withdraw_otp_rate_limited"));
    } else {
      logger.error({ error }, "Withdrawal failed");
      await ctx.reply(ctx.t("errors_generic"));
    }
  }

  clearScene(ctx);
}

/** `+251911223344` -> `+251911•••44`: enough to recognise, not to leak. */
function maskPhone(phone: string): string {
  const digits = phone.replace(/\s+/g, "");
  if (digits.length < 8) return digits;
  return `${digits.slice(0, 6)}${"•".repeat(Math.max(0, digits.length - 8))}${digits.slice(-2)}`;
}

export async function topupScene(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session.userId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  // The instructions used to quote a hardcoded 1000 ETB, a hardcoded phone
  // number and a reference derived from the user id. The phone was never a
  // configured destination, the amount was never the member's, and the
  // reference was reused on every attempt — so the row written afterwards
  // recorded a transfer that did not exist. The amount and the bank reference
  // are the member's own facts on the web flow too, so they are asked for
  // here instead of being invented.
  await ctx.reply(ctx.t("wallet_topup_instructions_telegram"));

  await ctx.reply(ctx.t("wallet_topup_amount_prompt"));
  const amountMsg = await conversation.waitFor("message:text");
  const amountNum = Number.parseFloat(amountMsg.message.text.replace(/,/g, ""));

  if (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > 10_000_000) {
    await ctx.reply(ctx.t("wallet_topup_invalid_amount"));
    clearScene(ctx);
    return;
  }
  const amountMinor = Math.round(amountNum * 100);
  advanceScene(ctx, { amountMinor });

  await ctx.reply(ctx.t("wallet_topup_reference_prompt"));
  const refMsg = await conversation.waitFor("message:text");
  const referenceNumber = refMsg.message.text.trim();

  if (referenceNumber.length < 4 || referenceNumber.length > 100) {
    await ctx.reply(ctx.t("wallet_topup_invalid_reference"));
    clearScene(ctx);
    return;
  }
  advanceScene(ctx, { referenceNumber });

  await ctx.reply(ctx.t("wallet_topup_receipt"));
  const msg = await conversation.waitFor("message:photo");

  const fileId = getLargestPhoto(msg.message.photo);
  if (!fileId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  try {
    const fileBuffer = await fetchTelegramPhoto(ctx.api, fileId);
    const topUp = await submitTopUp({
      userId: ctx.session.userId,
      provider: "TELEBIRR",
      amountMinor,
      referenceNumber,
      fileBuffer,
      contentType: "image/jpeg",
    });
    await ctx.reply(ctx.t("wallet_topup_submitted_pending"));
    logger.info(
      { topUpId: topUp.id, userId: ctx.session.userId },
      "Telegram top-up submitted",
    );
  } catch (error) {
    if (error instanceof TopUpDuplicateReferenceError) {
      await ctx.reply(ctx.t("wallet_topup_duplicate_reference"));
    } else {
      logger.error({ error }, "Telegram top-up submission failed");
      await ctx.reply(ctx.t("errors_generic"));
    }
  }

  clearScene(ctx);
}

export async function disputeRaiseScene(conversation: MyConversation, ctx: MyContext) {
  const milestoneId = ctx.session.sceneData?.milestoneId;

  if (!milestoneId || !ctx.session.userId) {
    await ctx.reply(ctx.t("dispute_no_milestone"));
    clearScene(ctx);
    return;
  }

  // raiseDispute needs the contract as well as the milestone, and it refuses
  // unless the caller is a party. Resolve both up front so an outsider gets a
  // clear refusal instead of filling in three screens and then failing.
  const milestone = await prisma.milestone.findUnique({
    where: { id: milestoneId },
    select: {
      contractId: true,
      contract: { select: { clientId: true, freelancerId: true } },
    },
  });

  if (!milestone) {
    await ctx.reply(ctx.t("dispute_no_milestone"));
    clearScene(ctx);
    return;
  }

  const isParty =
    milestone.contract.clientId === ctx.session.userId ||
    milestone.contract.freelancerId === ctx.session.userId;

  if (!isParty) {
    await ctx.reply(ctx.t("dispute_not_a_party"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(ctx.t("dispute_raise"));

  await ctx.reply(ctx.t("dispute_select_category"), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: ctx.t("dispute_category_non_delivery"), callback_data: "dispute:cat:NON_DELIVERY" },
          { text: ctx.t("dispute_category_quality"), callback_data: "dispute:cat:QUALITY_ISSUE" },
        ],
        [
          { text: ctx.t("dispute_category_scope_creep"), callback_data: "dispute:cat:SCOPE_CREEP" },
          { text: ctx.t("dispute_category_non_payment"), callback_data: "dispute:cat:NON_PAYMENT" },
        ],
        [
          { text: ctx.t("dispute_category_late_delivery"), callback_data: "dispute:cat:LATE_DELIVERY" },
          {
            text: ctx.t("dispute_category_communication"),
            callback_data: "dispute:cat:COMMUNICATION_BREAKDOWN",
          },
        ],
      ],
    },
  });

  const catMsg = await conversation.waitFor("callback_query:data");
  const category = catMsg.callbackQuery.data.split(":")[2];
  advanceScene(ctx, { category });

  await ctx.reply(ctx.t("dispute_describe_issue"));
  const descMsg = await conversation.waitFor("message:text");
  const description = descMsg.message.text;
  advanceScene(ctx, { description });

  await ctx.reply(ctx.t("dispute_evidence_prompt"));
  const evidenceMsg = await conversation.waitFor("message:photo");

  const fileId = getLargestPhoto(evidenceMsg.message.photo);
  if (!fileId) {
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  // Read the photo before the confirmation prompt: a member who has just
  // chosen a category and written a description should not lose all of it
  // because the upload failed after they pressed "confirm".
  let evidencePhoto: Buffer;
  try {
    evidencePhoto = await fetchTelegramPhoto(ctx.api, fileId);
  } catch (error) {
    logger.error({ error, milestoneId }, "Telegram dispute evidence download failed");
    await ctx.reply(ctx.t("errors_generic"));
    clearScene(ctx);
    return;
  }

  await ctx.reply(ctx.t("dispute_confirm_submit"), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: ctx.t("confirm_yes"), callback_data: "dispute:confirm:yes" },
          { text: ctx.t("confirm_no"), callback_data: "menu:disputes" },
        ],
      ],
    },
  });

  const confirmMsg = await conversation.waitFor("callback_query:data");
  const confirmed = confirmMsg.callbackQuery.data === "dispute:confirm:yes";

  if (!confirmed) {
    await ctx.reply(ctx.t("propose_cancelled"));
    clearScene(ctx);
    return;
  }

  try {
    // This used to reply "dispute_submitted_success" and write nothing: no
    // dispute row, the milestone stayed funded, and no mediator was ever
    // alerted. raiseDispute() claims the milestone and opens the negotiation
    // window, which is the whole point of raising one.
    const dispute = await raiseDispute({
      raisedByUserId: ctx.session.userId,
      contractId: milestone.contractId,
      milestoneId,
      category: category as DisputeCategory,
      description,
    });

    // The photo is stored after the dispute exists so its key can name it,
    // which is the layout the evidence viewer resolves.
    try {
      const key = await putObject(
        `dispute-evidence/${dispute.id}/telegram-${Date.now()}.jpg`,
        evidencePhoto,
        "image/jpeg",
      );
      await prisma.disputeEvidence.create({
        data: {
          disputeId: dispute.id,
          submittedByUserId: ctx.session.userId,
          statement: ctx.t("dispute_evidence_photo_statement", { key }),
        },
      });
    } catch (error) {
      // The dispute itself is open; a missing attachment is worth a warning,
      // not a rollback that would leave the member with nothing.
      logger.error({ error, disputeId: dispute.id }, "Dispute evidence upload failed");
    }

    await ctx.reply(ctx.t("dispute_submitted_success"));
  } catch (error) {
    if (error instanceof InvalidEscrowStateForDisputeError) {
      await ctx.reply(ctx.t("dispute_invalid_state"));
    } else {
      logger.error({ error, milestoneId }, "Dispute creation failed");
      await ctx.reply(ctx.t("errors_generic"));
    }
  }
  clearScene(ctx);
}

export async function staffKycReviewScene(
  conversation: MyConversation,
  ctx: MyContext,
) {
  const kycRecordId = ctx.session.sceneData?.kycRecordId;

  if (!kycRecordId || ctx.session.role !== "STAFF") {
    await ctx.reply(ctx.t("errors_unauthorized"));
    clearScene(ctx);
    return;
  }

  const kyc = await prisma.kycRecord.findUnique({
    where: { id: kycRecordId },
    include: {
      user: {
        select: {
          id: true,
          ucid: true,
          email: true,
          phone: true,
          languagePreference: true,
          role: true,
          dateOfBirth: true,
          faydaPsut: true,
          isSuspended: true,
          staffRole: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      documents: true,
    },
  });

  if (!kyc) {
    await ctx.reply(ctx.t("staff_kyc_not_found"));
    clearScene(ctx);
    return;
  }

  const userName = kyc.user.email?.split("@")[0] || "Unknown";
  let message = ` ${userName} (${kyc.user.ucid})\n`;
  message += `Tier: ${kyc.tier}\n`;
  message += `Documents: ${kyc.documents.length}\n`;

  // C4: NO document content, storage keys or links in Telegram.
  //
  // This previously emitted `${FRONTEND_URL}/evidence/${doc.storagePath}`, which
  // was wrong three times over:
  //   1. it leaked the raw object-store key into a chat;
  //   2. `/evidence/*` is served by NOTHING — no backend route, no frontend
  //      route — so the link was dead;
  //   3. Telegram chats are not an access-control boundary: the message is
  //      forwardable and readable by anyone in the chat.
  //
  // Documents are reviewed in the staff console, behind MFA, via
  // GET /api/v1/kyc/documents/:documentId/url which mints a 5-minute presigned
  // URL on demand. The bot states only that documents exist.
  if (kyc.documents.length > 0) {
    message +=
      `\n<i>Document images are not shown here. Review them in the staff console, ` +
      `which requires MFA.</i>`;
  }

  await ctx.reply(message, {
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: ctx.t("staff_kyc_approve"),
            callback_data: `staff:kyc:approve:${kycRecordId}`,
          },
          {
            text: ctx.t("staff_kyc_reject"),
            callback_data: `staff:kyc:reject:${kycRecordId}`,
          },
        ],
        [
          {
            text: ctx.t("staff_kyc_flag"),
            callback_data: `staff:kyc:flag:${kycRecordId}`,
          },
          { text: ctx.t("back"), callback_data: "staff:kyc_queue:0" },
        ],
      ],
    },
  });

  clearScene(ctx);
}

export async function staffTopupReviewScene(
  conversation: MyConversation,
  ctx: MyContext,
) {
  const topupId = ctx.session.sceneData?.topupId;

  if (!topupId || ctx.session.role !== "STAFF") {
    await ctx.reply(ctx.t("errors_unauthorized"));
    clearScene(ctx);
    return;
  }

  const topup = await prisma.walletTopUp.findUnique({
    where: { id: topupId },
    include: {
      user: {
        select: {
          id: true,
          ucid: true,
          email: true,
          phone: true,
          languagePreference: true,
          role: true,
          dateOfBirth: true,
          faydaPsut: true,
          isSuspended: true,
          staffRole: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (!topup) {
    await ctx.reply(ctx.t("staff_topup_not_found"));
    clearScene(ctx);
    return;
  }

  const userName = topup.user.email?.split("@")[0] || "Unknown";
  const message =
    ` TopUp Review\n` +
    `User: ${userName} (${topup.user.ucid})\n` +
    `Amount: ${topup.amountMinor / 100} ETB\n` +
    `Reference: ${topup.referenceNumber}\n` +
    // C4: same rule as the KYC scene — no receipt path in Telegram. A payment
    // receipt image is evidence of a money movement and was previously exposed
    // as a raw storage key in a forwardable chat message. It is reviewed in the
    // staff console, behind MFA.
    `<i>Receipt image available in the staff console (MFA required).</i>`;

  await ctx.reply(message, {
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: ctx.t("staff_topup_approve"),
            callback_data: `staff:topup:approve:${topupId}`,
          },
          {
            text: ctx.t("staff_topup_reject"),
            callback_data: `staff:topup:reject:${topupId}`,
          },
        ],
        [
          {
            text: ctx.t("staff_topup_flag"),
            callback_data: `staff:topup:flag:${topupId}`,
          },
          { text: ctx.t("back"), callback_data: "staff:topup_queue:0" },
        ],
      ],
    },
  });

  clearScene(ctx);
}

export async function staffMediationScene(
  conversation: MyConversation,
  ctx: MyContext,
) {
  const disputeId = ctx.session.sceneData?.disputeId;

  if (!disputeId || ctx.session.role !== "STAFF") {
    await ctx.reply(ctx.t("errors_unauthorized"));
    clearScene(ctx);
    return;
  }

  const dispute = await prisma.dispute.findUnique({
    where: { id: disputeId },
    include: {
      contract: { include: { milestones: true } },
      evidence: true,
    },
  });

  if (!dispute) {
    await ctx.reply(ctx.t("staff_dispute_not_found"));
    clearScene(ctx);
    return;
  }

  let message = ` Mediation: ${disputeId}\n`;
  message += `Stage: ${dispute.stage}\n`;
  message += `Category: ${dispute.category}\n`;
  message += `Milestone: ${dispute.milestoneId}\n`;
  message += `Contract: ${dispute.contractId}\n\n`;
  message += `Evidence: ${dispute.evidence.length} items\n`;

  await ctx.reply(message, {
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: ctx.t("staff_dispute_mediate"),
            callback_data: `staff:dispute:mediate:${disputeId}`,
          },
          { text: ctx.t("back"), callback_data: "staff:dispute_queue:0" },
        ],
      ],
    },
  });

  clearScene(ctx);
}

/**
 * Downloads a Telegram photo and stores it in the object store.
 *
 * This used to `return \`kyc/${fileName}\`` — a storage key that resolved to
 * nothing. The scene then wrote a KYC document (or a dispute attachment) row
 * pointing at that key, so the review screen and the evidence viewer showed a
 * broken image and nobody could tell the upload had never happened.
 *
 * The key layout comes from the callers, which reuse the same helpers the web
 * upload path uses, so a reviewer's signed URL works identically for a
 * document that arrived over Telegram.
 */
async function fetchTelegramPhoto(
  telegram: TelegramClient,
  fileId: string,
): Promise<Buffer> {
  // getFile first: it returns the current file_path, which can change between
  // the upload and the link, so it must be read in the same breath as the link.
  const file = await telegram.getFile(fileId);
  if (!file.file_path) {
    throw new Error(`Telegram returned no file_path for ${fileId}`);
  }
  if (typeof file.file_size === "number" && file.file_size > MAX_PHOTO_BYTES) {
    throw new Error(
      `Telegram file ${fileId} is ${file.file_size} bytes, over the ${MAX_PHOTO_BYTES}-byte limit`,
    );
  }

  // grammY exposes getFile() but not a downloader, so the byte transfer is a
  // plain fetch of the authenticated file endpoint.
  const response = await fetch(
    `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`,
    { signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) {
    throw new Error(
      `Telegram file download failed: ${response.status} ${response.statusText}`,
    );
  }

  return Buffer.from(await response.arrayBuffer());
}

/** Stores an arbitrary blob under `key` and returns the key. */
async function putObject(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<string> {
  await objectStoreClient.send(
    new PutObjectCommand({
      Bucket: env.OBJECT_STORE_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
  return key;
}
