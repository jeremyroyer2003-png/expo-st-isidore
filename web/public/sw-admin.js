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

// ---------- Page Scanner hors ligne (billetterie) ----------
// La page /admin/scanner et ses fichiers (JS, CSS, polices) sont gardés dans le cellulaire à chaque visite avec réseau.
// Sans réseau, la page s'ouvre quand même depuis cette copie; les autres pages de l'admin y renvoient.
const CACHE_PAGES = "expo-admin-pages-v1";
const CACHE_FICHIERS = "expo-admin-fichiers-v1";

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Fichiers du site : leur nom change à chaque version, on peut garder la copie
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/fonts/")) {
    e.respondWith(caches.open(CACHE_FICHIERS).then(async (c) => {
      const copie = await c.match(req);
      if (copie) return copie;
      const r = await fetch(req);
      if (r.ok) c.put(req, r.clone());
      return r;
    }));
    return;
  }

  // Navigation dans l'admin : le réseau d'abord; sans réseau, la copie de la page Scanner
  if (req.mode === "navigate" && url.pathname.startsWith("/admin")) {
    e.respondWith((async () => {
      try {
        const r = await fetch(req);
        if (url.pathname === "/admin/scanner" && r.ok && !r.redirected) {
          const copie = r.clone();
          caches.open(CACHE_PAGES).then((c) => c.put("/admin/scanner", copie));
        }
        return r;
      } catch (erreur) {
        const copie = await caches.match("/admin/scanner");
        if (!copie) throw erreur;
        return url.pathname === "/admin/scanner" ? copie : Response.redirect(new URL("/admin/scanner", self.location.origin).href, 302);
      }
    })());
  }
});
