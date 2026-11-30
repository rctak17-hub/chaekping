/*
 * 우리달력 웹앱 서비스 워커.
 * - 앱 껍데기(HTML·아이콘·매니페스트)만 캐시해, 전파가 약해도 화면은 뜨게 한다.
 * - 서버(Apps Script)·날씨(Open-Meteo) 응답은 절대 캐시하지 않는다(항상 최신).
 * - 화면(HTML)은 네트워크 우선: 새 버전이 올라오면 다음 실행에 바로 반영된다.
 */
var CACHE = 'ourcal-web-v2';
var SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(SHELL).catch(function () { /* 일부 실패해도 설치는 계속 */ });
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
        return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // 서버·날씨는 그대로 지나보낸다

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(new URL('./index.html', self.location.href).href, copy); });
        return res;
      }).catch(function () {
        return caches.match(new URL('./index.html', self.location.href).href).then(function (hit) {
          return hit || caches.match(new URL('./', self.location.href).href);
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});

/* 새 채팅 알림을 누르면 앱을 앞으로 올리고 채팅 탭으로 보낸다. */
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = new URL('./?tab=chat', self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.registration.scope) !== 0) continue;
        return c.focus().then(function (client) {
          if (client && client.postMessage) client.postMessage({ type: 'ourcal-open-chat' });
          return client;
        });
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return null;
    })
  );
});
