// === BROWSER PUSH NOTIFICATIONS ===
//
// The service worker is deliberately cache-free: this app's Vite build
// already fingerprints assets, and a caching worker is a second, invisible
// deployment layer that strands users on an old shell. It exists only to
// receive a push and route a click.
import { api } from "../api/client";

export type PushState =
  | "unsupported"
  | "unconfigured"
  | "blocked"
  | "available"
  | "subscribed";

let registrationPromise: Promise<ServiceWorkerRegistration> | null = null;
let syncedThisSession = false;

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!isPushSupported()) {
    return Promise.reject(new Error("PUSH_UNSUPPORTED"));
  }
  if (!registrationPromise) {
    registrationPromise = navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then(() => navigator.serviceWorker.ready)
      .catch((err) => {
        registrationPromise = null;
        throw err;
      });
  }
  return registrationPromise;
}

/** VAPID keys are base64url; PushManager wants bytes. */
function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  // Explicit ArrayBuffer keeps the value assignable to PushSubscriptionOptions
  // under TypeScript 5.7+, where Uint8Array<ArrayBufferLike> is not a BufferSource.
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function getPushState(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "available";
  const subscription = await currentSubscription();
  return subscription ? "subscribed" : "available";
}

export async function enablePushNotifications(): Promise<PushState> {
  if (!isPushSupported()) throw new Error("PUSH_UNSUPPORTED");
  const config = await api.getPushConfig();
  if (!config.enabled || !config.publicKey) {
    throw new Error("PUSH_NOT_CONFIGURED");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") return "blocked";

  const registration = await registerServiceWorker();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    } catch (err) {
      // A subscription created under an older VAPID key cannot be reused;
      // discard it and try once with the current server key.
      if ((err as DOMException)?.name !== "InvalidStateError") throw err;
      const stale = await registration.pushManager.getSubscription();
      if (stale) await stale.unsubscribe();
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }
  }

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error("PUSH_SUBSCRIPTION_INCOMPLETE");
  }
  await api.subscribePush({
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  });
  return "subscribed";
}

export async function disablePushNotifications(): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  const subscription = await currentSubscription();
  if (subscription) {
    await api.unsubscribePush(subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe().catch(() => false);
  }
  return "available";
}

export async function sendTestPush(): Promise<void> {
  await api.sendTestPush();
}

/**
 * Repairs the server row for an existing browser subscription after login.
 * Permission can only be requested from a user gesture, so this never prompts;
 * it just re-registers an already-granted device (a cleared server database
 * must not silently stop push until the user finds the settings toggle).
 */
export async function syncPushSubscription(): Promise<void> {
  if (syncedThisSession || !isPushSupported()) return;
  if (Notification.permission !== "granted") return;
  try {
    // Wait for the registration rather than racing main.tsx's boot-time
    // register(): a missing registration at this instant must not mean push
    // stays unrepaired for the whole session.
    const registration = await registerServiceWorker();
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      syncedThisSession = true;
      return;
    }
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
    await api.subscribePush({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    syncedThisSession = true;
  } catch {
    // A failed repair is not worth a toast; the settings toggle still works.
  }
}
