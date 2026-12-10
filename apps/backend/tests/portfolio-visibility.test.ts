import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  listPortfolioItems,
  PortfolioAccessError,
} from "../src/modules/portfolio/portfolio.service.js";

/**
 * Portfolio visibility follows the profile.
 *
 * `GET /users/:id/portfolio` used to be unauthenticated and returned every
 * active item for any id, so a `PRIVATE` profile whose own endpoint answered
 * 403 still exposed the same person's project names, descriptions and links.
 * A `PROPOSERS` profile is visible only to signed-in members with a contract;
 * everyone else — including anonymous visitors — gets nothing.
 */

const SUFFIX = Date.now();
const PRIVATE_EMAIL = `portfolio.private.${SUFFIX}@example.com`;
const PROPOSERS_EMAIL = `portfolio.proposers.${SUFFIX}@example.com`;
const VIEWER_EMAIL = `portfolio.viewer.${SUFFIX}@example.com`;
const STAFF_EMAIL = `portfolio.staff.${SUFFIX}@example.com`;

const ITEM_TITLE = `Private client project ${SUFFIX}`;

async function makeUser(
  email: string,
  visibility: "PUBLIC" | "PROPOSERS" | "PRIVATE",
  staffRole?: string,
) {
  return prisma.user.create({
    data: {
      email,
      phone: `+2519${String(Math.floor(Math.random() * 900000000) + 100000000)}`,
      passwordHash: "x",
      role: "FREELANCER",
      profileVisibility: visibility,
      staffRole: staffRole ?? null,
    },
  });
}

let privateId = "";
let proposersId = "";
let viewerId = "";
let staffId = "";

beforeAll(async () => {
  const privateUser = await makeUser(PRIVATE_EMAIL, "PRIVATE");
  const proposersUser = await makeUser(PROPOSERS_EMAIL, "PROPOSERS");
  const viewer = await makeUser(VIEWER_EMAIL, "PUBLIC");
  const staff = await makeUser(STAFF_EMAIL, "PUBLIC", "SUPPORT");
  privateId = privateUser.id;
  proposersId = proposersUser.id;
  viewerId = viewer.id;
  staffId = staff.id;

  await prisma.portfolioItem.createMany({
    data: [
      { userId: privateId, title: ITEM_TITLE, isActive: true },
      { userId: proposersId, title: `Proposers project ${SUFFIX}`, isActive: true },
    ],
  });
});

afterAll(async () => {
  const ids = [privateId, proposersId, viewerId, staffId].filter(Boolean);
  if (!ids.length) return;
  await prisma.$transaction([
    prisma.portfolioItem.deleteMany({ where: { userId: { in: ids } } }),
    prisma.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
});

describe("portfolio visibility", () => {
  it("hides a PRIVATE portfolio from anonymous visitors", async () => {
    await expect(
      listPortfolioItems({ targetUserId: privateId }),
    ).rejects.toBeInstanceOf(PortfolioAccessError);
  });

  it("hides a PRIVATE portfolio from an unrelated member", async () => {
    await expect(
      listPortfolioItems({ targetUserId: privateId, viewerId }),
    ).rejects.toBeInstanceOf(PortfolioAccessError);
  });

  it("always shows owners their own items", async () => {
    const items = await listPortfolioItems({
      targetUserId: privateId,
      viewerId: privateId,
    });
    expect(items.map((i) => i.title)).toContain(ITEM_TITLE);
  });

  it("shows staff a PRIVATE portfolio for moderation", async () => {
    const items = await listPortfolioItems({
      targetUserId: privateId,
      viewerId: staffId,
    });
    expect(items.map((i) => i.title)).toContain(ITEM_TITLE);
  });

  it("returns nothing from a PROPOSERS portfolio to an anonymous visitor", async () => {
    const items = await listPortfolioItems({ targetUserId: proposersId });
    expect(items).toEqual([]);
  });

  it("returns nothing from a PROPOSERS portfolio to a member without a contract", async () => {
    const items = await listPortfolioItems({
      targetUserId: proposersId,
      viewerId,
    });
    expect(items).toEqual([]);
  });

  it("still lists a PUBLIC portfolio for anonymous visitors", async () => {
    const items = await listPortfolioItems({ targetUserId: viewerId });
    expect(Array.isArray(items)).toBe(true);
  });
});
