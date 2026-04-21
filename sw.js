const CACHE_NAME = 'home-inventory-v1';
const CACHE_FILES = [
  './',
  './index.html',
  './manifest.json',
  './js/sheets.js',
  './js/notify.js',
  './js/app.js',
];

// ============================================================
// インストール：静的ファイルをキャッシュ
// ============================================================
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(CACHE_FILES))
  );
  self.skipWaiting();
});

// ============================================================
// アクティベート：古いキャッシュを削除
// ============================================================
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// ============================================================
// フェッチ：キャッシュ優先（Google API は常にネットワーク）
// ============================================================
self.addEventListener('fetch', event => {
  const url = event.request.url;

  // Google API・認証系は必ずネットワークを使う
  if (url.includes('googleapis.com') || url.includes('accounts.google.com')) {
    event.respondWith(fetch(event.request));
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => {
      return cached || fetch(event.request).then(response => {
        // 成功したレスポンスはキャッシュに追加
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      });
    }).catch(() => {
      // オフライン時はキャッシュ版を返す
      return caches.match('./index.html');
    })
  );
});

// ============================================================
// 通知スケジュール管理
// ============================================================
const scheduledTimers = new Map();

self.addEventListener('message', event => {
  if (event.data?.type === 'SCHEDULE_NOTIFICATION') {
    const { key, notifyAt, title, body, tag } = event.data.payload;

    // 既存のタイマーをクリア
    if (scheduledTimers.has(key)) {
      clearTimeout(scheduledTimers.get(key));
    }

    const delay = notifyAt - Date.now();
    if (delay <= 0) return;

    const timerId = setTimeout(() => {
      self.registration.showNotification(title, {
        body,
        tag,
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        vibrate: [200, 100, 200],
        requireInteraction: false,
      });
      scheduledTimers.delete(key);
    }, delay);

    scheduledTimers.set(key, timerId);
  }
});

// ============================================================
// 通知クリック：アプリを前面に出す
// ============================================================
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const existing = list.find(c => c.url.includes('index.html') && 'focus' in c);
      if (existing) return existing.focus();
      return clients.openWindow('./index.html');
    })
  );
});