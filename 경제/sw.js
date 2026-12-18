// happy123bright — 앱 셸 캐싱용 최소 서비스 워커
// · API(/invest/*, /.netlify/*)는 항상 네트워크로
// · HTML 문서 및 공통 메뉴(nav.html, nav.js)는 network-first — 새 배포가 즉시 반영되도록
// · 해시 정적 자산(JS/CSS 등)은 cache-first(SWR)로 빠르게
const CACHE = "happy123bright-shell-v4";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/invest/") || url.pathname.startsWith("/.netlify/") || url.pathname.startsWith("/sd/")) return;

  const accept = req.headers.get("accept") || "";
  const isNavAsset = url.pathname.endsWith("/nav.html") || url.pathname.endsWith("/nav.js");
  const isDoc =
    req.mode === "navigate" || req.destination === "document" || accept.includes("text/html") || isNavAsset;

  if (isDoc) {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        } catch {
          const fallbackPath =
            url.pathname.startsWith("/widget") || url.pathname.endsWith("/economy.html")
              ? "/경제/economy.html"
              : "/index.html";
          return (
            (await cache.match(req)) ||
            (await cache.match(fallbackPath)) ||
            (await cache.match("/")) ||
            Response.error()
          );
        }
      })
    );
    return;
  }

  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
