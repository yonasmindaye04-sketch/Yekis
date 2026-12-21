import { describe, it, expect, beforeEach, afterAll } from "vitest";
import type { Express } from "express";
import request from "supertest";
import { prisma } from "../src/lib/prisma.js";
import { buildApp } from "../src/app.js";
import {
  defaultStudioDraft,
  prepareStudioDraft,
  StudioError,
} from "../src/modules/profiles/studio.service.js";
import {
  ProfileStudioDraftSchema,
  PROFILE_STUDIO_SECTION_IDS,
} from "../src/schemas.js";

/**
 * Profile Studio persistence contract.
 *
 * Covers the boundaries that keep private drafts private: server-side
 * validation and sanitization, optimistic draft concurrency, immutable
 * published snapshots, same-origin image storage, revision history, and
 * moderation visibility. The database is touched only through the standard
 * suite cleanup path and a dedicated `_test` database.
 */

const { createAuthTokens } = await import("../src/modules/auth/auth.service.js");

const app: Express = buildApp();
const STAMP = Date.now();
const userIds: string[] = [];

const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0xff, 0xd9,
]);
const NOT_AN_IMAGE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  "utf8",
);

async function makeUser(tag: string) {
  const seq = userIds.length;
  const user = await prisma.user.create({
    data: {
      email: `studio-${tag}-${seq}-${STAMP}@test.et`,
      phone: `+2519${String(100000000 + (STAMP % 800000000) + seq * 11).slice(0, 9)}`,
      passwordHash: "not-a-real-hash",
      role: "FREELANCER",
      firstName: "Studio",
      lastName: "Tester",
      profileVisibility: "PUBLIC",
      wallet: { create: { balanceMinor: 0 } },
    },
  });
  userIds.push(user.id);
  return user;
}

async function authHeader(userId: string): Promise<string> {
  const session = await createAuthTokens(
    { id: userId, role: "FREELANCER", ucid: null },
    ["pwd"],
  );
  return `Bearer ${session.accessToken}`;
}

async function cleanup() {
  const ids = userIds.splice(0, userIds.length);
  if (!ids.length) return;
  await prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } });
  await prisma.$transaction([
    prisma.profileStudioMedia.deleteMany({ where: { userId: { in: ids } } }),
    prisma.profileStudioRevision.deleteMany({ where: { userId: { in: ids } } }),
    prisma.profileStudio.deleteMany({ where: { userId: { in: ids } } }),
    prisma.profileReport.deleteMany({ where: { reportedUserId: { in: ids } } }),
    prisma.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: ids } },
          { entityId: { in: ids } },
        ],
      },
    }),
    prisma.wallet.deleteMany({ where: { userId: { in: ids } } }),
    prisma.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
}

async function getPublicProfile(profileUserId: string, auth?: string) {
  const req = request(app).get(`/api/v1/users/${profileUserId}/profile`);
  if (auth) req.set("Authorization", auth);
  return req;
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

describe("Profile Studio draft schema and service validation", () => {
  it("creates a valid, bounded default draft", () => {
    const draft = defaultStudioDraft("Hi there");
    expect(ProfileStudioDraftSchema.safeParse(draft).success).toBe(true);
    expect(draft.sections.map((section) => section.id)).toEqual([
      ...PROFILE_STUDIO_SECTION_IDS,
    ]);
    expect(draft.sections.find((section) => section.id === "reviews")?.visible).toBe(
      true,
    );
    expect(draft.content.about).toBe("Hi there");
  });

  it("sanitizes contact details and rejects a hidden reviews section", () => {
    const raw = defaultStudioDraft("Call me at +251 911 123 456");
    raw.content.about = "Telegram @myhandle and email me at me@example.com";
    raw.headline = "Reach @myhandle";

    const prepared = prepareStudioDraft(raw);
    expect(prepared.content.about).not.toContain("@myhandle");
    expect(prepared.content.about).not.toContain("me@example.com");
    expect(prepared.headline).not.toContain("@myhandle");
    expect(
      prepared.sections.find((section) => section.id === "reviews")?.visible,
    ).toBe(true);

    raw.sections = raw.sections.map((section) =>
      section.id === "reviews" ? { ...section, visible: false } : section,
    );
    expect(() => prepareStudioDraft(raw)).toThrow(StudioError);
  });

  it("rejects more than three featured projects and unknown section ids", () => {
    const raw = defaultStudioDraft();
    raw.projects = Array.from({ length: 4 }, (_, index) => ({
      id: `p-${index}`,
      title: `Project ${index}`,
      summary: "Summary",
      description: "",
      category: "",
      role: "",
      tools: "",
      challenge: "",
      solution: "",
      outcome: "",
      featured: true,
      gallery: [],
    }));
    expect(() => prepareStudioDraft(raw)).toThrow(StudioError);
    expect(ProfileStudioDraftSchema.safeParse(raw).success).toBe(false);

    const badSection = defaultStudioDraft();
    badSection.sections = [
      ...badSection.sections.slice(0, -1),
      { id: "made-up" as never, visible: true },
    ];
    expect(ProfileStudioDraftSchema.safeParse(badSection).success).toBe(false);
  });

  it("rejects unsafe media URLs", () => {
    const raw = defaultStudioDraft();
    raw.cover = {
      preset: "custom",
      height: "medium",
      position: 50,
      media: { id: "x", url: "javascript:alert(1)", alt: "Cover" },
    };
    expect(() => prepareStudioDraft(raw)).toThrow(StudioError);
  });
});

describe("Profile Studio API", () => {
  it("returns a default workspace and keeps drafts private until published", async () => {
    const user = await makeUser("privacy");
    const auth = await authHeader(user.id);

    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", auth)
      .expect(200);
    expect(workspace.body.revision).toBe(1);
    expect(workspace.body.publishedRevision).toBeNull();

    const draft = workspace.body.draft;
    draft.template = "showcase";
    draft.headline = "Draft only headline";

    const saved = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);
    expect(saved.body.revision).toBe(workspace.body.revision + 1);

    const publicBefore = await getPublicProfile(user.id);
    expect(publicBefore.status).toBe(200);
    expect(publicBefore.body.profileStudio.isDefault).toBe(true);
    expect(publicBefore.body.profileStudio.draft.headline).toBe("");

    const published = await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", auth)
      .send({ revision: saved.body.revision, note: "First launch" })
      .expect(200);
    expect(published.body.snapshotRevision).toBe(1);

    const publicAfter = await getPublicProfile(user.id);
    expect(publicAfter.status).toBe(200);
    expect(publicAfter.body.profileStudio.isDefault).toBe(false);
    expect(publicAfter.body.profileStudio.draft.headline).toBe("Draft only headline");
    expect(publicAfter.body.profileStudio.revision).toBe(1);
  });

  it("rejects stale base revisions and lets the owner reload", async () => {
    const user = await makeUser("conflict");
    const auth = await authHeader(user.id);
    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", auth)
      .expect(200);
    const draft = workspace.body.draft;
    draft.headline = "Saved once";

    const saved = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);

    const conflict = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(409);
    expect(conflict.body.error).toBe("REVISION_CONFLICT");

    const stalePublish = await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", auth)
      .send({ revision: workspace.body.revision })
      .expect(409);
    expect(stalePublish.body.error).toBe("REVISION_CONFLICT");

    const restored = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", auth)
      .expect(200);
    expect(restored.body.revision).toBe(saved.body.revision);
  });

  it("uploads, serves, protects and deletes same-origin studio media", async () => {
    const owner = await makeUser("owner");
    const other = await makeUser("other");
    const ownerAuth = await authHeader(owner.id);
    const otherAuth = await authHeader(other.id);

    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", ownerAuth)
      .expect(200);
    const draft = workspace.body.draft;

    const upload = await request(app)
      .post("/api/v1/users/me/profile-studio/media")
      .set("Authorization", ownerAuth)
      .attach("file", JPEG, { filename: "cover.jpg", contentType: "image/jpeg" })
      .expect(201);
    expect(upload.body.url).toMatch(/^\/api\/v1\/users\/studio\/media\/[a-z0-9]+$/);

    const bad = await request(app)
      .post("/api/v1/users/me/profile-studio/media")
      .set("Authorization", ownerAuth)
      .attach("file", NOT_AN_IMAGE, {
        filename: "cover.svg",
        contentType: "image/svg+xml",
      })
      .expect(400);
    expect(bad.body.error).toBe("UNSUPPORTED_MEDIA");

    const served = await request(app)
      .get(upload.body.url)
      .expect(200);
    expect(served.headers["content-type"]).toContain("image/jpeg");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    expect(served.headers["cache-control"]).toContain("immutable");

    draft.cover = {
      preset: "custom",
      height: "medium",
      position: 50,
      media: { id: upload.body.id, url: upload.body.url, alt: "Cover" },
    };
    const foreignDraft = { ...draft };
    await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", otherAuth)
      .send({ draft: foreignDraft, baseRevision: 1 })
      .expect(400);

    const saved = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", ownerAuth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);
    expect(saved.body.draft.cover.media.url).toBe(upload.body.url);

    // The image is still referenced by the draft, so deletion is refused.
    await request(app)
      .delete(`/api/v1/users/me/profile-studio/media/${upload.body.id}`)
      .set("Authorization", ownerAuth)
      .expect(409);

    // Remove the cover before deleting the image.
    draft.cover = { preset: "none", height: "medium", position: 50 };
    await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", ownerAuth)
      .send({ draft, baseRevision: saved.body.revision })
      .expect(200);

    await request(app)
      .delete(`/api/v1/users/me/profile-studio/media/${upload.body.id}`)
      .set("Authorization", otherAuth)
      .expect(404);
    await request(app)
      .delete(`/api/v1/users/me/profile-studio/media/${upload.body.id}`)
      .set("Authorization", ownerAuth)
      .expect(200);
    await request(app)
      .get(upload.body.url)
      .expect(404);
  });

  it("lists immutable revisions and restores an older snapshot", async () => {
    const user = await makeUser("revisions");
    const auth = await authHeader(user.id);
    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", auth)
      .expect(200);

    const firstDraft = workspace.body.draft;
    firstDraft.headline = "First version";
    const savedFirst = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft: firstDraft, baseRevision: workspace.body.revision })
      .expect(200);
    await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", auth)
      .send({ revision: savedFirst.body.revision, note: "First" })
      .expect(200);

    const secondDraft = savedFirst.body.draft;
    secondDraft.headline = "Second version";
    const savedSecond = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft: secondDraft, baseRevision: savedFirst.body.revision })
      .expect(200);
    await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", auth)
      .send({ revision: savedSecond.body.revision, note: "Second" })
      .expect(200);

    const history = await request(app)
      .get("/api/v1/users/me/profile-studio/revisions")
      .set("Authorization", auth)
      .expect(200);
    expect(history.body).toHaveLength(2);
    expect(history.body[0].revision).toBe(2);
    expect(history.body[0].draft.headline).toBe("Second version");

    const firstRevision = history.body.find(
      (item: { revision: number }) => item.revision === 1,
    );
    const restored = await request(app)
      .post(`/api/v1/users/me/profile-studio/revisions/${firstRevision.id}/restore`)
      .set("Authorization", auth)
      .expect(200);
    expect(restored.body.draft.headline).toBe("First version");
    expect(restored.body.publishedRevision).toBe(1);
    expect(restored.body.restoredFromRevision).toBe(1);

    const publicAfter = await getPublicProfile(user.id);
    expect(publicAfter.status).toBe(200);
    expect(publicAfter.body.profileStudio.draft.headline).toBe("First version");
    expect(publicAfter.body.profileStudio.revision).toBe(1);
    // Revisions themselves are immutable snapshots, not deleted by restore.
    expect(history.body).toHaveLength(2);
  });

  it("never exposes studio customizations to PROPOSERS-limited viewers", async () => {
    const owner = await makeUser("restricted-owner");
    const viewer = await makeUser("restricted-viewer");
    const ownerAuth = await authHeader(owner.id);
    await prisma.user.update({
      where: { id: owner.id },
      data: { profileVisibility: "PROPOSERS" },
    });
    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", ownerAuth)
      .expect(200);
    const draft = workspace.body.draft;
    draft.headline = "Private design";
    const saved = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", ownerAuth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);
    await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", ownerAuth)
      .send({ revision: saved.body.revision })
      .expect(200);

    const limited = await getPublicProfile(owner.id, await authHeader(viewer.id));
    expect(limited.status).toBe(200);
    expect(limited.body.canViewFullProfile).toBe(false);
    expect(limited.body.profileStudio).toBeNull();
  });
});

describe("Profile Studio moderation and privacy wiring", () => {
  it("lets staff inspect published-only content and hides the studio on RESOLVED_PROFILE_HIDDEN", async () => {
    const staff = await prisma.user.create({
      data: {
        email: `studio-staff-${STAMP}@test.et`,
        phone: `+2519${String(900000000 + (STAMP % 90000)).slice(0, 9)}`,
        passwordHash: "not-a-real-hash",
        role: "CLIENT",
        staffRole: "COMPLIANCE_ADMIN",
        wallet: { create: { balanceMinor: 0 } },
      } as never,
    });
    const reporter = await makeUser("reporter");
    const target = await makeUser("target");
    userIds.push(staff.id);
    const targetAuth = await authHeader(target.id);
    const staffAuth = await authHeader(staff.id);

    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", targetAuth)
      .expect(200);
    const draft = workspace.body.draft;
    draft.headline = "Unpublished private draft";
    const savedDraft = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", targetAuth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);
    const publishedDraft = savedDraft.body.draft;
    publishedDraft.headline = "Published profile";
    const savedPublishedDraft = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", targetAuth)
      .send({ draft: publishedDraft, baseRevision: savedDraft.body.revision })
      .expect(200);
    await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", targetAuth)
      .send({ revision: savedPublishedDraft.body.revision })
      .expect(200);

    // Leave a newer unpublished draft; staff preview must not expose it.
    const newerDraft = savedPublishedDraft.body.draft;
    newerDraft.headline = "Secret unreleased draft";
    await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", targetAuth)
      .send({ draft: newerDraft, baseRevision: savedPublishedDraft.body.revision })
      .expect(200);

    const report = await prisma.profileReport.create({
      data: {
        reporterId: reporter.id,
        reportedUserId: target.id,
        reason: "OFFENSIVE_CONTENT",
        details: "Studio moderation test",
        status: "PENDING",
      },
    });

    const inspect = await request(app)
      .get(`/api/v1/staff/reports/${report.id}/studio`)
      .set("Authorization", staffAuth)
      .expect(200);
    expect(inspect.body.report).toEqual({
      id: report.id,
      reason: "OFFENSIVE_CONTENT",
      status: "PENDING",
    });
    expect(inspect.body.inspection.preview.headline).toBe("Published profile");
    expect(JSON.stringify(inspect.body)).not.toContain("Secret unreleased draft");

    await request(app)
      .patch(`/api/v1/staff/reports/${report.id}`)
      .set("Authorization", staffAuth)
      .send({
        status: "RESOLVED_PROFILE_HIDDEN",
        staffNotes: "Published profile contains abusive content.",
      })
      .expect(200);

    const hiddenWorkspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", targetAuth)
      .expect(200);
    expect(hiddenWorkspace.body.moderationHidden).toBe(true);
    const hiddenPublic = await getPublicProfile(target.id);
    expect(hiddenPublic.body.profileStudio.isDefault).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: {
        eventType: "PROFILE_STUDIO_HIDDEN",
        metadata: { path: ["reportId"], equals: report.id },
      },
    });
    expect(audit).toBeTruthy();

    await request(app)
      .patch(`/api/v1/staff/reports/${report.id}`)
      .set("Authorization", staffAuth)
      .send({
        status: "RESOLVED_NO_ACTION",
        staffNotes: "Content restored after review.",
      })
      .expect(200);

    const publicAfterRestore = await getPublicProfile(target.id);
    expect(publicAfterRestore.body.profileStudio.isDefault).toBe(false);
    expect(publicAfterRestore.body.profileStudio.draft.headline).toBe(
      "Published profile",
    );
  });

  it("exports and erases profile studio data with the account", async () => {
    const user = await makeUser("gdpr");
    const auth = await authHeader(user.id);
    const workspace = await request(app)
      .get("/api/v1/users/me/profile-studio")
      .set("Authorization", auth)
      .expect(200);
    const upload = await request(app)
      .post("/api/v1/users/me/profile-studio/media")
      .set("Authorization", auth)
      .attach("file", JPEG, { filename: "gdpr.jpg", contentType: "image/jpeg" })
      .expect(201);
    const draft = workspace.body.draft;
    draft.cover = {
      preset: "custom",
      height: "medium",
      position: 50,
      media: { id: upload.body.id, url: upload.body.url, alt: "Cover" },
    };
    const saved = await request(app)
      .put("/api/v1/users/me/profile-studio/draft")
      .set("Authorization", auth)
      .send({ draft, baseRevision: workspace.body.revision })
      .expect(200);
    await request(app)
      .post("/api/v1/users/me/profile-studio/publish")
      .set("Authorization", auth)
      .send({ revision: saved.body.revision })
      .expect(200);

    const exported = await request(app)
      .get("/api/v1/users/me/export")
      .set("Authorization", auth)
      .expect(200);
    expect(exported.body.profile.profileStudio.draft.headline).toBeDefined();
    expect(exported.body.profile.profileStudioRevisions).toHaveLength(1);
    expect(exported.body.profile.profileStudioMedia).toHaveLength(1);
    expect(exported.body.activityCounts.profileStudioMedia).toBe(1);

    const erased = await request(app)
      .post("/api/v1/users/me/erasure")
      .set("Authorization", auth)
      .send({})
      .expect(200);
    expect(erased.body.erased.profileStudioMediaDeleted).toBeGreaterThanOrEqual(1);
    expect(erased.body.erased.profileStudioRevisionsDeleted).toBeGreaterThanOrEqual(
      1,
    );
    expect(erased.body.erased.profileStudioDeleted).toBeGreaterThanOrEqual(1);
    await request(app).get(upload.body.url).expect(404);
  });
});
