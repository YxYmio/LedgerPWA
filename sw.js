const CACHE_NAME = "ledger-pwa-v1.1.32"; // 升級版本號以強制更新

// 將本地化的第三方套件全數納入離線快取名單
const urlsToCache = [
  "./",
  "./index.html",
  "./manifest.json?v=1.1.32",
  "./styles.css",
  "./constants.js",
  "./helpers.js",
  "./reports.js",
  "./charts.js",
  "./app.js",
  "./syncService.js",
  "./worker.js",
  "./logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./lib/html5-qrcode.min.js",
  "./lib/tailwindcss.min.js",
  "./lib/chart.min.js",
  "./lib/vue.global.prod.min.js",
];

// 1. 安裝階段：將靜態資源寫入快取
self.addEventListener("install", (event) => {
  // 移除原本這裡的 self.skipWaiting(); 讓它乖乖等待前端發送更新確認指令
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log("Service Worker: 快取本地檔案中 (包含 lib 套件)");
      return cache.addAll(urlsToCache);
    }),
  );
});

// [新增] 監聽來自前端介面的更新指令
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    // 收到使用者確認後，強制新版本立即接管
    self.skipWaiting();
  }
});

// 2. 啟用階段：自動清理舊版本快取
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cacheName) => {
            if (
              cacheName !== CACHE_NAME &&
              cacheName.indexOf("ledger-pwa-") === 0
            ) {
              console.log("Service Worker: 刪除舊快取 ->", cacheName);
              return caches.delete(cacheName);
            }
          }),
        );
      })
      .then(() => self.clients.claim()),
  );
});

// 3. 攔截請求階段：Stale-While-Revalidate (快取優先，背景更新)
self.addEventListener("fetch", (event) => {
  // 外部 API 直接放行
  if (
    event.request.url.includes("googleapis.com") ||
    event.request.url.includes("accounts.google.com") ||
    event.request.url.includes("api.exchangerate-api.com") ||
    event.request.url.includes("api.allorigins.win") ||
    event.request.url.includes("corsproxy.io") ||
    event.request.url.includes("api.codetabs.com") ||
    event.request.url.includes("twse.com.tw") ||
    event.request.url.includes("tpex.org.tw") ||
    event.request.url.includes("yahoo.com") ||
    event.request.url.startsWith("chrome-extension")
  ) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (
            event.request.method === "GET" &&
            networkResponse &&
            networkResponse.ok
          ) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          if (cachedResponse) return cachedResponse;
          if (event.request.mode === "navigate") {
            const fallback = await caches.match("./index.html");
            if (fallback) return fallback;
          }
          return new Response("目前離線，且此資源尚未快取。", {
            status: 503,
            statusText: "Offline",
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        });

      // 如果有快取就立刻回傳（秒開），沒有的話才等網路
      return cachedResponse || fetchPromise;
    }),
  );
});
