// Service worker: rede primeiro, cache como reserva. Assim um deploy novo
// sempre chega (módulos de versões diferentes misturados quebram o app) e,
// sem internet, a última lista vista continua abrindo.
const CACHE = "rr-v4";
const SHELL = [
  "/",
  "/css/base.css",
  "/css/controls.css",
  "/css/shell.css",
  "/css/map.css",
  "/css/lists.css",
  "/css/play.css",
  "/js/theme.js",
  "/js/main.js",
  "/js/util.js",
  "/js/data.js",
  "/js/state.js",
  "/js/filters.js",
  "/js/detail.js",
  "/js/lists.js",
  "/js/venue.js",
  "/js/leaflet-loader.js",
  "/js/views/explore.js",
  "/js/views/card.js",
  "/js/views/map.js",
  "/js/views/play.js",
  "/js/views/decide.js",
  "/js/views/decide-score.js",
  "/js/views/duel.js",
  "/js/views/plan.js",
  "/js/views/plan-day.js",
  "/js/views/plan-quiz.js",
  "/js/views/plan-score.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Só GET da própria origem; .ics é download, não precisa de cópia offline.
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // Painel interno não fica em cache (traz a chave na URL).
  // Votos da lista mudam a cada toque: sempre da rede.
  if (
    url.pathname === "/agenda.ics" ||
    url.pathname.endsWith("/status") ||
    url.pathname.startsWith("/api/listas")
  )
    return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches
          .match(req, { ignoreSearch: req.mode === "navigate" })
          .then(
            (hit) =>
              hit ??
              (req.mode === "navigate" ? caches.match("/") : Response.error()),
          ),
      ),
  );
});
