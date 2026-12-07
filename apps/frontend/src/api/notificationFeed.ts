/* ────────────────────────────────────────────���────────────────────────────
   notificationFeed.ts — one poller for GET /api/v1/notifications, shared by
   the notification bell and the sidebar activity dots.

   WHY A SHARED FEED
   Two consumers need the same records: the bell in the topbar (which shows
   the unread count and the list) and the sidebar (which shows a dot on a tab
   when something in that tab has not been looked at yet). Two pollers would
   mean two requests every fifteen seconds for one endpoint, and — worse —
   two copies of the same records that could disagree for a few seconds
   after a read.

   So the feed owns the polling, the socket subscription and the records, and
   publishes an immutable snapshot. `useSyncExternalStore` is the right
   primitive here: it reads the snapshot during render (so the first paint
   already has the records) and re-renders only when the snapshot actually
   changes identity.

   THE SNAPSHOT IDENTITY MATTERS
   `useSyncExternalStore` compares the snapshot by reference. A poll that
   returns the same records must NOT produce a new array, or every consumer
   re-renders every fifteen seconds for nothing. `sameRecords` compares the
   ids and the read flags, which are the only two things that change.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { api, type NotificationItem } from "./client";
import { appTargetFor } from "./notificationTargets";
import { realtimeSocket } from "./socket";
import { playSoundForNotificationEvent } from "../lib/soundEffects";
import { claimNotificationSound } from "../lib/notificationSoundLedger";

// Polling is the fallback, not the primary path. With a live socket a visible
// tab still reconciles every 15s (cheap, and catches a missed frame); without
// one it drops to 3s so a dropped WebSocket does not turn the bell stale. A
// hidden tab is deliberately slow: the browser push notification is the
// channel that matters there, and burning battery on polls does not help.
const POLL_VISIBLE_LIVE_MS = 15_000;
const POLL_VISIBLE_FALLBACK_MS = 3_000;
const POLL_HIDDEN_MS = 60_000;

type Listener = () => void;

let records: NotificationItem[] = [];
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;
let detachSocket: (() => void) | null = null;
let detachStatus: (() => void) | null = null;
let detachVisibility: (() => void) | null = null;
let started = false;
let inFlight = false;
let hasInitialLoad = false;
let lastConnected = false;

/** Record ids already considered for a chime, so a later poll cannot replay. */
const alertedIds = new Set<string>();

/**
 * Whether two fetched lists describe the same set of records.
 *
 * A notification row is immutable apart from `isRead`, so the id and the read
 * flag are the whole of it.
 */
function sameRecords(a: NotificationItem[], b: NotificationItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].isRead !== b[i].isRead) return false;
  }
  return true;
}

/** The current snapshot. Stable identity until the records actually change. */
export function getNotificationSnapshot(): NotificationItem[] {
  return records;
}

function rememberAlerted(id: string): void {
  alertedIds.add(id);
  if (alertedIds.size > 500) {
    const oldest = alertedIds.values().next().value;
    if (oldest) alertedIds.delete(oldest);
  }
}

/**
 * Plays at most one chime for a new record. A message notification and the
 * `chat:new_message` socket frame carry the same message id, so the shared
 * ledger lets whichever listener arrives first own the sound.
 */
function alertFor(item: NotificationItem): void {
  if (alertedIds.has(item.id)) return;
  rememberAlerted(item.id);
  const messageId =
    item.metadata && typeof item.metadata.messageId === "string"
      ? item.metadata.messageId
      : null;
  if (!claimNotificationSound(messageId ? `msg:${messageId}` : `notif:${item.id}`)) {
    return;
  }
  playSoundForNotificationEvent(item.type);
}

function pollDelay(): number {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return POLL_HIDDEN_MS;
  }
  return realtimeSocket.isConnected
    ? POLL_VISIBLE_LIVE_MS
    : POLL_VISIBLE_FALLBACK_MS;
}

function schedule(): void {
  if (!started) return;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void tick();
  }, pollDelay());
}

async function tick(): Promise<void> {
  await refresh();
  schedule();
}

async function refresh(): Promise<void> {
  // One request at a time. A slow response followed by a fast one would
  // otherwise let the older response land last and overwrite the newer
  // records — a bell that shows a read notification as unread.
  if (inFlight) return;
  inFlight = true;
  try {
    const next = await api.getNotifications();
    if (!sameRecords(next, records)) {
      if (hasInitialLoad) {
        const prevIds = new Set(records.map((item) => item.id));
        const fresh = next.filter(
          (item) => !item.isRead && !prevIds.has(item.id) && !alertedIds.has(item.id),
        );
        if (fresh.length > 0) alertFor(fresh[0]);
      }
      records = next;
      hasInitialLoad = true;
      listeners.forEach((listener) => listener());
    } else {
      hasInitialLoad = true;
    }
  } catch {
    /* Unavailable notifications must not block the workspace. The last
       successful snapshot stays on screen. */
  } finally {
    inFlight = false;
  }
}

function start(): void {
  if (started) return;
  started = true;
  lastConnected = realtimeSocket.isConnected;
  void tick();

  // Real-time: refresh instantly when the server pushes a notify:* event
  // instead of waiting for the next poll tick. The notification id is marked
  // before the refresh so the poll that follows cannot chime a second time.
  realtimeSocket.connect();
  detachSocket = realtimeSocket.onAny(({ event, data }) => {
    if (!event.startsWith("notify:")) return;
    const payload = (data ?? {}) as {
      notificationId?: string;
      messageId?: string;
    };
    if (payload.notificationId) rememberAlerted(payload.notificationId);
    const key = payload.messageId
      ? `msg:${payload.messageId}`
      : payload.notificationId
        ? `notif:${payload.notificationId}`
        : `event:${event}:${Date.now()}`;
    if (claimNotificationSound(key)) {
      playSoundForNotificationEvent(event.slice("notify:".length));
    }
    void refresh();
  });

  // Reconnecting is exactly when a poll can have been missed. Refresh at once
  // and re-arm the timer for the now-connected cadence.
  detachStatus = realtimeSocket.onStatusChange((connected) => {
    if (connected && !lastConnected) void refresh();
    lastConnected = connected;
    schedule();
  });

  const onVisibility = () => {
    if (document.visibilityState === "visible") void refresh();
    schedule();
  };
  document.addEventListener("visibilitychange", onVisibility);
  detachVisibility = () => document.removeEventListener("visibilitychange", onVisibility);
}

function stop(): void {
  started = false;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  detachSocket?.();
  detachSocket = null;
  detachStatus?.();
  detachStatus = null;
  detachVisibility?.();
  detachVisibility = null;
  hasInitialLoad = false;
  alertedIds.clear();
  // Nobody is listening, which normally means the person signed out. Drop the
  // records with the subscription: the next account must never see the
  // previous one's notifications while its first poll is still in flight.
  if (records.length > 0) records = [];
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

/** The notification records, shared by every consumer. */
export function useNotifications(enabled = true): NotificationItem[] {
  // A consumer that is not ready for notifications (a signed-out visitor)
  // must not start the poller: GET /api/v1/notifications is behind auth, and
  // a feed that polls it every fifteen seconds would fill the log with 401s.
  const subscribeWhenEnabled = useCallback(
    (listener: Listener) => (enabled ? subscribe(listener) : () => {}),
    [enabled],
  );
  return useSyncExternalStore(
    subscribeWhenEnabled,
    getNotificationSnapshot,
    getNotificationSnapshot,
  );
}

/**
 * How many unread notifications belong to each workspace view.
 *
 * The mapping is the same one the bell uses to deep-link, so the dot and the
 * link always agree: if clicking a notification takes you to the Proposals
 * tab, then an unread proposal notification is what lights the Proposals tab
 * up. A notification with no destination lights nothing up — there is nowhere
 * for the person to go, so a dot would be a promise the platform cannot keep.
 */
export function useUnreadByView(enabled = true): Record<string, number> {
  const notifications = useNotifications(enabled);
  return useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of notifications) {
      if (item.isRead) continue;
      const destination = appTargetFor(item);
      if (!destination) continue;
      counts[destination.page] = (counts[destination.page] ?? 0) + 1;
    }
    return counts;
  }, [notifications]);
}

/**
 * Applies a read to the shared snapshot straight away.
 *
 * Waiting for the next poll would leave the bell and the dot lit for up to
 * fifteen seconds after a click that visibly did something. The server is
 * still the source of truth: the next refresh reconciles the row, and a
 * failed read will light it up again rather than hiding the failure.
 */
export function markNotificationsReadLocally(ids: Iterable<string>): void {
  const targeted = new Set(ids);
  let changed = false;
  records = records.map((item) => {
    if (!targeted.has(item.id) || item.isRead) return item;
    changed = true;
    return { ...item, isRead: true };
  });
  if (changed) listeners.forEach((listener) => listener());
}

/**
 * Marks the notifications belonging to a view as read.
 *
 * Opening a section IS looking at it. That is the whole meaning of the dot:
 * "there is something here you have not looked at yet". Leaving the dot lit
 * after the person has walked into the section would make it noise, and noise
 * is how a real signal gets ignored.
 *
 * Only the notifications routed to THAT view are marked. The dot on another
 * tab means something else happened, and the person has not been there.
 */
export async function markViewNotificationsRead(
  viewOrViews: string | readonly string[],
  notifications: NotificationItem[],
): Promise<void> {
  const viewSet = new Set(
    typeof viewOrViews === "string" ? [viewOrViews] : viewOrViews,
  );
  const ids = notifications
    .filter((item) => {
      const targetPage = appTargetFor(item)?.page;
      return !item.isRead && Boolean(targetPage && viewSet.has(targetPage));
    })
    .map((item) => item.id);
  if (!ids.length) return;
  // Clear the dot on this render pass, then let the server confirm.
  markNotificationsReadLocally(ids);
  await Promise.allSettled(ids.map((id) => api.markNotificationRead(id)));
}
