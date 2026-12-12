/* 짝선 레이더 서비스 워커 — 화면·아이콘만 캐시하고 API/중계는 절대 캐시하지 않는다.
   🔐 잠금 화면(X-Radar-Gate)은 캐시하지 않고, 캐시돼 있던 앱 화면도 지운다. */
const CACHE = "radar-shell-v6";        // 2026-12-13 🆕 ⚡ C12 원터치 프리셋(짝별 금액·trail·점심 게이트) — 옛 화면 캐시 비우기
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

self.addEventListener("notificationclick", (e) => {
  // 📱 매수 체결 알림을 누르면 앱으로 돌아온다(열린 탭이 있으면 그 탭을 앞으로)
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({type: "window", includeUncontrolled: true}).then((list) => {
      for (const c of list) if ("focus" in c) return c.focus();
      if (self.clients.openWindow) return self.clients.openWindow("/");
    })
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
        const gate = !!(res && res.headers && res.headers.get("X-Radar-Gate") === "1");
        if (gate) {
          // 잠금 화면은 캐시하지 않고, 이전에 캐시해 둔 앱 화면도 지워 둔다
          caches.open(CACHE).then((c) => c.delete(req)).catch(() => {});
          return res;
        }
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("/")))
  );
});
