// Shows reminders. Nothing is cached, so the app is always the latest version.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown with the default text */ }
  e.waitUntil(self.registration.showNotification(m.title || "ארנק השוברים", {
    body: m.body || "יש שובר שעומד לפוג", icon: "icons/192.png", tag: m.tag, lang: "he", dir: "rtl",
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((c) => c[0] ? c[0].focus() : self.clients.openWindow("./")));
});
