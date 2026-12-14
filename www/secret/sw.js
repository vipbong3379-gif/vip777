/* 시크릿 (Secret) — Service Worker
 * 전략: 앱 셸(index/css/js/manifest/아이콘)과 PDF.js 엔진을 미리 캐시하고,
 *       이 범위(/vip777/secret/) 안의 GET 요청은 캐시 우선으로 돌려줍니다.
 *       → 비행기 모드·오프라인에서도 앱이 열리고 PDF까지 열립니다.
 * 다른 앱(lotto·city·island 등)의 경로는 이 워커 범위 밖이라 손대지 않습니다.
 *
 * 파일은 VERSION 쿼리로 받아 두어, GitHub Pages 의 10분 HTTP 캐시에 걸려
 * 새 버전이 묵은 채로 캐시되는 일을 막습니다. (앱을 고칠 때 VERSION 을 올리세요)
 */
const VERSION = '1.0.2';
const CACHE = 'secret-v' + VERSION;
const SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js'
];
const ASSETS = SHELL.map((p) => p + (p.indexOf('?') >= 0 ? '&' : '?') + 'v=' + VERSION);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('secret-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) {
        // 백그라운드 갱신은 브라우저 HTTP 캐시를 건너뛰고 네트워크에서 받아 둡니다.
        fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then((res) => {
          if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
        }).catch(() => {});
        return hit;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
