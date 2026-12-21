import type { WorkspaceView } from "./workspaceNavigation";

/**
 * Canonical, shareable workspace URLs.
 *
 * The marketing site owns the bare hash routes (#/faq, #/fees, ...), so the
 * signed-in workspace lives under its own /app namespace. Keeping the two
 * namespaces apart means a marketing page can never shadow a workspace view
 * and a reload always knows which shell to restore.
 */
export const WORKSPACE_ROUTE_PREFIX = "/app";

export interface WorkspaceRouteState {
  view: WorkspaceView;
  jobsTab?: "jobs" | "proposals";
  contractsTab?: "overview" | "payments" | "disputes";
}

const ROUTE_MAP: Record<string, WorkspaceRouteState> = {
  "/app/overview": { view: "overview" },
  "/app/jobs": { view: "jobs", jobsTab: "jobs" },
  "/app/jobs/proposals": { view: "jobs", jobsTab: "proposals" },
  "/app/gigs": { view: "gigs" },
  "/app/gigs/orders": { view: "gig-orders" },
  "/app/my-gigs": { view: "my-gigs" },
  // `/app/orders` is the deep link every `gig-*` order notification and the
  // sidebar's Orders entry produce. The Services shell's My-orders tab is the
  // screen that now shows them, so the path resolves to `gig-orders` instead of
  // to a view the shell no longer renders.
  "/app/orders": { view: "gig-orders" },
  "/app/contracts": { view: "contracts", contractsTab: "overview" },
  "/app/contracts/payments": { view: "contracts", contractsTab: "payments" },
  "/app/contracts/disputes": { view: "contracts", contractsTab: "disputes" },
  "/app/wallet": { view: "wallet" },
  "/app/chat": { view: "chat" },
  "/app/verification": { view: "verification" },
  "/app/settings": { view: "settings" },
  "/app/profile": { view: "profile" },
  "/app/profile/edit": { view: "profile-edit" },
  "/app/profile/studio": { view: "profile-studio" },
};

export function workspacePathForRoute(
  view: WorkspaceView,
  jobsTab: "jobs" | "proposals" = "jobs",
  contractsTab: "overview" | "payments" | "disputes" = "overview",
): string {
  if (view === "jobs" || view === "proposals") {
    return jobsTab === "proposals" || view === "proposals"
      ? "/app/jobs/proposals"
      : "/app/jobs";
  }
  if (view === "contracts" || view === "escrow" || view === "cases") {
    const tab =
      view === "escrow" ? "payments" : view === "cases" ? "disputes" : contractsTab;
    return tab === "payments"
      ? "/app/contracts/payments"
      : tab === "disputes"
        ? "/app/contracts/disputes"
        : "/app/contracts";
  }
  // `orders` reads back as `gig-orders` (see ROUTE_MAP), so the writer must
  // emit the same path the reader resolves; falling through would produce
  // `/app/orders` → `gig-orders`, and a reload would then disagree with the
  // URL the navigation just wrote.
  if (view === "orders") return "/app/gigs/orders";
  // `profile-edit` must not fall through to `/app/profile-edit`: the reader
  // below only knows `/app/profile/edit`, so the writer and the reader would
  // disagree and a reload would land on an unknown path.
  if (view === "profile-edit") return "/app/profile/edit";
  if (view === "profile-studio") return "/app/profile/studio";
  return `/app/${view}`;
}

/** Returns the workspace route encoded in a hash pathname, if any. */
export function resolveWorkspaceRoute(pathname: string): WorkspaceRouteState | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return ROUTE_MAP[normalized] ?? null;
}

/** True when the current hash points at the signed-in workspace namespace. */
export function isWorkspacePath(pathname: string): boolean {
  return pathname === WORKSPACE_ROUTE_PREFIX || pathname.startsWith(`${WORKSPACE_ROUTE_PREFIX}/`);
}

/** Reads the current hash pathname without depending on React context. */
export function currentHashPathname(): string {
  if (typeof window === "undefined") return "/";
  const raw = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  if (!raw) return "/";
  const query = raw.indexOf("?");
  const path = query === -1 ? raw : raw.slice(0, query);
  return path.startsWith("/") ? path : `/${path}`;
}

/**
 * Reads one query parameter from the current hash route.
 *
 * Order receipts are deep-linked as `#/app/gigs/orders?orderId=...`, so the
 * query half of the hash - not `window.location.search`, which belongs to the
 * document - is where that id lives.
 */
export function currentHashParam(name: string): string | null {
  if (typeof window === "undefined") return null;
  const raw = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const query = raw.indexOf("?");
  if (query === -1) return null;
  return new URLSearchParams(raw.slice(query)).get(name);
}

/** True when the page is the password-reset form, path- or hash-based. */
export function isPasswordResetLocation(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.pathname === "/reset-password") return true;
  return currentHashPathname() === "/reset-password";
}

/**
 * Reads a reset token from either URL shape the product has shipped:
 *   /reset-password?token=...   (the email template)
 *   #/reset-password?token=...  (hash links already in inboxes)
 */
export function readPasswordResetToken(): string | null {
  if (typeof window === "undefined") return null;
  if (window.location.pathname === "/reset-password") {
    const pathToken = new URLSearchParams(window.location.search).get("token");
    if (pathToken) return pathToken;
  }
  const raw = window.location.hash.startsWith("#")
    ? window.location.hash.slice(1)
    : window.location.hash;
  const queryIndex = raw.indexOf("?");
  if (queryIndex === -1) return null;
  const path = raw.slice(0, queryIndex);
  if (path !== "/reset-password") return null;
  return new URLSearchParams(raw.slice(queryIndex)).get("token");
}