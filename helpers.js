// 取得本地時區的 YYYY-MM-DD，解決 new Date().toISOString() 的時區偏移陷阱
let __uniqueIdCounter = 0;
const makeUniqueId = (prefix) => {
  __uniqueIdCounter = (__uniqueIdCounter + 1) % 1000000;
  let rand = "";
  try { rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, "").substring(0, 12) : ""; } catch (e) {}
  if (!rand) rand = Math.random().toString(36).substring(2, 12);
  return String(prefix || "id_") + Date.now().toString(36) + "_" + __uniqueIdCounter.toString(36) + rand;
};
const normalizeStockSymbol = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, "");
const rawStockSymbol = (s) => normalizeStockSymbol(s).replace(/\.(TWO|TW)$/i, "");
const getLocalISODate = (d = new Date()) => {
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().split("T")[0];
};

// 匯入／雲端資料防原型污染：遞迴移除危險鍵，不改變其他資料格式。
const sanitizePrototypeKeys = (value, seen) => {
  if (!value || typeof value !== "object") return value;
  const visited = seen || new WeakSet();
  if (visited.has(value)) return value;
  visited.add(value);
  if (Array.isArray(value)) {
    value.forEach((item) => sanitizePrototypeKeys(item, visited));
    return value;
  }
  ["__proto__", "constructor", "prototype"].forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(value, key)) delete value[key];
  });
  Object.keys(value).forEach((key) => sanitizePrototypeKeys(value[key], visited));
  return value;
};

const formatNumber = (num) => {
  let n = Number(num);
  return isNaN(n)
    ? "0"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
};

const b64EncodeUnicode = (str) => {
  try {
    // 使用 URL-safe Base64，避免 +、/、= 在分享連結中被誤解析。
    return btoa(
      encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (match, p1) =>
        String.fromCharCode("0x" + p1),
      ),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  } catch (e) {
    return "";
  }
};

const b64DecodeUnicode = (str) => {
  try {
    // 同時相容新版 URL-safe Base64 與舊版一般 Base64 分享連結。
    // 舊連結中的 + 經 URL 解析後可能變成空白，因此一併還原。
    let normalized = String(str || "")
      .replace(/\s/g, "+")
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    while (normalized.length % 4 !== 0) normalized += "=";
    return decodeURIComponent(
      Array.prototype.map
        .call(
          atob(normalized),
          (c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2),
        )
        .join(""),
    );
  } catch (e) {
    return "{}";
  }
};

// 分帳分享連結 v3：成員/分類字典 + 日期偏移 + deflate 壓縮；舊版連結仍可讀取。
const bytesToBase64Url = (bytes) => {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunkSize),
    );
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
};

const base64UrlToBytes = (str) => {
  let normalized = String(str || "")
    .replace(/\s/g, "+")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  while (normalized.length % 4 !== 0) normalized += "=";
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const encodeSharedPayload = async (payload) => {
  const json = JSON.stringify(payload);
  let bytes;
  try {
    bytes =
      typeof TextEncoder === "function"
        ? new TextEncoder().encode(json)
        : base64UrlToBytes(b64EncodeUnicode(json));
  } catch (e) {
    return (payload && payload[0] === 3 ? "3u." : "1.") + b64EncodeUnicode(json);
  }
  try {
    if (typeof CompressionStream === "function") {
      const stream = new Blob([bytes])
        .stream()
        .pipeThrough(new CompressionStream("deflate-raw"));
      const compressed = new Uint8Array(
        await new Response(stream).arrayBuffer(),
      );
      return (payload && payload[0] === 3 ? "3." : "2.") + bytesToBase64Url(compressed);
    }
  } catch (e) {
    // 壓縮失敗時使用未壓縮精簡格式，確保分享仍可使用。
  }
  return (payload && payload[0] === 3 ? "3u." : "1.") + bytesToBase64Url(bytes);
};

const decodeSharedPayload = async (str) => {
  const value = String(str || "");
  if (value.indexOf("2.") === 0 || value.indexOf("3.") === 0) {
    const bytes = base64UrlToBytes(value.substring(2));
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const text = await new Response(stream).text();
    return JSON.parse(text);
  }
  if (value.indexOf("1.") === 0 || value.indexOf("3u.") === 0) {
    const encoded = value.substring(value.indexOf("3u.") === 0 ? 3 : 2);
    if (typeof TextDecoder !== "function") {
      return JSON.parse(b64DecodeUnicode(encoded));
    }
    const bytes = base64UrlToBytes(encoded);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  // 舊版物件格式連結。
  return JSON.parse(b64DecodeUnicode(value));
};

const fetchWithTimeout = async (url, options = {}, timeout = 5000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
};

// 股票外部 API 共用保護：快取、in-flight 去重、402/429 立即停止與冷卻。
// 限流後不再換 proxy/endpoint 繼續打；一般失敗也只做有限次退避嘗試。
const StockApiUtils = (() => {
  const inFlight = new Map();
  const cacheKey = "ledger_stock_api_cache_v1";
  const cooldownKey = "ledger_stock_api_cooldown_v1";
  const safeStorage = (provided) => {
    if (provided) return provided;
    try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (e) { return null; }
  };
  const readJson = (storage, key, fallback) => {
    try {
      const raw = storage && storage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (e) { return fallback; }
  };
  const writeJson = (storage, key, value) => {
    try { if (storage) storage.setItem(key, JSON.stringify(value)); } catch (e) {}
  };
  const retryAfterMs = (response, now) => {
    try {
      const raw = response && response.headers && response.headers.get
        ? response.headers.get("Retry-After") : "";
      if (!raw) return 0;
      const seconds = Number(raw);
      if (isFinite(seconds) && seconds > 0) return seconds * 1000;
      const at = Date.parse(raw);
      return isFinite(at) && at > now ? at - now : 0;
    } catch (e) { return 0; }
  };
  const proxyRoutes = (url) => [
    "https://api.allorigins.win/raw?url=" + encodeURIComponent(url),
    "https://api.codetabs.com/v1/proxy/?quest=" + encodeURIComponent(url),
    "https://corsproxy.io/?url=" + encodeURIComponent(url),
  ];
  const fetchJson = (url, options) => {
    const opts = options || {};
    const scope = String(opts.scope || "stock");
    const dedupeKey = scope + "|" + url;
    if (inFlight.has(dedupeKey)) return inFlight.get(dedupeKey);
    const task = (async () => {
      const storage = safeStorage(opts.storage);
      const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
      const sleep = typeof opts.sleep === "function"
        ? opts.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const fetchFn = typeof opts.fetchFn === "function"
        ? opts.fetchFn : (route) => fetchWithTimeout(route, { headers: opts.headers || {} }, opts.timeout || 6000);
      const ttlMs = Math.max(0, Number(opts.ttlMs) || 0);
      const cache = readJson(storage, cacheKey, {});
      const startNow = nowFn();
      // 修剪：7 天以上或超過 200 筆的舊條目移除，避免快取無限成長。
      let pruned = false;
      Object.keys(cache).forEach((key) => {
        const entry = cache[key];
        if (!entry || typeof entry !== "object" || startNow - (Number(entry.at) || 0) > 7 * 24 * 60 * 60 * 1000) { delete cache[key]; pruned = true; }
      });
      const cacheKeys = Object.keys(cache).sort((a, b) => (Number(cache[a].at) || 0) - (Number(cache[b].at) || 0));
      while (cacheKeys.length > 200) { delete cache[cacheKeys.shift()]; pruned = true; }
      if (pruned) writeJson(storage, cacheKey, cache);
      const cached = cache[url] && typeof cache[url] === "object" ? cache[url] : null;
      const negativeTtlMs = opts.negativeTtlMs === undefined ? 5 * 60 * 1000 : Math.max(0, Number(opts.negativeTtlMs) || 0);
      if (cached && cached.negative && negativeTtlMs === 0) {
        delete cache[url];
        writeJson(storage, cacheKey, cache);
      }
      if (cached && cached.negative && negativeTtlMs > 0 && startNow - (Number(cached.at) || 0) < negativeTtlMs) {
        return { ok: false, error: "unavailable", data: cached.data, cached: true, stale: false, negative: true, status: 200, retryAfterMs: 0 };
      }
      if (cached && !cached.negative && ttlMs > 0 && startNow - (Number(cached.at) || 0) < ttlMs) {
        return { ok: true, data: cached.data, cached: true, stale: false, status: 200 };
      }
      const cooldowns = readJson(storage, cooldownKey, {});
      const cooldown = cooldowns[scope] && typeof cooldowns[scope] === "object" ? cooldowns[scope] : {};
      if ((Number(cooldown.until) || 0) > startNow) {
        const actualRateLimit = cooldown.reason === "rate_limited";
        return {
          ok: false, error: actualRateLimit ? "rate_limited" : "cooldown",
          status: actualRateLimit ? (Number(cooldown.status) || 429) : 0,
          retryAfterMs: Number(cooldown.until) - startNow,
          data: cached ? cached.data : null, cached: !!cached, stale: !!cached,
        };
      }
      const routes = Array.isArray(opts.routes) && opts.routes.length
        ? opts.routes : proxyRoutes(url);
      let sawNotFound = false;
      let sawTimeout = false;
      let sawProxyRateLimit = false;
      let lastStatus = 0;
      // 只有呼叫端標示的直連路線可判定來源限流；代理回 402/429
      // 可能是代理本身額度/封鎖，不能觸發 FinMind 冷卻或跳過備援。
      const authoritativeRouteCount = opts.authoritativeRouteCount === undefined
        ? routes.length : Math.max(0, Math.min(routes.length, Number(opts.authoritativeRouteCount) || 0));
      for (let i = 0; i < routes.length; i++) {
        if (i > 0) await sleep(Math.min(2000, 500 * Math.pow(2, i - 1)));
        try {
          const response = await fetchFn(routes[i]);
          lastStatus = Number(response && response.status) || 0;
          const rateLimitStatuses = Array.isArray(opts.rateLimitStatuses) && opts.rateLimitStatuses.length
            ? opts.rateLimitStatuses.map(Number) : [429];
          if (rateLimitStatuses.indexOf(lastStatus) >= 0 && i >= authoritativeRouteCount) {
            sawProxyRateLimit = true;
            continue;
          }
          if (rateLimitStatuses.indexOf(lastStatus) >= 0) {
            const failures = (Number(cooldown.failures) || 0) + 1;
            const fallback = Math.min(60 * 60 * 1000, 5 * 60 * 1000 * Math.pow(3, failures - 1));
            const waitMs = Math.max(retryAfterMs(response, nowFn()), fallback);
            cooldowns[scope] = { until: nowFn() + waitMs, failures: failures, reason: "rate_limited", status: lastStatus };
            writeJson(storage, cooldownKey, cooldowns);
            return {
              ok: false, error: "rate_limited", status: lastStatus, retryAfterMs: waitMs,
              data: cached ? cached.data : null, cached: !!cached, stale: !!cached,
            };
          }
          if (!response || !response.ok) {
            if (lastStatus === 404) sawNotFound = true;
            continue;
          }
          let data = await response.json();
          // FinMind 可能以 HTTP 200 包裝 status:402/429；必須視為限流，
          // 不能當成空資料負快取，否則會立即失敗且訊息誤導。
          const payloadStatus = data && typeof data === "object" && !Array.isArray(data) ? Number(data.status) || 0 : 0;
          if (rateLimitStatuses.indexOf(payloadStatus) >= 0 && i >= authoritativeRouteCount) {
            sawProxyRateLimit = true;
            continue;
          }
          if (rateLimitStatuses.indexOf(payloadStatus) >= 0) {
            const failures = (Number(cooldown.failures) || 0) + 1;
            const fallback = Math.min(60 * 60 * 1000, 5 * 60 * 1000 * Math.pow(3, failures - 1));
            const waitMs = Math.max(retryAfterMs(response, nowFn()), fallback);
            cooldowns[scope] = { until: nowFn() + waitMs, failures: failures, reason: "rate_limited", status: payloadStatus };
            writeJson(storage, cooldownKey, cooldowns);
            return { ok: false, error: "rate_limited", status: payloadStatus, retryAfterMs: waitMs, data: cached ? cached.data : null, cached: !!cached, stale: !!cached };
          }
          if (payloadStatus >= 400) { lastStatus = payloadStatus; continue; }
          const rawEmpty = !data || (Array.isArray(data.data) && data.data.length === 0) || (Array.isArray(data) && data.length === 0);
          if (typeof opts.transform === "function") data = opts.transform(data);
          if (typeof opts.validate === "function" && !opts.validate(data)) {
            if (rawEmpty) sawNotFound = true;
            if (rawEmpty && negativeTtlMs > 0) {
              cache[url] = { at: nowFn(), data: data, negative: true };
              writeJson(storage, cacheKey, cache);
            }
            continue;
          }
          const isEmptyData = rawEmpty || (data && data.found === false);
          if (!isEmptyData || negativeTtlMs > 0) {
            cache[url] = { at: nowFn(), data: data, negative: isEmptyData };
            writeJson(storage, cacheKey, cache);
          } else if (cache[url]) {
            delete cache[url];
            writeJson(storage, cacheKey, cache);
          }
          if (cooldowns[scope]) {
            delete cooldowns[scope];
            writeJson(storage, cooldownKey, cooldowns);
          }
          return { ok: !isEmptyData, error: isEmptyData ? "unavailable" : undefined, negative: isEmptyData, data: data, cached: false, stale: false, status: lastStatus || 200 };
        } catch (e) {
          // 網路/CORS/JSON 失敗只換下一條有限路線，並在迴圈開頭退避。
          if (e && (e.name === "AbortError" || e.name === "TimeoutError")) sawTimeout = true;
        }
      }
      const cooldownOnUnavailable = opts.cooldownOnUnavailable !== false;
      if (cooldownOnUnavailable) {
        const failures = (Number(cooldown.failures) || 0) + 1;
        cooldowns[scope] = { until: nowFn() + 60 * 1000, failures: failures, reason: sawNotFound ? "not_found" : "unavailable" };
        writeJson(storage, cooldownKey, cooldowns);
      }
      return {
        ok: false, error: sawTimeout ? "timeout" : (sawNotFound ? "not_found" : "unavailable"), negative: negativeTtlMs > 0 && !!(cache[url] && cache[url].negative),
        status: lastStatus || 0, proxyRateLimited: sawProxyRateLimit, retryAfterMs: cooldownOnUnavailable ? 60 * 1000 : 0,
        data: cached ? cached.data : null, cached: !!cached, stale: !!cached,
      };
    })();
    inFlight.set(dedupeKey, task);
    task.then(
      () => inFlight.delete(dedupeKey),
      () => inFlight.delete(dedupeKey),
    );
    return task;
  };
  const clearNegativeCache = (match, providedStorage) => {
    const storage = safeStorage(providedStorage);
    const cache = readJson(storage, cacheKey, {});
    let changed = false;
    Object.keys(cache).forEach((key) => {
      if (cache[key] && cache[key].negative && (!match || key.indexOf(String(match)) >= 0)) {
        delete cache[key];
        changed = true;
      }
    });
    if (changed) writeJson(storage, cacheKey, cache);
    return changed;
  };
  return { fetchJson: fetchJson, proxyRoutes: proxyRoutes, clearNegativeCache: clearNegativeCache };
})();

// 支援非自然月的計費週期推算邏輯
const getCurrentBillingPeriod = (dateStr, startDay = 1) => {
  const parsed = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d = parsed
    ? new Date(Number(parsed[1]), Number(parsed[2]) - 1, Number(parsed[3]))
    : dateStr ? new Date(dateStr) : new Date();
  const safeStartDay = Math.min(31, Math.max(1, Math.floor(Number(startDay)) || 1));
  const clampedStart = (year, monthIndex) => {
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    return new Date(year, monthIndex, Math.min(safeStartDay, lastDay));
  };
  const iso = (value) =>
    value.getFullYear() + "-" +
    String(value.getMonth() + 1).padStart(2, "0") + "-" +
    String(value.getDate()).padStart(2, "0");
  let start = clampedStart(d.getFullYear(), d.getMonth());
  if (d < start) start = clampedStart(d.getFullYear(), d.getMonth() - 1);
  const nextStart = clampedStart(start.getFullYear(), start.getMonth() + 1);
  const end = new Date(nextStart.getFullYear(), nextStart.getMonth(), nextStart.getDate() - 1);
  return { startDate: iso(start), endDate: iso(end) };
};


// 信用卡帳單週期：billing_day 為結帳日，payment_due_day 為繳費日。
// 繳費日大於結帳日為同月，否則次月；月底日期自動 clamp（例 31 日遇 2 月）。
const getCreditCardCycle = (account, transactions, accounts, todayStr) => {
  if (!account || account.type !== "Liability") return null;
  const billingDay = Math.floor(Number(account.billing_day));
  if (!isFinite(billingDay) || billingDay < 1 || billingDay > 31) return null;
  const dueDayRaw = Math.floor(Number(account.payment_due_day));
  const paymentDueDay =
    isFinite(dueDayRaw) && dueDayRaw >= 1 && dueDayRaw <= 31 ? dueDayRaw : null;
  const parseDate = (value) => {
    const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  };
  const iso = (d) =>
    d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
  const clampedDate = (year, monthIndex, day) => {
    const last = new Date(year, monthIndex + 1, 0).getDate();
    return new Date(year, monthIndex, Math.min(day, last));
  };
  const addDays = (d, days) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  const today = parseDate(todayStr) || new Date();
  today.setHours(0, 0, 0, 0);
  let close = clampedDate(today.getFullYear(), today.getMonth(), billingDay);
  if (today < close) close = clampedDate(today.getFullYear(), today.getMonth() - 1, billingDay);
  const previousClose = clampedDate(close.getFullYear(), close.getMonth() - 1, billingDay);
  const nextClose = clampedDate(close.getFullYear(), close.getMonth() + 1, billingDay);
  const closeStr = iso(close);
  const todayIso = iso(today);
  let statementAmount = 0;
  let paidAmount = 0;
  let refundAdjustment = 0;
  const accountById = {};
  (accounts || []).forEach((a) => { if (a && a.id) accountById[a.id] = a; });
  (transactions || []).forEach((tx) => {
    if (!tx || !tx.date || tx.date > todayIso) return;
    let debitToCard = 0;
    let creditToCard = 0;
    (tx.debits || []).forEach((d) => {
      if (d && d.account_id === account.id) debitToCard += Number(d.amount) || 0;
    });
    (tx.credits || []).forEach((c) => {
      if (c && c.account_id === account.id) creditToCard += Number(c.amount) || 0;
    });
    if (tx.date <= closeStr) statementAmount += creditToCard - debitToCard;
    // 結帳後還款：借記信用卡，且貸方含資產帳戶（轉帳還款）。
    // 退款通常貸記費用科目，不計為繳款，避免誤判已繳。
    if (tx.date > closeStr && debitToCard > 0) {
      const paidFromAsset = (tx.credits || []).some((c) => {
        const source = c ? accountById[c.account_id] : null;
        return source && source.type === "Asset";
      });
      if (paidFromAsset) paidAmount += debitToCard;
      else if (tx.is_refund) refundAdjustment += debitToCard;
    }
  });
  // 瘦身切點若落在結帳日之後，期初分錄日期會晚於結帳日，單看保留明細會把本期應繳算成 0。
  // 期初分錄保存結轉當下的帳單快照；只在本期結帳日時套用，下一期期初餘額已自然納入累計。
  let rolloverStatement = null;
  let rolloverPaid = 0;
  (transactions || []).forEach((tx) => {
    if (!tx || !tx.is_rollover_opening || !Array.isArray(tx.rollover_credit_statements)) return;
    if (!tx.date || tx.date <= closeStr) return;
    tx.rollover_credit_statements.forEach((item) => {
      if (!item || item.account_id !== account.id || item.close_date !== closeStr) return;
      rolloverStatement = (rolloverStatement || 0) + (Number(item.statement_amount) || 0);
      rolloverPaid += Number(item.paid_amount) || 0;
    });
  });
  if (rolloverStatement !== null) {
    statementAmount = rolloverStatement;
    paidAmount += rolloverPaid;
  }
  statementAmount = Math.max(0, statementAmount);
  const remainingAmount = Math.max(0, statementAmount - paidAmount - refundAdjustment);
  let dueDate = null;
  let daysUntilDue = null;
  if (paymentDueDay) {
    const dueMonthOffset = paymentDueDay > billingDay ? 0 : 1;
    dueDate = clampedDate(close.getFullYear(), close.getMonth() + dueMonthOffset, paymentDueDay);
    daysUntilDue = Math.round((dueDate - today) / 86400000);
  }
  const isPaid = statementAmount > 0 && remainingAmount <= 0.005;
  const isOverdue = !!(dueDate && remainingAmount > 0.005 && daysUntilDue < 0);
  const isDueSoon = !!(dueDate && remainingAmount > 0.005 && daysUntilDue >= 0 && daysUntilDue <= 7);
  return {
    accountId: account.id,
    accountName: account.name || "",
    billingDay: billingDay,
    paymentDueDay: paymentDueDay,
    periodStart: iso(addDays(previousClose, 1)),
    periodEnd: closeStr,
    closeDate: closeStr,
    nextCloseDate: iso(nextClose),
    currentPeriodStart: iso(addDays(close, 1)),
    dueDate: dueDate ? iso(dueDate) : "",
    daysUntilDue: daysUntilDue,
    statementAmount: statementAmount,
    paidAmount: paidAmount,
    refundAdjustment: refundAdjustment,
    remainingAmount: remainingAmount,
    isPaid: isPaid,
    isOverdue: isOverdue,
    isDueSoon: isDueSoon,
    needsReminder: isOverdue || isDueSoon,
  };
};

const splitBillCalculator = (totalAmount, peopleCount, isPayer = true) => {
  if (peopleCount <= 1)
    return { personalAmount: totalAmount, receivableAmount: 0 };
  const perPerson = Math.round(totalAmount / peopleCount);
  const receivable = isPayer ? totalAmount - perPerson : 0;
  return { personalAmount: perPerson, receivableAmount: receivable };
};

// ==========================================
// 全新 Lightsplit 群組結算引擎 (AA 演算法)
// ==========================================

// 1. 計算群組內每位成員的淨結餘 (代墊總額 - 應分擔總額)
const calculateNetBalances = (records, members) => {
  let balances = {};
  (members || []).forEach((m) => {
    let name = String((m && m.name) || m || "").trim();
    if (name && balances[name] === undefined) balances[name] = 0;
  });
  const ensureMember = (name) => {
    let key = String(name || "").trim();
    if (!key) return "";
    if (balances[key] === undefined) balances[key] = 0;
    return key;
  };

  (records || []).forEach((record) => {
    if (!record) return;
    // 加上代墊金額 (視為債權增加)
    let payer = ensureMember(record.payer);
    if (payer) balances[payer] += Math.round(Number(record.amount) || 0);
    // 扣除應分攤金額 (視為債務增加)
    (record.splits || []).forEach((split) => {
      let member = ensureMember(split && split.member);
      if (member) balances[member] -= Math.round(Number(split.amount) || 0);
    });
  });
  return balances;
};

// 2. 貪婪演算法：計算最佳化結算矩陣 (最少轉帳次數)
// 台幣轉帳以整數元為單位：先逐人四捨五入，再把殘差分配給絕對值最大者，
// 確保所有整數結餘總和為 0，分享文字、結算圖與連結都使用同一份整數結果。
const optimizeSettlements = (balances) => {
  const entries = Object.keys(balances || {}).map((member) => ({
    member: member,
    original: Number(balances[member]) || 0,
    amount: Math.round(Number(balances[member]) || 0),
  }));
  if (!entries.length) return [];
  let residual = -entries.reduce((sum, item) => sum + item.amount, 0);
  if (residual !== 0) {
    const target = entries.slice().sort((a, b) =>
      Math.abs(b.original) - Math.abs(a.original) || Math.abs(b.amount) - Math.abs(a.amount)
    )[0];
    target.amount += residual;
  }
  let debtors = entries.filter((item) => item.amount < 0)
    .map((item) => ({ member: item.member, amount: Math.abs(item.amount) }))
    .sort((a, b) => b.amount - a.amount);
  let creditors = entries.filter((item) => item.amount > 0)
    .map((item) => ({ member: item.member, amount: item.amount }))
    .sort((a, b) => b.amount - a.amount);
  let settlements = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    let settleAmount = Math.min(debtors[i].amount, creditors[j].amount);
    if (settleAmount > 0) {
      settlements.push({ from: debtors[i].member, to: creditors[j].member, amount: settleAmount });
    }
    debtors[i].amount -= settleAmount;
    creditors[j].amount -= settleAmount;
    if (debtors[i].amount <= 0) i++;
    if (creditors[j].amount <= 0) j++;
  }
  return settlements;
};

// ==========================================

// 安全的計算機數學表達式解析器
const evaluateCalc = (expression) => {
  try {
    let sanitized = expression.replace(/[^-()\d/*+.]/g, "");
    if (!sanitized) return null;
    let result = new Function("return " + sanitized)();
    // 移除 Math.round，保留小數精確度，並避免浮點數溢位
    if (typeof result === "number" && isFinite(result)) {
      return Number(result.toFixed(2));
    }
    return null;
  } catch (e) {
    return null;
  }
};


// CSV 共用工具：RFC 4180 引號／換行、公式注入中和、金額與日期驗證。
const escapeCsvCell = (value) => {
  let text = value === null || value === undefined ? "" : String(value);
  // Excel/Sheets 會把 =、+、-、@ 開頭儲存格當公式；加單引號中和，匯入時再還原。
  if (/^[ \t\r\n]*[=+\-@]/.test(text) || /^[\t\r]/.test(text) || /[\r\n][ \t]*[=+\-@]/.test(text) || /^'[ \t\r\n]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};
const unescapeCsvCell = (value) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^'[ \t\r\n]*[=+\-@]/.test(text) || /^'[\t\r]/.test(text) || /^'[^\r\n]*[\r\n][ \t]*[=+\-@]/.test(text) || /^''[ \t\r\n]*[=+\-@]/.test(text)) return text.substring(1);
  return text;
};
const parseCsvText = (text) => {
  const input = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell); cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((value) => String(value).trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    if (row.some((value) => String(value).trim() !== "")) rows.push(row);
  }
  return rows;
};
const parseCsvAmount = (value) => {
  let text = String(value === null || value === undefined ? "" : value).trim();
  let negative = false;
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  text = text.replace(/NT\$|TWD|\$|,/gi, "").trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) return NaN;
  const amount = Number(text);
  return negative ? -Math.abs(amount) : amount;
};
const isValidDateString = (value) => {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

// 語音正則解析器 (NLP Parser)
const parseVoiceCommand = (text, accounts = [], investments = []) => {
  let result = {
    amount: null,
    desc: "",
    tags: [],
    paymentAcc: "",
    mainCategory: "",
    subAccount: "",
    categoryName: "",
    mode: "",
    fromAcc: "",
    toAcc: "",
    investAction: "",
    dividendSymbol: "",
    dividendName: "",
    symbol: "",
    stockName: "",
    shares: null,
    price: null,
  };
  if (!text) return result;
  let working = String(text)
    .replace(/[０-９]/g, (ch) => String(ch.charCodeAt(0) - 0xff10))
    .replace(/，/g, ",")
    .trim();

  let tagMatches = working.match(/#\S+/g);
  if (tagMatches) {
    result.tags = tagMatches.map((t) => t.substring(1));
    working = working.replace(/#\S+/g, " ").trim();
  }

  const mealRules = [
    { keywords: ["早午餐", "早餐"], subName: "早餐", tag: "早餐" },
    { keywords: ["午餐", "中餐"], subName: "午餐", tag: "午餐" },
    { keywords: ["晚餐", "晚飯"], subName: "晚餐", tag: "晚餐" },
    {
      keywords: ["飲料", "咖啡", "奶茶", "手搖", "茶飲", "點心", "宵夜"],
      subName: "飲料點心",
      tag: "飲料",
    },
  ];
  let mealRule = mealRules.find((rule) =>
    rule.keywords.some((keyword) => working.includes(keyword)),
  );
  if (mealRule) {
    result.categoryName = mealRule.subName;
    if (!result.tags.includes(mealRule.tag)) result.tags.push(mealRule.tag);
    const subAcc = (accounts || []).find(
      (a) => a && a.type === "Expense" && a.name === mealRule.subName,
    );
    if (subAcc) {
      result.subAccount = subAcc.id;
      result.mainCategory = subAcc.category || "飲食";
    } else {
      result.mainCategory = "飲食";
    }
    mealRule.keywords.forEach((keyword) => {
      working = working.split(keyword).join(" ");
    });
  }

  // 加油不是支出子分類名稱（子分類叫油錢），需用語意規則連到交通/油錢。
  let transportRule = null;
  if (!mealRule && /(加油|油錢|汽油|柴油)/.test(working)) {
    transportRule = { subName: "油錢", tag: "加油", desc: "加油" };
    result.categoryName = transportRule.subName;
    if (!result.tags.includes(transportRule.tag)) result.tags.push(transportRule.tag);
    const subAcc = (accounts || []).find(
      (a) => a && a.type === "Expense" && a.name === transportRule.subName,
    );
    if (subAcc) {
      result.subAccount = subAcc.id;
      result.mainCategory = subAcc.category || "交通";
    } else {
      result.mainCategory = "交通";
    }
  }

  // 店名中的數字不是金額，先標記保護區間，避免 7-11、85度C、50嵐被誤抓。
  const protectedSpans = [];
  const protectedPattern = /7\s*[-－]\s*11|7\s*eleven|85\s*度\s*c|50\s*嵐|101\s*大樓/gi;
  let protectedMatch;
  while ((protectedMatch = protectedPattern.exec(working)) !== null) {
    protectedSpans.push([protectedMatch.index, protectedMatch.index + protectedMatch[0].length]);
  }
  const overlapsProtected = (start, end) =>
    protectedSpans.some((span) => start < span[1] && end > span[0]);


  // 投資買賣：賣掉00929一張成交價20塊／買進台積電100股價格1000。
  // 語音辨識常把代號與股數黏在一起（009291000股、9291000股），
  // 也可能把 00929 讀成 929 或零零九二九，必須先拆開再解析。
  const tradeMatch = working.match(/(賣掉|賣出|賣了|買進|買入|買了)/);
  if (tradeMatch && !/配息|股息/.test(working)) {
    const isSell = /^賣/.test(tradeMatch[1]);
    const cnDigitMap = { "零":"0", "〇":"0", "一":"1", "二":"2", "兩":"2", "三":"3", "四":"4", "五":"5", "六":"6", "七":"7", "八":"8", "九":"9" };
    const cnSmall = { "一":1,"二":2,"兩":2,"三":3,"四":4,"五":5,"六":6,"七":7,"八":8,"九":9,"十":10 };
    const parseCnQty = (raw) => {
      const textValue = String(raw || "").trim();
      if (/^\d+(?:\.\d+)?$/.test(textValue)) return Number(textValue);
      if (textValue === "十") return 10;
      let total = 0, pending = null;
      for (const ch of textValue) {
        if (cnSmall[ch] && ch !== "十") pending = cnSmall[ch];
        else if (ch === "十") { total += (pending === null ? 1 : pending) * 10; pending = null; }
        else if (ch === "百") { total += (pending === null ? 1 : pending) * 100; pending = null; }
        else if (ch === "千") { total += (pending === null ? 1 : pending) * 1000; pending = null; }
        else if (ch === "萬") { total = (total + (pending || 0)) * 10000; pending = null; }
        else return null;
      }
      return total + (pending || 0);
    };
    let symbol = "";
    let stockName = "";
    let shares = null;
    const knownSymbols = [];
    (investments || []).forEach((i) => { if (i && i.symbol) knownSymbols.push(String(i.symbol).toUpperCase()); });
    if (typeof STOCK_DICTIONARY !== "undefined") knownSymbols.push(...Object.keys(STOCK_DICTIONARY));
    const uniqueKnown = Array.from(new Set(knownSymbols)).sort((a,b)=>b.length-a.length);
    // 代號+股數黏連：009291000股 / 9291000股 / 2330100股
    // 實機變體：009291張（代號+1張）、9291000股、009291000股、00929一張。
    const gluedLot = working.match(/(\d{5,6})\s*張/);
    if (gluedLot) {
      const digits = gluedLot[1];
      for (const known of uniqueKnown) {
        if (digits.startsWith(known) && /^\d+$/.test(digits.slice(known.length))) {
          symbol = known; shares = Number(digits.slice(known.length)) * 1000; break;
        }
        const bare = known.replace(/^0+/, "");
        if (bare && digits.startsWith(bare) && /^0/.test(known) && /^\d+$/.test(digits.slice(bare.length))) {
          symbol = known; shares = Number(digits.slice(bare.length)) * 1000; break;
        }
      }
    }
    const glued = working.match(/(\d{6,11})\s*股/);
    if (glued) {
      const digits = glued[1];
      for (const known of uniqueKnown) {
        const bare = known.replace(/^0+/, "");
        if (digits.startsWith(known) && digits.length > known.length) {
          symbol = known; shares = Number(digits.slice(known.length)); break;
        }
        if (bare && digits.startsWith(bare) && digits.length > bare.length && /^0/.test(known)) {
          symbol = known; shares = Number(digits.slice(bare.length)); break;
        }
      }
      if (!symbol && digits.length >= 7) {
        // 未知代號：前 5 碼視為 ETF 代號、其餘為股數（00929+1000）。
        symbol = digits.slice(0, 5); shares = Number(digits.slice(5));
      }
    }
    if (!symbol) {
      const cnSymbol = working.match(/[零〇一二兩三四五六七八九]{4,6}(?=\s*(?:一|二|兩|三|四|五|六|七|八|九|十|\d+)\s*(?:張|股)|成交|價格|每股|單價)/);
      if (cnSymbol) symbol = cnSymbol[0].split("").map((ch)=>cnDigitMap[ch] || "").join("");
    }
    if (!symbol) {
      const knownInText = uniqueKnown.find((known) => working.includes(known) || working.includes(known.replace(/^0+/, "")));
      if (knownInText) symbol = knownInText;
    }
    if (!symbol) {
      const symMatch = working.match(/(?:^|[^\d])(\d{3,6}[A-Za-z]?)(?=$|[^\d])/);
      if (symMatch) {
        symbol = symMatch[1].toUpperCase();
        // 929 這類省略前導零的 ETF 代號，補回已知代號。
        if (!uniqueKnown.includes(symbol)) {
          const padded = uniqueKnown.find((known)=>known.replace(/^0+/,"") === symbol.replace(/^0+/,""));
          if (padded) symbol = padded;
        }
      }
    }
    const inv = (investments || []).find((i) => i && ((symbol && String(i.symbol || "").toUpperCase() === symbol) || (i.name && working.includes(String(i.name).replace(/^\[.*?\]\s*/, "")))));
    if (inv) { symbol = String(inv.symbol || symbol).toUpperCase(); stockName = String(inv.name || "").replace(/^\[.*?\]\s*/, ""); }
    else if (typeof STOCK_DICTIONARY !== "undefined") {
      if (symbol && STOCK_DICTIONARY[symbol]) stockName = STOCK_DICTIONARY[symbol];
      else {
        const key = Object.keys(STOCK_DICTIONARY).find((k) => working.includes(STOCK_DICTIONARY[k]));
        if (key) { symbol = key; stockName = STOCK_DICTIONARY[key]; }
      }
    }
    if (symbol || stockName) {
      if (!shares) {
        const lotMatch = working.match(/(\d+(?:\.\d+)?|[一二兩三四五六七八九十百千萬]+)\s*張/);
        const shareMatch = working.match(/(\d+(?:\.\d+)?|[一二兩三四五六七八九十百千萬]+)\s*股/);
        if (lotMatch) shares = (parseCnQty(lotMatch[1]) || 1) * 1000;
        else if (shareMatch) shares = parseCnQty(shareMatch[1]);
      }
      // 股數若把代號黏進來（9291000），拆回 1000；代號若多黏一位張數（009291）也修正。
      if (symbol && shares && shares >= 100000) {
        const shareText = String(Math.round(shares));
        const bare = symbol.replace(/^0+/, "");
        if (shareText.startsWith(symbol)) shares = Number(shareText.slice(symbol.length)) || shares;
        else if (bare && shareText.startsWith(bare)) shares = Number(shareText.slice(bare.length)) || shares;
      }
      if (symbol && symbol.length === 6 && !uniqueKnown.includes(symbol)) {
        const prefix = uniqueKnown.find((known) => symbol.startsWith(known));
        if (prefix) { if (!shares) shares = Number(symbol.slice(prefix.length)) * 1000; symbol = prefix; }
      }
      let price = null;
      const priceMatch = working.match(/(?:成交價|成交價格|價格|價位|每股|單價|價錢|以|@|＠)\s*(\d+(?:\.\d+)?|[一二兩三四五六七八九十百千萬點]+)\s*(?:元|塊錢|塊|圓)?/)
        || working.match(/(\d+(?:\.\d+)?|[一二兩三四五六七八九十百千萬點]+)\s*(?:元|塊錢|塊|圓)(?:成交)?\s*$/)
        || working.match(/(?:張|股)\D{0,4}(\d+(?:\.\d+)?)\s*$/);
      if (priceMatch) price = parseCnQty(priceMatch[1]);
      result.mode = "invest";
      result.investAction = isSell ? "sell" : "buy";
      result.symbol = symbol;
      result.stockName = stockName;
      result.shares = shares;
      result.price = price;
      result.amount = null;
      result.desc = (isSell ? "賣出 " : "買進 ") + (stockName || symbol);
      return result;
    }
  }

  const chineseDigits = { "零":0, "〇":0, "一":1, "二":2, "兩":2, "三":3, "四":4, "五":5, "六":6, "七":7, "八":8, "九":9 };
  const smallUnits = { "十":10, "百":100, "千":1000 };
  const bigUnits = { "萬":10000, "億":100000000, "兆":1000000000000 };
  const parseAmountToken = (token) => {
    let textValue = String(token || "").replace(/元|塊|圓|\$|,/g, "").trim();
    if (!textValue) return null;
    if (/^\d+(?:\.\d+)?$/.test(textValue)) return Number(textValue);
    let integerPart = textValue;
    let decimalPart = "";
    let decimalMultiplier = 1;
    if (textValue.includes("點")) {
      const parts = textValue.split("點");
      integerPart = parts[0];
      decimalPart = parts.slice(1).join("");
      const multiplierMatch = decimalPart.match(/([千萬億兆])$/);
      if (multiplierMatch) {
        decimalMultiplier = bigUnits[multiplierMatch[1]] || smallUnits[multiplierMatch[1]] || 1;
        decimalPart = decimalPart.slice(0, -1);
      }
    }
    let total = 0;
    let section = 0;
    let pending = null;
    let lastUnit = 1;
    let explicitZero = false;
    let index = 0;
    while (index < integerPart.length) {
      const rest = integerPart.substring(index);
      const arabic = rest.match(/^\d+(?:\.\d+)?/);
      if (arabic) {
        const value = Number(arabic[0]);
        if (pending !== null) section += pending;
        pending = value;
        index += arabic[0].length;
        continue;
      }
      const ch = integerPart[index];
      if (Object.prototype.hasOwnProperty.call(chineseDigits, ch)) {
        const value = chineseDigits[ch];
        if (value === 0 && pending === null && (section > 0 || total > 0)) {
          explicitZero = true;
          pending = 0;
        } else if (pending === null) pending = value;
        else if (pending === 0) pending = value;
        else {
          // 一二三這類連續讀法視為 123；一般單位寫法不會連續出現兩個數字。
          section = (section + pending) * 10;
          pending = value;
        }
        index++;
      } else if (smallUnits[ch]) {
        explicitZero = false;
        const unit = smallUnits[ch];
        section += (pending === null ? 1 : pending) * unit;
        pending = null;
        lastUnit = unit;
        index++;
      } else if (bigUnits[ch]) {
        explicitZero = false;
        const unit = bigUnits[ch];
        section += pending === null ? 0 : pending;
        if (section === 0) section = 1;
        total += section * unit;
        section = 0;
        pending = null;
        lastUnit = unit;
        index++;
      } else {
        return null;
      }
    }
    if (pending !== null) {
      // 口語省略尾單位：一百五=150、兩千五=2500、一萬二=12000。
      // 明確零讀法：一百零五=105、一千零五=1005，尾數為個位。
      if (explicitZero) section += pending;
      else if (lastUnit >= 10 && (section > 0 || total > 0)) section += pending * (lastUnit / 10);
      else section += pending;
    }
    let value = total + section;
    if (decimalPart) {
      let digits = "";
      for (const ch of decimalPart) {
        if (/\d/.test(ch)) digits += ch;
        else if (Object.prototype.hasOwnProperty.call(chineseDigits, ch)) digits += String(chineseDigits[ch]);
        else return null;
      }
      if (digits) value += Number("0." + digits);
    }
    value *= decimalMultiplier;
    if (value === 0 && /^(0|零|〇)(元|塊|圓)?$/.test(textValue)) return 0;
    return value > 0 ? Math.round(value * 100) / 100 : null;
  };

  const candidates = [];
  const addCandidate = (match) => {
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    if (overlapsProtected(start, end)) return;
    const before = working.substring(Math.max(0, start - 6), start);
    const after = working.substring(end, end + 4);
    if (/第\s*$/.test(before)) return;
    if (/^(號|月|日|年|樓|歲|人|杯|個|件|張|台|次)/.test(after)) return;
    // 裸單字數字多半是詞的一部分（零食、一起、買一送一），
    // 只有明確金額單位或句尾金額語境才接受。
    if (/^[零〇一二兩三四五六七八九]$/.test(raw)) {
      let explicitAmountContext = /(花了|花|付了|付|刷了|刷|共|總共|金額|\$)\s*$/.test(before);
      if (!explicitAmountContext || /^[\u4e00-\u9fa5]/.test(after)) return;
    }
    if (/^點/.test(after) && !/(元|塊|圓)$/.test(raw)) return;
    const value = parseAmountToken(raw);
    if (value === null || !isFinite(value)) return;
    let score = 0;
    if (/(元|塊|圓)$/.test(raw)) score += 100;
    if (/[十百千萬億兆]/.test(raw)) score += 45;
    if (raw.includes(",")) score += 25;
    if (/(花了|花|付了|付|刷了|刷|買了|買|共|總共|金額|\$)\s*$/.test(before)) score += 35;
    if (value >= 10) score += 5;
    candidates.push({ raw: raw, start: start, end: end, value: value, score: score });
  };
  const arabicPattern = /\$?(?:\d+點\d+\s*[萬億兆]|\d[\d,]*(?:\.\d+)?(?:\s*[十百千萬億兆](?:\s*(?:\d[\d,]*(?:\.\d+)?|[零〇一二兩三四五六七八九])\s*[十百千萬億兆]?)*)?)\s*(?:元|塊|圓)?/g;
  let amountMatch;
  while ((amountMatch = arabicPattern.exec(working)) !== null) addCandidate(amountMatch);
  const chinesePattern = /[零〇一二兩三四五六七八九十百千萬億兆]+(?:點[零〇一二兩三四五六七八九\d]+[千萬億兆]?)?\s*(?:元|塊|圓)?/g;
  while ((amountMatch = chinesePattern.exec(working)) !== null) addCandidate(amountMatch);
  candidates.sort((a, b) => b.score - a.score || b.end - a.end || b.raw.length - a.raw.length);
  const chosen = candidates[0];
  if (chosen) {
    result.amount = chosen.value;
    working = (working.substring(0, chosen.start) + " " + working.substring(chosen.end)).trim();
  }

  // 帳戶別名比對：存款／現金／信用卡等口語詞對應實際帳戶名稱。
  const findAccountByAlias = (segment) => {
    const seg = String(segment || "");
    const exact = (accounts || []).filter((a) => a && a.name && a.type !== "Expense" && a.type !== "Income" && seg.includes(a.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (exact) return exact;
    const aliasRules = [
      { words: ["現金"], test: (a) => a.type === "Asset" && /現金/.test(String(a.name || "")) },
      { words: ["信用卡"], test: (a) => a.type === "Liability" && /信用卡/.test(String(a.name || "")) },
      { words: ["存款", "銀行"], test: (a) => a.type === "Asset" && /存款|銀行/.test(String(a.name || "")) },
      { words: ["悠遊卡"], test: (a) => /悠遊卡/.test(String(a.name || "")) },
      { words: ["LINE Pay", "linepay"], test: (a) => /line\s*pay/i.test(String(a.name || "")) },
    ];
    for (const rule of aliasRules) {
      if (rule.words.some((w) => seg.toLowerCase().includes(w.toLowerCase()))) {
        const found = (accounts || []).find((a) => a && rule.test(a));
        if (found) return found;
      }
    }
    return null;
  };
  // 轉帳：從X轉帳到Y／X轉到Y
  if (/轉帳|轉到|轉入/.test(working)) {
    const m = working.match(/(?:從)?(.+?)(?:轉帳到|轉到|轉入)(.+)/);
    if (m) {
      const fromAcc = findAccountByAlias(m[1]);
      const toAcc = findAccountByAlias(m[2]);
      if (fromAcc || toAcc) {
        result.mode = "transfer";
        if (fromAcc) result.fromAcc = fromAcc.id;
        if (toAcc) result.toAcc = toAcc.id;
        result.desc = "轉帳";
        return result;
      }
    }
  }
  // 配息：收到台積電配息200
  if (/配息|股息/.test(working)) {
    result.mode = "invest";
    result.investAction = "dividend";
    const inv = (investments || []).filter((i) => i && ((i.name && working.includes(String(i.name).replace(/^\[.*?\]\s*/, ""))) || (i.symbol && working.toUpperCase().includes(String(i.symbol).toUpperCase()))))
      .sort((a, b) => String(b.name || "").length - String(a.name || "").length)[0];
    if (inv) {
      result.dividendSymbol = inv.symbol || "";
      result.dividendName = String(inv.name || "").replace(/^\[.*?\]\s*/, "");
    } else if (typeof STOCK_DICTIONARY !== "undefined") {
      const sym = Object.keys(STOCK_DICTIONARY).find((k) => working.includes(STOCK_DICTIONARY[k]));
      if (sym) { result.dividendSymbol = sym; result.dividendName = STOCK_DICTIONARY[sym]; }
      const nameMatch = result.dividendName ? null : working.match(/(?:收到|領到|領)?\s*([^\s，。,.]{2,12}?)(?:配息|股息)/);
      if (nameMatch) result.dividendName = nameMatch[1].replace(/^(我|收到|領到|領)/, "");
    }
    const depAcc = findAccountByAlias(working);
    if (depAcc && depAcc.type === "Asset") result.paymentAcc = depAcc.id;
    result.desc = (result.dividendName ? result.dividendName : "") + "配息";
    return result;
  }
  // 收入：存款收到薪水／薪資入帳
  if (/薪水|薪資|本薪|獎金|收入|入帳|收到/.test(working) && !mealRule && !transportRule) {
    const incomeAcc = (accounts || []).filter((a) => a && a.type === "Income" && a.name && (working.includes(a.name) || (/薪水|薪資|本薪/.test(working) && /薪資|薪水|本薪/.test(a.name)) || (/獎金/.test(working) && /獎金/.test(a.name))))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const depAcc = findAccountByAlias(working);
    if (incomeAcc || depAcc) {
      result.mode = "income";
      if (incomeAcc) {
        result.subAccount = incomeAcc.id;
        result.mainCategory = incomeAcc.category || "";
        result.categoryName = incomeAcc.name;
      }
      if (depAcc) result.paymentAcc = depAcc.id;
      result.desc = incomeAcc ? incomeAcc.name : "收入";
      return result;
    }
  }

  // 付款方式優先於一般帳戶名稱比對；同句出現兩種時，以最後說出的方式為準。
  // 「副線/付線」只在金額後或付款語境才視為「付現」誤聽，避免一般摘要被改掉。
  const cashPattern = /(付現金|付現|用現金|現金付款|現金支付|現金付|拿現金)/;
  const cashMatch = working.match(cashPattern);
  const misheardCashMatch = result.amount !== null
    ? working.match(/(?:^|[\s，。,.])\s*(付線|副線)\s*(?:[，。,.!！?？\s]*)$/)
    : null;
  const creditMatch = working.match(/(信用卡|刷卡)/);
  const cashIndex = cashMatch ? cashMatch.index : (misheardCashMatch ? misheardCashMatch.index : -1);
  const creditIndex = creditMatch ? creditMatch.index : -1;
  const paymentPreference = cashIndex >= 0 && cashIndex > creditIndex
    ? "cash"
    : creditIndex >= 0 ? "credit" : "";
  if (cashMatch) working = working.replace(cashPattern, " ");
  if (misheardCashMatch) working = working.replace(/(付線|副線)\s*(?:[，。,.!！?？\s]*)$/, " ");
  if (creditMatch) working = working.replace(/信用卡|刷卡/g, " ");

  let paymentAccounts = (accounts || [])
    .filter(
      (a) =>
        a &&
        a.name &&
        working.includes(a.name) &&
        a.type !== "Expense" &&
        a.type !== "Income",
    )
    .sort((a, b) => b.name.length - a.name.length);
  let matchedAcc = paymentAccounts[0];
  if (paymentPreference === "cash") {
    const cashAcc = (accounts || []).find((a) => a && a.id === "1101" && a.type === "Asset")
      || (accounts || []).find((a) => a && a.type === "Asset" && a.name === "現金錢包")
      || (accounts || []).find((a) => a && a.type === "Asset" && /現金/.test(String(a.name || "")));
    if (cashAcc) result.paymentAcc = cashAcc.id;
    if (matchedAcc && matchedAcc.id !== result.paymentAcc) {
      working = working.split(matchedAcc.name).join(" ").trim();
    }
  } else if (paymentPreference === "credit") {
    const creditAcc = (accounts || []).find(
      (a) => a && a.type === "Liability" && String(a.name).includes("信用卡"),
    ) || matchedAcc;
    if (creditAcc) result.paymentAcc = creditAcc.id;
    if (matchedAcc && matchedAcc.id !== result.paymentAcc) {
      working = working.split(matchedAcc.name).join(" ").trim();
    }
  } else if (matchedAcc) {
    result.paymentAcc = matchedAcc.id;
    working = working.split(matchedAcc.name).join(" ").trim();
  }

  // 非餐別/加油時，若摘要直接包含支出子分類名稱，自動帶入分類。
  if (!mealRule && !transportRule) {
    const expenseAcc = (accounts || [])
      .filter((a) => a && a.type === "Expense" && a.name && a.name.length >= 2 && working.includes(a.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (expenseAcc) {
      result.subAccount = expenseAcc.id;
      result.mainCategory = expenseAcc.category || "";
      result.categoryName = expenseAcc.name;
    }
  }

  working = working.replace(/[，。！？、,.!?]/g, " ");
  let previous = "";
  while (previous !== working) {
    previous = working;
    working = working
      .replace(/^\s*(我|我們|今天|剛剛|剛才|剛|在|到|去|用|以|花了|花|付了|付|刷了|刷|買了|買)\s*/g, "")
      .replace(/\s+(是|為|的|了|元|塊|圓|買|吃|喝)\s*$/g, "")
      .replace(/(是|為|的|了|元|塊|圓)$/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (mealRule && /^(吃|喝|吃了|喝了|買|買了)$/.test(working)) working = "";
  if (transportRule) working = working.replace(/^(加油|油錢)\s*(刷|付)?$/, "$1");
  result.desc = working || (mealRule ? mealRule.subName : transportRule ? transportRule.desc : "");
  return result;
};


// 發票分類推測：QR 本身通常不含店名，只在摘要/解碼文字出現明確商家關鍵字時才帶入；
// 找不到帳本既有子分類就只給主分類或不猜，避免把消費分錯類。
const INVOICE_SELLER_CATEGORY = {
  // 常見連鎖賣方統編（QR 左側含賣方統編）；查無時改用歷史同賣方分類學習。
  "22555003": { main: "飲食", subs: ["飲料點心", "餐飲", "飲食"] },
  "23060248": { main: "飲食", subs: ["飲料點心", "餐飲", "飲食"] },
  "08552167": { main: "交通", subs: ["油錢", "交通"] }, // 台灣中油
  "50634253": { main: "飲食", subs: ["晚餐", "午餐", "餐飲", "外食"] }, // 爭鮮餐飲
  "97301707": { main: "飲食", subs: ["午餐", "晚餐", "餐飲", "外食"] }, // 三商餐飲（福勝亭、三商巧福、拿坡里等）
};

const normalizeMerchantText = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s\-_·・.,，。/\\()（）【】\[\]]+/g, "");
const MERCHANT_CATEGORY_FALLBACKS = {
  "服飾百貨": ["服飾治裝", "居家日用"], "手續費保險": ["稅費手續費"], "住宿": ["旅遊住宿"],
  "電影娛樂": ["休閒娛樂"], "生活服務": ["居家日用", "修繕清潔"], "通訊費": ["網路管理費"],
  "網購": ["居家日用"], "醫療費": ["醫療健保"], "藥品保健": ["醫療健保"], "食材日用": ["生鮮採買"]
};
const inferCommonMerchantCategory = (text, accounts = []) => {
  if (typeof TAIWAN_COMMON_MERCHANTS === "undefined") return null;
  const source = normalizeMerchantText(text);
  if (!source) return null;
  let best = null;
  for (const row of TAIWAN_COMMON_MERCHANTS) {
    const names = String(row[0] || "").split("|");
    for (const name of names) {
      const key = normalizeMerchantText(name);
      if (key.length >= 2 && source.indexOf(key) >= 0 && (!best || key.length > best.keyLength)) {
        best = { keyLength: key.length, main: row[1], sub: row[2], merchant: names[0] };
      }
    }
  }
  if (!best) return null;
  const expenseAccounts = (accounts || []).filter((a) => a && a.type === "Expense" && a.name);
  const candidates = [best.sub].concat(MERCHANT_CATEGORY_FALLBACKS[best.sub] || []);
  for (const name of candidates) {
    const acc = expenseAccounts.find((a) => a.name === name) || expenseAccounts.find((a) => String(a.name).indexOf(name) >= 0);
    if (acc) return { mainCategory: acc.category || best.main, subAccount: acc.id, categoryName: acc.name, merchantName: best.merchant };
  }
  const mainExists = expenseAccounts.some((a) => (a.category || "") === best.main);
  return mainExists ? { mainCategory: best.main, subAccount: "", categoryName: "", merchantName: best.merchant } : null;
};

const inferInvoiceCategory = (text, accounts = []) => {
  const source = String(text || "");
  if (!source) return null;
  const rules = [
    { pattern: /(加油站|中油|台塑石油|汽油|柴油)/, main: "交通", subs: ["油錢", "交通"] },
    { pattern: /(停車場|停車費|捷運|高鐵|台鐵|客運|計程車|Uber)/i, main: "交通", subs: ["大眾運輸", "交通", "停車"] },
    { pattern: /(星巴克|路易莎|咖啡|手搖|奶茶|茶飲|飲料店)/, main: "飲食", subs: ["飲料點心", "飲料", "咖啡"] },
    { pattern: /(早餐店|早午餐|早餐)/, main: "飲食", subs: ["早餐"] },
    { pattern: /(午餐|便當|自助餐)/, main: "飲食", subs: ["午餐", "餐飲"] },
    { pattern: /(晚餐|火鍋|燒肉|拉麵|餐廳|小吃|麥當勞|肯德基|摩斯|漢堡王|必勝客|達美樂|福勝亭|三商巧福|爭鮮|藏壽司|壽司郎|壽司|迴轉壽司)/, main: "飲食", subs: ["晚餐", "午餐", "餐飲", "外食"] },
    { pattern: /(藥局|藥妝|屈臣氏|康是美|診所|醫院)/, main: "醫療", subs: ["藥品", "醫療", "保健"] },
    { pattern: /(7\s*[-－]?\s*11|7-ELEVEN|全家便利|萊爾富|OK超商|便利商店|超商)/i, main: "飲食", subs: ["飲料點心", "餐飲", "飲食"] },
    { pattern: /(全聯|家樂福|好市多|Costco|超市|量販)/i, main: "生活", subs: ["日用品", "雜貨", "生活用品"] },
    { pattern: /(書店|誠品|文具|電影|影城)/, main: "娛樂", subs: ["娛樂", "書籍", "電影"] },
  ];
  const sellerMatch = source.match(/seller:(\d{8})/);
  const sellerRule = sellerMatch && INVOICE_SELLER_CATEGORY[sellerMatch[1]];
  if (!sellerRule) {
    const merchantResult = inferCommonMerchantCategory(source, accounts);
    if (merchantResult) return merchantResult;
  }
  const rule = sellerRule || rules.find((item) => item.pattern.test(source));
  if (!rule) return null;
  const expenseAccounts = (accounts || []).filter((a) => a && a.type === "Expense" && a.name);
  let subAcc = null;
  for (const name of rule.subs) {
    subAcc = expenseAccounts.find((a) => a.name === name)
      || expenseAccounts.find((a) => String(a.name).includes(name));
    if (subAcc) break;
  }
  if (subAcc) {
    return {
      mainCategory: subAcc.category || rule.main,
      subAccount: subAcc.id,
      categoryName: subAcc.name,
    };
  }
  const mainExists = expenseAccounts.some((a) => (a.category || "") === rule.main);
  return mainExists ? { mainCategory: rule.main, subAccount: "", categoryName: "" } : null;
};

// 共用邏輯：圖示修補與回溯相容
const patchAccountIcons = (accountsList) => {
  for (let i = 0; i < (accountsList || []).length; i++) {
    let acc = accountsList[i];
    if (!acc) continue;
    if (!acc.icon) {
      let matchedBrand = Object.keys(
        typeof BANK_BRAND_COLORS !== "undefined" ? BANK_BRAND_COLORS : {},
      ).find((brand) => acc.name.includes(brand));
      if (matchedBrand) {
        acc.icon = BANK_BRAND_COLORS[matchedBrand].icon || "🏦";
      } else {
        acc.icon =
          typeof EMOJI_DICTIONARY !== "undefined"
            ? EMOJI_DICTIONARY[acc.name] ||
              EMOJI_DICTIONARY[acc.category] ||
              "🏷️"
            : "🏷️";
      }
    }
  }
};

const setupDefaultData = (data, defaultCategories) => {
  const defaults = defaultCategories || {};
  const defaultExpense = Array.isArray(defaults.Expense) ? defaults.Expense : [];
  const defaultIncome = Array.isArray(defaults.Income) ? defaults.Income : [];
  const defaultQuickTags = Array.isArray(defaults.QuickTags) ? defaults.QuickTags : [];
  const hadAccounts = Array.isArray(data.accounts) && data.accounts.length > 0;
  const hasExistingBookData =
    hadAccounts ||
    (Array.isArray(data.transactions) && data.transactions.length > 0) ||
    (Array.isArray(data.investments) && data.investments.length > 0) ||
    (Array.isArray(data.fixed_assets) && data.fixed_assets.length > 0) ||
    (Array.isArray(data.installments) && data.installments.length > 0) ||
    (Array.isArray(data.loans) && data.loans.length > 0) ||
    (Array.isArray(data.recurring) && data.recurring.length > 0) ||
    (Array.isArray(data.savings_goals) && data.savings_goals.length > 0) ||
    (Array.isArray(data.split_projects) && data.split_projects.length > 0) ||
    (Array.isArray(data.split_records) && data.split_records.length > 0) ||
    (Array.isArray(data.deleted_ids) && data.deleted_ids.length > 0) ||
    (Array.isArray(data.deleted_keys) && data.deleted_keys.length > 0);
  // 舊帳本沒有此旗標時，只要已有帳戶或紀錄就視為已初始化；
  // 使用者刪光分類／快速標籤後不可在每次載入或同步時自動回填。
  const neverInitialized = data.defaults_initialized !== true && !hasExistingBookData;
  if (!data.transactions) data.transactions = [];
  if (!data.investments) data.investments = [];
  if (!data.fixed_assets) data.fixed_assets = [];
  if (!data.installments) data.installments = [];
  if (!data.loans) data.loans = [];
  if (!data.smart_tags) data.smart_tags = {};
  if (!data.archived_dividends_by_symbol) data.archived_dividends_by_symbol = {};
  if (!data.budgets) data.budgets = {};
  if (!data.recurring) data.recurring = [];
  if (!data.savings_goals) data.savings_goals = [];
  if (!data.currencyRates)
    data.currencyRates = { TWD: 1, USD: 32.5, JPY: 0.22 };
  if (!data.main_categories) data.main_categories = { Expense: [], Income: [] };

  // --- 群組分帳 (類 Lightsplit) 資料結構相容 ---
  if (!data.split_projects) data.split_projects = [];
  if (!data.split_records) data.split_records = [];

  if (!data.accounts || data.accounts.length === 0) {
    if (neverInitialized) {
      if (!Array.isArray(data.main_categories.Expense) || data.main_categories.Expense.length === 0)
        data.main_categories.Expense = defaultExpense.map((c) => c.category);
      if (!Array.isArray(data.main_categories.Income) || data.main_categories.Income.length === 0)
        data.main_categories.Income = defaultIncome.map((c) => c.category);
      if (!Array.isArray(data.quick_tags) || data.quick_tags.length === 0)
        data.quick_tags = [...defaultQuickTags];
    }

    let defaultAccs = [
      {
        id: "1101",
        name: "現金錢包",
        type: "Asset",
        currency: "TWD",
        is_hidden: false,
        icon: "👛",
      },
      {
        id: "1102",
        name: "常用銀行存款",
        type: "Asset",
        currency: "TWD",
        is_hidden: false,
        icon: "🏦",
      },
      {
        id: "2101",
        name: "信用卡",
        type: "Liability",
        currency: "TWD",
        is_hidden: false,
        icon: "💳",
      },
      {
        id: "1103",
        name: "股票投資",
        type: "Asset",
        currency: "TWD",
        is_hidden: false,
        icon: "📈",
      },
      {
        id: "1201",
        name: "固定資產",
        type: "Asset",
        currency: "TWD",
        is_hidden: false,
        icon: "🖥️",
      },
      {
        id: "1201-DEP",
        name: "累計折舊",
        type: "Asset",
        currency: "TWD",
        is_contra: true,
        is_hidden: false,
        icon: "📉",
      },
      {
        id: "1104",
        name: "應收款項",
        type: "Asset",
        currency: "TWD",
        category: "系統",
        is_hidden: false,
        icon: "🧾",
      },
      {
        id: "3101",
        name: "期初權益",
        type: "Equity",
        currency: "TWD",
        is_hidden: false,
        icon: "⚖️",
      },
      {
        id: "4201",
        name: "處分資產損益",
        type: "Income",
        currency: "TWD",
        is_hidden: false,
        icon: "⚖️",
      },
      {
        id: "4202",
        name: "股利收入",
        type: "Income",
        currency: "TWD",
        is_hidden: false,
        icon: "💹",
      },
      {
        id: "5102",
        name: "折舊費用",
        type: "Expense",
        category: "系統",
        is_hidden: false,
        icon: "📉",
      },
      {
        id: "5103",
        name: "利息支出",
        type: "Expense",
        category: "系統",
        is_hidden: false,
        icon: "💸",
      },
    ];

    defaultExpense.forEach((cat) => {
      cat.sub.forEach((sub, idx) => {
        defaultAccs.push({
          id: `exp_${cat.category}_${idx}`,
          name: sub,
          type: "Expense",
          category: cat.category,
          currency: "TWD",
          is_hidden: false,
        });
      });
    });

    defaultIncome.forEach((cat) => {
      cat.sub.forEach((sub, idx) => {
        defaultAccs.push({
          id: `inc_${cat.category}_${idx}`,
          name: sub,
          type: "Income",
          category: cat.category,
          currency: "TWD",
          is_hidden: false,
        });
      });
    });

    data.accounts = defaultAccs;
  }

  if (!data.accounts.find((a) => a && a.id === "4201"))
    data.accounts.push({
      id: "4201",
      name: "處分資產損益",
      type: "Income",
      currency: "TWD",
      is_hidden: false,
      icon: "⚖️",
    });
  if (!data.accounts.find((a) => a && a.id === "4202"))
    data.accounts.push({
      id: "4202",
      name: "股利收入",
      type: "Income",
      currency: "TWD",
      is_hidden: false,
      icon: "💹",
    });
  if (!data.accounts.find((a) => a && a.id === "5103"))
    data.accounts.push({
      id: "5103",
      name: "利息支出",
      type: "Expense",
      category: "系統",
      is_hidden: false,
      icon: "💸",
    });
  if (!data.accounts.find((a) => a && a.id === "1104"))
    data.accounts.push({
      id: "1104",
      name: "應收款項",
      type: "Asset",
      currency: "TWD",
      category: "系統",
      is_hidden: false,
      icon: "🧾",
    });

  if (neverInitialized) {
    if (!Array.isArray(data.main_categories.Expense) || data.main_categories.Expense.length === 0)
      data.main_categories.Expense = defaultExpense.map((c) => c.category);
    if (!Array.isArray(data.main_categories.Income) || data.main_categories.Income.length === 0)
      data.main_categories.Income = defaultIncome.map((c) => c.category);
    if (!Array.isArray(data.quick_tags) || data.quick_tags.length === 0)
      data.quick_tags = [...defaultQuickTags];
  }
  if (Array.isArray(data.accounts) && data.accounts.length > 0)
    data.defaults_initialized = true;

  let accountsList = data.accounts || [];
  for (let i = 0; i < accountsList.length; i++) {
    let acc = accountsList[i];
    if (!acc) continue;
    if (acc.is_hidden === undefined) acc.is_hidden = false;
    if (!acc.currency) acc.currency = "TWD";
    if ((acc.type === "Expense" || acc.type === "Income") && !acc.category) {
      if (acc.type === "Expense") {
        acc.category = ["三餐", "餐飲"].includes(acc.name)
          ? "飲食"
          : ["交通", "高鐵"].includes(acc.name)
            ? "交通"
            : "個人/其他";
      } else {
        acc.category = ["薪水", "獎金"].includes(acc.name)
          ? "薪資"
          : "其他入帳";
      }
    }
  }

  // 統一呼叫共用圖示修補邏輯
  patchAccountIcons(accountsList);
};

// ==========================================
// Web Crypto API：一般模式不加密；進階模式只支援 v2 keyring／救援碼。
// ==========================================
const CryptoUtils = {
  async createPinVerifier(pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw", enc.encode(String(pin)), { name: "PBKDF2" }, false, ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: salt, iterations: 100000, hash: "SHA-256" },
      keyMaterial, 256,
    );
    return { salt: Array.from(salt), hash: Array.from(new Uint8Array(bits)) };
  },

  async verifyPin(pin, verifier) {
    if (!verifier || !verifier.salt || !verifier.hash) return false;
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw", enc.encode(String(pin)), { name: "PBKDF2" }, false, ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: new Uint8Array(verifier.salt), iterations: 100000, hash: "SHA-256" },
      keyMaterial, 256,
    );
    const actual = new Uint8Array(bits);
    const expected = new Uint8Array(verifier.hash);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  },

  // v2：隨機資料金鑰分別由 PIN 與救援碼衍生的 KEK 包裝。
  // 設定／Drive envelope 只保存包裝後的金鑰，不保存 PIN、救援碼或資料金鑰明文。
  normalizeRecoveryCode(code) {
    return String(code || "")
      .toUpperCase()
      .replace(/O/g, "0")
      .replace(/[IL]/g, "1")
      .replace(/[^0-9A-HJKMNP-TV-Z]/g, "");
  },

  formatRecoveryCode(code) {
    const normalized = this.normalizeRecoveryCode(code);
    return normalized.replace(/(.{4})/g, "$1-").replace(/-$/, "");
  },

  generateRecoveryCode() {
    // 128-bit 隨機值，Crockford Base32（排除 I/L/O/U），共 26 字元。
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    let bits = 0;
    let value = 0;
    let output = "";
    for (const byte of bytes) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        output += alphabet[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
    return this.formatRecoveryCode(output.slice(0, 26));
  },

  async deriveWrappingKey(secret, salt) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw", enc.encode(String(secret)), { name: "PBKDF2" }, false, ["deriveKey"],
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: salt, iterations: 210000, hash: "SHA-256" },
      keyMaterial, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
    );
  },

  async wrapDataKey(dataKeyBytes, secret) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await this.deriveWrappingKey(secret, salt);
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv }, key, dataKeyBytes,
    );
    return {
      salt: Array.from(salt),
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(ciphertext)),
    };
  },

  async unwrapDataKey(wrapped, secret) {
    try {
      if (!wrapped || !wrapped.salt || !wrapped.iv || !wrapped.ciphertext || !secret)
        return null;
      const key = await this.deriveWrappingKey(
        secret, new Uint8Array(wrapped.salt),
      );
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(wrapped.iv) },
        key, new Uint8Array(wrapped.ciphertext),
      );
      const bytes = new Uint8Array(plaintext);
      return bytes.length === 32 ? bytes : null;
    } catch (e) {
      return null;
    }
  },

  async createKeyring(pin) {
    const dataKeyBytes = crypto.getRandomValues(new Uint8Array(32));
    const recoveryCode = this.generateRecoveryCode();
    const metadata = {
      version: 2,
      createdAt: new Date().toISOString(),
      pinWrap: await this.wrapDataKey(dataKeyBytes, String(pin)),
      recoveryWrap: await this.wrapDataKey(
        dataKeyBytes, this.normalizeRecoveryCode(recoveryCode),
      ),
    };
    return { metadata: metadata, recoveryCode: recoveryCode, dataKeyBytes: dataKeyBytes };
  },

  async unwrapWithPin(metadata, pin) {
    if (!metadata || metadata.version !== 2) return null;
    return this.unwrapDataKey(metadata.pinWrap, String(pin || ""));
  },

  async unwrapWithRecovery(metadata, recoveryCode) {
    if (!metadata || metadata.version !== 2) return null;
    return this.unwrapDataKey(
      metadata.recoveryWrap, this.normalizeRecoveryCode(recoveryCode),
    );
  },

  async rewrapPin(metadata, dataKeyBytes, newPin) {
    return Object.assign({}, metadata, {
      pinWrap: await this.wrapDataKey(dataKeyBytes, String(newPin)),
      updatedAt: new Date().toISOString(),
    });
  },

  async rotateRecovery(metadata, dataKeyBytes) {
    const recoveryCode = this.generateRecoveryCode();
    const nextMetadata = Object.assign({}, metadata, {
      recoveryWrap: await this.wrapDataKey(
        dataKeyBytes, this.normalizeRecoveryCode(recoveryCode),
      ),
      updatedAt: new Date().toISOString(),
    });
    return { metadata: nextMetadata, recoveryCode: recoveryCode };
  },

  async importDataKey(dataKeyBytes) {
    return crypto.subtle.importKey(
      "raw", dataKeyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"],
    );
  },

  async encryptWithDataKey(plaintext, dataKeyBytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await this.importDataKey(dataKeyBytes);
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv }, key, new TextEncoder().encode(plaintext),
    );
    return JSON.stringify({
      v: 2,
      i: Array.from(iv),
      c: Array.from(new Uint8Array(ciphertext)),
    });
  },

  isValidSecret(secret) {
    const s = String(secret || "").trim();
    return /^\d{4}$/.test(s) || s.length >= 10;
  },

  isEncryptedImageValue(value) {
    const parsed = this.parseEncryptedPayload(value);
    return !!(parsed && parsed.kadu_img_enc === 1 && parsed.v === 2 &&
      Array.isArray(parsed.i) && Array.isArray(parsed.c));
  },

  async encryptImageValue(dataUrl, dataKeyBytes) {
    if (this.isEncryptedImageValue(dataUrl)) return dataUrl;
    const payload = JSON.parse(await this.encryptWithDataKey(String(dataUrl), dataKeyBytes));
    return JSON.stringify({ kadu_img_enc: 1, v: 2, i: payload.i, c: payload.c });
  },

  async decryptImageValue(value, dataKeyBytes) {
    if (typeof value === "string" && value.startsWith("data:image")) return value;
    if (!this.isEncryptedImageValue(value) || !dataKeyBytes) return null;
    const parsed = this.parseEncryptedPayload(value);
    return this.decryptWithDataKey({ v: 2, i: parsed.i, c: parsed.c }, dataKeyBytes);
  },

  async decryptWithDataKey(value, dataKeyBytes) {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      if (!parsed || parsed.v !== 2 || !parsed.i || !parsed.c || !dataKeyBytes)
        return null;
      const key = await this.importDataKey(dataKeyBytes);
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(parsed.i) },
        key, new Uint8Array(parsed.c),
      );
      return new TextDecoder().decode(plaintext);
    } catch (e) {
      return null;
    }
  },

  parseEncryptedPayload(value) {
    try {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (e) { return null; }
  },

  isCurrentEncryptedPayload(value) {
    const parsed = this.parseEncryptedPayload(value);
    if (!parsed) return false;
    if (parsed.v === 2 && Array.isArray(parsed.i) && Array.isArray(parsed.c))
      return true;
    return !!(
      parsed.kadu_encrypted &&
      parsed.version === 2 &&
      parsed.keyring &&
      parsed.keyring.version === 2 &&
      parsed.keyring.pinWrap &&
      parsed.keyring.recoveryWrap &&
      parsed.payload &&
      parsed.payload.v === 2 &&
      Array.isArray(parsed.payload.i) &&
      Array.isArray(parsed.payload.c)
    );
  },

  isEncryptedPayload(value) {
    const parsed = this.parseEncryptedPayload(value);
    return !!(
      parsed &&
      ((parsed.kadu_encrypted && parsed.payload) ||
        (parsed.s && parsed.i && parsed.c) ||
        (parsed.v === 2 && parsed.i && parsed.c))
    );
  },

  // 舊版 PIN-only／v1 envelope 只辨識為不支援格式，用來阻止空白覆寫；
  // 本版不再提供舊格式解密或原 PIN 還原路徑。
  isUnsupportedEncryptedPayload(value) {
    return this.isEncryptedPayload(value) && !this.isCurrentEncryptedPayload(value);
  },

  async encryptEnvelope(plaintext, pin, options) {
    const opts = options || {};
    if (!opts.dataKeyBytes || !opts.keyring || opts.keyring.version !== 2)
      throw new Error("進階加密尚未解鎖，已停止建立加密備份");
    const payload = JSON.parse(
      await this.encryptWithDataKey(plaintext, opts.dataKeyBytes),
    );
    return JSON.stringify({
      kadu_encrypted: 1,
      version: 2,
      keyring: opts.keyring,
      payload: payload,
    });
  },

  async decryptEnvelope(value, pin, options) {
    const opts = options || {};
    const parsed = this.parseEncryptedPayload(value);
    if (!parsed) return typeof value === "string" ? value : null;
    if (!this.isEncryptedPayload(parsed))
      return typeof value === "string" ? value : JSON.stringify(value);
    if (!this.isCurrentEncryptedPayload(parsed)) return null;

    const envelope = parsed.kadu_encrypted ? parsed : null;
    const payload = envelope ? envelope.payload : parsed;
    const keyring = envelope ? envelope.keyring : opts.keyring;
    let dataKeyBytes = opts.dataKeyBytes || null;
    if (!dataKeyBytes && opts.recoveryCode && keyring) {
      dataKeyBytes = await this.unwrapWithRecovery(keyring, opts.recoveryCode);
    }
    if (!dataKeyBytes && pin && keyring) {
      dataKeyBytes = await this.unwrapWithPin(keyring, pin);
    }
    if (!dataKeyBytes) return null;
    return this.decryptWithDataKey(payload, dataKeyBytes);
  },

};

// ==========================================
// [升級] 輕量級原生 IndexedDB 封裝引擎
// ==========================================
// ==========================================
// [升級] 輕量級原生 IndexedDB 封裝引擎 (支援圖片分離儲存)
// ==========================================
const StorageDB = {
  dbName: "LedgerPWADB",
  storeName: "keyval",
  imgStoreName: "images", // 新增圖片專用 Store
  _connections: new Set(),
  closeAll() {
    this._connections.forEach((db) => { try { db.close(); } catch (e) {} });
    this._connections.clear();
  },
  async clearAll() {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction([this.storeName, this.imgStoreName], "readwrite");
      tx.objectStore(this.storeName).clear();
      tx.objectStore(this.imgStoreName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB 交易失敗")); tx.onabort = () => reject(tx.error || new Error("IndexedDB 交易已中止"));
    });
  },
  async init() {
    return new Promise((resolve, reject) => {
      let req = indexedDB.open(this.dbName, 2); // 升級資料庫版本至 2
      req.onupgradeneeded = (e) => {
        let db = e.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
        if (!db.objectStoreNames.contains(this.imgStoreName)) {
          db.createObjectStore(this.imgStoreName);
        }
      };
      req.onsuccess = (e) => {
        const db = e.target.result;
        this._connections.add(db);
        db.onversionchange = () => { try { db.close(); } catch (err) {} this._connections.delete(db); };
        db.onclose = () => this._connections.delete(db);
        resolve(db);
      };
      req.onerror = () => reject("IndexedDB 初始化失敗");
      req.onblocked = () => reject("IndexedDB 被其他連線阻擋");
    });
  },
  async get(key) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.storeName, "readonly");
      let req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || tx.error || new Error("IndexedDB 讀取失敗"));
      tx.onabort = () => reject(tx.error || req.error || new Error("IndexedDB 交易已中止"));
    });
  },
  async set(key, val) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB 交易失敗")); tx.onabort = () => reject(tx.error || new Error("IndexedDB 交易已中止"));
    });
  },
  async remove(key) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB 交易失敗")); tx.onabort = () => reject(tx.error || new Error("IndexedDB 交易已中止"));
    });
  },
  // --- 新增：圖片專用非同步讀寫方法 ---
  async getImg(key) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.imgStoreName, "readonly");
      let req = tx.objectStore(this.imgStoreName).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || tx.error || new Error("IndexedDB 讀取失敗"));
      tx.onabort = () => reject(tx.error || req.error || new Error("IndexedDB 交易已中止"));
    });
  },
  async setImg(key, val) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.imgStoreName, "readwrite");
      tx.objectStore(this.imgStoreName).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB 交易失敗")); tx.onabort = () => reject(tx.error || new Error("IndexedDB 交易已中止"));
    });
  },
  async removeImg(key) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      let tx = db.transaction(this.imgStoreName, "readwrite");
      tx.objectStore(this.imgStoreName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("IndexedDB 交易失敗")); tx.onabort = () => reject(tx.error || new Error("IndexedDB 交易已中止"));
    });
  },
};

// ==========================================
// [升級] 前端圖片極致壓縮引擎 (轉 Base64)
// ==========================================
const compressImage = (
  file,
  maxWidth = 800,
  maxHeight = 800,
  quality = 0.6,
) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth || h > maxHeight) {
          const ratio = Math.min(maxWidth / w, maxHeight / h);
          w *= ratio;
          h *= ratio;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = reject;
    };
    reader.onerror = reject;
  });
};
