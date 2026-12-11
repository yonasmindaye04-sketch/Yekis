// === IMPORTS ===
import { Router } from "express";
import {
  CreateJobInput,
  UpdateJobInput,
  JobSearchQuery,
  CreateProposalInput,
  ProposalDecisionInput,
} from "../../schemas";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { requireKycVerified } from "../../middleware/hardBlock.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { uploadProposalAttachment } from "../../lib/objectStore.js";
import multer from "multer";
import {
  createJob,
  updateJob,
  searchJobs,
  getFreelancerFeed,
  getJobById,
  cancelJob,
  ForbiddenRoleError,
  JobNotFoundError,
  InvalidJobStateError,
  JobValidationError,
} from "./jobs.service.js";
import {
  submitProposal,
  listProposalsForJob,
  listMyProposals,
  getProposalAttachment,
  decideProposal,
  withdrawProposal,
  ProposalNotFoundError,
  DuplicateProposalError,
  SelfBidError,
  InvalidProposalAttachmentError,
  ProposalAttachmentNotFoundError,
} from "./proposals.service.js";
import {
  allowedAttachmentContentType,
  sanitiseAttachmentFileName,
} from "../../lib/attachmentFileNames.js";
import { ensureContractsForAcceptedProposals } from "../contracts/contracts.service.js";

export const jobsRouter = Router();

// Small local helper â€” every route below needs the caller's role, and the
// JWT payload only carries role at issuance time, which can go stale if a
// user's role changes mid-session. Re-reading it per request keeps
// authorization decisions correct at the cost of one extra query.

// === MAIN FUNCTIONS ===
async function currentUserRole(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { role: true },
  });
  return user.role;
}

function handleKnownErrors(
  err: unknown,
  res: import("express").Response,
): boolean {
  if (err instanceof ForbiddenRoleError || err instanceof SelfBidError) {
    res.status(403).json({ error: "FORBIDDEN", message: err.message });
    return true;
  }
  if (err instanceof JobNotFoundError || err instanceof ProposalNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND" });
    return true;
  }
  if (
    err instanceof InvalidJobStateError ||
    err instanceof DuplicateProposalError
  ) {
    res.status(409).json({ error: "CONFLICT", message: err.message });
    return true;
  }
  if (err instanceof JobValidationError) {
    res.status(400).json({ error: "VALIDATION_ERROR", message: err.message });
    return true;
  }
  if (err instanceof InvalidProposalAttachmentError) {
    res.status(400).json({ error: "VALIDATION_ERROR", message: err.message });
    return true;
  }
  if (err instanceof ProposalAttachmentNotFoundError) {
    res.status(404).json({ error: "NOT_FOUND", message: err.message });
    return true;
  }
  return false;
}

// ---------- Jobs ----------

jobsRouter.post(
  "/",
  requireAuth,
  requireKycVerified("TIER_1"),
  async (req: AuthedRequest, res) => {
    const parsed = CreateJobInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const role = await currentUserRole(req.user!.id);
      const job = await createJob({
        clientId: req.user!.id,
        clientRole: role,
        input: parsed.data,
      });
      return res.status(201).json(job);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Job creation failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.get("/", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = JobSearchQuery.safeParse(req.query);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

  const result = await searchJobs(parsed.data);
  return res.json(result);
});

jobsRouter.get("/mine", requireAuth, async (req: AuthedRequest, res) => {
  const jobs = await prisma.job.findMany({
    where: { clientId: req.user!.id },
    include: {
      _count: { select: { proposals: true } },
      contract: { select: { id: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return res.json(jobs);
});

jobsRouter.get("/feed", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = JobSearchQuery.pick({ page: true, pageSize: true }).safeParse(req.query);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

  const result = await getFreelancerFeed({
    userId: req.user!.id,
    page: parsed.data.page,
    pageSize: parsed.data.pageSize,
  });
  return res.json(result);
});

jobsRouter.get("/:jobId", requireAuth, async (req, res) => {
  try {
    const job = await getJobById(req.params.jobId as string);
    return res.json(job);
  } catch (err) {
    if (handleKnownErrors(err, res)) return;
    throw err;
  }
});

jobsRouter.post(
  "/:jobId/cancel",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const job = await cancelJob({
        jobId: req.params.jobId as string,
        requestingUserId: req.user!.id,
      });
      return res.json(job);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Job cancellation failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.patch(
  "/:jobId",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = UpdateJobInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const job = await updateJob({
        jobId: req.params.jobId as string,
        requestingUserId: req.user!.id,
        input: parsed.data,
      });
      return res.json(job);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Job update failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// ---------- Proposals ----------

jobsRouter.get(
  "/proposals/mine",
  requireAuth,
  async (req: AuthedRequest, res) => {
    // The listing carries job.contract.id, which is what turns an accepted
    // proposal into the "sign the Service Agreement" next step. Make sure an
    // acceptance that lost its contract to a failed PDF upload gets one before
    // the page is rendered (see ensureContractsForAcceptedProposals).
    await ensureContractsForAcceptedProposals({ userId: req.user!.id }).catch(
      (err) => {
        logger.error(
          { err },
          "Could not reconcile accepted proposals with contracts",
        );
      },
    );
    return res.json(await listMyProposals(req.user!.id));
  },
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB limit
});

jobsRouter.post(
  "/:jobId/proposals/upload",
  requireAuth,
  requireKycVerified("TIER_1"),
  upload.single("file"),
  async (req: AuthedRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "Missing file" });
      }

      const jobId = req.params.jobId as string;
      const job = await prisma.job.findUnique({
        where: { id: jobId },
        select: { id: true, status: true, clientId: true },
      });
      if (!job || job.status !== "OPEN") {
        return res.status(404).json({ error: "JOB_NOT_FOUND" });
      }

      // The upload endpoint used to accept a file from any authenticated
      // account — a client, a guest, a member who could never submit a
      // proposal — and write it into the proposal prefix. That is storage
      // abuse and lets an unverified account park bytes on the platform.
      // Only a freelancer who could actually bid is allowed, and the job's
      // own client cannot bid on it.
      const role = await currentUserRole(req.user!.id);
      if (role !== "FREELANCER" && role !== "BOTH") {
        return res
          .status(403)
          .json({ error: "FORBIDDEN", message: "Only freelancer accounts can attach proposal files." });
      }
      if (job.clientId === req.user!.id) {
        return res
          .status(403)
          .json({ error: "FORBIDDEN", message: "You cannot bid on your own job posting." });
      }

      // Only the file types the proposal form offers are accepted, and the
      // stored content type is derived from the name rather than trusted
      // from the request — an executable or an HTML file must never end up
      // in the bucket and be served back as itself.
      const fileName = sanitiseAttachmentFileName(req.file.originalname);
      const allowed = allowedAttachmentContentType(fileName);
      if (!allowed) {
        return res.status(400).json({
          error: "VALIDATION_ERROR",
          message:
            "Attach a PDF, Word document or image (PDF, DOC, DOCX, JPG, PNG, WEBP).",
        });
      }

      const path = await uploadProposalAttachment({
        jobId,
        userId: req.user!.id,
        fileName,
        fileBuffer: req.file.buffer,
        contentType: allowed.contentType,
      });

      return res.json({
        path,
        fileName,
        contentType: allowed.contentType,
        sizeBytes: req.file.size,
      });
    } catch (err) {
      logger.error({ err }, "Failed to upload proposal attachment");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

// Opens one attachment of a proposal. The bucket is private, so the file is
// streamed through the API once the service has confirmed that the caller
// is one of the two parties (the freelancer who sent it, or the client who
// posted the job).
jobsRouter.get(
  "/proposals/:proposalId/attachments/:attachmentIndex",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const index = Number(req.params.attachmentIndex);
    if (!Number.isInteger(index) || index < 0) {
      return res.status(400).json({ error: "VALIDATION_ERROR" });
    }
    try {
      const file = await getProposalAttachment({
        proposalId: req.params.proposalId as string,
        index,
        requestingUserId: req.user!.id,
      });
      res.setHeader("Content-Type", file.contentType);
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${file.fileName.replace(/"/g, "")}"`,
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      if (typeof file.contentLength === "number") {
        res.setHeader("Content-Length", String(file.contentLength));
      }
      file.stream.on("error", (streamErr) => {
        logger.error({ err: streamErr }, "Proposal attachment stream failed");
        if (!res.headersSent) {
          res.status(502).json({ error: "ATTACHMENT_STREAM_FAILED" });
        } else {
          res.destroy();
        }
      });
      file.stream.pipe(res);
      return;
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Proposal attachment read failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.post(
  "/:jobId/proposals",
  requireAuth,
  requireKycVerified("TIER_1"),
  async (req: AuthedRequest, res) => {
    const parsed = CreateProposalInput.safeParse({
      ...req.body,
      jobId: req.params.jobId,
    });
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const role = await currentUserRole(req.user!.id);
      const proposal = await submitProposal({
        freelancerId: req.user!.id,
        freelancerRole: role,
        input: parsed.data,
      });
      return res.status(201).json(proposal);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Proposal submission failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.get(
  "/:jobId/proposals",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const proposals = await listProposalsForJob({
        jobId: req.params.jobId as string,
        requestingUserId: req.user!.id,
      });
      return res.json(proposals);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Failed to list proposals");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.post(
  "/proposals/:proposalId/decision",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = ProposalDecisionInput.safeParse(req.body);
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: "VALIDATION_ERROR", details: parsed.error.flatten() });

    try {
      const result = await decideProposal({
        proposalId: req.params.proposalId as string,
        requestingUserId: req.user!.id,
        decision: parsed.data.decision,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Proposal decision failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

jobsRouter.post(
  "/proposals/:proposalId/withdraw",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const result = await withdrawProposal({
        proposalId: req.params.proposalId as string,
        requestingUserId: req.user!.id,
      });
      return res.json(result);
    } catch (err) {
      if (handleKnownErrors(err, res)) return;
      logger.error({ err }, "Proposal withdrawal failed");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);
