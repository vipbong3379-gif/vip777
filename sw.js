/* AI 다중 회의실 & 단톡방 — Service Worker
 * 전략
 *  - 앱 셸(index.html, manifest, 아이콘): 캐시 우선 + 백그라운드 갱신
 *  - 외부 AI API (api.openai.com, generativelanguage.googleapis.com 등): 손대지 않고 네트워크로 그대로 통과
 *  - 오프라인에서 앱을 열면 캐시된 index.html을 돌려줍니다.
 */
const CACHE_NAME = 'ai-meeting-room-shell-v1';
const SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .catch(() => { /* 일부 파일이 없어도 설치는 계속 진행 */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // GET 이외(채팅 전송 등)는 서비스 워커가 가로채지 않습니다.
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // 외부 도메인(AI API, 키 발급 링크 등)은 네트워크 전용.
  if (url.origin !== self.location.origin) return;

  // 페이지 이동 요청: 캐시된 index.html로 먼저 응답하고, 온라인이면 갱신.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')))
    );
    return;
  }

  // 앱 셸 정적 파일: 캐시 우선 + 백그라운드 갱신(stale-while-revalidate).
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
