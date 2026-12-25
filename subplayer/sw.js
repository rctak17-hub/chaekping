/* 자막 플레이어 서비스 워커 — 우리 사이트 파일만 다루고, 늘 새 판을 먼저 받아 옵니다(인터넷이 없을 때만 저장본).
   유튜브·oEmbed·썸네일 등 다른 출처 요청은 가로채지 않습니다. */
const CACHE = 'subplayer-web-v4';
const SHELL = ['./', './index.html', './style.css', './parser.js', './app.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL).catch(() => {})).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 네트워크 우선 — 새로 올린 파일이 바로 반영되고, 끊겼을 때만 저장본을 씁니다.
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./') : undefined)))
  );
});
