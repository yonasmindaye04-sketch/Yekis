import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { env } from "../src/config/env.js";
import * as objectStore from "../src/lib/objectStore.js";
import { buildApp } from "../src/app.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import { submitKycDocument } from "../src/modules/kyc/kyc.service.js";

const app: Express = buildApp();
const STAMP = Date.now();
const originalNodeEnv = env.NODE_ENV;
const cleanupUserIds: string[] = [];

afterEach(() => {
  (env as Record<string, unknown>).NODE_ENV = originalNodeEnv;
  vi.restoreAllMocks();
});

afterAll(async () => {
  if (cleanupUserIds.length > 0) {
    await prisma.kycReviewEvent.deleteMany({
      where: { kycRecord: { userId: { in: cleanupUserIds } } },
    });
    await prisma.kycDocument.deleteMany({
      where: { kycRecord: { userId: { in: cleanupUserIds } } },
    });
    await prisma.notification.deleteMany({
      where: { userId: { in: cleanupUserIds } },
    });
    await prisma.auditLog.deleteMany({
      where: { userId: { in: cleanupUserIds } },
    });
    await prisma.kycRecord.deleteMany({
      where: { userId: { in: cleanupUserIds } },
    });
    await prisma.wallet.deleteMany({
      where: { userId: { in: cleanupUserIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: cleanupUserIds } },
    });
  }
});

describe("KYC review queue integrity & manual submission routing", () => {
  it("excludes unsubmitted PENDING/guest/empty shell rows and refuses 409 review on unsubmitted accounts", async () => {
    const [unsubmitted, guest, emptyRejected, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `kyc-unsub-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}1`,
          passwordHash: "hash",
          role: "FREELANCER",
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `guest+${STAMP}@guest.invalid`,
          phone: `+25194${String(STAMP).slice(-7)}2`,
          passwordHash: "hash",
          role: "CLIENT",
          isGuestContact: true,
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "REJECTED" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `kyc-empty-rej-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}3`,
          passwordHash: "hash",
          role: "CLIENT",
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "REJECTED" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `kyc-admin-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}4`,
          passwordHash: "hash",
          role: "CLIENT",
          staffRole: "COMPLIANCE_ADMIN",
          wallet: { create: { balanceMinor: 0 } },
        },
      }),
    ]);

    cleanupUserIds.push(unsubmitted.id, guest.id, emptyRejected.id, admin.id);
    const adminTokens = await createAuthTokens(admin, ["pwd"]);

    // None of the unsubmitted shells appear in All submitted, UNDER_REVIEW, or PENDING filters.
    for (const statusFilter of ["", "UNDER_REVIEW", "PENDING", "REJECTED"]) {
      const url = statusFilter
        ? `/api/v1/kyc/review-queue?pageSize=100&status=${statusFilter}`
        : `/api/v1/kyc/review-queue?pageSize=100`;
      const qRes = await request(app)
        .get(url)
        .set("Authorization", `Bearer ${adminTokens.accessToken}`);
      expect(qRes.status).toBe(200);
      const ids = (qRes.body.items as Array<{ userId: string }>).map(
        (item) => item.userId,
      );
      expect(ids).not.toContain(unsubmitted.id);
      expect(ids).not.toContain(guest.id);
      expect(ids).not.toContain(emptyRejected.id);
    }

    // Reviewing an unsubmitted PENDING account must fail closed (409 KYC_NOT_SUBMITTED).
    const approveUnsub = await request(app)
      .post(`/api/v1/kyc/${unsubmitted.id}/review`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({ decision: "VERIFIED" });
    expect(approveUnsub.status).toBe(409);
    expect(approveUnsub.body.error).toBe("KYC_NOT_SUBMITTED");

    const rejectUnsub = await request(app)
      .post(`/api/v1/kyc/${unsubmitted.id}/review`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({ decision: "REJECTED", rejectionReason: "Unsubmitted shell" });
    expect(rejectUnsub.status).toBe(409);
    expect(rejectUnsub.body.error).toBe("KYC_NOT_SUBMITTED");

    const stillPending = await prisma.kycRecord.findUniqueOrThrow({
      where: { userId: unsubmitted.id },
    });
    expect(stillPending.status).toBe("PENDING");
  });

  it("routes manual document submissions in staging to UNDER_REVIEW, surfaces them in the admin queue, and transitions stuck PENDING records", async () => {
    const [applicant, stuckPending, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `kyc-submitter-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}5`,
          passwordHash: "hash",
          role: "FREELANCER",
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `kyc-stuck-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}6`,
          passwordHash: "hash",
          role: "FREELANCER",
          wallet: { create: { balanceMinor: 0 } },
          kyc: {
            create: {
              tier: "TIER_1",
              status: "PENDING",
              faydaVerificationAttempted: true,
            },
          },
        },
      }),
      prisma.user.create({
        data: {
          email: `kyc-admin2-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}7`,
          passwordHash: "hash",
          role: "CLIENT",
          staffRole: "COMPLIANCE_ADMIN",
          wallet: { create: { balanceMinor: 0 } },
        },
      }),
    ]);

    cleanupUserIds.push(applicant.id, stuckPending.id, admin.id);

    vi.spyOn(objectStore, "uploadKycDocument").mockResolvedValue(
      `kyc-documents/${applicant.id}/NATIONAL_ID/mock-key.png`,
    );

    // Simulate the deployed staging host (`NODE_ENV=staging`): manual submission
    // must NOT auto-verify; it must land in UNDER_REVIEW with documents attached.
    (env as Record<string, unknown>).NODE_ENV = "staging";

    const applicantTokens = await createAuthTokens(applicant, ["pwd"]);
    const adminTokens = await createAuthTokens(admin, ["pwd"]);

    const uploadRes = await request(app)
      .post("/api/v1/kyc/documents")
      .set("Authorization", `Bearer ${applicantTokens.accessToken}`)
      .field("documentType", "NATIONAL_ID")
      .field("fullName", "Eyuel Wondimu")
      .field("dateOfBirth", "1996-05-12")
      .field("documentNumber", `FIN-${STAMP}`)
      .attach("file", Buffer.from("fake-id-image"), {
        filename: "fayda-id.png",
        contentType: "image/png",
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body).toEqual({ tier: "TIER_1", status: "UNDER_REVIEW" });

    // Even a previously stuck PENDING record with faydaVerificationAttempted=true moves to UNDER_REVIEW.
    const stuckUpdated = await submitKycDocument({
      userId: stuckPending.id,
      documentType: "NATIONAL_ID",
      fileBuffer: Buffer.from("fake-id-image-2"),
      contentType: "image/png",
      fullName: "Selam Tadesse",
      dateOfBirth: "1995-03-04",
      documentNumber: `FIN-STUCK-${STAMP}`,
    });
    expect(stuckUpdated.status).toBe("UNDER_REVIEW");

    // Admin queue finds both submissions in UNDER_REVIEW and supports searching by submitted name/Fayda ID.
    const queueRes = await request(app)
      .get(
        `/api/v1/kyc/review-queue?status=UNDER_REVIEW&search=${encodeURIComponent(`FIN-${STAMP}`)}`,
      )
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.items).toHaveLength(1);
    expect(queueRes.body.items[0].userId).toBe(applicant.id);
    expect(queueRes.body.items[0].fullName).toBe("Eyuel Wondimu");
    expect(queueRes.body.items[0].documents).toHaveLength(1);

    const approveRes = await request(app)
      .post(`/api/v1/kyc/${applicant.id}/review`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({ decision: "VERIFIED" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body).toEqual({ tier: "TIER_1", status: "VERIFIED" });
  });

  it("auto-creates missing KycRecord on submitKycDocument for an existing user and surfaces it in admin review queue", async () => {
    const [legacyUser, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `kyc-no-record-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}8`,
          passwordHash: "hash",
          role: "FREELANCER",
          wallet: { create: { balanceMinor: 0 } },
        },
      }),
      prisma.user.create({
        data: {
          email: `kyc-admin3-${STAMP}@test.et`,
          phone: `+25194${String(STAMP).slice(-7)}9`,
          passwordHash: "hash",
          role: "CLIENT",
          staffRole: "COMPLIANCE_ADMIN",
          wallet: { create: { balanceMinor: 0 } },
        },
      }),
    ]);

    cleanupUserIds.push(legacyUser.id, admin.id);
    vi.spyOn(objectStore, "uploadKycDocument").mockResolvedValue(
      `kyc-documents/${legacyUser.id}/NATIONAL_ID/mock-key.png`,
    );
    (env as Record<string, unknown>).NODE_ENV = "staging";

    const userTokens = await createAuthTokens(legacyUser, ["pwd"]);
    const adminTokens = await createAuthTokens(admin, ["pwd"]);

    const uploadRes = await request(app)
      .post("/api/v1/kyc/documents")
      .set("Authorization", `Bearer ${userTokens.accessToken}`)
      .field("documentType", "NATIONAL_ID")
      .field("fullName", "Dawit Bekele")
      .field("dateOfBirth", "1994-07-20")
      .field("documentNumber", `FIN-NOREQ-${STAMP}`)
      .attach("file", Buffer.from("fake-id-image"), {
        filename: "fayda-id.png",
        contentType: "image/png",
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body).toEqual({ tier: "TIER_1", status: "UNDER_REVIEW" });

    const queueRes = await request(app)
      .get(
        `/api/v1/kyc/review-queue?status=UNDER_REVIEW&search=${encodeURIComponent(`FIN-NOREQ-${STAMP}`)}`,
      )
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.items).toHaveLength(1);
    expect(queueRes.body.items[0].userId).toBe(legacyUser.id);
    expect(queueRes.body.items[0].submittedDateOfBirth).toBe("1994-07-20");

    const docId = queueRes.body.items[0].docs?.[0]?.id ?? queueRes.body.items[0].documents?.[0]?.id;
    expect(docId).toBeTruthy();

    vi.spyOn(objectStore, "getKycDocumentStream").mockResolvedValue({
      stream: Readable.from(Buffer.from("PNG_REAL_BYTES")),
      contentType: "image/png",
      contentLength: 14,
    });

    const streamRes = await request(app)
      .get(`/api/v1/kyc/documents/${docId}/url?stream=1`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["content-type"]).toContain("image/png");
    expect(Buffer.from(streamRes.body).toString("utf8")).toBe("PNG_REAL_BYTES");

    const correctedApprove = await request(app)
      .post(`/api/v1/kyc/${legacyUser.id}/review`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`)
      .send({
        decision: "VERIFIED",
        verifiedFullName: "Dawit Bekele Tadesse",
        verifiedDocumentNumber: `FIN-CARD-${STAMP}`,
      });
    expect(correctedApprove.status).toBe(200);
    expect(correctedApprove.body).toEqual({ tier: "TIER_1", status: "VERIFIED" });

    const saved = await prisma.kycRecord.findUniqueOrThrow({
      where: { userId: legacyUser.id },
    });
    expect(saved.fullName).toBe("Dawit Bekele Tadesse");
    expect(saved.documentNumber).toBe(`FIN-CARD-${STAMP}`);
  });
});
