// syncService.js - Google Drive 雲端同步模組
const notifyKaduUser = (message) => {
  if (typeof window !== "undefined" && typeof window.showKaduDialog === "function") window.showKaduDialog(message);
  else if (typeof window !== "undefined") {
    window.__kaduDialogQueue = Array.isArray(window.__kaduDialogQueue) ? window.__kaduDialogQueue : [];
    window.__kaduDialogQueue.push(message);
  }
};
const SyncService = {
  tokenClient: null,
  _syncPromise: null,
  _queuedManual: null,
  _readyPromise: null,

  ready(timeoutMs) {
    if (typeof google !== "undefined" && google.accounts)
      return Promise.resolve(true);
    if (this._readyPromise) return this._readyPromise;
    const limit = Number(timeoutMs) || 10000;
    this._readyPromise = new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (typeof google !== "undefined" && google.accounts) return resolve(true);
        if (Date.now() - started > limit) { this._readyPromise = null; return resolve(false); }
        setTimeout(check, 200);
      };
      check();
    });
    return this._readyPromise;
  },

  init(clientId, onSuccessCallback) {
    if (!clientId || typeof google === "undefined") return;
    this.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: (res) => onSuccessCallback(Object.assign({}, res, { silent: !!this._silentLogin })),
      error_callback: (err) => { onSuccessCallback({ error: (err && err.type) || "popup_failed", silent: !!this._silentLogin }); },
    });
  },

  login(silent) {
    if (!this.tokenClient) return false;
    this._silentLogin = !!silent;
    // 手動登入不用 prompt:"consent"（每次強制帳號/同意畫面，看起來像被登出）；
    // 空 prompt 會沿用既有 Google 工作階段與已授權範圍，只在需要時才跳畫面。
    try {
      this.tokenClient.requestAccessToken({ prompt: silent ? "none" : "" });
    } catch (e) {
      return false;
    }
    return true;
  },

  logout(context) {
    const token = context.settings.googleToken;
    context.settings.googleToken = "";
    context.settings.googleLinked = false;
    try { localStorage.removeItem("kadu_google_token"); sessionStorage.removeItem("kadu_google_token"); } catch (e) {}
    context.saveSettings(false);
    // 撤銷 Google 授權（best effort）：登出不只清本機 token
    try {
      if (token && window.google && google.accounts && google.accounts.oauth2 && google.accounts.oauth2.revoke) {
        google.accounts.oauth2.revoke(token, () => {});
      }
    } catch (e) {}
  },

  // 安全合併：墓碑雙向套用；同 ID 衝突以 updated_at 較新者為準，
  // 無時間戳的舊資料衝突保留雲端版並計入 conflicts，絕不靜默以舊本機覆蓋雲端。
  mergeData(data, cloudData) {
    // 入口驗證（任何 mutation 之前）：非 plain object 或已知欄位型別錯誤，
    // 整包拒絕合併，本機與雲端資料都不變更，避免壞資料污染帳本。
    const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
    const validatePackage = (pkg, label) => {
      if (!isPlainObject(pkg)) return label + "不是帳本物件";
      const arrayFields = ["transactions","accounts","fixed_assets","installments","loans","savings_goals","recurring","project_budgets","split_projects","split_records","quick_entries","investments","quick_tags","custom_tags","deleted_ids","deleted_keys"];
      for (const field of arrayFields)
        if (pkg[field] !== undefined && !Array.isArray(pkg[field])) return label + "欄位「" + field + "」格式錯誤";
      return "";
    };
    if (typeof sanitizePrototypeKeys === "function") sanitizePrototypeKeys(cloudData);
    const invalidReason = validatePackage(data, "本機資料") || validatePackage(cloudData, "雲端資料");
    if (invalidReason) {
      const invalidError = new Error("資料格式無效（" + invalidReason + "），已停止合併且未變更任何資料");
      invalidError.isInvalidCloudData = true;
      throw invalidError;
    }
    if (cloudData._kaduBookName) {
      // 帳本改名以時間戳較新者為準；舊版無時間戳時維持雲端名稱優先。
      const cloudNameAt = Number(cloudData._kaduBookNameAt) || 0;
      const localNameAt = Number(data._kaduBookNameAt) || 0;
      if (!data._kaduBookName || cloudNameAt > localNameAt || (cloudNameAt === 0 && localNameAt === 0)) {
        data._kaduBookName = cloudData._kaduBookName;
        data._kaduBookNameAt = Math.max(cloudNameAt, localNameAt);
      }
    }
    delete cloudData._kaduBookId; delete cloudData._kaduBookName; delete cloudData._kaduBookNameAt;
    if (data && typeof data === "object") { delete data._kaduBookId; }
    if (cloudData) delete cloudData._kaduHeartbeat; delete data._kaduHeartbeat; delete data._kaduRemoteHeartbeat;
    const mergeStrArray = (a, b) => Array.from(new Set([...(a || []), ...(b || [])]));
    const deleted = new Set(mergeStrArray(data.deleted_ids, cloudData.deleted_ids));
    const deletedIdTimes = {};
    [data, cloudData].forEach((source) => {
      Object.keys(source.deleted_id_times || {}).forEach((id) => {
        deletedIdTimes[id] = Math.max(Number(deletedIdTimes[id]) || 0, Number(source.deleted_id_times[id]) || 0);
      });
    });
    data.deleted_id_times = deletedIdTimes;
    data.deleted_ids = Array.from(deleted);
    const deletedKeyTimes = {};
    const readdedKeyTimes = {};
    [data, cloudData].forEach((source) => {
      Object.keys(source.deleted_key_times || {}).forEach((key) => {
        deletedKeyTimes[key] = Math.max(Number(deletedKeyTimes[key]) || 0, Number(source.deleted_key_times[key]) || 0);
      });
      Object.keys(source.deleted_key_readded_at || {}).forEach((key) => {
        readdedKeyTimes[key] = Math.max(Number(readdedKeyTimes[key]) || 0, Number(source.deleted_key_readded_at[key]) || 0);
      });
    });
    const deletedKeys = new Set(
      mergeStrArray(data.deleted_keys, cloudData.deleted_keys).filter((key) => {
        const deletedAt = Number(deletedKeyTimes[key]) || 0;
        const readdedAt = Number(readdedKeyTimes[key]) || 0;
        return readdedAt <= deletedAt;
      }),
    );
    data.deleted_keys = Array.from(deletedKeys);
    data.deleted_key_times = deletedKeyTimes;
    data.deleted_key_readded_at = readdedKeyTimes;
    const stableHash = (value) => {
      let text = JSON.stringify(value, Object.keys(value || {}).sort());
      let h1 = 0x811c9dc5, h2 = 0x01000193;
      for (let i = 0; i < text.length; i++) {
        h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ text.charCodeAt(text.length - 1 - i), 0x85ebca6b) >>> 0;
      }
      return h1.toString(36) + h2.toString(36);
    };
    const withDeterministicIds = (arr, key) => {
      const seen = {};
      return (arr || []).map((item) => {
        if (!item || typeof item !== "object") return item;
        if (item.id) return item;
        let base = "legacy_" + key + "_" + stableHash(item);
        seen[base] = (seen[base] || 0) + 1;
        return Object.assign({}, item, { id: seen[base] > 1 ? base + "_" + seen[base] : base });
      });
    };
    let conflicts = 0;
    let syncWarnings = [];
    const stamp = (item) => {
      if (!item) return 0;
      let v = item.updated_at || item.updatedAt || item.last_modified || item.lastModified || 0;
      let n = typeof v === "number" ? v : Date.parse(v);
      return Number.isFinite(n) ? n : 0;
    };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const mergeArrayById = (localArr, cloudArr, key) => {
      let map = new Map();
      // 墓碑救援（與記帳範本相同規則）：項目更新時間晚於刪除時間，
      // 代表刪除後又被較新編輯改過，保留項目、移除墓碑並提示；
      // 較舊或同時則維持刪除。
      const keyLabels = { transactions: "明細", accounts: "帳戶", fixed_assets: "固定資產", installments: "分期", loans: "貸款", savings_goals: "存錢目標", recurring: "定期項目", project_budgets: "專案預算", split_projects: "分帳專案", split_records: "分帳紀錄" };
      const staysDeleted = (item) => {
        if (!item || !item.id || !deleted.has(item.id)) return false;
        const deletedAt = Number(deletedIdTimes[item.id]) || 0;
        if (deletedAt > 0 && stamp(item) > deletedAt) {
          deleted.delete(item.id);
          delete deletedIdTimes[item.id];
          syncWarnings.push((keyLabels[key] || "項目") + "「" + (item.name || item.desc || item.id) + "」曾在另一台裝置被刪除，但有較新的修改，已保留，請確認是否要刪除。");
          return false;
        }
        return true;
      };
      withDeterministicIds(cloudArr, key || "item").forEach((item) => {
        if (item && item.id && !staysDeleted(item)) map.set(item.id, item);
      });
      withDeterministicIds(localArr, key || "item").forEach((item) => {
        if (!item || !item.id || staysDeleted(item)) return;
        if (!map.has(item.id)) { map.set(item.id, item); return; }
        let cloudItem = map.get(item.id);
        if (same(item, cloudItem)) return;
        let ls = stamp(item), cs = stamp(cloudItem);
        let winner = ls > cs ? item : cloudItem;
        if (ls <= cs) conflicts++;
        // 瘦身基期欄位取兩邊較大值，避免一台裝置結轉後另一台同步遺失股利／折舊基期。
        if (item.base_dividend !== undefined || cloudItem.base_dividend !== undefined)
          winner.base_dividend = Math.max(Number(item.base_dividend) || 0, Number(cloudItem.base_dividend) || 0);
        winner.archived_dividend_total = Math.max(Number(item.archived_dividend_total) || 0, Number(cloudItem.archived_dividend_total) || 0);
        winner.dividend_start_date = [item.dividend_start_date || "", cloudItem.dividend_start_date || ""].filter(Boolean).sort()[0] || winner.dividend_start_date;
        if (item.base_accumulated_depreciation !== undefined || cloudItem.base_accumulated_depreciation !== undefined)
          winner.base_accumulated_depreciation = Math.max(Number(item.base_accumulated_depreciation) || 0, Number(cloudItem.base_accumulated_depreciation) || 0);
        if (item.deleted_depreciation_months || cloudItem.deleted_depreciation_months)
          winner.deleted_depreciation_months = mergeStrArray(item.deleted_depreciation_months, cloudItem.deleted_depreciation_months);
        if (item.deleted_months || cloudItem.deleted_months)
          winner.deleted_months = mergeStrArray(item.deleted_months, cloudItem.deleted_months);
        map.set(item.id, winner);
      });
      return Array.from(map.values());
    };
    // 記帳範本專用合併：兩邊新增都保留（union），刪除以 tombstone 時間判斷；
    // 刪除後又被較新編輯改過則保留並提示；同 ID／同名內容衝突不靜默覆蓋，
    // 保留兩份（衝突份改名加註）並在同步完成時提示使用者檢查。
    const mergeQuickEntries = (localArr, cloudArr) => {
      const normalizeName = (q) => String((q && q.name) || "").trim().toLowerCase();
      const contentKey = (q) => JSON.stringify([q && q.type, q && q.amount, q && q.desc, q && q.subAccount, q && q.paymentAcc, q && q.fromAcc, q && q.toAcc, q && q.currency]);
      const byId = new Map();
      const order = [];
      const consider = (item, side) => {
        if (!item || typeof item !== "object") return;
        const entry = Object.assign({}, item);
        if (!entry.id) entry.id = "legacy_quick_entries_" + stableHash(entry);
        const deletedAt = Number(deletedIdTimes[entry.id]) || 0;
        if (deleted.has(entry.id)) {
          if (stamp(entry) > deletedAt && deletedAt > 0) {
            deleted.delete(entry.id);
            delete deletedIdTimes[entry.id];
            syncWarnings.push("記帳範本「" + (entry.name || entry.id) + "」曾在另一台裝置被刪除，但本機有較新的修改，已保留範本，請確認是否要刪除。");
          } else return;
        }
        if (!byId.has(entry.id)) { byId.set(entry.id, entry); order.push(entry.id); return; }
        const existing = byId.get(entry.id);
        if (same(existing, entry)) return;
        const es = stamp(existing), ns = stamp(entry);
        if (es !== ns) {
          const winner = ns > es ? entry : existing;
          const loser = ns > es ? existing : entry;
          byId.set(entry.id, winner);
          syncWarnings.push("記帳範本「" + (winner.name || entry.id) + "」兩台裝置內容不同，已保留較新版本（" + (winner.amount !== undefined ? "$" + winner.amount : "") + "），舊版本（" + (loser.amount !== undefined ? "$" + loser.amount : "") + "）未套用，請檢查。");
          conflicts++;
          return;
        }
        // 無法判定新舊：兩份都保留，衝突份另給 id 並改名，不覆蓋任何一邊。
        const clone = Object.assign({}, entry, {
          id: entry.id + "_conflict_" + stableHash(entry),
          name: String(entry.name || "範本") + "（同步衝突）",
          updated_at: Math.max(es, ns) || Date.now(),
        });
        if (!byId.has(clone.id)) { byId.set(clone.id, clone); order.push(clone.id); }
        syncWarnings.push("記帳範本「" + (entry.name || entry.id) + "」兩台裝置內容不同且無法判定新舊，已保留兩份，衝突份改名為「" + clone.name + "」，請檢查後刪除不需要的一份。");
        conflicts++;
      };
      withDeterministicIds(cloudArr, "quick_entries").forEach((item) => consider(item, "cloud"));
      withDeterministicIds(localArr, "quick_entries").forEach((item) => consider(item, "local"));
      let merged = order.map((id) => byId.get(id)).filter(Boolean);
      // 同名同類型但不同 id：內容相同去重；內容不同保留兩份並改名提示。
      const seenName = {};
      merged = merged.filter((entry) => {
        const key = String(entry.type || "expense") + "|" + normalizeName(entry);
        if (!normalizeName(entry)) return true;
        if (!seenName[key]) { seenName[key] = entry; return true; }
        const first = seenName[key];
        if (contentKey(first) === contentKey(entry)) {
          deleted.add(entry.id);
          deletedIdTimes[entry.id] = Math.max(stamp(first), stamp(entry), Date.now());
          return false;
        }
        entry.name = String(entry.name || "範本") + "（同步衝突）";
        entry.updated_at = Math.max(stamp(entry), Date.now());
        syncWarnings.push("記帳範本「" + first.name + "」在兩台裝置各有一份且內容不同，已保留兩份，另一份改名為「" + entry.name + "」，請檢查。");
        conflicts++;
        return true;
      });
      data.deleted_ids = Array.from(deleted);
      data.deleted_id_times = deletedIdTimes;
      return merged;
    };
    if (cloudData.quick_entries || data.quick_entries)
      data.quick_entries = mergeQuickEntries(data.quick_entries, cloudData.quick_entries);
    data._localTransactionsForInvestMerge = (data.transactions || []).slice();
    const arrays = ["transactions","accounts","fixed_assets","installments","loans","savings_goals","recurring","project_budgets","split_projects","split_records"];
    arrays.forEach((key) => {
      if (cloudData[key] || data[key]) data[key] = mergeArrayById(data[key], cloudData[key], key);
    });
    data.deleted_ids = Array.from(deleted);
    data.deleted_id_times = deletedIdTimes;
    // 兩台裝置各自瘦身：同一 scope 且來源明細為子集／同 cutoff 的期初結轉只保留一筆，
    // 其餘寫入墓碑，避免同步後餘額翻倍。來源不重疊的結轉則保留，代表各自獨有歷史。
    {
      const isRollover = (tx) => !!(tx && (tx.is_rollover_opening || String(tx.id || "").startsWith("tx_rollover_")));
      const rollovers = (data.transactions || []).filter(isRollover).sort((a, b) => {
        let aSource = Array.isArray(a.rollover_source_ids) ? a.rollover_source_ids.length : -1;
        let bSource = Array.isArray(b.rollover_source_ids) ? b.rollover_source_ids.length : -1;
        if (aSource !== bSource) return bSource - aSource;
        let ca = a.rollover_cutoff || a.date || "", cb = b.rollover_cutoff || b.date || "";
        if (ca !== cb) return ca < cb ? 1 : -1;
        return stamp(b) - stamp(a);
      });
      const keptRollovers = [];
      rollovers.forEach((tx) => {
        let scope = tx.scope || "personal";
        let source = Array.isArray(tx.rollover_source_ids) ? tx.rollover_source_ids : null;
        let duplicateOf = keptRollovers.find((kept) => {
          if ((kept.scope || "personal") !== scope) return false;
          let keptSource = Array.isArray(kept.rollover_source_ids) ? kept.rollover_source_ids : null;
          if (source && keptSource && source.length > 0 && keptSource.length > 0) {
            let keptSet = new Set(keptSource);
            return source.every((id) => keptSet.has(id));
          }
          if (source && keptSource) return false;
          return (tx.rollover_cutoff || tx.date || "") === (kept.rollover_cutoff || kept.date || "");
        });
        if (duplicateOf) {
          // 保留被去重結轉的信用卡帳單快照（同帳戶+結帳日取較新一筆）。
          if (Array.isArray(tx.rollover_credit_statements) && tx.rollover_credit_statements.length) {
            if (!Array.isArray(duplicateOf.rollover_credit_statements)) duplicateOf.rollover_credit_statements = [];
            tx.rollover_credit_statements.forEach((stmt) => {
              let exists = duplicateOf.rollover_credit_statements.some((s) => s && stmt && s.account_id === stmt.account_id && s.close_date === stmt.close_date);
              if (!exists) duplicateOf.rollover_credit_statements.push(stmt);
            });
          }
          deleted.add(tx.id);
        }
        else {
          let partial = source && source.length ? keptRollovers.find((kept) => {
            if ((kept.scope || "personal") !== scope) return false;
            let keptSource = Array.isArray(kept.rollover_source_ids) ? kept.rollover_source_ids : null;
            if (!keptSource || !keptSource.length) return false;
            let keptSet = new Set(keptSource);
            let overlap = source.filter((id) => keptSet.has(id)).length;
            return overlap > 0 && overlap < Math.min(source.length, keptSource.length);
          }) : null;
          if (partial) {
            tx.rollover_overlap_conflict = true;
            partial.rollover_overlap_conflict = true;
            let keptSet2 = new Set(partial.rollover_source_ids || []);
            let overlapCount = source.filter((id) => keptSet2.has(id)).length;
            syncWarnings.push("兩台裝置封存來源部分重疊（共同明細 " + overlapCount + " 筆），共同明細可能重複計算；舊結轉缺少逐筆金額，無法安全自動修復。已標記衝突並阻擋再次封存，請立即匯出 JSON 備份、停用第二台裝置記帳，並以單一裝置的正確備份還原後再同步。");
          }
          keptRollovers.push(tx);
        }
      });
      if (rollovers.length) {
        data.transactions = (data.transactions || []).filter((tx) => tx && !deleted.has(tx.id));
        data.deleted_ids = Array.from(deleted);
      }
    }
    // 投資併發合併：物件本身可能被一邊覆寫，改以明細聯集重算股數／成本；
    // 勝出物件扣除其原明細推導值作為基期，保留瘦身後已結轉的持股基期。
    {
      const derived = (txs) => {
        let map = {};
        (txs || []).forEach((tx) => {
          if (!tx || !tx.invest_symbol || deleted.has(tx.id)) return;
          let key = tx.invest_symbol;
          if (!map[key]) map[key] = { shares: 0, cost: 0 };
          let shares = Number(tx.invest_shares) || 0;
          let cost = Number(tx.invest_cost_value) || 0;
          if (tx.invest_action === "buy" || tx.invest_action === "init") {
            map[key].shares += shares; map[key].cost += cost;
          } else if (tx.invest_action === "stock_dividend") {
            map[key].shares += shares;
          } else if (tx.invest_action === "sell") {
            map[key].shares -= shares; map[key].cost -= cost;
          }
        });
        return map;
      };
      const localDerived = derived(data._localTransactionsForInvestMerge || []);
      const cloudDerived = derived(cloudData.transactions || []);
      const unionDerived = derived(data.transactions || []);
      const groups = {};
      const addGroup = (item, side) => {
        if (!item || (item.id && deleted.has(item.id))) return;
        let key = item.symbol || item.id;
        if (!key) return;
        if (!groups[key]) groups[key] = {};
        groups[key][side] = item;
      };
      (cloudData.investments || []).forEach((item) => addGroup(item, "cloud"));
      (data.investments || []).forEach((item) => addGroup(item, "local"));
      data.investments = Object.keys(groups).map((key) => {
        let local = groups[key].local || null;
        let cloud = groups[key].cloud || null;
        let winnerSide = local && cloud ? (stamp(local) > stamp(cloud) ? "local" : "cloud") : (local ? "local" : "cloud");
        let winner = Object.assign({}, winnerSide === "local" ? local : cloud);
        let other = winnerSide === "local" ? cloud : local;
        let sideDerived = (winnerSide === "local" ? localDerived : cloudDerived)[key] || { shares: 0, cost: 0 };
        let union = unionDerived[key] || { shares: 0, cost: 0 };
        winner.shares = Math.max(0, (Number(winner.shares) || 0) - sideDerived.shares + union.shares);
        winner.total_cost = Math.max(0, (Number(winner.total_cost) || 0) - sideDerived.cost + union.cost);
        if (winner.shares === 0) winner.total_cost = 0;
        winner.base_dividend = Math.max(Number(local && local.base_dividend) || 0, Number(cloud && cloud.base_dividend) || 0);
        winner.archived_dividend_total = Math.max(Number(local && local.archived_dividend_total) || 0, Number(cloud && cloud.archived_dividend_total) || 0);
        winner.dividend_start_date = [(local && local.dividend_start_date) || "", (cloud && cloud.dividend_start_date) || ""].filter(Boolean).sort()[0] || winner.dividend_start_date;
        let localPriceAt = Number(local && local.last_price_at) || 0;
        let cloudPriceAt = Number(cloud && cloud.last_price_at) || 0;
        let priceSource = localPriceAt > cloudPriceAt ? local : cloudPriceAt > localPriceAt ? cloud : winner;
        if (priceSource && Number(priceSource.last_price) > 0) {
          winner.last_price = Number(priceSource.last_price);
          winner.last_price_at = Math.max(localPriceAt, cloudPriceAt) || winner.last_price_at;
        } else if (!(Number(winner.last_price) > 0) && other && Number(other.last_price) > 0) {
          winner.last_price = Number(other.last_price);
          winner.last_price_at = Number(other.last_price_at) || winner.last_price_at;
        }
        let localSold = Number(local && local.base_sold_cost) || 0;
        let cloudSold = Number(cloud && cloud.base_sold_cost) || 0;
        let realizedSource = localSold > cloudSold ? local : cloud;
        winner.base_sold_cost = Math.max(localSold, cloudSold);
        winner.base_realized_gain = Number(realizedSource && realizedSource.base_realized_gain) || 0;
        ["div_history_cutoff","div_base_shares","div_backfilled_after_cutoff"].forEach((field) => {
          let lv = local && local[field], cv = cloud && cloud[field];
          if (field === "div_history_cutoff") winner[field] = String(lv || "") > String(cv || "") ? lv : cv;
          else winner[field] = Math.max(Number(lv) || 0, Number(cv) || 0);
        });
        if (!winner.currency && other && other.currency) winner.currency = other.currency;
        winner.updated_at = Math.max(stamp(local), stamp(cloud)) || winner.updated_at;
        return winner;
      });
      delete data._localTransactionsForInvestMerge;
    }
    data.quick_tags = mergeStrArray(data.quick_tags, cloudData.quick_tags).filter((tag) => !deletedKeys.has("qtag:" + tag));
    data.custom_tags = mergeStrArray(data.custom_tags, cloudData.custom_tags).filter((tag) => !deletedKeys.has("ctag:" + tag));
    if (!data.archived_dividends_by_symbol) data.archived_dividends_by_symbol = {};
    Object.keys(cloudData.archived_dividends_by_symbol || {}).forEach((key) => {
      data.archived_dividends_by_symbol[key] = Math.max(
        Number(data.archived_dividends_by_symbol[key]) || 0,
        Number(cloudData.archived_dividends_by_symbol[key]) || 0,
      );
    });
    if (!data.archived_dividend_meta_by_symbol) data.archived_dividend_meta_by_symbol = {};
    Object.keys(cloudData.archived_dividend_meta_by_symbol || {}).forEach((key) => {
      const incoming = cloudData.archived_dividend_meta_by_symbol[key] || {};
      const current = data.archived_dividend_meta_by_symbol[key] || (data.archived_dividend_meta_by_symbol[key] = { start_date: "", total: 0 });
      if (incoming.start_date && (!current.start_date || incoming.start_date < current.start_date)) current.start_date = incoming.start_date;
      current.total = Math.max(Number(current.total) || 0, Number(incoming.total) || 0, Number(data.archived_dividends_by_symbol[key]) || 0);
    });
    if (!data.main_categories) data.main_categories = { Expense: [], Income: [] };
    ["Expense", "Income"].forEach((type) => {
      data.main_categories[type] = mergeStrArray(
        data.main_categories[type],
        cloudData.main_categories && cloudData.main_categories[type],
      ).filter((name) => !deletedKeys.has("mcat:" + type + ":" + name));
    });
    if (!data.archived_realized_by_symbol) data.archived_realized_by_symbol = {};
    [data.archived_realized_by_symbol, cloudData.archived_realized_by_symbol || {}].forEach((source) => {
      Object.keys(source).forEach((key) => {
        let current = data.archived_realized_by_symbol[key] || { gain: 0, sold_cost: 0 };
        let incoming = source[key] || {};
        if ((Number(incoming.sold_cost) || 0) >= (Number(current.sold_cost) || 0)) {
          data.archived_realized_by_symbol[key] = {
            gain: Number(incoming.gain) || 0,
            sold_cost: Number(incoming.sold_cost) || 0,
          };
        }
      });
    });
    // 物件型設定以整體更新時間決定優先序；無時間戳舊資料雲端優先。
    ["budgets","smart_tags","currencyRates"].forEach((key) => {
      let localStamp = Number(data[key + "_updated_at"]) || 0;
      let cloudStamp = Number(cloudData[key + "_updated_at"]) || 0;
      data[key] = localStamp > cloudStamp
        ? Object.assign({}, cloudData[key] || {}, data[key] || {})
        : Object.assign({}, data[key] || {}, cloudData[key] || {});
      data[key + "_updated_at"] = Math.max(localStamp, cloudStamp);
      const prefix = key === "budgets" ? "budget:" : key === "currencyRates" ? "rate:" : "smart:";
      Object.keys(data[key] || {}).forEach((name) => {
        if (deletedKeys.has(prefix + name)) delete data[key][name];
      });
    });
    // 分類去重：兩台裝置各自建立同名子分類（不同 id）同步後會重複出現（如午餐兩次）。
    // 保留第一個 id，其餘 id 的明細/分帳/範本引用改指向保留 id，再移除重複科目。
    {
      const seenAcc = {};
      const remap = {};
      (data.accounts || []).forEach((a) => {
        if (!a || !a.id || (a.type !== "Expense" && a.type !== "Income")) return;
        const key = a.type + "|" + String(a.category || "") + "|" + String(a.name || "").trim();
        if (seenAcc[key] && seenAcc[key] !== a.id) remap[a.id] = seenAcc[key];
        else seenAcc[key] = a.id;
      });
      if (Object.keys(remap).length) {
        const fixId = (id) => remap[id] || id;
        (data.transactions || []).forEach((tx) => {
          ["debits", "credits"].forEach((side) => (tx[side] || []).forEach((e) => { if (e) e.account_id = fixId(e.account_id); }));
        });
        (data.split_records || []).forEach((r) => { if (r) r.expenseAcc = fixId(r.expenseAcc); });
        (data.quick_entries || []).forEach((q) => { if (q) q.subAccount = fixId(q.subAccount); });
        (data.recurring || []).forEach((r) => { if (r) r.categoryAcc = fixId(r.categoryAcc); });
        data.accounts = (data.accounts || []).filter((a) => !(a && remap[a.id]));
        Object.keys(remap).forEach((id) => deleted.add(id));
        data.deleted_ids = Array.from(deleted);
      }
      ["Expense", "Income"].forEach((type) => {
        if (data.main_categories && Array.isArray(data.main_categories[type]))
          data.main_categories[type] = Array.from(new Set(data.main_categories[type].filter(Boolean)));
      });
    }
    data.defaults_initialized = !!(
      data.defaults_initialized ||
      cloudData.defaults_initialized ||
      (data.accounts && data.accounts.length) ||
      (data.transactions && data.transactions.length)
    );
    // 分帳解除結算同步對帳：專案已解除（較新）但結算明細還在另一台，
    // 或結算明細已被刪除但專案仍標已結算，都以較新狀態為準，避免復活。
    (data.split_projects || []).forEach((proj) => {
      if (!proj || !proj.id) return;
      const compact = String(proj.name || "").replace(/\s+/g, "");
      const settlementTxs = (data.transactions || []).filter((tx) => tx && (
        tx.split_project_id === proj.id ||
        (String(tx.desc || "") === "[群組結算] " + proj.name) ||
        (String(tx.desc || "").indexOf("[群組結算]") === 0 && Array.isArray(tx.tags) && tx.tags.includes(compact))
      ));
      if (!proj.is_settled && settlementTxs.length && stamp(proj) > 0) {
        settlementTxs.forEach((tx) => { deleted.add(tx.id); deletedIdTimes[tx.id] = Math.max(Number(deletedIdTimes[tx.id]) || 0, stamp(proj)); });
        data.transactions = (data.transactions || []).filter((tx) => tx && !deleted.has(tx.id));
        data.deleted_ids = Array.from(deleted);
        data.deleted_id_times = deletedIdTimes;
      } else if (proj.is_settled && !settlementTxs.length) {
        const tombstoned = Object.keys(deletedIdTimes).some((id) => deleted.has(id));
        if (tombstoned && stamp(proj) === 0) proj.is_settled = false;
      }
    });
    data.transactions = (data.transactions || []).sort((a, b) => {
      let d1 = a && a.date ? a.date : "", d2 = b && b.date ? b.date : "";
      if (d1 !== d2) return d1 < d2 ? 1 : -1;
      return String(b && b.id ? b.id : "").localeCompare(String(a && a.id ? a.id : ""));
    });
    return { conflicts: conflicts, deletedCount: deleted.size, warnings: syncWarnings };
  },

  syncWithDrive(context, isManual = false) {
    // Single-flight：並發呼叫共用同一次同步，避免重複下載／合併／PATCH。
    // 404 內部重試帶 _drive404Retried，必須繞過 guard 才能真正重跑。
    if (this._syncPromise && !(context && context._drive404Retried)) {
      if (isManual) {
        this._queuedManual = context;
        if (context && typeof context.onSyncQueued === "function") context.onSyncQueued();
        else if (typeof alert !== "undefined") notifyKaduUser("同步進行中，已排入完成後再同步一次。");
      }
      return this._syncPromise;
    }
    const run = this._syncWithDriveOnce(context, isManual);
    if (!(context && context._drive404Retried)) {
      this._syncPromise = run;
      const clear = () => {
        if (this._syncPromise === run) this._syncPromise = null;
        if (this._queuedManual) {
          const queued = this._queuedManual;
          this._queuedManual = null;
          setTimeout(() => this.syncWithDrive(queued, true), 0);
        }
      };
      run.then(clear, clear);
    }
    return run;
  },

  async _syncWithDriveOnce(context, isManual = false) {
    const {
      settings,
      data,
      currentBookId,
      syncStatus,
      isSyncing,
      saveSettings,
      setupDefaultData,
      runAutoTasks,
      updateCharts,
      StorageDB,
      CryptoUtils,
      pin,
      getPin,
      getEncryptionState,
      recoverCloudEncryption,
      onPlainDriveMigrationComplete,
    } = context;
    let encryptionState =
      typeof getEncryptionState === "function"
        ? getEncryptionState()
        : { pin: typeof getPin === "function" ? getPin() : pin || "" };
    let cloudEncrypted = false;
    const activePin = () => encryptionState.pin || "";
    const hasEncryptionSession = () =>
      !!encryptionState.dataKeyBytes &&
      !!((encryptionState.keyring && encryptionState.keyring.version === 2) ||
        (settings.pinKeyring && settings.pinKeyring.version === 2));
    const isAdvancedEncryption = () =>
      settings.securityMode === "advanced" && !!settings.pinEnabled &&
      !!(settings.pinKeyring && settings.pinKeyring.version === 2);
    const allowPlainDriveMigration = () =>
      !!encryptionState.allowPlainDriveMigration;
    const completePlainDriveMigration = () => {
      if (!allowPlainDriveMigration()) return;
      if (
        settings.pendingDrivePlainMigrationBooks &&
        typeof settings.pendingDrivePlainMigrationBooks === "object"
      ) {
        delete settings.pendingDrivePlainMigrationBooks[currentBookId.value];
        if (!Object.keys(settings.pendingDrivePlainMigrationBooks).length)
          settings.pinKeyring = null;
      }
      saveSettings(false);
      if (typeof onPlainDriveMigrationComplete === "function")
        onPlainDriveMigrationComplete();
    };
    // 收據圖片隨 Drive 備份：進階模式只上傳加密圖片；一般模式明文（與帳本相同等級）。
    const collectReceiptImages = async () => {
      const images = {};
      if (!StorageDB || !StorageDB.getImg) return images;
      const ids = [...new Set((data.transactions || []).map((tx) => tx && tx.receipt_image_id).filter(Boolean))];
      for (const id of ids) {
        try {
          let img = await StorageDB.getImg(id);
          if (!img) continue;
          if (isAdvancedEncryption() && typeof img === "string" && img.startsWith("data:image")) {
            if (!hasEncryptionSession()) {
              const locked = new Error("PIN 尚未解鎖，已停止上傳以避免收據圖片明文外洩");
              locked.isPinLocked = true;
              throw locked;
            }
            img = await CryptoUtils.encryptImageValue(img, encryptionState.dataKeyBytes);
            await StorageDB.setImg(id, img).catch(() => {});
          }
          images[id] = img;
        } catch (e) { if (e && e.isPinLocked) throw e; }
      }
      return images;
    };
    const restoreReceiptImages = async (cloudData) => {
      if (!cloudData || !cloudData.receipt_images || typeof cloudData.receipt_images !== "object") return;
      if (StorageDB && StorageDB.setImg) {
        for (const [id, img] of Object.entries(cloudData.receipt_images)) {
          if (typeof img === "string" && img) await StorageDB.setImg(id, img).catch(() => {});
        }
      }
      delete cloudData.receipt_images;
    };
    const buildUploadBody = async () => {
      const receiptImages = await collectReceiptImages();
      const bookMeta = (settings.booksIndex || []).find((b) => b && b.id === currentBookId.value);
      const metaNameAt = Number(bookMeta && bookMeta.name_updated_at) || 0;
      const dataNameAt = Number(data._kaduBookNameAt) || 0;
      const uploadBookName = data._kaduBookName && dataNameAt > metaNameAt
        ? data._kaduBookName
        : (bookMeta && bookMeta.name ? bookMeta.name : (data._kaduBookName || ""));
      const payload = Object.assign({}, data, { receipt_images: receiptImages, _kaduBookId: String(currentBookId.value), _kaduBookName: uploadBookName, _kaduBookNameAt: Math.max(metaNameAt, dataNameAt) });
      delete payload._kaduRemoteHeartbeat;
      delete payload._kaduHeartbeat;
      if (!isAdvancedEncryption() && (!cloudEncrypted || allowPlainDriveMigration()))
        return JSON.stringify(payload);
      if (!hasEncryptionSession()) {
        const locked = new Error("PIN 尚未解鎖，已停止上傳以避免明文外洩");
        locked.isPinLocked = true;
        throw locked;
      }
      return CryptoUtils.encryptEnvelope(JSON.stringify(payload), activePin(), {
        dataKeyBytes: encryptionState.dataKeyBytes || null,
        keyring: encryptionState.keyring || settings.pinKeyring || null,
      });
    };
    const decodeCloudData = async (raw) => {
      let value = raw;
      if (CryptoUtils.isUnsupportedEncryptedPayload(value)) {
        cloudEncrypted = true;
        const unsupported = new Error("Drive 備份是本版不支援的舊版加密格式，已停止同步且未覆寫");
        unsupported.isPinLocked = true;
        unsupported.isUnsupportedCloudBackup = true;
        throw unsupported;
      }
      if (CryptoUtils.isEncryptedPayload(value)) {
        cloudEncrypted = true;
        // 使用者已明確準備救援（救援碼 + 新 PIN）時，必須優先走救援重建，
        // 不能被既有 PIN session（含一般模式防窺 PIN）先解密而繞過切換進階／設定新 PIN。
        const recoveryPrepared = !!encryptionState.prepared ||
          (CryptoUtils.isValidSecret(encryptionState.newPin) &&
            String(encryptionState.recoveryCode || "").trim());
        if (recoveryPrepared && typeof recoverCloudEncryption === "function") {
          let recovered = await recoverCloudEncryption(raw, encryptionState);
          if (recovered && recovered.plaintext) {
            encryptionState = Object.assign({}, encryptionState, recovered, { prepared: false });
            settings.securityMode = "advanced";
            settings.pendingDrivePlainMigrationBooks = {};
            settings.pinEnabled = true;
            value = recovered.plaintext;
          } else {
            const locked = new Error("雲端備份救援失敗，請確認救援碼與新 PIN");
            locked.isPinLocked = true;
            locked.isCloudRecoveryNeeded = true;
            throw locked;
          }
        } else value = hasEncryptionSession()
          ? await CryptoUtils.decryptEnvelope(value, activePin(), {
              dataKeyBytes: encryptionState.dataKeyBytes || null,
              keyring: encryptionState.keyring || settings.pinKeyring || null,
              recoveryCode: encryptionState.recoveryCode || "",
            })
          : null;
        if (!value && typeof recoverCloudEncryption === "function") {
          let recovered = await recoverCloudEncryption(raw, encryptionState);
          if (recovered && recovered.plaintext) {
            encryptionState = Object.assign({}, encryptionState, recovered);
            settings.securityMode = "advanced";
            settings.pendingDrivePlainMigrationBooks = {};
            settings.pinEnabled = true;
            value = recovered.plaintext;
          }
        }
        if (!value) {
          const locked = new Error("雲端備份已加密，請輸入救援碼並設定新 PIN 後再同步");
          locked.isPinLocked = true;
          locked.isCloudRecoveryNeeded = true;
          throw locked;
        }
      }
      if (typeof value === "string") {
        try { return JSON.parse(value); } catch (e) { return null; }
      }
      return value;
    };

    if (!settings.googleToken) {
      if (isManual) notifyKaduUser("⚠️ 尚未登入 Google，請先登入後再同步。");
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      syncStatus.value = "offline";
      if (isManual) notifyKaduUser("⚠️ 目前離線，Google 連結保留，恢復網路後會自動同步。");
      return;
    }
    isSyncing.value = true;
    const withTimeout = (promise, ms, action) => Promise.race([
      promise,
      new Promise((resolve, reject) => setTimeout(() => {
        const err = new Error(action + "逾時，請確認網路後再按一次同步");
        err.isSyncTimeout = true;
        reject(err);
      }, ms)),
    ]);
    const gapiRequest = async (req, action) => {
      const label = action || "Google Drive 請求";
      let url = req.path;
      if (req.params) {
        const qs = new URLSearchParams(req.params).toString();
        url += (url.includes("?") ? "&" : "?") + qs;
      }
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetchWithTimeout(url, {
            method: req.method || "GET",
            headers: { Authorization: "Bearer " + settings.googleToken },
          }, label);
          const text = await res.text();
          let result = null;
          try { result = text ? JSON.parse(text) : null; } catch (e) { result = text; }
          if (!res.ok) {
            const detail = result && result.error ? String(result.error.message || (result.error.errors && result.error.errors[0] && result.error.errors[0].reason) || "") : "";
            const error = new Error(label + "失敗（HTTP " + res.status + (detail ? "：" + detail.slice(0, 120) : "") + "）");
            error.status = res.status;
            error.detail = detail;
            throw error;
          }
          return { result: result, status: res.status };
        } catch (e) {
          lastError = e;
          const retryable = e && (e.isSyncTimeout || !e.status || e.status >= 500 || (e.status === 403 && /rate|quota|userRateLimit/i.test(String(e.detail || e.message || ""))));
          if (!retryable || attempt === 1) throw e;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      throw lastError;
    };
    const fetchWithTimeout = async (url, options, action) => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 30000) : null;
      try {
        return await fetch(url, controller ? Object.assign({}, options, { signal: controller.signal }) : options);
      } catch (e) {
        if (e && e.name === "AbortError") {
          const err = new Error((action || "Google Drive 上傳") + "逾時，請確認網路後再按一次同步");
          err.isSyncTimeout = true;
          throw err;
        }
        throw e;
      } finally { if (timer) clearTimeout(timer); }
    };
    const assertFetchOk = async (res, action) => {
      if (!res || !res.ok) {
        let detail = "";
        try { const t = res ? await res.text() : ""; const j = t ? JSON.parse(t) : null; detail = j && j.error ? String(j.error.message || "") : ""; } catch (e) {}
        const error = new Error(
          action + "失敗" + (res ? "（HTTP " + res.status + (detail ? "：" + detail.slice(0, 120) : "") + "）" : ""),
        );
        error.status = res ? res.status : 0;
        error.detail = detail;
        throw error;
      }
      return res;
    };
    // 上傳（PATCH 覆寫同一檔／POST 建立）遇網路中斷、逾時、5xx、403 限流自動重試一次，
    // 每次重建 body（FormData/Blob 不重用）；其他錯誤直接拋出並帶 HTTP 細節供診斷。
    const fetchUploadWithRetry = async (url, makeOptions, action) => {
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetchWithTimeout(url, await makeOptions(), action);
          return await assertFetchOk(res, action);
        } catch (e) {
          lastError = e;
          const retryable = e && (e.isSyncTimeout || !e.status || e.status >= 500 || (e.status === 403 && /rate|quota|userRateLimit/i.test(String(e.detail || e.message || ""))));
          if (!retryable || attempt === 1) throw e;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      throw lastError;
    };
    const assertGapiResult = (res, action) => {
      if (!res || !res.result || res.result.error) {
        const status =
          res && res.result && res.result.error
            ? res.result.error.code || res.status || 0
            : res
              ? res.status || 0
              : 0;
        const error = new Error(action + "失敗（HTTP " + status + "）");
        error.status = status;
        throw error;
      }
      return res.result;
    };

    try {
            if (!settings.fileIds || typeof settings.fileIds !== "object") settings.fileIds = {};
      let currentFileName = `ledger_data_${currentBookId.value}.json`;
      // 舊版只有全域 fileId，無法確定屬於哪本帳；先驗證 Drive 檔名，
      // 避免升級後先切到另一本帳同步時，把舊帳本檔案誤綁到新帳本。
      if (settings.fileId && !settings.fileIds[currentBookId.value]) {
        if (settings.fileIdBookId === currentBookId.value) {
          settings.fileIds[currentBookId.value] = settings.fileId;
        } else if (!settings.fileIdBookId) {
          try {
            let meta = await gapiRequest({
              path: `https://www.googleapis.com/drive/v3/files/${settings.fileId}`,
              method: "GET",
              params: { fields: "id,name,trashed" },
            });
            let metaResult = assertGapiResult(meta, "驗證雲端備份");
            if (metaResult && metaResult.name === currentFileName && !metaResult.trashed)
              settings.fileIds[currentBookId.value] = settings.fileId;
          } catch (metaError) {
            if (!metaError || metaError.status !== 404) throw metaError;
            settings.fileId = "";
            saveSettings(false);
          }
        }
      }
      let fileId = settings.fileIds[currentBookId.value] || "";
      const rememberFileId = (id) => {
        settings.fileIds[currentBookId.value] = id || "";
        settings.fileId = id || "";
        settings.fileIdBookId = currentBookId.value;
        saveSettings(false);
      };

      // 多個同名備份檔：全部探索，逐檔下載合併，避免空白重複檔遮蔽真帳本。
      const candidateMap = new Map();
      if (fileId) candidateMap.set(fileId, { id: fileId, modifiedTime: "" });
      const listCandidates = async (q) => {
        const res = await gapiRequest({
          path: "https://www.googleapis.com/drive/v3/files",
          method: "GET",
          params: { q: q, orderBy: "modifiedTime desc", pageSize: 20, fields: "files(id,name,modifiedTime,trashed,appProperties)" },
        }, "查詢雲端備份");
        const result = assertGapiResult(res, "查詢雲端備份");
        (result.files || []).forEach((f) => { if (f && f.id && !f.trashed) candidateMap.set(f.id, f); });
      };
      await Promise.all([
        listCandidates(`name='${currentFileName}' and trashed=false`),
        listCandidates("appProperties has { key='kaduBookId' and value='" + String(currentBookId.value).replace(/'/g, "") + "' } and trashed=false"),
      ]);
      const candidates = Array.from(candidateMap.values()).slice(0, 5);
      let duplicateWarning = candidates.length > 1
        ? "偵測到 " + candidates.length + " 個同名雲端備份，已逐檔合併並保留其他檔案未刪除；建議確認後在 Drive 清理重複檔。"
        : "";
      if (candidates.length > 0) {
        const downloaded = [];
        await Promise.all(candidates.map(async (candidate) => {
          try {
            const fileRes = await gapiRequest({
              path: `https://www.googleapis.com/drive/v3/files/${candidate.id}?alt=media`,
              method: "GET",
            });
            const cloudRaw = assertGapiResult(fileRes, "下載雲端備份");
            const cloudData = await decodeCloudData(cloudRaw);
            if (cloudData && typeof cloudData === "object" && (cloudData.accounts || cloudData.transactions)) {
              const richness = (cloudData.transactions || []).length * 10 + (cloudData.accounts || []).length;
              downloaded.push({ id: candidate.id, modifiedTime: candidate.modifiedTime || "", data: cloudData, richness: richness });
            }
          } catch (e) {
            if (e && (e.isPinLocked || e.isUnsupportedCloudBackup || e.isCloudRecoveryNeeded)) throw e;
            if (candidates.length === 1) throw e;
          }
        }));
        if (!downloaded.length) {
          const invalidError = new Error("雲端資料無效，已保留本機資料防止覆蓋");
          invalidError.isInvalidCloudData = true;
          throw invalidError;
        }
        downloaded.sort((a, b) => b.richness - a.richness || String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
        fileId = downloaded[0].id;
        rememberFileId(fileId);
        const getRevision = async () => {
          const meta = await gapiRequest({
            path: `https://www.googleapis.com/drive/v3/files/${fileId}`,
            method: "GET",
            params: { fields: "id,headRevisionId,version,modifiedTime,appProperties" },
          });
          const r = assertGapiResult(meta, "查詢雲端版本");
          return r ? String(r.headRevisionId || r.version || r.modifiedTime || "") : "";
        };
        const revisionBefore = await getRevision();
        {
          let cloudData = downloaded[0].data;
            let mergeResult = { conflicts: 0, warnings: duplicateWarning ? [duplicateWarning] : [] };
            for (const item of downloaded) {
              await restoreReceiptImages(item.data);
              const one = this.mergeData(data, item.data);
              mergeResult.conflicts += one.conflicts || 0;
              mergeResult.warnings = mergeResult.warnings.concat(one.warnings || []);
            }
            if (typeof setupDefaultData === "function")
              setupDefaultData(data, typeof DEFAULT_CATEGORIES !== "undefined" ? DEFAULT_CATEGORIES : {});
            try { runAutoTasks(); } catch (e) { console.warn("同步後自動任務失敗，已隔離不影響同步", e); }
            let mergedDataStr = JSON.stringify(data);
            if (isAdvancedEncryption() || (cloudEncrypted && !allowPlainDriveMigration())) {
              if (!hasEncryptionSession()) {
                const locked = new Error("PIN 尚未解鎖，已停止保存／上傳以避免明文外洩");
                locked.isPinLocked = true;
                throw locked;
              }
              mergedDataStr = await CryptoUtils.encryptWithDataKey(
                mergedDataStr, encryptionState.dataKeyBytes,
              );
            }
            await StorageDB.set("ledger_backup_" + currentBookId.value, mergedDataStr);
            // 條件寫入防護：下載合併期間雲端若被其他裝置更新，停止上傳避免覆蓋。
            const revisionNow = await getRevision();
            if (revisionBefore && revisionNow && revisionNow !== revisionBefore) {
              const conflict = new Error("雲端備份已被其他裝置更新，已停止上傳避免覆蓋，請重新同步");
              conflict.isSyncConflict = true;
              throw conflict;
            }
            await fetchUploadWithRetry(
              `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
              async () => ({
                method: "PATCH",
                headers: { Authorization: `Bearer ${settings.googleToken}`, "Content-Type": "application/json" },
                body: await buildUploadBody(),
              }),
              "上傳合併資料",
            );
            completePlainDriveMigration();
            try { updateCharts(); } catch (e) { console.warn("同步後圖表更新失敗，已隔離", e); }
            if (mergeResult.warnings && mergeResult.warnings.length && !(context && context.suppressAlerts))
              notifyKaduUser("⚠️ " + mergeResult.warnings.join("\n"));
            else if (mergeResult.conflicts > 0 && !(context && context.suppressAlerts))
              notifyKaduUser("⚠️ 同步發現 " + mergeResult.conflicts + " 筆同 ID 衝突，已保留較新／雲端版本，避免舊資料覆蓋。請檢查最近編輯內容。");
            else if (isManual && !(context && context.suppressAlerts))
              notifyKaduUser("✅ 多裝置資料已自動智慧合併，並同步至最新狀態！");
        }
        syncStatus.value = "ok";
      } else {
        let res = await fetchUploadWithRetry(
          "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
          async () => {
            let form = new FormData();
            form.append("metadata", new Blob([JSON.stringify({ name: currentFileName, mimeType: "application/json", appProperties: { kaduBookId: String(currentBookId.value) } })], { type: "application/json" }));
            form.append("file", new Blob([await buildUploadBody()], { type: "application/json" }));
            return { method: "POST", headers: { Authorization: `Bearer ${settings.googleToken}` }, body: form };
          },
          "建立雲端備份",
        );
        let result = await res.json();
        if (!result || !result.id) {
          throw new Error("建立雲端備份失敗：回應缺少檔案 ID");
        }
        rememberFileId(result.id);
        completePlainDriveMigration();
        syncStatus.value = "ok";
        if (isManual && !(context && context.suppressAlerts)) notifyKaduUser("雲端備份已建立");
      }
    } catch (e) {
      if (e && e.status === 404 && !context._drive404Retried) {
        if (!settings.fileIds || typeof settings.fileIds !== "object") settings.fileIds = {};
        settings.fileIds[currentBookId.value] = "";
        if (!settings.fileIdBookId || settings.fileIdBookId === currentBookId.value) {
          settings.fileId = "";
          settings.fileIdBookId = currentBookId.value;
        }
        saveSettings(false);
        context._drive404Retried = true;
        try {
          return await this.syncWithDrive(context, isManual);
        } finally {
          delete context._drive404Retried;
        }
      }
      syncStatus.value = e && (e.isInvalidCloudData || e.isPinLocked || e.isSyncConflict) ? "warning" : "error";
      console.warn("GDrive Sync Error", e);
      if (e.status === 401 && !(typeof navigator !== "undefined" && navigator.onLine === false)) {
        settings.googleToken = "";
        try { localStorage.removeItem("kadu_google_token"); sessionStorage.removeItem("kadu_google_token"); } catch (err) {}
        saveSettings(false);
        if (isManual) notifyKaduUser("權限過期，請重新登入");
      } else if (isManual) {
        notifyKaduUser(
          e && e.isInvalidCloudData
            ? "⚠️ 雲端資料無效，已保留本機資料防止覆蓋！"
            : e && e.isUnsupportedCloudBackup
              ? "⚠️ Drive 備份是本版不支援的舊版加密格式，系統已停止同步且未覆寫。若這是測試資料，請保留 JSON 備份後，在 Google Drive 刪除或改名該帳本備份檔，再重新同步；本機資料不會被空白覆蓋。"
              : e && e.isCloudRecoveryNeeded
                ? "⚠️ 雲端備份是進階加密格式。一般模式不會自動改成明文；請到設定 > 安全模式與 PIN 防窺鎖 > 進階加密 > 還原 Drive 加密備份，輸入救援碼並設定新 PIN 後再同步。"
              : e && e.isSyncConflict
                ? "⚠️ 雲端備份剛被其他裝置更新，已停止上傳避免覆蓋。請再按一次同步，系統會重新合併。"
              : e && e.isPinLocked
                ? "⚠️ PIN 尚未解鎖，已停止同步，未上傳明文資料。"
              : e && e.isSyncTimeout
                ? "⚠️ 同步逾時已停止，本機資料已保留，Google 連結未取消。請確認網路後再按一次立即同步。"
                : "⚠️ Google Drive 同步失敗，本機資料已保留，請稍後再試。" + (e && e.message ? "（" + String(e.message).slice(0, 160) + "）" : ""),
        );
      }
    } finally {
      isSyncing.value = false;
    }
  },
};
