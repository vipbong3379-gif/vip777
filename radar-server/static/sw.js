/* 짝선 레이더 서비스 워커 — 화면·아이콘만 캐시하고 API/중계는 절대 캐시하지 않는다.
   🔐 잠금 화면(X-Radar-Gate)은 캐시하지 않고, 캐시돼 있던 앱 화면도 지운다. */
const CACHE = "radar-shell-v48";        // 2026-12-19 🌙 종가베팅 Z-종가 조건 교체(등락 4~12% · 거래대금 1.0배 단독) 안내 문구 · 2026-12-19 👁️ 읽기 전용 뷰어 모드 — 읽기 전용 키(rk_…)로 화면 입장(조회 전용·조작 불가 배너) · 2026-12-19 🔐 읽기 전용 공유 키(꼼꼼이 등) 관리 UI — 발급·폐기·접속 기록 · 2026-12-18 🧪 가상투자 추적 (엔진 C · D) — 엔진 D(79종목 제외 + RVI·MACD) 추가 · 선택 탭(실주문 0)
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

self.addEventListener("push", (e) => {
  // 📲 매수·익절·손절·장마감 청산 체결 — 직접 확인/지우기 전까지 알림창에 남긴다
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) {
    try { d = {body: e.data ? e.data.text() : ""}; } catch (_) { d = {}; }
  }
  const title = d.title || "📡 짝선 레이더";
  const opts = {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: d.tag || "radar-trade",
    renotify: true,
    requireInteraction: true,          // 👆 확인할 때까지 사라지지 않는다
    silent: false,
    data: {url: d.url || "/", ts: d.ts || 0},
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", (e) => {
  // 📱 알림을 누르면 앱으로 돌아온다(열린 탭이 있으면 그 탭을 앞으로)
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(
    self.clients.matchAll({type: "window", includeUncontrolled: true}).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          if (c.navigate && target !== "/") { try { c.navigate(target); } catch (_) {} }
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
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
