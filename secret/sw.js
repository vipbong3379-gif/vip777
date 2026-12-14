/* 시크릿 (Secret) — Service Worker
 * 전략: 앱 셸(index/css/js/manifest/아이콘)과 PDF.js 엔진을 설치 때 미리 받아 두고,
 *       이 범위(/vip777/secret/) 안의 GET 요청은 캐시 우선으로 돌려줍니다.
 *       → 비행기 모드·오프라인에서도 앱이 열리고 PDF까지 열립니다.
 * 다른 앱(lotto·city·island 등)의 경로는 이 워커 범위 밖이라 손대지 않습니다.
 *
 * 미리 받을 때는 cache:'reload' 로 HTTP 캐시를 건너뛰어, GitHub Pages 의 10분 캐시에
 * 걸려 묵은 파일이 캐시되는 일을 막습니다. 앱을 고칠 때는 VERSION 을 올려 배포하세요.
 */
const VERSION = '1.0.3';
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

function abs(p) { return new URL(p, self.registration.scope).href; }
function cleanKey(url) {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  return u.href;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (p) => {
      const res = await fetch(new Request(abs(p), { cache: 'reload', credentials: 'same-origin' }));
      if (!res || !res.ok) throw new Error('precache failed: ' + p);
      await c.put(cleanKey(abs(p)), res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('secret-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match(abs('./index.html')).then((hit) => hit || fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then(async (res) => {
        if (res && res.ok) {
          const c = await caches.open(CACHE);
          await c.put(abs('./index.html'), res.clone());
        }
        return res;
      }))
    );
    return;
  }

  event.respondWith(
    caches.match(cleanKey(req.url)).then((hit) => {
      if (hit) {
        // 백그라운드 갱신 — HTTP 캐시를 건너뛰고 네트워크에서 새 사본을 받아 둡니다.
        fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then(async (res) => {
          if (res && res.ok) {
            const c = await caches.open(CACHE);
            await c.put(cleanKey(req.url), res);
          }
        }).catch(() => {});
        return hit;
      }
      return fetch(req).then(async (res) => {
        if (res && res.ok) {
          const c = await caches.open(CACHE);
          await c.put(cleanKey(req.url), res.clone());
        }
        return res;
      }).catch(() => caches.match(abs('./index.html')));
    })
  );
});
