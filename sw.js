const CACHE_NAME = "ledger-pwa-v1.1.53"; // 升級版本號以強制更新

// 核心檔案使用版本參數，避免瀏覽器 HTTP cache 或舊 Service Worker 長期供應舊程式。
const urlsToCache = [
  "./",
  "./index.html",
  "./manifest.json?v=1.1.53",
  "./styles.css?v=1.1.53",
  "./constants.js?v=1.1.53",
  "./helpers.js?v=1.1.53",
  "./reports.js?v=1.1.53",
  "./charts.js?v=1.1.53",
  "./app.js?v=1.1.53",
  "./syncService.js?v=1.1.53",
  "./worker.js?v=1.1.53",
  "./logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./lib/html5-qrcode.min.js",
  "./lib/tailwindcss.min.js",
  "./lib/chart.min.js",
  "./lib/vue.global.prod.min.js",
];

const CORE_PATHS = new Set([
  "/",
  "/index.html",
  "/manifest.json",
  "/styles.css",
  "/constants.js",
  "/helpers.js",
  "/reports.js",
  "/charts.js",
  "/app.js",
  "/syncService.js",
  "/worker.js",
]);

const isCoreRequest = (request) => {
  if (request.mode === "navigate") return true;
  const url = new URL(request.url);
  const scopePath = new URL(self.registration.scope).pathname;
  let path = url.pathname;
  if (scopePath !== "/" && path.indexOf(scopePath) === 0) {
    path = "/" + path.slice(scopePath.length);
  }
  return CORE_PATHS.has(path);
};

const putInCache = async (request, response) => {
  if (!response || !response.ok || request.method !== "GET") return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response.clone());
};

const offlineResponse = async (request) => {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  if (request.mode === "navigate") {
    const fallback = await caches.match("./index.html");
    if (fallback) return fallback;
  }
  return new Response("目前離線，且此資源尚未快取。", {
    status: 503,
    statusText: "Offline",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};

// 1. 安裝階段：將靜態資源寫入快取；等待前端確認後才接管。
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(urlsToCache)),
  );
});

// 前端確認更新後，強制新版本立即接管。
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// 2. 啟用階段：只清理本 App 的舊版本快取。
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((cacheName) => {
            if (
              cacheName !== CACHE_NAME &&
              cacheName.indexOf("ledger-pwa-") === 0
            ) {
              return caches.delete(cacheName);
            }
            return undefined;
          }),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// 3. 核心程式 cache-first：開啟不等待網路，背景再更新快取。
// 新版部署由前端 update check 發現 waiting worker 後提示套用，不擋開啟。
// 第三方 lib、圖示等靜態資源維持 stale-while-revalidate。
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    request.url.includes("googleapis.com") ||
    request.url.includes("accounts.google.com") ||
    request.url.includes("api.exchangerate-api.com") ||
    request.url.includes("api.allorigins.win") ||
    request.url.includes("corsproxy.io") ||
    request.url.includes("api.codetabs.com") ||
    request.url.includes("twse.com.tw") ||
    request.url.includes("tpex.org.tw") ||
    request.url.includes("yahoo.com") ||
    request.url.startsWith("chrome-extension")
  ) {
    return;
  }

  if (isCoreRequest(request)) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
        const revalidate = fetch(request, { cache: "no-cache" })
          .then(async (networkResponse) => {
            await putInCache(request, networkResponse);
            return networkResponse;
          })
          .catch(() => cachedResponse || offlineResponse(request));
        if (cachedResponse) {
          // 背景更新快取，不擋本次開啟；waitUntil 確保 SW 不被提前回收。
          event.waitUntil(revalidate.catch(() => {}));
          return cachedResponse;
        }
        return revalidate;
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then(async (networkResponse) => {
          await putInCache(request, networkResponse);
          return networkResponse;
        })
        .catch(() => cachedResponse || offlineResponse(request));
      return cachedResponse || fetchPromise;
    }),
  );
});
