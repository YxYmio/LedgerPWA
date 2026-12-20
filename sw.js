const CACHE_NAME = "ledger-pwa-v1.1.123";
const VERSION = "1.1.123";
// 原子 precache：全部成功才安裝接管，任一失敗舊版繼續供應，避免 index/app 混版。
const urlsToCache = [
  "./index.html",
  "./manifest.json?v=" + VERSION,
  "./styles.css?v=" + VERSION,
  "./constants.js?v=" + VERSION,
  "./helpers.js?v=" + VERSION,
  "./reports.js?v=" + VERSION,
  "./charts.js?v=" + VERSION,
  "./app.js?v=" + VERSION,
  "./syncService.js?v=" + VERSION,
  "./worker.js?v=" + VERSION,
  "./logo.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./lib/tailwindcss.min.js",
  "./lib/vue.global.prod.min.js",
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(urlsToCache.map((u) => new Request(u, { cache: "reload" }))))
      // 不自動 skipWaiting：新版下載完成後由頁面顯示「新版已準備好」，使用者點更新才接管。
  );
});
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
// QR / Chart 大型函式庫不 precache：首次使用才載入並 runtime 快取（stale-while-revalidate），之後可離線。
const RUNTIME_CACHE = "ledger-pwa-runtime-v1";
const LAZY_LIBS = ["/lib/html5-qrcode.min.js", "/lib/chart.min.js"];
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME && n !== RUNTIME_CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});
const CORE = ["/index.html","/manifest.json","/styles.css","/constants.js","/helpers.js","/reports.js","/charts.js","/app.js","/syncService.js","/worker.js"];
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || /googleapis\.com|accounts\.google\.com|exchangerate-api|allorigins|corsproxy|codetabs|twse\.com\.tw|tpex\.org\.tw|yahoo\.com|finmindtrade/.test(request.url) || request.url.startsWith("chrome-extension")) return;
  const url = new URL(request.url);
  const scope = new URL(self.registration.scope).pathname;
  let path = url.pathname;
  if (scope !== "/" && path.indexOf(scope) === 0) path = "/" + path.slice(scope.length);
  const isCore = request.mode === "navigate" || CORE.indexOf(path) >= 0;
  if (LAZY_LIBS.indexOf(path) >= 0) {
    event.respondWith((async () => {
      const runtime = await caches.open(RUNTIME_CACHE);
      const cachedLib = await runtime.match(request);
      const network = fetch(request).then((net) => {
        if (net && net.ok) runtime.put(request, net.clone());
        return net;
      }).catch(() => null);
      if (cachedLib) { event.waitUntil(network); return cachedLib; }
      const net = await network;
      if (net) return net;
      return new Response("目前離線，且此函式庫尚未快取。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (request.mode === "navigate") {
      const idx = await cache.match("./index.html");
      if (idx) return idx;
    }
    // 只查本版本快取、精確 URL（含 ?v=），絕不 ignoreSearch 抓到舊版檔案混版。
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const net = await fetch(request, { cache: isCore ? "no-cache" : "default" });
      if (net && net.ok && url.origin === self.location.origin) cache.put(request, net.clone());
      return net;
    } catch (e) {
      if (request.mode === "navigate") {
        const idx = await cache.match("./index.html");
        if (idx) return idx;
      }
      return new Response("目前離線，且此資源尚未快取。", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  })());
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow("./index.html");
    }),
  );
});
