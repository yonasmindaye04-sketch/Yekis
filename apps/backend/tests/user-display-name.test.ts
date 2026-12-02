import { afterAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import { createAuthTokens } from "../src/modules/auth/auth.service.js";

const app: Express = buildApp();
const STAMP = Date.now();
const cleanupUserIds: string[] = [];

afterAll(async () => {
  if (cleanupUserIds.length > 0) {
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

describe("User display name synchronization and Ops/Workspace surfacing", () => {
  it("syncs displayName when saving firstName/lastName and exposes filled names across /auth/me and /admin/users", async () => {
    const [member, telegramMember, admin] = await Promise.all([
      prisma.user.create({
        data: {
          email: `name-member-${STAMP}@test.et`,
          phone: `+25198${String(STAMP).slice(-7)}1`,
          passwordHash: "not-a-real-hash",
          role: "CLIENT",
          firstName: "",
          lastName: "",
          displayName: null,
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `name-tg-${STAMP}@yekis.local`,
          phone: `+25198${String(STAMP).slice(-7)}2`,
          passwordHash: "not-a-real-hash",
          role: "FREELANCER",
          firstName: "Selam",
          lastName: "Tadesse",
          displayName: "Telegram Member",
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
        },
      }),
      prisma.user.create({
        data: {
          email: `name-admin-${STAMP}@test.et`,
          phone: `+25198${String(STAMP).slice(-7)}3`,
          passwordHash: "not-a-real-hash",
          role: "CLIENT",
          staffRole: "ADMIN",
          firstName: "Admin",
          lastName: "Reviewer",
          displayName: "Admin Reviewer",
          wallet: { create: { balanceMinor: 0 } },
          kyc: { create: { tier: "TIER_1", status: "VERIFIED" } },
        },
      }),
    ]);

    cleanupUserIds.push(member.id, telegramMember.id, admin.id);

    const memberTokens = await createAuthTokens(member);
    const adminTokens = await createAuthTokens(admin);

    // 1. Member updates firstName and lastName in Profile Edit / Completion.
    const patchRes = await request(app)
      .patch("/api/v1/users/me/profile")
      .set("Authorization", `Bearer ${memberTokens.accessToken}`)
      .send({
        firstName: "eyuel",
        lastName: "wondimu",
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.displayName).toBe("eyuel wondimu");

    // 2. DB column + GET /auth/me reflect the filled full name.
    const updatedRow = await prisma.user.findUnique({
      where: { id: member.id },
      select: { firstName: true, lastName: true, displayName: true },
    });
    expect(updatedRow).toEqual({
      firstName: "eyuel",
      lastName: "wondimu",
      displayName: "eyuel wondimu",
    });

    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${memberTokens.accessToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.displayName).toBe("eyuel wondimu");
    expect(meRes.body.firstName).toBe("eyuel");
    expect(meRes.body.lastName).toBe("wondimu");

    // 3. Ops Users list & search return filled names even for legacy "Telegram Member" rows.
    const listRes = await request(app)
      .get(`/api/v1/admin/users?q=${encodeURIComponent("wondimu")}`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(listRes.status).toBe(200);
    const listedMember = listRes.body.items.find(
      (u: { id: string }) => u.id === member.id,
    );
    expect(listedMember).toBeTruthy();
    expect(listedMember.displayName).toBe("eyuel wondimu");

    const tgListRes = await request(app)
      .get(`/api/v1/admin/users?q=${encodeURIComponent("Selam")}`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(tgListRes.status).toBe(200);
    const listedTg = tgListRes.body.items.find(
      (u: { id: string }) => u.id === telegramMember.id,
    );
    expect(listedTg).toBeTruthy();
    expect(listedTg.displayName).toBe("Selam Tadesse");

    const summaryRes = await request(app)
      .get(`/api/v1/admin/users/${telegramMember.id}`)
      .set("Authorization", `Bearer ${adminTokens.accessToken}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.user.displayName).toBe("Selam Tadesse");
  });
});
