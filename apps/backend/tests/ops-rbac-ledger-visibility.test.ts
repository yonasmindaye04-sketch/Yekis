import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { SignJWT } from "jose";
import { buildApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { hasPermission } from "../src/modules/admin/permissions.js";
import { getDashboardSummary } from "../src/modules/admin/operational.service.js";

const app = buildApp();
const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const createdUserIds: string[] = [];

async function mintStaffToken(user: { id: string; role: string; staffRole: string }) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    role: user.role,
    staffRole: user.staffRole,
    auth_time: now,
    amr: ["pwd"],
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt(now)
    .setExpirationTime("15m")
    .sign(accessSecret);
}

async function createStaffUser(staffRole: string) {
  const stamp = Date.now() + Math.floor(Math.random() * 10_000);
  const user = await prisma.user.create({
    data: {
      email: `ops03-${staffRole.toLowerCase()}-${stamp}@test.et`,
      phone: `+25195${String(stamp % 10_000_000).padStart(7, "0")}`,
      passwordHash: "not-a-real-hash",
      role: "CLIENT",
      staffRole: staffRole as never,
    } as never,
  });
  createdUserIds.push(user.id);
  return user;
}

async function cleanup() {
  const ids = createdUserIds.splice(0, createdUserIds.length);
  if (ids.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("OPS-03 & OPS-09: Ledger integrity and KPI visibility by role", () => {
  it("FINANCE_ADMIN does NOT have monitoring.view, yet receives ledgerIntegrity on dashboard summary; OPERATIONS_ADMIN receives it via monitoring.view; SUPPORT receives null and restricted flags", async () => {
    expect(hasPermission("FINANCE_ADMIN", "monitoring.view")).toBe(false);
    expect(hasPermission("FINANCE_ADMIN", "ledger.view")).toBe(true);
    expect(hasPermission("OPERATIONS_ADMIN", "monitoring.view")).toBe(true);
    expect(hasPermission("OPERATIONS_ADMIN", "ledger.view")).toBe(false);
    expect(hasPermission("SUPPORT", "monitoring.view")).toBe(false);
    expect(hasPermission("SUPPORT", "ledger.view")).toBe(false);

    const [finUser, opsUser, supUser] = await Promise.all([
      createStaffUser("FINANCE_ADMIN"),
      createStaffUser("OPERATIONS_ADMIN"),
      createStaffUser("SUPPORT"),
    ]);

    const [finToken, supToken] = await Promise.all([
      mintStaffToken({ id: finUser.id, role: "CLIENT", staffRole: "FINANCE_ADMIN" }),
      mintStaffToken({ id: supUser.id, role: "CLIENT", staffRole: "SUPPORT" }),
    ]);

    // FINANCE_ADMIN still gets 403 on /monitoring/health (ROLE_PERMISSIONS unchanged)
    const finHealthRes = await request(app)
      .get("/api/v1/admin/monitoring/health")
      .set("Authorization", `Bearer ${finToken}`);
    expect(finHealthRes.status).toBe(403);

    // FINANCE_ADMIN gets ledgerIntegrity via dashboard/summary (narrow permission-gated field)
    const finDashRes = await request(app)
      .get("/api/v1/admin/dashboard/summary")
      .set("Authorization", `Bearer ${finToken}`);
    expect(finDashRes.status).toBe(200);
    expect(finDashRes.body.ledgerIntegrity).toEqual(
      expect.objectContaining({
        isBalanced: expect.any(Boolean),
        debitsMinor: expect.any(Number),
        creditsMinor: expect.any(Number),
        discrepancyMinor: expect.any(Number),
      }),
    );
    expect(finDashRes.body.restricted.ledgerIntegrity).toBe(false);

    // OPERATIONS_ADMIN gets ledgerIntegrity via monitoring.view even without ledger.view
    const opsDash = await getDashboardSummary({ staffUserId: opsUser.id });
    expect(opsDash.ledgerIntegrity).not.toBeNull();
    expect(opsDash.restricted.ledgerIntegrity).toBe(false);

    // SUPPORT sees null ledgerIntegrity + restricted flags on escrow, disputes, payouts
    const supDashRes = await request(app)
      .get("/api/v1/admin/dashboard/summary")
      .set("Authorization", `Bearer ${supToken}`);
    expect(supDashRes.status).toBe(200);
    expect(supDashRes.body.ledgerIntegrity).toBeNull();
    expect(supDashRes.body.restricted.ledgerIntegrity).toBe(true);
    expect(supDashRes.body.restricted.escrow).toBe(true);
    expect(supDashRes.body.restricted.disputes).toBe(true);
    expect(supDashRes.body.restricted.payouts).toBe(true);
    expect(supDashRes.body.metrics.fundsInEscrowMinor).toBe(0);
    expect(supDashRes.body.metrics.openDisputes).toBe(0);
    expect(supDashRes.body.metrics.pendingPayouts).toBe(0);
  });
});
