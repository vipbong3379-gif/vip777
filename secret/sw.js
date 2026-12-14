/* 시크릿 (Secret) — Service Worker
 * 전략: 앱 셸(index/css/js/manifest/아이콘)과 PDF.js 엔진을 설치 때 미리 받아 두고,
 *       이 범위(/vip777/secret/) 안의 GET 요청은 캐시 우선으로 돌려줍니다.
 *       → 비행기 모드·오프라인에서도 앱이 열리고 PDF까지 열립니다.
 * 다른 앱(lotto·city·island 등)의 경로는 이 워커 범위 밖이라 손대지 않습니다.
 *
 * 중요: 캐시를 찾을 때 반드시 이 앱의 캐시(CACHE) 안에서만 찾습니다.
 *       caches.match() 로 전체 캐시를 뒤지면, 같은 사이트의 다른 앱(/vip777/sw.js)이
 *       예전에 담아 둔 /secret/ 사본이 먼저 잡혀 옛 버전이 계속 나올 수 있습니다.
 *
 * 미리 받을 때는 cache:'reload' 로 HTTP 캐시를 건너뛰어, GitHub Pages 의 10분 캐시에
 * 걸려 묵은 파일이 캐시되는 일을 막습니다. 앱을 고칠 때는 VERSION 을 올려 배포하세요.
 */
const VERSION = '1.0.6';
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
async function cacheMatch(url) {
  const c = await caches.open(CACHE);
  return c.match(cleanKey(url));
}
async function cachePut(url, res) {
  const c = await caches.open(CACHE);
  await c.put(cleanKey(url), res);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (p) => {
      const url = abs(p);
      const res = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
      if (!res || !res.ok) throw new Error('precache failed: ' + p);
      await c.put(cleanKey(url), res);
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
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const hit = await cacheMatch(abs('./index.html'));
      if (hit) return hit;
      try {
        const res = await fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }));
        if (res && res.ok) await cachePut(abs('./index.html'), res.clone());
        return res;
      } catch (e) {
        return (await cacheMatch(abs('./index.html'))) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const hit = await cacheMatch(req.url);
    if (hit) {
      // 백그라운드 갱신 — HTTP 캐시를 건너뛰고 네트워크에서 새 사본을 받아 둡니다.
      fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }))
        .then((res) => { if (res && res.ok) return cachePut(req.url, res); })
        .catch(() => {});
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok) await cachePut(req.url, res.clone());
      return res;
    } catch (e) {
      return (await cacheMatch(abs('./index.html'))) || Response.error();
    }
  })());
});
