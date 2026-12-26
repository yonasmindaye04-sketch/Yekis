import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("OPS Support Desk queue + case workspace design alignment & IME-safe composer", () => {
  const supportDeskSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/SupportDesk.tsx"),
    "utf8",
  );
  const opsCss = fs.readFileSync(
    path.resolve(__dirname, "../src/styles/ops-console.css"),
    "utf8",
  );
  const opsConsoleSrc = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/OpsConsole.tsx"),
    "utf8",
  );

  it("renders a queue page with heading, four KPI cards, search and status/assignment selects", () => {
    expect(supportDeskSrc).toContain("Support Desk");
    expect(supportDeskSrc).toContain("Open tickets");
    expect(supportDeskSrc).toContain("Waiting over 24h");
    expect(supportDeskSrc).toContain("Longest wait");
    expect(supportDeskSrc).toContain("Unassigned");
    expect(supportDeskSrc).toContain("Since last week");
    expect(supportDeskSrc).toContain('placeholder="Search subject or requester email…"');
    expect(supportDeskSrc).toContain("All statuses");
    expect(supportDeskSrc).toContain("All assignments");
  });

  it("renders a queue table with Subject, Requester, Status, Date, Waiting and per-row Review", () => {
    expect(supportDeskSrc).toContain("Subject");
    expect(supportDeskSrc).toContain("Requester");
    expect(supportDeskSrc).toContain("Status");
    expect(supportDeskSrc).toContain("Date");
    expect(supportDeskSrc).toContain("Waiting");
    expect(supportDeskSrc).toContain("Review");
  });

  it("renders a case page with breadcrumb, subject, Open/waiting labels and Close ticket button", () => {
    expect(supportDeskSrc).toContain("Support Desk");
    expect(supportDeskSrc).toContain("Open");
    expect(supportDeskSrc).toContain("Client awaiting reply since");
    expect(supportDeskSrc).toContain("Close ticket");
    expect(supportDeskSrc).toContain("Still owed to the client");
    expect(supportDeskSrc).toContain("Requester");
    expect(supportDeskSrc).toContain("Assigned to");
    expect(supportDeskSrc).toContain("Unassigned");
    expect(supportDeskSrc).toContain("Send reply");
    expect(supportDeskSrc).toContain("support-card support-conversation");
    expect(supportDeskSrc).toContain("support-card support-requester");
    expect(supportDeskSrc).toContain("support-page support-case-page");
  });

  it("gives the case page an explicit back-to-queue option", () => {
    expect(supportDeskSrc).toContain("ArrowLeft");
    expect(supportDeskSrc).toContain("support-back-link");
    expect(supportDeskSrc).toContain("Back to Support Desk");
    expect(supportDeskSrc.match(/Back to Support Desk/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(supportDeskSrc).toMatch(/href="#support"[\s\S]{0,200}closeCase\(\)/);
  });

  it("keeps queue rows single-line and table columns fixed so the whole queue fits without horizontal scroll", () => {
    expect(supportDeskSrc).not.toContain("support-queue-snippet");
    expect(supportDeskSrc).not.toContain("support-queue-name");
    expect(supportDeskSrc).toContain("formatQueueDate");
    expect(supportDeskSrc).toContain("support-queue-subject");
    expect(supportDeskSrc).toContain("support-queue-email");
    expect(opsCss).toMatch(/\.ops-root \.support-queue \.tbl\s*\{[^}]*table-layout:\s*fixed;/);
    expect(opsCss).toMatch(/\.ops-root \.support-queue-subject\s*\{[^}]*text-overflow:\s*ellipsis;/);
    expect(opsCss).toMatch(/\.ops-root \.support-queue-email\s*\{[^}]*text-overflow:\s*ellipsis;/);
    expect(opsCss).toContain(".ops-root .support-queue .tbl th:nth-child(6) { width: 124px; }");
    expect(opsCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.ops-root \.support-queue \.support-queue-subject,[\s\S]*?white-space:\s*normal;/);
  });

  it("keeps one set of bubble and composer rules after dropping the legacy Support Desk layout", () => {
    expect((opsCss.match(/\.ops-root \.support-bubble-sender\s*\{/g) ?? []).length).toBe(1);
    expect((opsCss.match(/\.ops-root \.support-composer-send-btn\s*\{/g) ?? []).length).toBe(1);
    expect(opsCss).not.toContain(".ops-root .support-workspace");
    expect(opsCss).not.toContain(".ops-root .support-composer-section");
    expect(opsCss).not.toContain(".ops-root .support-thread-item");
  });

  it("stores deep-linked tickets, supports All statuses filtering, and resets internal notes on open", () => {
    const opsApiSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/opsApi.ts"),
      "utf8",
    );
    const chatServiceSrc = fs.readFileSync(
      path.resolve(__dirname, "../../backend/src/modules/chat/chat.service.ts"),
      "utf8",
    );
    expect(supportDeskSrc).toContain("focusedConversation");
    expect(supportDeskSrc).toContain("setFocusedConversation(conv)");
    expect(supportDeskSrc).toContain('status: scope || "ALL"');
    expect(opsApiSrc).toContain('status: status || "ALL"');
    expect(chatServiceSrc).toContain('params?.sort === "waiting" && !params?.conversationId');
    expect(chatServiceSrc).toContain("b.waiting.minutes - a.waiting.minutes");
  });

  it("uses IME-safe Enter-to-submit inside a native <form> and a single RefreshCw", () => {
    expect(supportDeskSrc).toContain("e.nativeEvent.isComposing || e.keyCode === 229");
    expect(supportDeskSrc).toContain("<form");
    expect(supportDeskSrc).toContain('type="submit"');
    const refreshCount = (supportDeskSrc.match(/<RefreshCw\b/g) ?? []).length;
    expect(refreshCount).toBe(1);
  });

  it("keeps realtime socket + polling fallback, focusId deep link, claim/status and internal notes", () => {
    expect(supportDeskSrc).toContain("realtimeSocket");
    expect(supportDeskSrc).toContain("setInterval");
    expect(supportDeskSrc).toContain("focusId");
    expect(supportDeskSrc).toContain("claimConversation");
    expect(supportDeskSrc).toContain("setConversationStatus");
    expect(supportDeskSrc).toContain("Internal note (staff only)");
  });

  it("defines theme-invariant support-page CSS with inline-size container queries", () => {
    expect(opsCss).toContain(".ops-root .support-page");
    expect(opsCss).toContain("container-type: inline-size");
    expect(opsCss).toContain("container-name: support-page");
    expect(opsCss).toContain("@container support-page");
    expect(opsCss).toContain(".ops-root .support-kpi-grid");
    expect(opsCss).toContain(".ops-root .support-kpi-band");
    expect(opsCss).toContain(".ops-root .support-kpi-value");
    expect(opsCss).toContain(".ops-root .support-delta");
    expect(opsCss).toContain(".ops-root .support-toolbar");
    expect(opsCss).toContain(".ops-root .support-queue");
    expect(opsCss).toContain(".ops-root .support-case-grid");
    expect(opsCss).toContain(".ops-root .support-composer-sticky");
    expect(opsCss).toContain(".ops-root .support-internal-toggle");
  });

  it("keeps the restored emerald console stylesheet and drops the neutral rebrand layer", () => {
    expect(opsConsoleSrc).not.toContain("ops-rebrand.css");
    expect(
      fs.existsSync(path.resolve(__dirname, "../src/styles/ops-rebrand.css")),
    ).toBe(false);
    expect(opsCss).toContain("--ops-primary: var(--color-primary");
    expect(opsCss).toContain("--ops-primary-soft: var(--color-primary-light");
    expect(opsCss).not.toContain("Shadcn console layer");
    expect(opsCss).toContain(".ops-root .btn.btn-icon");
    expect(opsCss).toContain(".ops-root .tbl td.cell-wrap");
    expect(opsCss).toContain(".ops-root .sh-kpi-trigger");
    expect(opsCss).toContain(".ops-root .empty .empty-title");
    expect(opsCss).toContain(".ops-root .retention-card");
    expect(opsCss).toContain(".ops-root .retention-fill");
  });

  it("uses theme-safe colour overrides only (no layout changes in theme blocks)", () => {
    // The support KPI band tints are colour-only overrides of a shared geometry.
    expect(opsCss).toContain(".ops-root .support-kpi-band-warn");
    expect(opsCss).toContain(".ops-root .support-kpi-band-danger");
    expect(opsCss).toContain(".ops-root .support-kpi-band-violet");
    expect(opsCss).toContain(".ops-root .support-kpi-band-success");
    expect(opsCss).toContain(".ops-root .support-kpi-band-info");
    expect(opsCss).toContain("color-mix(in srgb, var(--tone-warning-edge) 16%, var(--ops-panel))");
    expect(opsCss).toContain("color-mix(in srgb, var(--tone-danger-edge) 16%, var(--ops-panel))");
    expect(opsCss).toContain("color-mix(in srgb, var(--tone-accent-edge) 16%, var(--ops-panel))");
    expect(opsCss).toContain("color-mix(in srgb, var(--tone-success-edge) 16%, var(--ops-panel))");
    expect(opsCss).toContain("color-mix(in srgb, var(--tone-info-edge) 16%, var(--ops-panel))");
    // Search icon is positioned relative to its wrapper, not the page.
    expect(opsCss).toMatch(/\.ops-root \.support-search\s*\{[^}]*position:\s*relative;/);
    // Conversation and Requester panels keep full card geometry.
    expect(opsCss).toMatch(/\.ops-root \.support-conversation\s*\{[^}]*border:\s*1px solid/);
    expect(opsCss).toMatch(/\.ops-root \.support-requester\s*\{[^}]*border:\s*1px solid/);
    // Status indicators use bold text only — no border or background pill (rule.md §2).
    expect(opsCss).not.toMatch(/\.ops-root \.support-status-open\s*\{[^}]*background:/);
    expect(opsCss).not.toMatch(/\.ops-root \.support-status-closed\s*\{[^}]*background:/);
  });
});
