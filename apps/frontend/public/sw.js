// Yekis push-only service worker.
//
// No fetch handler: the app shell is delivered by the server/Vite and must
// not be cached by a second layer. This worker's whole job is to display a
// Web Push payload and focus the tab a click points at.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function safeTarget(value) {
  try {
    const url = new URL(typeof value === "string" ? value : "/", self.location.origin);
    if (url.origin !== self.location.origin) return `${self.location.origin}/`;
    return url.href;
  } catch {
    return `${self.location.origin}/`;
  }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "Yekis";
  const target = safeTarget(payload.url || payload.data?.url);
  const tag = payload.tag || "yekis-update";
  const options = {
    body: payload.body || "You have a new update.",
    icon: payload.icon || "/favicon/android-chrome-192x192.png",
    badge: payload.badge || "/favicon/favicon-32x32.png",
    tag,
    renotify: true,
    data: { ...(payload.data || {}), url: target },
    timestamp: Date.now(),
    actions: [
      { action: "open", title: "Open" },
      { action: "dismiss", title: "Dismiss" },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "dismiss") return;

  const target = safeTarget(event.notification.data?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        try {
          await client.navigate(target);
        } catch {
          // Some browsers refuse navigate() on an uncontrolled client; it is
          // already focused on the app, which is the useful half.
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
