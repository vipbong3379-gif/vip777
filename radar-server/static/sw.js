/* 짝선 레이더 서비스 워커 — 화면·아이콘만 캐시하고 API/중계는 절대 캐시하지 않는다. */
const CACHE = "radar-shell-v1";
const SHELL = ["/", "/manifest.json", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;                       // POST(스캔·백테스트)는 손대지 않는다
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // 외부 API는 그대로
  if (url.pathname.startsWith("/api/") || url.pathname === "/health" ||
      url.pathname === "/chart" || url.pathname === "/sw.js") return;

  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("/")))
  );
});
