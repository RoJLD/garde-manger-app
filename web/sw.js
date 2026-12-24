// Garde-manger's service worker, from the hub's app kit (PWA piece, hub-apps ADR-028): the app shell from its cache, so the
// installed app opens offline; the API (/api/, /auth/) is never cached here: what the page writes offline goes to the
// kit's outbox (/kit/outbox.js), replayed once the network is back. The kit's server serves this file no-cache, so a
// new shell reaches the installed app. Raise VERSION with any change of SHELL; add the page's own files to SHELL.
// It also shows the app's notifications (Web Push, hub-apps ADR-038): the push and notificationclick handlers below.
const VERSION = "garde-manger-shell-v1";
const OFFLINE = "/offline.html";
const SHELL = ["/", "/index.html", "/app.js", OFFLINE, "/manifest.webmanifest", "/icons/icon.svg", "/icons/icon-192.png", "/devkit/devkit.js", "/ui/tokens.css", "/ui/base.css", "/kit/push.js"];
const NEVER = ["/api/", "/auth/"];

self.addEventListener("install", (event) => {
  // Each file on its own: a shell still installs when one is missing (the icons before install.ps1 drew them).
  event.waitUntil(
    caches
      .open(VERSION)
      .then((c) => Promise.all(SHELL.map((url) => c.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || NEVER.some((p) => url.pathname.startsWith(p))) return;
  // The network first (a fresh page when online), kept for later; the cache when offline; a page then falls back to
  // the cached shell, else the offline page.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => {
          if (hit) return hit;
          if (req.mode !== "navigate") return Response.error();
          return caches.match("/").then((page) => page || caches.match(OFFLINE)).then((page) => page || Response.error());
        }),
      ),
  );
});

// Web Push (hub-apps ADR-038): the server's message shown as a notification, the app's icon on it; none is ever made
// up here. The server sends { title, body, url, tag } (@hub/web-kit/push's notify); a message with the same tag
// replaces the last one.
self.addEventListener("push", (event) => {
  let m;
  try {
    m = event.data ? event.data.json() : {};
  } catch {
    m = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(m.title || "garde-manger", {
      body: m.body || "",
      tag: m.tag || "garde-manger",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: m.url || "/" },
    }),
  );
});

// A tap opens the app where the message points (its own origin only), in a window already open when there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === self.location.origin);
      if (open) return open.focus().then((c) => (c && "navigate" in c ? c.navigate(url) : c));
      return self.clients.openWindow(url);
    }),
  );
});
