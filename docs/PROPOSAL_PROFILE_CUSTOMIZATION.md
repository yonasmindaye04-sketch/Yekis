# Proposal: Freelancer-Owned Profile and Portfolio Builder

**Status:** Implemented (curated builder, persistence, media, moderation and privacy). This document remains the product rationale and design record; the live contract is documented in `docs/SYSTEM_DESIGN.md` §9.12 and `docs/API.md`.
**Scope:** Member profile (`ProfilePage` / `ProfileEditPage`), portfolio content, and the supporting API, database, media, moderation, and privacy changes.
**Recommendation:** Build a curated, section-based profile builder with themes, live preview, draft/publish, and real portfolio media. Do not allow arbitrary HTML, CSS, or JavaScript.

**Implementation note:** The shipped Studio uses validated, versioned JSON (`ProfileStudio`) with immutable published snapshots (`ProfileStudioRevision`), same-origin image bytes (`ProfileStudioMedia`), debounced autosave with optimistic concurrency, revision restore, staff moderation hold/restore, and PDPP export/erasure. It deliberately keeps the platform trust layer (identity, verification, reputation, reviews and report/message actions) outside member control. Arbitrary HTML/CSS/JS, a member-controlled reset route, and an offline/object-store media variant are not part of this implementation; see the Phase 3 review in the changelog for verification status.

---

## 1. Executive Summary

Today the profile is one fixed composition: the same masthead, KPI strip, left skills rail, right bio/portfolio/reviews canvas for every member. Freelancers can change their content, but not how their profile presents them or what it emphasizes.

The goal is to let a freelancer turn their profile into their own portfolio: choose a look, arrange the story, lead with selected work, and present the projects they are proud of. At the same time, a marketplace profile is a trust surface. Clients rely on verification, ratings, reviews, availability, and the report action being real and consistently visible.

The recommended product is therefore **freedom inside a safe frame**:

- The freelancer controls **content**, **section order and visibility**, **layout template**, and **theme**.
- The platform keeps a small **pinned trust layer**: identity, verification truth, platform reputation, primary contact/report actions, accessibility, and responsive behaviour.
- Presentation is composed from **curated templates, section types, and theme tokens** stored as a validated, versioned configuration. Users never inject raw markup or styles.
- The profile is split into a **draft** and a **published** version, with a public renderer shared by the live profile and the editor preview.

Delivered in four increments, this is roughly **7 to 9 engineering weeks** for one experienced full-stack developer, plus design time for templates and visual QA.

---

## 2. Current State: What We Are Building On

The codebase already provides a solid profile and portfolio foundation. The limitation is that presentation is hard-coded and some persistence paths are incomplete.

### 2.1 What exists

| Area | Current behaviour | Relevant files |
|---|---|---|
| Profile view | Fixed composition: identity masthead, 4-cell KPI strip, actions, two-column board with skills/overview rail and bio/portfolio/reviews canvas | `apps/frontend/src/ProfilePage.tsx`, `apps/frontend/src/ProfilePage.css` |
| Profile editing | Fixed form sections: photo, personal details/bio, skills, portfolio, availability/visibility. No design, layout, or theme controls | `apps/frontend/src/ProfileEditPage.tsx` |
| Profile data | Fixed `User` columns (`firstName`, `lastName`, `displayName`, `bio`, `avatarUrl`, `primarySkillId`, `isAvailableForWork`, `profileVisibility`, `profileCompleteness`) | `apps/backend/prisma/schema.prisma` (`User`, lines 255-266) |
| Portfolio data | `PortfolioItem`: `title`, `description`, `thumbnailUrl`, `projectUrl`, `isActive`, `displayOrder`. Maximum 20 items | `apps/backend/prisma/schema.prisma` (lines 1002-1018), `apps/backend/src/modules/portfolio/portfolio.service.ts` |
| Portfolio API | List by user, create, update, soft-delete. Strict Zod schemas, ownership checks, profile-visibility enforcement | `apps/backend/src/modules/portfolio/portfolio.routes.ts`, `portfolio.service.ts`, `apps/backend/src/schemas.ts` |
| Profile API | `GET /api/v1/users/:userId/profile` and `PATCH /api/v1/users/me/profile`. Editing is deliberately not KYC-gated | `apps/backend/src/modules/profiles/profile.routes.ts`, `profile.validation.ts`, `profile.service.ts` |
| Visibility | `PUBLIC`, `PROPOSERS`, `PRIVATE`. Restricted viewers receive a limited projection; private profiles return 403 | `apps/backend/src/modules/profiles/profile.service.ts` (`getPublicProfile`) |
| Avatars | Uploaded bytes live in `UserAvatar`; `User.avatarUrl` holds a short immutable URL | `apps/backend/src/modules/profiles/profile.routes.ts`, `profile.service.ts` |
| UI languages | English, Amharic, Afaan Oromoo, Tigrinya | `apps/frontend/src/i18n.ts` |
| Theming | Global light/dark mode; strict theme-parity rules: theme-conditional CSS may change colour, background, border colour, shadow, and opacity only | `apps/frontend/src/theme/ThemeContext.tsx`, `RULE.md` |
| Frontend CSP | Inline styles are allowed for React; inline and remote scripts are tightly restricted. `img-src` allows `'self'`, a configured object-store origin, `storage.yekis.et`, and a few named hosts only | `apps/frontend/vite.config.ts` (lines 156-197) |

### 2.2 Gaps and technical debt that directly affect this feature

1. **No presentation model exists.** There is nowhere to store a template, theme, section order, or section visibility. Adding fields ad hoc to `User` would grow an already-hot table and still not support draft/publish or revision history.
2. **The profile UI is monolithic.** `ProfilePage.tsx` and `ProfilePage.css` encode one layout directly in JSX and CSS. A builder needs a renderer driven by data, shared with the live profile, so preview and production cannot drift apart.
3. **Portfolio has a localStorage shadow path.** `ProfileEditPage.tsx` stores a copy under `yekis_portfolio_<userId>` and `ProfilePage.tsx` falls back to it for the owner when the server list is empty. This creates two sources of truth.
4. **Portfolio saves are not atomic.** The editor deletes, updates, and creates portfolio items one request at a time, then calls `PATCH /me/profile`. A failure halfway leaves the portfolio partially saved while the form reports failure.
5. **Portfolio images are URL-only and often blocked.** The only image input is a URL field, and the production CSP does not allow arbitrary external image hosts to render. Many legitimate image URLs entered by freelancers will silently fail. There is also no upload pipeline for portfolio work.
6. **Portfolio fields are thin.** There is no place for a cover image, gallery, role, outcome, tools, date, category, featured flag, or case-study structure.
7. **URL and contact validation is uneven.** `CreatePortfolioItemInput` uses `z.string().url()` and does not pin the protocol to `http(s)`; only `bio` runs through `sanitizeContactInfo`; portfolio text and user-provided links are not sanitized for off-platform contact. The frontend checks `http(s)` before rendering links, which prevents an immediate script URL XSS, but the API contract should enforce it too.
8. **Privacy export and erasure must be extended.** Erasure deletes `PortfolioItem` rows and object-store attachments explicitly. Any new design, revision, and media tables and stored image bytes must join those paths, not rely on database cascades alone.

These gaps mean the feature should begin with a small foundation phase: one renderer, one design contract, one media pipeline, and one transactional portfolio save.

---

## 3. Product Vision and Principles

### 3.1 What "own the profile" should mean

A freelancer should be able to say:

- **What to show:** a headline, story, selected projects, skills, experience, services, links, and availability.
- **In what order:** lead with featured work, or with the story, or with services.
- **In what form:** grid or list for work; split or single-column; compact or spacious.
- **In what mood:** a curated visual theme with a suitable palette and typography scale.

They should not be able to:

- Break the marketplace's trust signals or misrepresent verification and reputation.
- Inject raw HTML, CSS, scripts, iframes, or third-party widgets.
- Add off-platform payment or contact mechanisms that bypass the marketplace's anti-circumvention rules.
- Publish a layout that is unusable on a phone, unreadable in dark mode, or inaccessible.

### 3.2 Customizable versus platform-controlled

| Layer | Freelancer controls | Platform controls |
|---|---|---|
| Identity | Headline/tagline, about/bio, avatar, links in line with policy | Display name rules, verified badge truth, report and message actions |
| Content | Project entries, media, descriptions, featured selection, order, skills, later experience/services | Genuine reviews only, computed stats, verification status |
| Structure | Order and visibility of optional sections; layout variant; hero variant; density | Pinned masthead/trust layer, DOM semantics, heading hierarchy, responsive collapse |
| Look | Template, palette preset, accent pair, typography scale, media shape | Token values, contrast guarantees, light and dark variants, focus states, motion limits |
| Audience | Existing profile-level visibility (`PUBLIC`, `PROPOSERS`, `PRIVATE`) | Enforcement of that visibility on every new endpoint and block |

### 3.3 Non-negotiable trust layer

These elements render for every profile and cannot be hidden, reworded, or restyled into something misleading:

- Avatar and display name.
- Verification status: verified members show their truthful KYC tier; unverified members do not get a fabricated badge.
- Primary platform actions: **Message** on another member's profile, **Report Profile**, and **Edit Profile** on one's own.
- Platform-managed reviews and rating facts. The freelancer may choose where the reviews section sits and how it is presented within the template, but cannot delete, reorder, or paraphrase reviews.
- Availability and key stats remain accurate; the freelancer may choose presentation variants, not falsify values.

The masthead, trust layer, and actions can be styled by the theme, but their placement is defined by the template rather than by free-form drag-and-drop.

### 3.4 Explicit non-goals for the first release

- Arbitrary HTML/CSS/JavaScript or custom code injection.
- Custom domains, standalone hosted websites, or SEO landing pages.
- Third-party embeds, iframes, forms, payment widgets, or external booking tools.
- Per-section access control beyond the existing profile visibility setting.
- AI-generated profile copy or generated portfolio images.
- A theme marketplace or paid premium themes.

These can be revisited separately once the builder, moderation, and media foundations exist.

---

## 4. Proposed Experience

### 4.1 Entry points and information architecture

Keep the existing content editor and add a dedicated design mode rather than overloading one long form.

- On one's own profile: **Edit Profile** remains, plus **Customize Profile** as the primary entry to the design workspace.
- In the editor, use three top-level tabs or modes:
  1. **Content** - the current editor (photo, details, skills, projects, preferences).
  2. **Design** - template, theme, layout, and section management with live preview.
  3. **Preview and Publish** - desktop/mobile preview, review changes, publish, revert.

This preserves the existing content workflow and gives design its own focused surface.

### 4.2 Builder workspace

Desktop layout:

- **Left:** section list showing pinned and optional sections, with visibility toggles and move up/down controls. Drag handles are an enhancement on top of the accessible controls.
- **Centre:** live preview of the actual profile using the freelancer's real content and the draft design.
- **Right:** contextual inspector for the selected item. When nothing is selected, it shows template and theme choices.
- **Top bar:** draft status ("Saved" / "Unsaved changes" / "Saving..."), **Preview as visitor**, viewport toggles (Desktop, Tablet, Mobile), **Publish**, and an overflow menu for **Reset to default** and **Version history**.

Mobile and tablet:

- The builder does not try to cram three panes onto a phone.
- Use a step flow: **Design** (tabs for Template, Theme, Sections) and **Preview**, with a sticky bottom action bar for Save status and Publish.
- The preview canvas is the only thing that scrolls horizontally if needed; the page itself must not overflow at 320px.

### 4.3 Templates and themes

Launch with **three templates** and **six curated palettes**.

| Template | Character | Best for |
|---|---|---|
| **Signature** | The current two-column board, refined into the renderer. This is the default for every member and must reproduce the existing look | Everyone; zero visual regression at launch |
| **Showcase** | Large cover, visual-first hero, featured work promoted near the top, image-forward project grid | Designers, video, marketing, photography-adjacent work |
| **Editorial** | Single-column, typographic, case-study oriented, generous reading rhythm | Writers, translators, consultants, developers who communicate through case studies |

Each template exposes a small set of approved variants:

- Hero style: split, banner, minimal.
- Portfolio presentation: grid, list, or featured spotlight (one featured project plus a compact list or grid).
- Density: compact or comfortable.
- Media shape: square, soft, or rounded.
- Section surface rhythm: plain or subtle alternating surface.

Themes are curated token sets, not colour pickers in the first release:

- Default Yekis gold/obsidian.
- Forest/cream.
- Terracotta/sand.
- Indigo/slate.
- Teal/stone.
- Monochrome.

Rules for themes:

- Every palette defines tokens for both light and dark mode. The viewer's active theme chooses the variant; the freelancer does not force all visitors into dark or light.
- No new remote font is loaded for theming. Typography choices use already-available font stacks plus an Ethiopic-capable fallback so Amharic and Tigrinya render correctly.
- Token variables are scoped to the profile surface and never leak into the workspace shell.
- All palettes are checked for WCAG 2.2 AA contrast for text, links, focus rings, and controls in both modes.
- Theme-conditional CSS follows the repository rule: only colour, background, border colour, shadow, and opacity may change in a theme block.

### 4.4 Sections

**Pinned sections** (always present, template-positioned, theme-styled):

1. Identity masthead: avatar, name, headline, verified status, primary skill, availability.
2. Trust KPI strip: rating, completed jobs, earned range, member since.
3. Primary actions: Message and Report on another profile; Edit and Customize on one's own.
4. Reviews: platform-managed reviews and responses.

**Configurable sections** (can be reordered and hidden when empty):

1. **About** - uses the existing bio.
2. **Featured Work** - portfolio items, with optional "Featured only" mode and layout variant.
3. **Skills** - existing skills and primary-skill emphasis.
4. **Availability and CTA** - availability statement and a platform **Message** action. No external contact CTA.
5. **Highlights** - up to four short self-reported facts (for example, "6 years experience", "Fintech focus"). Clearly authored by the member, not presented as verified.

Phase 3 adds two content-backed sections:

6. **Experience** - role, organization, period, summary, optional link, ordered list.
7. **Services** - service title, short description, starting point or "Contact for quote", optional link to an existing Yekis gig.

Optional sections that have no content are omitted from the public page. In the builder they remain visible in the list with a clear "Hidden until content is added" state, so the freelancer is never surprised by an empty section on the live profile.

### 4.5 Portfolio upgrade

The portfolio is the centrepiece of this feature, so project content needs to grow with the presentation:

- **Media uploads:** cover image and up to five gallery images per project, with required alt text for meaningful images and an explicit decorative option for backdrops.
- **Project fields:** title, summary, full case-study description, category, role, tools/skills, completion date, outcome or result, and live project URL.
- **Case-study structure:** Problem/context, approach, result. Store as separate labelled fields rather than rich HTML. This renders consistently across templates and languages.
- **Featured project:** mark one or more projects as featured; the featured spotlight layout uses the first featured item in order.
- **Ordering:** move up/down and drag within limits; order is persisted server-side.
- **External links:** only `http(s)` URLs. The link is an outbound reference, not a contact mechanism; labels and URLs pass through the off-platform contact policy.
- **Limits:** keep the existing maximum of 20 active projects. Cap media per user (proposed: 40 images or 60 MB total in the first release) and enforce server-side.

### 4.6 Draft, preview, and publish

- Edits in the builder change the **draft** only. The live profile continues to show the last published version.
- Draft saves are debounced and carry a version number. A conflicting save from another tab returns a clear conflict and offers reload or overwrite, never silent last-write-wins.
- **Publish** validates the whole design and content references, creates an immutable revision snapshot, switches the published pointer, and notifies real-time listeners.
- **Preview as visitor** uses the draft, is owner-only, and includes a clear banner. Other viewers and anonymous visitors can never fetch the draft.
- **Reset to default** restores the default Signature template and palette in the draft. Publishing the reset remains an explicit action.
- **Version history** lists published revisions with timestamps and allows restoring one into the draft. Staff can also use revisions for moderation.

### 4.7 Content editor improvements tied to this feature

Before or alongside the builder:

- Remove the localStorage portfolio copy as a source of truth. Migrate any local-only drafts into the server once, or discard them with an explicit notice, then delete the local key.
- Replace sequential portfolio mutations with one transactional save so a partial failure cannot leave half a portfolio.
- Add image upload to the project form with drag-and-drop, preview, progress, alt text, and clear failure messages. The URL field becomes a secondary fallback only if policy approves it.

---

## 5. Technical Design

### 5.1 Architecture overview

```
                    +--------------------------------------+
                    |  Shared profile-design contract      |
                    |  schema, registries, defaults,       |
                    |  normalization, version migrations   |
                    +------------------+-------------------+
                                       |
             +-------------------------+--------------------------+
             |                                                    |
   +---------v----------+                              +----------v---------+
   |  Backend           |                              |  Frontend          |
   |  Zod validation    |                              |  Builder UI        |
   |  draft/publish API |                              |  Section registry  |
   |  revision snapshots|                              |  ThemeScope tokens |
   |  media pipeline    |                              |  Preview = Renderer|
   +---------+----------+                              +----------+---------+
             |                                                    |
   +---------v----------+                              +----------v---------+
   | ProfileDesign      |                              | ProfileRenderer    |
   | ProfileDesignRev.  |  published GET /profile ---> | ProfileRenderer    |
   | ProfileMedia       |                              | Public ProfilePage |
   | PortfolioItem ...  |                              | Builder preview    |
   +--------------------+                              +--------------------+
```

The key rule: **one renderer**. The public profile and the builder preview both consume a normalized design plus resolved profile content. There is no second "preview-only" layout implementation that can drift from production.

### 5.2 Shared design contract

Define the design schema, template and theme registries, defaults, normalization, and schema-version migrations in a shared package used by both apps (extend `packages/schemas` or add a small `packages/profile-design` workspace package).

Illustrative shape only:

```json
{
  "schemaVersion": 1,
  "templateId": "signature",
  "theme": {
    "presetId": "yekis",
    "density": "comfortable",
    "mediaShape": "soft"
  },
  "hero": {
    "variant": "split",
    "headline": "Product designer for fintech teams",
    "showAvailability": true,
    "coverMediaId": null
  },
  "layout": {
    "portfolioVariant": "grid",
    "sectionSurface": "plain"
  },
  "sections": [
    { "id": "about", "type": "about", "visible": true },
    { "id": "featured-work", "type": "portfolio", "visible": true, "options": { "featuredOnly": false } },
    { "id": "skills", "type": "skills", "visible": true },
    { "id": "highlights", "type": "highlights", "visible": true, "items": [] },
    { "id": "reviews", "type": "reviews", "visible": true }
  ]
}
```

Validation rules:

- `.strict()` objects at every level; unknown keys are rejected, not silently carried.
- IDs must exist in the registry; unknown template, theme, layout, or section type is rejected.
- Max 12 sections, max 4 highlights, bounded text lengths, bounded config size (proposed: 24 KB serialized).
- Pinned sections may accept limited options but cannot be removed, reordered ahead of identity, or hidden.
- Referenced `mediaId`, skill IDs, and portfolio item IDs are checked for ownership and active state during publish.
- All user-authored text runs through length checks and `sanitizeContactInfo`; URL fields accept `http:` and `https:` only.
- `schemaVersion` migrations run in the shared normalizer so an older stored design always loads into the current shape.

### 5.3 Data model

Use a hybrid: layout, theme, and section settings in a versioned design document; durable content stays in normalized tables and is referenced by ID.

New models:

```prisma
model ProfileDesign {
  id               String   @id @default(cuid())
  userId           String   @unique
  user             User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  schemaVersion    Int      @default(1)
  draftConfig      Json
  publishedConfig  Json?
  draftVersion     Int      @default(0)
  publishedVersion Int      @default(0)
  publishedAt      DateTime?
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt

  revisions        ProfileDesignRevision[]
}

model ProfileDesignRevision {
  id            String        @id @default(cuid())
  designId      String
  design        ProfileDesign @relation(fields: [designId], references: [id], onDelete: Cascade)
  version       Int
  config        Json
  publishedBy   String
  createdAt     DateTime      @default(now())

  @@unique([designId, version])
  @@index([designId, createdAt])
}

model ProfileMedia {
  id          String   @id @default(cuid())
  userId      String
  user        User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  storageKey  String   @unique
  kind        ProfileMediaKind
  contentType String   @db.VarChar(64)
  width       Int
  height      Int
  sizeBytes   Int
  altText     String?  @db.VarChar(160)
  isDecorative Boolean @default(false)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@index([userId, createdAt])
}
```

Additive `PortfolioItem` fields:

- `coverMediaId String?` - uploaded cover, preferred over legacy `thumbnailUrl`.
- `featured Boolean @default(false)`.
- `category String?` (bounded).
- `role String?` (bounded).
- `completedAt DateTime?` (self-reported; never labelled as platform-verified).
- `outcome String?` (bounded).
- `tools String[]` (bounded list of short strings).
- `gallery PortfolioItemMedia[]` - ordered join table between items and media rows.

Keep `thumbnailUrl` and `projectUrl` for backward compatibility. New uploads use `ProfileMedia`; existing external thumbnails still render only from allowlisted origins, and the editor warns when a URL cannot be displayed under the current CSP. Do not widen `img-src` to arbitrary hosts.

Phase 3, if Experience and Services are approved, add normalized `ProfileExperience` and `ProfileService` tables. Do not store an unbounded content tree in JSON.

Why this shape:

- The `User` row stays lean and existing auth/chat/profile selects do not grow.
- `publishedConfig = null` means "render the default Signature template", so no backfill migration is needed and existing profiles look unchanged.
- Published revisions give rollback and a stable snapshot for moderation reports.
- Media rows are owned by a user and can be deleted reliably when an item is removed or an account is erased.

### 5.4 API design

All routes use existing auth middleware; writes stay behind `requireAuth` and profile editing remains un-gated by KYC, matching the current product decision.

| Method and route | Purpose | Notes |
|---|---|---|
| `GET /api/v1/users/:userId/profile` | Existing read, extended with published design | Additive `design` field containing normalized published config or default. Draft is never returned. Existing visibility rules apply before any design or content is included |
| `GET /api/v1/users/me/profile/design` | Owner loads draft and published state | Returns draft config, published config, versions, timestamps, and revision summary |
| `PUT /api/v1/users/me/profile/design/draft` | Save draft | Body: `{ baseVersion, config }`. Optimistic concurrency; `409` on stale version; returns new version |
| `POST /api/v1/users/me/profile/design/publish` | Publish current draft | Transaction: normalize and validate, verify owned references, create revision, update published pointer and version, notify profile update. `422` with field-level errors on invalid design |
| `POST /api/v1/users/me/profile/design/reset` | Reset draft to default | Does not change the live profile until published |
| `GET /api/v1/users/me/profile/design/revisions` | List published revisions | Paginated metadata; owner and permitted staff |
| `POST /api/v1/users/me/profile/design/revisions/:version/restore` | Copy a revision into draft | Explicit publish still required |
| `PUT /api/v1/portfolio/me/items` | Transactional portfolio save | Upserts, updates, soft-deletes, and reorders up to 20 items in one transaction. Keep existing CRUD routes for compatibility |
| `POST /api/v1/portfolio/me/media` | Upload portfolio/profile image | Multipart, server validates and re-encodes, stores in object storage, returns media metadata |
| `DELETE /api/v1/portfolio/me/media/:mediaId` | Remove unused media | Refuses or detaches cleanly if referenced by a published revision |
| `GET /api/v1/profile-media/:mediaId` | Serve public profile media | Stable immutable URL for published content; unpublished media returns 404 to non-owners. Add no new external image host to CSP |

Publish is the consistency boundary. Draft saves can be frequent and cheap; publish performs full reference and content validation once and writes the revision atomically.

### 5.5 Frontend design

**Renderer extraction**

- Create `ProfileRenderer` plus section components for identity, trust strip, actions, about, portfolio, skills, highlights, reviews, and later experience/services.
- Create `ThemeScope` that maps a preset ID to scoped CSS custom properties on the profile root for both light and dark.
- Move current profile CSS into component-scoped rules under a single profile root. Preserve visual parity for the default template, using the existing geometry screenshots and theme-parity methodology as the guard.
- Renderer omits empty optional sections on public pages and automatically reorders sections around pinned blocks according to the normalized design.
- The editor preview renders the same component with `mode="preview"` and draft config, in a constrained preview container. Use container queries so the renderer responds to the preview width as well as the viewport.

**Builder state**

- Keep one reducer for design state: config, selected section, dirty flag, draft version, save status, undo/redo history (bounded, for example 30 steps).
- Reordering uses explicit move up/down buttons for keyboard and touch accessibility; pointer drag is layered on top and announces moves through a live region.
- Inspector controls are generated from the shared section/template metadata, not duplicated per template.
- Lazy-load the builder route so the public profile bundle only gains the renderer and theme styles it needs.
- All builder chrome, validation messages, empty states, and template descriptions are translated into English, Amharic, Afaan Oromoo, and Tigrinya. User-authored content stays as written.

**Responsive and accessibility**

- Preview modes: Desktop, Tablet, Mobile. Builder chrome collapses to a step flow below 1024px.
- Touch targets are at least 44x44px.
- Every palette passes AA contrast in both themes; focus rings use a token that remains visible on every surface.
- Section headings maintain a logical heading order independent of visual order.
- Images always carry width and height to prevent layout shift; above-the-fold cover images are eager with high fetch priority, the rest lazy-load.
- Motion is limited to subtle transitions and respects `prefers-reduced-motion`.

### 5.6 Media pipeline

Portfolio work is visual, so uploads are part of the MVP, not an afterthought.

- Accept JPEG, PNG, and WebP. Validate magic bytes and decode dimensions server-side, not just the declared MIME type.
- Re-encode to strip EXIF and other metadata, including GPS location, and to bound dimensions. Reject decompression bombs and oversized files (proposed: 8 MB upload limit, 5 MB stored output per image).
- Store objects under a user-scoped prefix in the existing object store, consistent with how proposal attachments are stored. Do not put image bytes in Postgres rows.
- Serve through a stable same-origin immutable URL backed by the object store, with `X-Content-Type-Options: nosniff` and long-lived caching. Use a new random media ID per upload; replacing an image creates a new ID.
- Enforce per-user media quota and upload rate limit server-side.
- On erasure, delete the object-store bytes and the media rows explicitly, and fail closed if storage deletion fails, matching the existing privacy erasure rules.

### 5.7 Security, anti-circumvention, and moderation

Custom profiles widen the content surface, so the safety model must widen with them.

**Injection and escaping**

- No HTML, CSS, or JavaScript is accepted from users anywhere in the design payload.
- User text renders as React text nodes, never `dangerouslySetInnerHTML`.
- Link URLs are parsed server-side and accepted only with `http:` or `https:`. Reject `javascript:`, `data:`, `blob:`, credentials in URLs, and obfuscated schemes.
- No user-controlled HTML attribute names, event handlers, or `style` strings. Theme values are registry IDs only.
- CSP remains unchanged: no inline script, no arbitrary image host, no third-party frames.

**Anti-circumvention**

- Extend `sanitizeContactInfo` beyond `bio` to every user-authored design field, including headline, highlights, project title/description/outcome, section labels, and link labels.
- Run contact detection on link labels and URL host/path text. Reject known chat/payment/contact hosts and direct contact handles.
- First-release CTAs are platform actions only (**Message**). External links are labeled references to work and cannot be styled as phone/email/WhatsApp/Telegram contact buttons.

**Moderation**

- Publishing stays immediate, consistent with current profile editing. Moderation is reactive through the existing report flow, now recording the published `ProfileDesignRevision` at the time of report so staff can inspect what was reported even after the freelancer edits.
- Extend the existing staff profile permission with two actions: **Unpublish custom design (revert to default)** and **View published design/revisions**, both audited with reason and actor.
- Extend report reasons if needed while keeping `MISLEADING_SKILLS` meaningful for portfolio claims. Add an optional reported section reference for triage.
- Reported media can be hidden/unpublished through the same staff action; object deletion follows the normal retention and erasure policy.

**Privacy**

- `GET /api/v1/users/me/export` includes profile design configs, revisions, portfolio additions, and media metadata.
- Account erasure deletes design rows, revisions, media rows, and stored media objects, and updates the recorded counts.
- Drafts and unpublished media are owner-only; `PRIVATE` and `PROPOSERS` visibility rules apply to every new read path, including media and portfolio items.
- Public profile responses never include draft config, revisions, media storage keys, or internal moderation fields.

### 5.8 Performance

- Keep the design document small (under 24 KB) and the public payload additive; do not duplicate portfolio content inside the design JSON.
- Public profile loads published design and content in the existing profile query; avoid per-section N+1 queries by including portfolio media and gallery in the `PortfolioItem` query.
- The default template adds no remote font request.
- Image dimensions are stored and rendered; gallery thumbnails use responsive sizes; cover image gets priority only when it is the LCP candidate.
- Budgets to verify: public profile LCP under 2.5s on a mid-tier mobile profile, CLS under 0.1, INP under 200ms, and no regression in profile API latency beyond the added rows.
- The builder is lazy-loaded; theme CSS uses variables and a small fixed stylesheet rather than generating per-user CSS.

---

## 6. Delivery Plan

Estimates assume one experienced full-stack engineer familiar with the repository, with design support for template and palette definition. They are planning ranges, not commitments.

| Phase | Scope | Key deliverables | Estimate |
|---|---|---|---|
| **Phase 0: Foundation** | Extract renderer and default template; shared design contract; Prisma models and migration; draft/publish API; transactional portfolio save; remove localStorage source of truth | Existing profile renders through the new renderer with parity. Design CRUD works with concurrency and revision snapshots. Portfolio saves atomically | 1.5-2 weeks |
| **Phase 1: Builder MVP and media** | Builder workspace; 3 templates; 6 palettes; theme scope; section reorder/visibility; hero and portfolio variants; live preview; publish/reset; media upload and serving | Freelancer can design, preview, publish, and reset a profile. Images upload and render reliably under CSP. All builder copy in 4 languages | 3 weeks |
| **Phase 2: Portfolio depth** | Expanded project fields, cover and gallery, featured project spotlight, project ordering, alt text flow, limits and quotas | Portfolio works as a real case-study showcase on every template | 1.5-2 weeks |
| **Phase 3: Hardening and launch** | Experience and Services sections if approved; staff unpublish and revision inspection; report snapshot linkage; export/erasure coverage; accessibility and theme-parity audits; visual regression across template/palette matrix; docs; staged rollout | Production-ready release behind a server capability gate, with monitoring and rollback to default template | 1.5-2 weeks |
| **Total** | | | **7.5-9 weeks** |

### Rollout strategy

1. Ship Phase 0 with no visible change. Confirm default renderer parity in light and dark at 320px, 768px, 1440px.
2. Enable the builder for internal accounts and a small freelancer cohort.
3. Publish templates and themes progressively; Signature is default, and each member keeps it until they explicitly publish another design.
4. If an issue affects a template, the server capability gate can hide that template from the builder, and staff can revert affected profiles to the default without touching their content.

---

## 7. Acceptance Criteria and Verification

### 7.1 Product acceptance

- A freelancer can open the design workspace from their profile, choose a template and palette, reorder and hide optional sections, choose layout variants, upload project images, preview at desktop/tablet/mobile, and publish.
- The published profile renders exactly as the preview did using the same content and renderer.
- A draft is never visible to another member, anonymous visitor, or search surface.
- A freelancer can reset the design or restore a prior published revision without losing content or media.
- Existing members who never open the builder see the same profile composition as before.

### 7.2 Security and privacy acceptance

- Malicious payload tests cover HTML/script strings, `javascript:` and `data:` URLs, prototype-pollution keys, unknown config keys, oversized configs, foreign media IDs, and foreign portfolio item IDs; all are rejected or neutralized server-side.
- Off-platform phone, email, Telegram, WhatsApp, and contact-link patterns are redacted or rejected across every user-authored field.
- `PRIVATE` and `PROPOSERS` profiles never return design sections, portfolio items, or media to unauthorized viewers.
- Data export contains design, revision, portfolio, and media metadata; erasure removes all of it, including object-store bytes.
- Staff unpublish and revision inspection are permission-gated and audit-logged.

### 7.3 Quality gates

- Unit tests: schema validation, registry resolution, normalization, schema migrations, URL policy, contact sanitization, builder reducer and undo/redo.
- Integration tests: draft concurrency, publish transaction and revisions, ownership checks, visibility matrix, transactional portfolio save, media upload validation, privacy export/erasure.
- Frontend tests: default renderer parity, builder interactions, preview uses draft, keyboard reorder, all four locales render.
- Visual and responsive checks: template x palette matrix in light and dark at 320px, 768px, and 1440px using the existing theme-parity screenshot and geometry comparison approach; zero horizontal overflow; touch targets at least 44px.
- Accessibility: automated checks plus manual keyboard and screen-reader pass for the builder and each template; AA contrast for every palette.
- Performance: profile page LCP, CLS, and INP budgets measured on a mobile profile with images.
- Repository gates: backend type-check, route audit, unit tests, frontend build, doc parity, lockfile parity if workspace dependencies change, and secret scan.
- Documentation updates in the same change: `SYSTEM_DESIGN.md` (profiles/portfolio module and view map), `API.md`, `DATABASE.md`, `WALKTHROUGH.md`, `COMPLETENESS_CHECKLIST.md`, `ROADMAP_ALIGNMENT.md`, and `CHANGELOG.md`, plus AI knowledge articles if user-facing answers about profile customization change.

---

## 8. Risks and Mitigations

| Risk | Why it matters | Mitigation |
|---|---|---|
| Template and theme matrix breaks layout | Three templates times six palettes times two modes times breakpoints is a large visual surface | Shared token contract, small variant set, automated geometry and screenshot parity checks, progressive template rollout |
| CSS leaks into workspace shell | Global selectors or tokens can alter unrelated screens | Scope all profile styles under a profile root; theme variables prefixed; avoid global element selectors |
| Users bypass off-platform contact rules | A portfolio builder is an attractive place for phone numbers, emails, and WhatsApp links | Central sanitizer on all fields and link labels, URL host policy, platform-only CTAs, reporting and staff unpublish |
| Abuse or misleading claims | Self-authored case studies and highlights can overstate results | Clearly label self-reported content, never present it as verified; keep reviews and verification platform-managed; reactive moderation with revision snapshot |
| Partial saves or lost work | Existing sequential portfolio save and localStorage shadow already create inconsistent state | Transactional batch save, server as single source of truth, debounced draft with version conflicts, immutable published revisions |
| Media cost and privacy | Large uploads raise storage cost; EXIF can leak location | Server re-encoding strips metadata, dimensions and size limits, per-user quota, object-store lifecycle cleanup on erasure |
| Performance regression | Large images and extra data can hurt profile load | Bounded config, lazy loading, dimensions on images, no new remote fonts, query includes to avoid N+1 |
| Localization and script rendering | Amharic and Tigrinya text is longer and needs Ethiopic-capable typography | Restrict font stacks to Ethiopic-capable fallbacks; test all templates in all four locales |
| Scope ambiguity in "change everything" | Unlimited customization can balloon into a website builder | Explicit non-goals, curated templates, phased delivery, decisions listed below |

---

## 9. Decisions Requested

1. **Audience:** Recommended: the Design workspace is available to `FREELANCER` and `BOTH` accounts; `CLIENT`-only accounts keep the standard profile editor and default view. Their profiles still render normally when viewed by others. Confirm or open it to all members.
2. **Freedom model:** Confirm the curated template/section/theme approach and reject arbitrary HTML/CSS/JS for this release.
3. **Trust layer:** Confirm that identity, verification, reviews, and primary actions cannot be hidden, and that optional sections cannot have separate per-section audiences.
4. **Portfolio media quota:** Confirm proposed limits (8 MB upload, 5 MB stored per image, 40 images or 60 MB per member) or adjust for storage budget.
5. **External project links:** Recommended: allow `http(s)` work links with off-platform contact checks, while disabling external contact/payment/chat links. Confirm.
6. **Experience and Services sections:** Recommended: defer to Phase 2/3 until the builder and media pipeline are stable. Confirm whether either is required for launch.
7. **Theme behaviour:** Recommended: every palette has light and dark variants selected by the viewer's theme, rather than letting the freelancer force one mode. Confirm.
8. **Publishing moderation:** Recommended: instant publish with reactive moderation and staff unpublish, matching current profile editing. Confirm if pre-publication review is required.

---

## 10. Recommended Next Step

Approve the direction and the decisions in Section 9, then start with **Phase 0** as a thin vertical slice: shared design contract, database models, draft/publish API, transactional portfolio save, and extraction of the existing profile into the shared renderer with visual parity. That slice is independently shippable, carries no visible product change, and de-risks every later phase.
