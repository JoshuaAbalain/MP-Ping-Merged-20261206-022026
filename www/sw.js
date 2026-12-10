/* M.P. PING service worker — caches the app so it opens offline.
   Change VERSION whenever you edit any file listed below, so users get the update. */
const VERSION = "v5-pwa-ai-8";
const CACHE = "mpping-" + VERSION;

const ICONS = ["logo","home","home-active","clients","clients-active","history","history-active","stats","stats-active",
  "prev","next","user","search","edit","edit-active","cal","cal-teal","check","pen","bin","export","report","overdue", "notes", "notes-active"]
  .map(n => `assets/icons/${n}.svg`);

const FILES = [
  "./", "index.html", "css/style.css?v=pwa-ai-6", "js/db.js", "js/notify.js?v=web-reminders-1", "js/ai-insights.js?v=pwa-ai-7", "js/app.js?v=pwa-ai-6", "manifest.json",
  "assets/favicon.svg", "assets/icons/icon-192.png", "assets/icons/icon-512.png", "assets/icons/maskable-512.png", "assets/icons/apple-touch-icon.png","assets/icons/notes.svg",
"assets/icons/notes-active.svg",
  ...ICONS
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([...new Set(FILES)]))); 
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("mpping-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", e => { if (e.data === "skipWaiting") self.skipWaiting(); });

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  // Never cache AI requests or serve a stale API response.
  if (req.method !== "GET" || url.pathname.startsWith("/api/")) return;

  // Google Fonts live on another origin: cache them so the font also works offline
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.open(CACHE).then(c => c.match(req).then(hit =>
        hit || fetch(req).then(res => { c.put(req, res.clone()); return res; })
      ))
    );
    return;
  }
  if (url.origin !== location.origin) return;   // leave every other site alone

  // Opening the app: try the network first so updates show up, fall back to the cached page when offline
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then(res => {                                   // keep the offline copy of index.html fresh too
          if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put("index.html", copy)).catch(() => {})); }
          return res;
        })
        .catch(() => caches.match("index.html"))
    );
    return;
  }
  // Everything else: cached copy first (fast + offline), and refresh it in the background
  e.respondWith(
    caches.match(req).then(hit => {
      const fresh = fetch(req).then(res => {
        if (res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
        return res;
      }).catch(() => hit || Response.error());
      e.waitUntil(fresh.then(() => {}));
      return hit || fresh;
    })
  );
});
