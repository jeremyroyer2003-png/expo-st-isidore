// Service worker de l'admin installée comme application : reçoit les avis (Web Push) et ouvre la bonne page.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { titre: "Expo admin", corps: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.titre || "Expo admin", {
    body: d.corps || "",
    icon: "/images/admin-icone-192.png",
    // Petit icône de la barre d'état (Android) : silhouette blanche sur fond transparent, sinon un carré blanc
    badge: "/images/admin-badge-96.png",
    tag: d.etiquette || d.url || "expo-admin",
    renotify: true,
    data: { url: d.url || "/admin" },
  }));
});

// Toucher l'avis ouvre la page de la demande (ou ramène l'application déjà ouverte dessus)
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/admin", self.location.origin).href;
  e.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const f of fenetres) {
      if (new URL(f.url).pathname.startsWith("/admin") && "focus" in f) {
        await f.focus();
        if ("navigate" in f) await f.navigate(url);
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
