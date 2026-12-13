import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";

// The object store is stubbed: these cases are about what the ROUTE accepts
// before a byte reaches the bucket, and about what it answers when the bucket
// is unreachable. Real S3 compatibility is covered separately in
// object-store-s3rver.test.ts.
vi.mock("../src/lib/objectStore.js", () => ({
  uploadTopUpReceipt: vi.fn(async () => "test-receipts/receipt.png"),
  getSignedObjectUrl: vi.fn(async () => "https://example.invalid/receipt.png"),
}));

import { buildApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";
import * as objectStore from "../src/lib/objectStore.js";
import {
  HTML_RECEIPT,
  JPEG_RECEIPT,
  PDF_RECEIPT,
  PNG_RECEIPT,
  WEBP_RECEIPT,
} from "./helpers/receiptFiles.js";

/**
 * A wallet top-up receipt is the one file a member uploads that a staff member
 * later opens through a signed URL. Before this suite the route accepted any
 * bytes up to 8 MB and stored them with whatever content type the client
 * claimed: a `.html` or `.svg` receipt would have been served back by the
 * object-store origin with its own type. The checks below pin size, type,
 * content and storage-failure behaviour at the HTTP boundary.
 */

const app = buildApp();
const STAMP = Date.now();
let clientId = "";
let token = "";
let otherClientId = "";
let otherClientToken = "";
let complianceStaffId = "";
let complianceStaffToken = "";
let supportStaffId = "";
let supportStaffToken = "";
const topUpIds: string[] = [];

async function authFor(
  userId: string,
  role = "CLIENT",
  staffRole: string | null = null,
) {
  const { accessToken } = await createAuthTokens(
    { id: userId, role, ucid: null, sessionVersion: 0, staffRole },
    ["pwd"],
  );
  return `Bearer ${accessToken}`;
}

function submitReceipt(params: {
  body: Buffer;
  filename: string;
  contentType: string;
  reference?: string;
}) {
  return request(app)
    .post("/api/v1/wallet/topups")
    .set("Authorization", token)
    .field("amountMinor", "50000")
    .field("provider", "TELEBIRR")
    .field("referenceNumber", params.reference ?? `RCPT-${STAMP}-${Math.random()}`)
    .attach("receipt", params.body, {
      filename: params.filename,
      contentType: params.contentType,
    });
}

beforeAll(async () => {
  const client = await prisma.user.create({
    data: {
      email: `rcpt-client-${STAMP}@test.et`,
      phone: `+25194${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      kyc: { create: { tier: "TIER_2", status: "VERIFIED" } },
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  clientId = client.id;
  token = await authFor(clientId);

  const otherClient = await prisma.user.create({
    data: {
      email: `rcpt-other-${STAMP}@test.et`,
      phone: `+25195${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
    },
  });
  otherClientId = otherClient.id;
  otherClientToken = await authFor(otherClientId);

  // Two staff accounts: one holds topups.review (COMPLIANCE_OFFICER), one is
  // staff but does not (SUPPORT). The receipt route must check the permission,
  // not merely "is this someone with a staff role".
  const compliance = await prisma.user.create({
    data: {
      email: `rcpt-compliance-${STAMP}@test.et`,
      phone: `+25196${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "COMPLIANCE_OFFICER",
    },
  });
  complianceStaffId = compliance.id;
  complianceStaffToken = await authFor(
    complianceStaffId,
    "CLIENT",
    "COMPLIANCE_OFFICER",
  );

  const support = await prisma.user.create({
    data: {
      email: `rcpt-support-${STAMP}@test.et`,
      phone: `+25197${String(70000000 + (STAMP % 900000))}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: "SUPPORT",
    },
  });
  supportStaffId = support.id;
  supportStaffToken = await authFor(supportStaffId, "CLIENT", "SUPPORT");
});

beforeEach(() => {
  vi.mocked(objectStore.uploadTopUpReceipt).mockReset();
  vi.mocked(objectStore.uploadTopUpReceipt).mockResolvedValue(
    "test-receipts/receipt.png",
  );
});

afterAll(async () => {
  if (topUpIds.length) {
    await prisma.walletTopUp.deleteMany({ where: { id: { in: topUpIds } } });
  }
  if (clientId) {
    await prisma.walletTopUp.deleteMany({ where: { userId: clientId } });
    await prisma.kycRecord.deleteMany({ where: { userId: clientId } });
    await prisma.wallet.deleteMany({ where: { userId: clientId } });
    await prisma.user.deleteMany({ where: { id: clientId } });
  }
  if (otherClientId) {
    await prisma.user.deleteMany({ where: { id: otherClientId } });
  }
  const staffIds = [complianceStaffId, supportStaffId].filter(Boolean);
  if (staffIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: staffIds } } });
  }
  await prisma.$disconnect();
});

describe("wallet top-up receipt upload", () => {
  it("accepts a PNG, a JPEG, a WebP and a PDF", async () => {
    const cases = [
      { body: PNG_RECEIPT, filename: "receipt.png", contentType: "image/png" },
      { body: JPEG_RECEIPT, filename: "receipt.jpg", contentType: "image/jpeg" },
      { body: WEBP_RECEIPT, filename: "receipt.webp", contentType: "image/webp" },
      { body: PDF_RECEIPT, filename: "receipt.pdf", contentType: "application/pdf" },
    ];
    for (const c of cases) {
      const res = await submitReceipt(c);
      expect(res.status, `${c.filename}: ${JSON.stringify(res.body)}`).toBe(201);
      topUpIds.push(res.body.id);
      expect(res.body.status).toBe("PENDING");
    }
    // The STORED content type is the sniffed one, not the declared one.
    expect(vi.mocked(objectStore.uploadTopUpReceipt)).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: "application/pdf" }),
    );
  });

  it("lets the owner view an uploaded receipt but hides it from other members", async () => {
    const submitted = await submitReceipt({
      body: PNG_RECEIPT,
      filename: "owner-receipt.png",
      contentType: "image/png",
    });
    expect(submitted.status).toBe(201);
    topUpIds.push(submitted.body.id);

    const ownerResponse = await request(app)
      .get(`/api/v1/wallet/topups/${submitted.body.id}/receipt-url`)
      .set("Authorization", token);
    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.body.url).toBe("https://example.invalid/receipt.png");

    vi.mocked(objectStore.getSignedObjectUrl).mockClear();
    const otherResponse = await request(app)
      .get(`/api/v1/wallet/topups/${submitted.body.id}/receipt-url`)
      .set("Authorization", otherClientToken);
    expect(otherResponse.status).toBe(404);
    expect(otherResponse.body.error).toBe("NOT_FOUND");
    expect(vi.mocked(objectStore.getSignedObjectUrl)).not.toHaveBeenCalled();
  });

  it("lets staff with topups.review see any receipt but refuses staff without it", async () => {
    const submitted = await submitReceipt({
      body: PNG_RECEIPT,
      filename: "staff-receipt.png",
      contentType: "image/png",
    });
    expect(submitted.status).toBe(201);
    topUpIds.push(submitted.body.id);

    const complianceResponse = await request(app)
      .get(`/api/v1/wallet/topups/${submitted.body.id}/receipt-url`)
      .set("Authorization", complianceStaffToken);
    expect(complianceResponse.status).toBe(200);
    expect(complianceResponse.body.url).toBe(
      "https://example.invalid/receipt.png",
    );

    vi.mocked(objectStore.getSignedObjectUrl).mockClear();
    const supportResponse = await request(app)
      .get(`/api/v1/wallet/topups/${submitted.body.id}/receipt-url`)
      .set("Authorization", supportStaffToken);
    expect(supportResponse.status).toBe(404);
    expect(supportResponse.body.error).toBe("NOT_FOUND");
    expect(vi.mocked(objectStore.getSignedObjectUrl)).not.toHaveBeenCalled();
  });

  it("refuses an HTML document even when it claims to be an image", async () => {
    const res = await submitReceipt({
      body: HTML_RECEIPT,
      filename: "receipt.png",
      contentType: "image/png",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("RECEIPT_CONTENT_MISMATCH");
    expect(vi.mocked(objectStore.uploadTopUpReceipt)).not.toHaveBeenCalled();
  });

  it("refuses a type outside the receipt allow-list", async () => {
    const res = await submitReceipt({
      body: HTML_RECEIPT,
      filename: "receipt.html",
      contentType: "text/html",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("UNSUPPORTED_RECEIPT_TYPE");
  });

  it("refuses an empty file", async () => {
    const res = await submitReceipt({
      body: Buffer.alloc(0),
      filename: "empty.png",
      contentType: "image/png",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("EMPTY_RECEIPT_FILE");
  });

  it("answers 413 FILE_TOO_LARGE for a file over the 8 MB limit", async () => {
    const tooBig = Buffer.concat([PNG_RECEIPT, Buffer.alloc(8 * 1024 * 1024)]);
    const res = await submitReceipt({
      body: tooBig,
      filename: "huge.png",
      contentType: "image/png",
    });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("FILE_TOO_LARGE");
    expect(res.body.maxBytes).toBe(8 * 1024 * 1024);
  });

  it("answers 400 MISSING_RECEIPT_FILE when no file is attached", async () => {
    const res = await request(app)
      .post("/api/v1/wallet/topups")
      .set("Authorization", token)
      .field("amountMinor", "50000")
      .field("provider", "TELEBIRR")
      .field("referenceNumber", `RCPT-NOFILE-${STAMP}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("MISSING_RECEIPT_FILE");
  });

  it("does not create the top-up when the object store is unavailable", async () => {
    vi.mocked(objectStore.uploadTopUpReceipt).mockRejectedValueOnce(
      new Error("connect ECONNREFUSED 127.0.0.1:9000"),
    );
    const reference = `RCPT-STORE-DOWN-${STAMP}`;
    const res = await submitReceipt({
      body: PNG_RECEIPT,
      filename: "receipt.png",
      contentType: "image/png",
      reference,
    });
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("INTERNAL_ERROR");
    // A failed upload must not leave an approvable PENDING row behind.
    const row = await prisma.walletTopUp.findFirst({
      where: { userId: clientId, referenceNumber: reference },
    });
    expect(row).toBeNull();
  });
});
