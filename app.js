// v1.1.134 版本握手：index 與 app.js 混版時不掛載（避免原始模板/modal 全露），清快取重載一次。
(function(){var v="1.1.134";if(window.__KADU_INDEX_VERSION&&window.__KADU_INDEX_VERSION!==v){var k="kadu_mixed_reload_"+v;if(!sessionStorage.getItem(k)){try{sessionStorage.setItem(k,"1");sessionStorage.setItem("kadu_update_splash_at",String(Date.now()))}catch(e){}Promise.allSettled([("caches" in window?caches.keys().then(function(ks){return Promise.all(ks.map(function(x){return caches.delete(x)}))}):Promise.resolve()),(navigator.serviceWorker&&navigator.serviceWorker.getRegistrations?navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.unregister()}))}):Promise.resolve())]).then(function(){location.reload();});}throw new Error("Kadu 版本不一致，正在重新載入");}})();
const {
  createApp,
  ref,
  reactive,
  computed,
  onMounted,
  watch,
  nextTick,
  shallowRef,
  toRaw, // 新增此行，用於極速拷貝資料給 Worker
} = Vue;

const app = createApp({
  setup() {
    // ------------------------------------------------------------------------
    // 1. 全域 UI 狀態
    // ------------------------------------------------------------------------
    let hasShownStorageWarning = false; // 容量預警防干擾變數
    let lastQuotaAlertAt = 0; // 空間已滿提示去重（避免連續彈窗）
    let suppressQuotaAlert = false; // persistWithFeedback 已有重試對話框時不重複彈
    let lastSettingsSaveAlertAt = 0;
    const isAppReady = ref(false);
    const swVersion = ref("v1.1.134"); // 此處與 sw.js 中的 CACHE_NAME 保持一致
    const updateReady = ref(!!window.__kaduUpdateReady);
    const updateChecking = ref(false);
    const updateCheckStatus = ref("");
    window.addEventListener("kadu-update-ready", () => { updateReady.value = true; updateCheckStatus.value = "新版已準備好，點上方按鈕更新。"; });
    const applyAppUpdate = async () => {
      updateCheckStatus.value = "正在更新…";
      try {
        if (typeof window.__kaduApplyUpdate === "function") await window.__kaduApplyUpdate();
        else location.reload();
      } catch (e) { location.reload(); }
    };
    const checkForAppUpdate = async () => {
      if (updateReady.value) { applyAppUpdate(); return; }
      if (updateChecking.value) return;
      updateChecking.value = true;
      updateCheckStatus.value = "";
      try {
        const result = typeof window.__kaduCheckForUpdate === "function" ? await window.__kaduCheckForUpdate() : "unsupported";
        if (result === "ready") { updateReady.value = true; updateCheckStatus.value = "新版已準備好，點上方按鈕更新。"; }
        else if (result === "latest") updateCheckStatus.value = "目前已是最新版（" + swVersion.value + "）。";
        else if (result === "unsupported") updateCheckStatus.value = "此瀏覽器不支援自動檢查，請重新整理頁面。";
        else updateCheckStatus.value = "檢查失敗，請確認網路後再試。";
      } catch (e) { updateCheckStatus.value = "檢查失敗，請確認網路後再試。"; }
      updateChecking.value = false;
    };
    const DEFAULT_GOOGLE_CLIENT_ID =
      "664581806293-63mbsgdv9oqs4b742349rlvf59a5kopv.apps.googleusercontent.com";
    const deferredPrompt = ref(null);
    const showInstallBanner = ref(false);

    const installPWA = async () => {
      if (deferredPrompt.value) {
        deferredPrompt.value.prompt();
        const { outcome } = await deferredPrompt.value.userChoice;
        // 無論接受或拒絕，prompt 都只能用一次；關閉橫幅避免留下按了沒反應的按鈕。
        showInstallBanner.value = false;
        deferredPrompt.value = null;
        if (outcome !== "accepted") {
          try { localStorage.setItem("kadu_install_dismissed", "1"); } catch (e) {}
        }
      }
    };

    const activeTab = ref(window.location.hash === "#entry" ? "entry" : "dashboard");
    const isDrawerOpen = ref(false);
    const resetPin = async () => {
      if (encryptedBackupLocked.value && !unsupportedBackupLocked.value) {
        pinError.value = "本機進階加密備份尚未解鎖，不能重設 PIN 或強制重置。請輸入 PIN 或使用救援碼，原備份不會被覆寫。";
        return;
      }
      if (encryptedBackupLocked.value && unsupportedBackupLocked.value) {
        if (!await showAppConfirm("這是本版不支援的舊版加密備份，原備份尚未覆寫。\n\n重置會清空本機所有測試資料與設定，之後可重新開始或匯入 JSON。確定重置嗎？")) return;
        const check = await showAppPrompt("請輸入大寫「RESET」以確認清空本機測試資料：");
        if (check !== "RESET") {
          pinError.value = "輸入錯誤，重置取消；舊備份仍未覆寫。";
          return;
        }
        localStorage.clear();
        sessionStorage.clear();
        const req = indexedDB.deleteDatabase("LedgerPWADB");
        req.onsuccess = () => window.location.reload();
        req.onerror = () => window.location.reload();
        req.onblocked = () => window.location.reload();
        return;
      }
      if (settings.securityMode !== "advanced") {
        if (!await showAppConfirm("忘記 PIN？\n\n一般模式的 PIN 只是 App 防窺鎖，不加密資料。重設只會移除 PIN 鎖，不會刪除帳本資料。\n\n提醒：拿到已解鎖裝置或你的 Google 帳號的人，仍可能看到資料。確定重設 PIN 鎖嗎？")) return;
        settings.pinEnabled = false;
        settings.pinVerifier = null;
        settings.pinHint = "";
        sessionPin = "";
        sessionDataKeyBytes = null;
        pinInput.value = "";
        pinError.value = "";
        isUnlocked.value = true;
        saveSettings(false);
        await initData();
        showAppAlert("✅ PIN 鎖已重設，帳本資料未刪除。可在設定重新設定 PIN。");
        return;
      }
      if (
        await showAppConfirm(
          "⚠️ 進階加密模式忘記 PIN？\n請先使用救援碼解鎖。若 PIN 與救援碼都遺失，強制重置將會「清空本機所有資料與設定」，加密備份也無法還原。\n\n確定要強制重置並清空本機資料嗎？",
        )
      ) {
        let check = await showAppPrompt("請輸入大寫「RESET」以確認執行：");
        if (check === "RESET") {
          localStorage.clear();
          sessionStorage.clear();

          // 忘記密碼需連同 IndexedDB 的底層資料庫整顆拔除
          const req = indexedDB.deleteDatabase("LedgerPWADB");
          req.onsuccess = () => window.location.reload();
          req.onerror = () => window.location.reload();
          req.onblocked = () => window.location.reload();
        } else {
          showAppAlert("輸入錯誤，重置取消。");
        }
      }
    };
    const entryMode = ref("expense");
    const dashboardScope = ref("all");
    const isUnlocked = ref(false);
    const encryptedBackupLocked = ref(false);
    const unsupportedBackupLocked = ref(false);
    const dataLoaded = ref(false);
    const pinInput = ref("");
    const pinError = ref("");
    const showRecoveryUnlock = ref(false);
    const recoveryCodeInput = ref("");
    const recoveryNewPin = ref("");
    const cloudRecovery = reactive({ code: "", newPin: "", prepared: false });
    const showPinRecoverySetup = ref(false);
    const pinRecoverySetup = reactive({
      mode: "",
      recoveryCode: "",
      exported: false,
      savedConfirmed: false,
      busy: false,
    });
    const syncStatus = ref("offline");
    const isOnline = ref(typeof navigator === "undefined" || navigator.onLine !== false);
    const showNotificationCenter = ref(false);
    const dismissedDashboardReminders = ref((() => {
      try {
        const parsed = JSON.parse(localStorage.getItem("kadu_dashboard_reminders_dismissed") || "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch (e) { return {}; }
    })());
    const dismissDashboardReminder = (id) => {
      if (!id) return;
      const today = typeof getLocalISODate === "function" ? getLocalISODate() : new Date().toISOString().substring(0, 10);
      const next = {};
      Object.keys(dismissedDashboardReminders.value || {}).forEach((key) => {
        if (dismissedDashboardReminders.value[key] === today) next[key] = today;
      });
      next[id] = today;
      dismissedDashboardReminders.value = next;
      try { localStorage.setItem("kadu_dashboard_reminders_dismissed", JSON.stringify(next)); } catch (e) {}
    };
    const seenNotificationIds = ref((() => {
      try {
        const parsed = JSON.parse(localStorage.getItem("kadu_notification_seen_ids") || "[]");
        return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
      } catch (e) { return []; }
    })());
    const saveSeenNotificationIds = () => {
      try { localStorage.setItem("kadu_notification_seen_ids", JSON.stringify(seenNotificationIds.value)); } catch (e) {}
    };
    const saveToast = ref("");
    let saveToastTimer = null;
    const showSaveToast = (msg) => {
      saveToast.value = msg || "已儲存";
      if (saveToastTimer) clearTimeout(saveToastTimer);
      saveToastTimer = setTimeout(() => { saveToast.value = ""; }, 2200);
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (e) {}
    };
    const appDialog = ref(null);
    const appDialogQueue = [];
    let appDialogResolver = null;
    const openNextAppDialog = () => {
      if (appDialog.value || !appDialogQueue.length) return;
      const next = appDialogQueue.shift();
      appDialogResolver = next.resolve;
      appDialog.value = next.dialog;
    };
    const enqueueAppDialog = (message, options, resolve) => {
      const opts = options || {};
      appDialogQueue.push({
        resolve: resolve || null,
        dialog: {
          title: opts.title || "卡度記帳",
          message: String(message || ""),
          confirmText: opts.confirmText || "確定",
          cancelText: opts.cancelText || "取消",
          showCancel: !!opts.showCancel,
          showInput: !!opts.showInput,
          inputValue: opts.inputValue === undefined || opts.inputValue === null ? "" : String(opts.inputValue),
          inputType: opts.inputType || "text",
        },
      });
      openNextAppDialog();
    };
    const pendingAppDialogs = new Map();
    const showAppDialog = (message, options) => {
      const opts = options || {};
      // 破壞性 confirm/prompt 連點或重入時共用同一個待答彈窗，避免排隊執行兩次。
      const dedupeKey = (opts.showCancel || opts.showInput) ? String(message || "") + "|" + JSON.stringify(opts) : "";
      if (dedupeKey && pendingAppDialogs.has(dedupeKey)) return pendingAppDialogs.get(dedupeKey);
      const promise = new Promise((resolve) => enqueueAppDialog(message, options, resolve));
      if (dedupeKey) {
        pendingAppDialogs.set(dedupeKey, promise);
        promise.then(() => pendingAppDialogs.delete(dedupeKey), () => pendingAppDialogs.delete(dedupeKey));
      }
      return promise;
    };
    const showAppAlert = (message) => { enqueueAppDialog(message, {}, null); };
    const showAppConfirm = (message) => showAppDialog(message, { showCancel: true });
    const showAppPrompt = (message, defaultValue, options) => showAppDialog(message, Object.assign({
      showCancel: true,
      showInput: true,
      inputValue: defaultValue === undefined || defaultValue === null ? "" : String(defaultValue),
    }, options || {})).then((result) => (result === false ? null : result));
    const closeAppDialog = (result) => {
      const dialog = appDialog.value;
      const resolver = appDialogResolver;
      appDialog.value = null;
      appDialogResolver = null;
      if (resolver) {
        if (dialog && dialog.showInput) resolver(result ? String(dialog.inputValue || "") : false);
        else resolver(!!result);
      }
      openNextAppDialog();
    };
    if (typeof window !== "undefined") {
      window.showKaduDialog = showAppAlert;
      window.showKaduConfirm = showAppConfirm;
      window.showKaduPrompt = showAppPrompt;
      const queuedDialogs = Array.isArray(window.__kaduDialogQueue) ? window.__kaduDialogQueue.splice(0) : [];
      queuedDialogs.forEach((message) => showAppAlert(message));
    }
    const stockQuoteFailures = ref((() => {
      try {
        const parsed = JSON.parse(localStorage.getItem("ledger_stock_quote_failures") || "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) { return []; }
    })());
    const saveStockQuoteFailures = (items) => {
      stockQuoteFailures.value = Array.isArray(items) ? items : [];
      try { localStorage.setItem("ledger_stock_quote_failures", JSON.stringify(stockQuoteFailures.value)); } catch (e) {}
    };
    const isSyncing = ref(false);
    const isProcessingLocal = ref(false);
     const maskData = ref(false);
const displayAmount = (value) =>
maskData.value && Number(value)
? "****"
: typeof formatNumber === "function"
? formatNumber(value)
: String(value || 0);
const highlightedTxId = ref("");
const showDoubleEntrySchool = ref(false);
    const schoolStage = ref("intro");
    const schoolQuizIndex = ref(0);
    const schoolQuizAnswer = ref("");
    const schoolQuizQuestions = [
      { title: "第 1 課：錢只是換地方放", question: "從銀行領 1,000 元到錢包，是哪一種？", options: ["收入", "支出", "轉帳"], answer: "轉帳", explain: "總資產不變，只是錢從銀行換到錢包，所以記轉帳。" },
      { title: "第 2 課：買東西", question: "用現金買咖啡 80 元，是哪一種？", options: ["收入", "支出", "轉帳"], answer: "支出", explain: "現金減少、飲食支出增加。" },
      { title: "第 3 課：薪水入帳", question: "薪水 36,000 元進銀行，是哪一種？", options: ["收入", "支出", "轉帳"], answer: "收入", explain: "銀行存款增加，同時認列薪資收入。" },
      { title: "第 4 課：信用卡", question: "刷卡買衣服 1,200 元，當下要怎麼記？", options: ["只記支出", "支出＋信用卡應繳", "繳卡費時才記支出"], answer: "支出＋信用卡應繳", explain: "刷卡當下先記支出與應繳負債；之後繳卡費是還債，不要重複記支出。" },
      { title: "第 5 課：貸款撥款", question: "銀行貸款 100,000 元撥進帳戶，是收入嗎？", options: ["是收入", "不是，是負債增加", "是轉帳"], answer: "不是，是負債增加", explain: "銀行存款增加，但同時欠銀行更多錢，所以不算收入。" },
      { title: "第 6 課：信用卡繳費", question: "用銀行存款繳信用卡費 1,200 元，要怎麼記？", options: ["再記一次支出", "轉帳還應繳", "收入"], answer: "轉帳還應繳", explain: "刷卡當下已記支出；繳費只是銀行存款減少、信用卡應繳減少，所以記轉帳。" },
      { title: "第 7 課：貸款還款", question: "每月還貸款 10,000 元，全部都是支出嗎？", options: ["全部支出", "本金減少負債、利息才是支出", "全部轉帳"], answer: "本金減少負債、利息才是支出", explain: "還本金是把欠的錢還掉；利息是使用借款的成本，才計入支出。" },
      { title: "第 8 課：代墊與報銷", question: "先幫公司墊 500 元，之後收到報銷，怎麼看？", options: ["墊款是支出、報銷是收入", "墊款是應收款、報銷是收回應收款", "都不用記"], answer: "墊款是應收款、報銷是收回應收款", explain: "代墊不是自己的消費；收到報銷也不是賺錢，只是把別人欠你的錢拿回來。" },
      { title: "第 9 課：退款", question: "買衣服刷卡 1,200 元後全額退款，要怎麼記？", options: ["記收入 1,200 元", "沖銷原支出與信用卡應繳", "記轉帳"], answer: "沖銷原支出與信用卡應繳", explain: "退款是取消原本消費，不是新增收入；用退款功能連回原明細最準。" },
      { title: "第 10 課：股票買進", question: "用現金買股票 42,000 元，是消費支出嗎？", options: ["是支出", "不是，是現金換成股票資產", "是收入"], answer: "不是，是現金換成股票資產", explain: "錢沒有花掉，只是從現金變成股票；手續費才是成本。" },
      { title: "第 11 課：股票賣出", question: "賣股票收到 45,000 元，全部都是收入嗎？", options: ["全部收入", "先收回成本，差額才是損益", "全部轉帳"], answer: "先收回成本，差額才是損益", explain: "賣出款包含原本投入的成本；扣除成本、手續費與稅後，差額才是獲利或虧損。" },
      { title: "第 12 課：股票配息", question: "收到股票現金股利 2,000 元，是哪一種？", options: ["收入", "支出", "轉帳"], answer: "收入", explain: "現金股利是投資帶來的收入；股票股利則是股數增加，不直接增加現金。" },
      { title: "第 13 課：分帳", question: "聚餐總共 900 元，你先付全部，自己那份 300 元，支出記多少？", options: ["900 元", "300 元，其餘是應收款", "0 元"], answer: "300 元，其餘是應收款", explain: "自己的消費才是支出；朋友那份先記應收款，收到錢時再沖銷。" },
    ];
    const currentSchoolQuestion = computed(() => schoolQuizQuestions[Math.min(schoolQuizIndex.value, schoolQuizQuestions.length - 1)]);
    const answerSchoolQuiz = (option) => { schoolQuizAnswer.value = option; };
    const nextSchoolQuestion = () => { if (schoolQuizIndex.value < schoolQuizQuestions.length - 1) { schoolQuizIndex.value += 1; schoolQuizAnswer.value = ""; } };
    const restartSchoolQuiz = () => { schoolStage.value = "quiz"; schoolQuizIndex.value = 0; schoolQuizAnswer.value = ""; };
    const openDoubleEntrySchool = () => { schoolStage.value = "intro"; schoolQuizIndex.value = 0; schoolQuizAnswer.value = ""; showDoubleEntrySchool.value = true; };
    const startSchoolQuiz = () => { schoolStage.value = "quiz"; schoolQuizIndex.value = 0; schoolQuizAnswer.value = ""; };
const getSignedTxAmountText = (tx) => {
  if (maskData.value) return "$****";
  const amt = Math.abs(Number(typeof getDebitAmount === "function" ? getDebitAmount(tx) : 0) || 0);
  const debitType = typeof getDebitAccType === "function" ? getDebitAccType(tx) : "";
  const creditType = typeof getCreditAccType === "function" ? getCreditAccType(tx) : "";
  let sign = "";
  if (tx && tx.is_refund) sign = "+";
  else if (debitType === "Expense") sign = "-";
  else if (creditType === "Income" || (debitType === "Asset" && creditType !== "Asset" && creditType !== "Liability")) sign = "+";
  return sign + "$" + displayAmount(amt);
};
const getGoalStatus = (goal) => {
const target = Number(goal && goal.target) || 0;
const saved = Number(goal && goal.saved) || 0;
const pct = target > 0? Math.round((saved / target) * 100): 0;
const deadline = goal && goal.deadline? String(goal.deadline): "";
const today = typeof getLocalISODate === "function"? getLocalISODate(): "";
if (target > 0 && saved >= target) return { pct: pct, label: "已達成", overdue: false};
if (deadline && today && deadline < today) return { pct: pct, label: "已逾期", overdue: true};
if (deadline) return { pct: pct, label: "進行中", overdue: false};
return { pct: pct, label: "未設期限", overdue: false};
};
    const googleRestoreHint = ref("");
    const syncStatusText = computed(() => {
      if (!isOnline.value) return "離線";
      if (isSyncing.value) return "同步中";
      if (syncStatus.value === "ok") return "已同步";
      if (syncStatus.value === "offline") return "資料存在瀏覽器中";
      if (syncStatus.value === "warning") return "同步警告，請立即同步";
      return "同步失敗";
    });
    const dashboardMonth = ref(getLocalISODate().substring(0, 7));
    const trendRange = ref(6); // 🌟 新增：淨資產走勢的時間跨度 (預設 6 個月)
    const fxRate = ref(1);

    const isCalcOpen = ref(false);
    const calcExpression = ref("");
    const isListening = ref(false);

    // ------------------------------------------------------------------------
    // 2. 報表與圖表狀態
    // ------------------------------------------------------------------------
    const reportView = ref("balance");
    const reportPeriod = ref("this_month");
    const reportStartDate = ref("");
    const reportEndDate = ref("");

    const expenseChartInstance = shallowRef(null);
    const assetChartInstance = shallowRef(null);
    const netWorthChartInstance = shallowRef(null);

    // ------------------------------------------------------------------------
    // 3. 彈窗控制狀態 (Modals)
    // ------------------------------------------------------------------------
    const isPinSettingOpen = ref(false); // [新增] 控制 PIN 碼設定區塊是否展開
    const showAddAccountModal = ref(false);
    const showInitialStockModal = ref(false);
    const showAddFixedAssetModal = ref(false);
    const showDisposalModal = ref(false);
    // 1. 新增 subsidyAmount (補助金)
    const disposalForm = reactive({
      type: "scrap",
      price: null,
      account: "",
      subsidyAmount: null,
    });

    // 2. 新增 date (購買日期) 與固定資產編輯/刪除邏輯
    const showEditFAModal = ref(false);
    const editFAForm = reactive({
      id: "",
      name: "",
      date: "",
      cost: null,
      months: 60,
    });

    const openEditFAModal = (fa) => {
      if (!fa) return;
      editFAForm.id = fa.id;
      editFAForm.name = fa.name;
      editFAForm.date =
        fa.purchase_date ||
        (typeof getLocalISODate === "function" ? getLocalISODate() : "");
      editFAForm.cost = fa.original_cost;
      editFAForm.months = fa.monthly_depreciation
        ? Math.round(fa.original_cost / fa.monthly_depreciation)
        : 60;
      showEditFAModal.value = true;
    };

    const saveEditFA = () => {
      editFAForm.name = String(editFAForm.name || "").trim();
      if (
        !editFAForm.name ||
        !isValidDateString(editFAForm.date) ||
        !(Number(editFAForm.cost) > 0) ||
        !(Number(editFAForm.months) > 0) ||
        !Number.isInteger(Number(editFAForm.months))
      )
        return showAppAlert(!editFAForm.name ? "請輸入固定資產名稱" : !isValidDateString(editFAForm.date) ? "請選擇有效日期" : !(Number(editFAForm.cost) > 0) ? "請輸入成本（必須大於 0）" : "請輸入折舊月數（必須是大於 0 的整數）");
      let fa = data.fixed_assets.find((f) => f && f.id === editFAForm.id);
      if (!fa) return;

      fa.name = editFAForm.name;
      fa.purchase_date = editFAForm.date;
      fa.original_cost = Number(editFAForm.cost);
      fa.monthly_depreciation = Math.round(Number(editFAForm.cost) / Number(editFAForm.months));

      // 同步更新原本的期初帳務明細與日期
      let initTx = data.transactions.find((t) => t && t.fa_init_id === fa.id);
      if (initTx) {
        initTx.date = editFAForm.date;
        initTx.desc = `購入固定資產: ${fa.name}`;
        if (initTx.debits && initTx.debits[0])
          initTx.debits[0].amount = editFAForm.cost;
        if (initTx.credits && initTx.credits[0])
          initTx.credits[0].amount = editFAForm.cost;

        // 重新排序交易明細 (因為日期可能改變了)
        data.transactions.sort((a, b) => {
          let d1 = a && a.date ? a.date : "";
          let d2 = b && b.date ? b.date : "";
          if (d1 !== d2) return d1 < d2 ? 1 : -1;
          let id1 = a && a.id ? a.id : "";
          let id2 = b && b.id ? b.id : "";
          return id2.localeCompare(id1);
        });
      }

      showEditFAModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 固定資產修改成功！");
    };

    const executeDeleteFAFromModal = async () => {
      if (
        !await showAppConfirm(
          "確定要刪除此固定資產嗎？這將會同步刪除「當時期初建檔」與「所有自動折舊」的交易紀錄！",
        )
      )
        return;

       // 1. 徹底刪除該資產產生的所有自動折舊明細，並逐筆寫墓碑防同步復活。
(data.transactions || []).forEach((t) => {
if (t && t.asset_id === editFAForm.id && typeof trackDeletion === "function")
trackDeletion(t.id);
});
data.transactions = data.transactions.filter(
(t) =>!(t && t.asset_id === editFAForm.id),
);

      // 2. 找出並刪除期初建檔明細 (這會連帶觸發 deleteTransaction 內部邏輯刪除 fixed_assets 陣列)
      let initTx = data.transactions.find(
        (t) => t && t.fa_init_id === editFAForm.id,
      );
      if (initTx) {
        await deleteTransaction(initTx.id, true);
      } else {
         // 防呆：若無期初明細，直接手動刪除資產並寫墓碑防同步復活。
if (typeof trackDeletion === "function") trackDeletion(editFAForm.id);
data.fixed_assets = data.fixed_assets.filter(
          (f) => f && f.id !== editFAForm.id,
        );
        autoBackup(true, true);
        updateCharts();
      }
      showEditFAModal.value = false;
      showAppAlert("✅ 固定資產及其相關折舊紀錄已徹底刪除！");
    };

    // ... 上方是 executeDeleteFAFromModal 的結束 ...

    const showAddLoanModal = ref(false);
    const showRateModal = ref(false);
    const showResetModal = ref(false);
    const resetConfirmText = ref("");
    const openResetModal = () => {
      resetConfirmText.value = "";
      showResetModal.value = true;
    };
    const cancelResetModal = () => {
      resetConfirmText.value = "";
      showResetModal.value = false;
    };
    const showNewBookModal = ref(false);

    // --- 新增：編輯帳本名稱狀態與函式 ---
    const showEditBookModal = ref(false);
    const editBookForm = reactive({ id: "", name: "" });

    const openEditBookModal = (book) => {
      if (!book) return;
      editBookForm.id = book.id;
      editBookForm.name = book.name;
      showEditBookModal.value = true;
    };

    const saveEditBookName = () => {
      const bookName = String(editBookForm.name || "").trim();
      if (!bookName) return showAppAlert("請輸入帳本名稱");
      if ((settings.booksIndex || []).some((b) => b && b.id !== editBookForm.id && String(b.name || "").trim().toLowerCase() === bookName.toLowerCase()))
        return showAppAlert("已有相同名稱的帳本，請改用不同名稱");
      editBookForm.name = bookName;
      let b = settings.booksIndex.find((x) => x && x.id === editBookForm.id);
      if (b) {
        b.name = editBookForm.name;
        b.name_updated_at = Date.now();
        saveSettings(false);
        // 目前帳本改名立即同步，讓其他裝置拿到新名稱（以 name_updated_at 判新舊）。
        try {
          if (editBookForm.id === currentBookId.value && settings.googleToken && isUnlocked.value && dataLoaded.value)
            syncWithGoogleDrive(false);
        } catch (e) {}
      }
      showEditBookModal.value = false;
      showAppAlert("✅ 帳本名稱修改成功！");
    };

    // --- 新增：首次使用引導狀態與函式 ---
    const showOnboardingModal = ref(false);
    const onboardingStep = ref(0);
    const appIntroTour = [
      { title: "歡迎使用卡度記帳", page: "日常帳本", body: "記下每一筆，就能看清本月結餘、淨資產與錢的流向，不用自己對帳。背後以複式記帳為核心：每一筆同時記借方與貸方，資產、負債與損益自動對得起來。", nav: "總覽", sample: [{label:"本月結餘",value:"$12,800",sub:"收入 $58,000・支出 $45,200"},{label:"淨資產",value:"$386,420",sub:"資產 $412,420・負債 $26,000"},{label:"借方＝貸方",value:"已平衡",sub:"複式記帳自動檢核"}] },
      { title: "總覽", page: "總覽", body: "看本月結餘、預算、支出分類、淨資產與資產配置，右上角鈴鐺集中提醒。", nav: "總覽", sample: [{label:"本月結餘",value:"$12,800",sub:"預算使用 42%",pct:42},{label:"支出分類",value:"飲食 $8,640",sub:"交通 $2,310・居家 $4,120"},{label:"資產配置",value:"活存 46%",sub:"投資 38%・應收款 16%"}] },
      { title: "記帳", page: "記帳", body: "支出、收入、轉帳都在這裡；可用語音、掃描發票、常用範本快速完成。", nav: "記帳", sample: [{label:"支出｜午餐",value:"$120",sub:"飲食／午餐・現金"},{label:"常用範本",value:"便當 $120",sub:"咖啡 $65・捷運 $30"},{label:"收據照片",value:"已附上",sub:"明細標題旁點圖示放大"}] },
      { title: "明細", page: "明細", body: "搜尋與篩選每一筆，收據照片點標題旁小圖示放大，左滑可編輯或刪除。", nav: "明細", sample: [{label:"午餐",value:"-$120",sub:"12/18・飲食／午餐・現金"},{label:"薪水",value:"+$58,000",sub:"12/05・薪資・銀行帳戶"},{label:"捷運",value:"-$30",sub:"12/18・交通・悠遊卡"}] },
      { title: "預算", page: "預算", body: "設定每月分類預算與存錢目標，總覽會同步顯示使用進度。", nav: "預算", sample: [{label:"飲食預算",value:"$8,640 / $15,000",sub:"已用 58%",pct:58},{label:"交通預算",value:"$2,310 / $5,000",sub:"已用 46%",pct:46},{label:"存錢目標",value:"$32,000 / $60,000",sub:"旅行基金",pct:53}] },
      { title: "專案與分帳", page: "專案與分帳中心", body: "個人專案靠 #標籤自動計入；群組分帳在專案內記代墊，再看誰給誰多少並分享明細。", nav: "專案", sample: [{label:"宜蘭跨年團",value:"進行中",sub:"13 人・已記 24 筆代墊"},{label:"結算結果",value:"小明 → 我 $860",sub:"尾差由先付者承擔"},{label:"#裝修專案",value:"$46,200",sub:"預算 $80,000",pct:58}] },
      { title: "資產與貸款", page: "資產與貸款", body: "管理現金、銀行、信用卡、投資與貸款，完整呈現資產與負債狀況。", nav: "資產", sample: [{label:"銀行帳戶",value:"$186,420",sub:"活存・薪轉戶"},{label:"信用卡",value:"-$8,640",sub:"本期應繳・1/5 到期"},{label:"車貸",value:"-$174,000",sub:"剩 29 期・本息自動拆分"}] },
      { title: "股票投資紀錄", page: "股票投資總覽", body: "記錄買賣、配息與配股，更新現價看市值與損益；期初建倉可補登既有持股。", nav: "資產", sample: [{label:"台積電 2330",value:"1,000 股",sub:"均價 $980・現價 $1,050"},{label:"未實現損益",value:"+$70,000",sub:"市值 $1,050,000"},{label:"配息紀錄",value:"$12,000",sub:"已入帳銀行帳戶"}] },
      { title: "三大財務表", page: "會計財務報表", body: "複式記帳自動產生資產負債表、損益表與現金流量表，看懂錢在哪裡、賺賠多少、現金怎麼流動。", nav: "總覽", sample: [{label:"資產負債表",value:"淨資產 $386,420",sub:"資產 $412,420・負債 $26,000"},{label:"損益表",value:"本月淨利 $12,800",sub:"收入 $58,000・支出 $45,200"},{label:"現金流量表",value:"淨流入 $9,300",sub:"營業 $12,800・投資 -$3,500"}] },
      { title: "設定與備份", page: "系統設定", body: "不用登入也能記帳，資料存在瀏覽器網站資料中。清除 cookie 或網站資料，會連帳本和收據照片一起清掉；清除前請先登入 Google 同步備份，或匯出 JSON 備份。", nav: "設定", sample: [{label:"Google 同步",value:"本週已同步",sub:"上次同步今天・建議一週一次"},{label:"JSON 備份",value:"已匯出",sub:"重大修改前先備份"},{label:"PIN 防窺鎖",value:"已開啟",sub:"進階加密在安全區"}] },
      { title: "開始使用", page: "開始使用", body: "可以先記第一筆，之後再補資產；也可以先前往設定資產。", nav: "總覽", sample: [{label:"先記第一筆",value:"午餐 $120",sub:"記完再補資產也可以"},{label:"設定資產",value:"現金・銀行・信用卡",sub:"之後再補也可以"},{label:"一週同步一次",value:"Google 備份",sub:"換裝置前記得同步"}] },
    ];
    const currentOnboardingStep = computed(() => appIntroTour[Math.min(Math.max(onboardingStep.value, 0), appIntroTour.length - 1)]);
    const isLastOnboardingStep = computed(() => onboardingStep.value >= appIntroTour.length - 1);
    const openOnboarding = () => { onboardingStep.value = 0; showOnboardingModal.value = true; };
    const nextOnboardingStep = () => { if (onboardingStep.value < appIntroTour.length - 1) onboardingStep.value += 1; };
    const prevOnboardingStep = () => { if (onboardingStep.value > 0) onboardingStep.value -= 1; };
    let onboardingTouchStartX = null;
    const onOnboardingTouchStart = (event) => { const touch = event && event.changedTouches && event.changedTouches[0]; onboardingTouchStartX = touch ? touch.clientX : null; };
    const onOnboardingTouchEnd = (event) => { const touch = event && event.changedTouches && event.changedTouches[0]; if (onboardingTouchStartX === null || !touch) return; const dx = touch.clientX - onboardingTouchStartX; onboardingTouchStartX = null; if (dx <= -40) nextOnboardingStep(); else if (dx >= 40) prevOnboardingStep(); };
    const finishOnboarding = () => {
      settings.hasSeenOnboarding = true;
      saveSettings(false);
      showOnboardingModal.value = false;
    };
    const completeOnboarding = () => {
      finishOnboarding();
      changeTab("assets"); // 導覽結束後才前往設定資產
    };
    const startOnboardingEntry = () => {
      finishOnboarding();
      changeTab("entry");
    };
    const dismissOnboarding = () => { finishOnboarding(); };
    const seenSplitSteps = ref((() => { try { return localStorage.getItem("kadu_seen_split_steps") === "1"; } catch (e) { return false; } })());
    const showSplitSteps = computed(() => !seenSplitSteps.value && !(data.split_projects && data.split_projects.length));
    const dismissSplitSteps = () => {
      seenSplitSteps.value = true;
      try { localStorage.setItem("kadu_seen_split_steps", "1"); } catch (e) {}
    };
    const seenInvestmentIntro = ref((() => { try { return localStorage.getItem("kadu_seen_investment_intro") === "1"; } catch (e) { return false; } })());
    const showInvestmentIntro = computed(() => !seenInvestmentIntro.value && !(data.investments && data.investments.length));
    const dismissInvestmentIntro = () => { seenInvestmentIntro.value = true; try { localStorage.setItem("kadu_seen_investment_intro", "1"); } catch (e) {} };
    const seenReportsIntro = ref((() => { try { return localStorage.getItem("kadu_seen_reports_intro") === "1"; } catch (e) { return false; } })());
    const showReportsIntro = computed(() => !seenReportsIntro.value);
    const dismissReportsIntro = () => { seenReportsIntro.value = true; try { localStorage.setItem("kadu_seen_reports_intro", "1"); } catch (e) {} };
    const seenEntryLoanIntro = ref((() => { try { return localStorage.getItem("kadu_seen_entry_loan_intro") === "1"; } catch (e) { return false; } })());
    const showEntryLoanIntro = computed(() => !seenEntryLoanIntro.value);
    const dismissEntryLoanIntro = () => { seenEntryLoanIntro.value = true; try { localStorage.setItem("kadu_seen_entry_loan_intro", "1"); } catch (e) {} };
    const seenEntryInvestIntro = ref((() => { try { return localStorage.getItem("kadu_seen_entry_invest_intro") === "1"; } catch (e) { return false; } })());
    const showEntryInvestIntro = computed(() => !seenEntryInvestIntro.value);
    const dismissEntryInvestIntro = () => { seenEntryInvestIntro.value = true; try { localStorage.setItem("kadu_seen_entry_invest_intro", "1"); } catch (e) {} };

    const showAddGoalModal = ref(false);
    const showUpdateGoalModal = ref(false);
    const showManualStockModal = ref(false);
    const showEditHoldingModal = ref(false);
    const editingHolding = reactive({ symbol: "", name: "", shares: null, totalCost: null, currency: "TWD", lastPrice: null });
    const openEditHolding = (inv) => {
      if (!inv) return;
      const real = (data.investments || []).find((i) => i && i.symbol === inv.symbol) || inv;
      editingHolding.symbol = real.symbol || "";
      editingHolding.name = String(real.name || "").replace(/^\[.*?\]\s*/, "");
      editingHolding.shares = Number(real.shares) || 0;
      editingHolding.totalCost = Number(real.total_cost) || 0;
      editingHolding.currency = real.currency || "TWD";
      editingHolding.lastPrice = Number(real.last_price) || null;
      showEditHoldingModal.value = true;
    };
    const submitEditHolding = () => {
      const inv = (data.investments || []).find((i) => i && i.symbol === editingHolding.symbol);
      if (!inv) return showAppAlert("找不到要編輯的持股");
      if (!isFinite(Number(editingHolding.shares)) || Number(editingHolding.shares) < 0)
        return showAppAlert("股數不可為負數");
      if (!isFinite(Number(editingHolding.totalCost)) || Number(editingHolding.totalCost) < 0)
        return showAppAlert("總成本不可為負數");
      if (editingHolding.lastPrice !== null && editingHolding.lastPrice !== "" && (!isFinite(Number(editingHolding.lastPrice)) || Number(editingHolding.lastPrice) < 0))
        return showAppAlert("現價不可為負數");
      inv.name = String(editingHolding.name || "").trim() || inv.name;
      inv.shares = Number(editingHolding.shares) || 0;
      inv.total_cost = inv.shares > 0 ? Number(editingHolding.totalCost) || 0 : 0;
      inv.currency = editingHolding.currency || "TWD";
      if (Number(editingHolding.lastPrice) > 0) {
        inv.last_price = Number(editingHolding.lastPrice);
        inv.last_price_at = Date.now();
        inv.last_price_date = getLocalISODate();
        inv.last_price_source = "手動修正";
      }
      inv.updated_at = Date.now();
      showEditHoldingModal.value = false;
      autoBackup(true, true); updateCharts();
      showAppAlert("✅ 持股已更新");
    };
    const deleteHolding = async (inv) => {
      if (!inv) return;
      const txCount = (data.transactions || []).filter((tx) => tx && tx.invest_symbol === inv.symbol).length;
      const warn = Number(inv.shares) > 0
        ? "此持股仍有 " + inv.shares + " 股，刪除後投資總覽不再顯示；" + txCount + " 筆買賣／配息明細會保留在明細中。\n\n確定刪除持股紀錄？"
        : "確定移除此零股持股紀錄？歷史明細保留。";
      if (!await showAppConfirm(warn)) return;
      if (inv.id) trackDeletion(inv.id);
      trackDeletedKey("inv:" + inv.symbol + "|" + String(inv.currency || "TWD").toUpperCase());
      data.investments = (data.investments || []).filter((i) => !(i && i.symbol === inv.symbol && String(i.currency || "TWD").toUpperCase() === String(inv.currency || "TWD").toUpperCase()));
      autoBackup(true, true); updateCharts();
    };
    const manualStockDrafts = ref([]);
    const manualStockQuoteDate = ref(getLocalISODate());
    const manualStockImportText = ref("");
    const openManualStockModal = () => {
      manualStockQuoteDate.value = getLocalISODate();
      manualStockImportText.value = "";
      manualStockDrafts.value = (data.investments || [])
        .filter((inv) => inv && Number(inv.shares) > 0)
        .map((inv) => ({
          id: inv.id, symbol: inv.symbol, name: inv.name || inv.symbol,
          price: Number(inv.last_price) || null,
          quoteDate: inv.last_price_date || "",
          source: inv.last_price_source || "",
        }));
      showManualStockModal.value = true;
    };
    const applyManualStockImportText = () => {
      const lines = String(manualStockImportText.value || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      if (!lines.length) return showAppAlert("請先貼上股價資料，每行格式：代號,價格,日期（日期可省略）");
      let matched = 0;
      const unmatched = [];
      lines.forEach((line) => {
        const parts = line.split(/[\t,，;；\s]+/).filter(Boolean);
        if (parts.length < 2 || /^(代號|symbol)$/i.test(parts[0])) return;
        const symbol = normalizeStockSymbol(parts[0]);
        const price = Number(String(parts[1]).replace(/[$,]/g, ""));
        const quoteDate = parts[2] && isValidDateString(parts[2]) ? parts[2] : manualStockQuoteDate.value;
        const draft = manualStockDrafts.value.find((item) => normalizeStockSymbol(item.symbol) === symbol || rawStockSymbol(item.symbol) === rawStockSymbol(symbol));
        if (!draft || !isFinite(price) || price <= 0) { unmatched.push(parts[0]); return; }
        draft.price = price;
        draft.quoteDate = quoteDate;
        matched++;
      });
      if (!matched) return showAppAlert("沒有可套用的股價，請檢查格式：代號,價格,日期");
      showAppAlert("已套用 " + matched + " 檔股價到手動更新表單" + (unmatched.length ? "；未配對：" + unmatched.join("、") : "") + "。確認後再按儲存現價。");
    };

    // ==========================================
    // [全新模組] 歷史除權息智能追溯 (Yahoo Finance API)
    // ==========================================
    const showDividendSyncModal = ref(false);
    const divSyncTarget = ref(null);
    const divSyncLoading = ref(false);
    const divSyncResult = ref(null);
    const divSyncLogs = ref([]);
    const divSyncError = ref("");
    const divSyncSource = ref("");

    const openDividendSyncModal = (inv) => {
      if (!inv) return;
      divSyncTarget.value = inv;
      divSyncResult.value = null;
      divSyncLogs.value = [];
      divSyncError.value = "";
      divSyncSource.value = "";
      showDividendSyncModal.value = true;
    };

    const stockCooldownText = (result) => {
      const minutes = Math.max(1, Math.ceil((Number(result && result.retryAfterMs) || 0) / 60000));
      return "約 " + minutes + " 分鐘後再試";
    };
    const normalizeDividendEvents = (events, source) => {
      const seen = new Set();
      return (events || []).filter((event) => {
        if (!event || !isValidDateString(event.date) || !(Number(event.amount) > 0)) return false;
        const key = event.date + "|" + Number(event.amount).toFixed(6);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map((event) => ({
        date: event.date,
        amount: Number(event.amount),
        paymentDate: isValidDateString(event.paymentDate) ? event.paymentDate : "",
        source: source || event.source || "",
      })).sort((a, b) => a.date.localeCompare(b.date));
    };
    const saveDividendSchedule = (inv, events, source) => {
      if (!inv || !Array.isArray(events)) return;
      const today = getLocalISODate();
      const schedule = normalizeDividendEvents(events, source)
        .filter((event) => event.date >= today || (event.paymentDate && event.paymentDate >= today))
        .slice(0, 8);
      const realInv = (data.investments || []).find((item) => item && item.symbol === inv.symbol) || inv;
      realInv.dividend_schedule = schedule;
      realInv.dividend_schedule_source = source || "";
      realInv.dividend_schedule_updated_at = Date.now();
    };
    const fetchFinMindDividendEvents = async (rawSym) => {
      const url = "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockDividend" +
        "&data_id=" + encodeURIComponent(rawSym) + "&start_date=2005-01-01";
      const result = await StockApiUtils.fetchJson(url, {
        scope: "finmind-dividend",
        ttlMs: 24 * 60 * 60 * 1000,
        timeout: 12000,
        routes: [url],
        rateLimitStatuses: [402, 429],
        cooldownOnUnavailable: false,
        transform: (payload) => {
          if (!payload || Number(payload.status) !== 200 || !Array.isArray(payload.data)) return null;
          const events = payload.data.map((row) => {
            if (!row || String(row.stock_id || "").trim().toUpperCase() !== rawSym) return null;
            const amount = (Number(row.CashEarningsDistribution) || 0) + (Number(row.CashStatutorySurplus) || 0);
            const exDate = String(row.CashExDividendTradingDate || row.date || "").substring(0, 10);
            return {
              date: exDate,
              amount: amount,
              paymentDate: String(row.CashDividendPaymentDate || "").substring(0, 10),
              source: "FinMind",
            };
          }).filter(Boolean);
          return { found: payload.data.length > 0, events: normalizeDividendEvents(events, "FinMind") };
        },
        validate: (data) => data && typeof data.found === "boolean" && Array.isArray(data.events),
      });
      if (result.ok && result.data && result.data.found) {
        return { ok: true, events: result.data.events || [], source: "FinMind", symbol: rawSym, cached: result.cached, stale: false };
      }
      if (result.error === "rate_limited") {
        if (result.data && result.data.found) {
          return { ok: true, events: result.data.events || [], source: "FinMind", symbol: rawSym, cached: true, stale: true, rateLimited: true, status: result.status, retryAfterMs: result.retryAfterMs };
        }
        return { ok: false, error: "rate_limited", status: result.status || 429, retryAfterMs: result.retryAfterMs, source: "FinMind", symbol: rawSym };
      }
      if (result.data && result.data.found) {
        return { ok: true, events: result.data.events || [], source: "FinMind", symbol: rawSym, cached: true, stale: true };
      }
      return { ok: false, error: result.error || "unavailable", status: result.status || 0, retryAfterMs: result.retryAfterMs, source: "FinMind", symbol: rawSym };
    };
    const fetchYahooDividendEvents = async (rawSym, suffixes) => {
      let lastResult = null;
      for (const suffix of suffixes) {
        const yahooSymbol = suffix ? rawSym + "." + suffix : rawSym;
        const url = "https://query2.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(yahooSymbol) + "?interval=1mo&range=10y&events=div";
        const result = await StockApiUtils.fetchJson(url, {
          scope: "yahoo-dividend-" + yahooSymbol,
          ttlMs: 24 * 60 * 60 * 1000,
          timeout: 12000,
          transform: (parsed) => {
            const chart = parsed && parsed.chart ? parsed.chart : null;
            const first = chart && Array.isArray(chart.result) ? chart.result[0] : null;
            if (!first) return { found: false, events: [] };
            const rawEvents = first.events && first.events.dividends ? first.events.dividends : {};
            const events = Object.keys(rawEvents).map((key) => {
              const item = rawEvents[key] || {};
              const d = new Date((Number(item.date) || Number(key)) * 1000);
              const date = isNaN(d.getTime()) ? "" : d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
              return { date: date, amount: Number(item.amount) || 0, paymentDate: "", source: "Yahoo Finance" };
            });
            return { found: true, events: normalizeDividendEvents(events, "Yahoo Finance") };
          },
          validate: (data) => data && typeof data.found === "boolean" && Array.isArray(data.events),
        });
        lastResult = result;
        if (result.ok && result.data && result.data.found) {
          return { ok: true, events: result.data.events || [], source: "Yahoo Finance", symbol: yahooSymbol, cached: result.cached, stale: false };
        }
        if (!result.ok && result.error === "rate_limited") {
          if (result.data && result.data.found) {
            return { ok: true, events: result.data.events || [], source: "Yahoo Finance", symbol: yahooSymbol, cached: true, stale: true, rateLimited: true, status: result.status || 429, retryAfterMs: result.retryAfterMs };
          }
          return { ok: false, error: "rate_limited", status: result.status || 429, retryAfterMs: result.retryAfterMs, source: "Yahoo Finance", symbol: yahooSymbol };
        }
        if (result.data && result.data.found) {
          return { ok: true, events: result.data.events || [], source: "Yahoo Finance", symbol: yahooSymbol, cached: true, stale: true };
        }
        if (suffix !== suffixes[suffixes.length - 1]) continue;
        if (!result.ok && result.error && result.error !== "not_found") {
          return { ok: false, error: result.error || "unavailable", status: result.status || 0, retryAfterMs: result.retryAfterMs, source: "Yahoo Finance", symbol: yahooSymbol };
        }
      }
      return { ok: false, error: "not_found", status: 0, retryAfterMs: lastResult ? lastResult.retryAfterMs : 0, source: "Yahoo Finance", symbol: rawSym };
    };
    const fetchDividendEvents = async (symbol, inv) => {
      const normalized = normalizeStockSymbol(symbol);
      const rawSym = rawStockSymbol(normalized);
      const suffixMatch = normalized.match(/\.(TWO|TW)$/i);
      const currency = inv && inv.currency ? String(inv.currency).toUpperCase() : "";
      const isUsSymbol = !suffixMatch && (currency === "USD" || /^[A-Z][A-Z0-9.-]*$/.test(rawSym));
      const suffixes = suffixMatch ? [suffixMatch[1].toUpperCase()] : isUsSymbol ? [""] : ["TW", "TWO"];
      if (isUsSymbol) return fetchYahooDividendEvents(rawSym, suffixes);
      const finmind = await fetchFinMindDividendEvents(rawSym);
      if (finmind.ok || finmind.error === "rate_limited") return finmind;
      const yahoo = await fetchYahooDividendEvents(rawSym, suffixes);
      if (yahoo.ok) {
        yahoo.fallbackFrom = "FinMind";
        return yahoo;
      }
      return {
        ok: false,
        error: yahoo.error || finmind.error || "unavailable",
        status: yahoo.status || finmind.status || 0,
        retryAfterMs: yahoo.retryAfterMs || finmind.retryAfterMs || 0,
        source: "FinMind／Yahoo Finance",
        symbol: rawSym,
        detail: rawSym + "：FinMind " + (finmind.error || "unavailable") + "；Yahoo " + (yahoo.error || "unavailable"),
      };
    };

    const fetchAndCalculateDividends = async () => {
      if (!divSyncTarget.value) return;
      divSyncLoading.value = true;
      divSyncLogs.value = [];
      divSyncResult.value = null;
      divSyncError.value = "";
      divSyncSource.value = "";

      try {
        const dividendResult = await fetchDividendEvents(divSyncTarget.value.symbol, divSyncTarget.value);
        if (!dividendResult.ok) {
          const err = new Error(dividendResult.error === "rate_limited" ? "API_RATE_LIMITED" : "API_BLOCKED");
          err.retryAfterMs = dividendResult.retryAfterMs;
          err.status = dividendResult.status;
          err.detail = dividendResult.detail || ((dividendResult.symbol || divSyncTarget.value.symbol) + "：" + (dividendResult.source || "配息來源") + " " + (dividendResult.error || "unavailable"));
          throw err;
        }
        divSyncSource.value = dividendResult.source || "";
        saveDividendSchedule(divSyncTarget.value, dividendResult.events || [], dividendResult.source || "");
        let dividendEvents = dividendResult.events || [];

        let expectedTotal = 0;
        const dividendFxRate = investRate(divSyncTarget.value.currency || "TWD");
        let logs = [];
        const divCutoff = divSyncTarget.value.div_history_cutoff || "";
        dividendEvents.forEach((divObj) => {
          let divDateStr = divObj.date;

          if (divCutoff && divDateStr <= divCutoff) return;
          let sharesAtDate = divCutoff ? Number(divSyncTarget.value.div_base_shares) || 0 : 0;
          (data.transactions || []).forEach((tx) => {
            if (
              tx &&
              tx.invest_symbol === divSyncTarget.value.symbol &&
              tx.date < divDateStr &&
              (!divCutoff || tx.date > divCutoff)
            ) {
              if (
                tx.invest_action === "buy" ||
                tx.invest_action === "init" ||
                tx.invest_action === "stock_dividend"
              ) {
                sharesAtDate += Number(tx.invest_shares) || 0;
              } else if (tx.invest_action === "sell") {
                sharesAtDate -= Number(tx.invest_shares) || 0;
              }
            }
          });

          if (sharesAtDate > 0) {
            let earned = Math.round(sharesAtDate * divObj.amount * dividendFxRate);
            expectedTotal += earned;
            logs.push({
              date: divDateStr,
              perShare: divObj.amount,
              shares: sharesAtDate,
              earned: earned,
            });
          }
        });

        let recordedTotal = 0;
        (data.transactions || []).forEach((tx) => {
          if (
            tx &&
            tx.invest_action === "dividend" &&
            tx.invest_symbol === divSyncTarget.value.symbol &&
            !tx.is_refunded &&
            !tx.is_refund
          ) {
            (tx.credits || []).forEach((c) => {
              if (c && c.account_id === "4202")
                recordedTotal += Number(c.amount) || 0;
            });
          }
        });
        recordedTotal += divCutoff
          ? Number(divSyncTarget.value.div_backfilled_after_cutoff) || 0
          : Number(divSyncTarget.value.base_dividend) || 0;

        let suggestedAdd = expectedTotal - recordedTotal;

        divSyncLogs.value = logs.reverse();
        divSyncResult.value = {
          expected: expectedTotal,
          recorded: recordedTotal,
          suggested: suggestedAdd > 0 ? suggestedAdd : 0,
        };
      } catch (err) {
        divSyncError.value = err.detail || err.message || "查詢失敗";
        if (err.message === "API_RATE_LIMITED") {
          showAppAlert("⚠️ 配息資料來源已限流（HTTP " + (err.status || 429) + "），系統已停止後續查詢並進入冷卻，請" + stockCooldownText(err) + "。\n" + divSyncError.value);
        } else if (err.message === "API_BLOCKED") {
          showAppAlert("⚠️ 配息查詢失敗：" + divSyncError.value + "。請稍後再試或手動補登。");
        } else {
          showAppAlert("⚠️ 無法獲取歷史除息資料：" + divSyncError.value);
        }
      } finally {
        divSyncLoading.value = false;
      }
    };

    let divSyncConfirming = false;
    const confirmDividendSync = () => {
      if (divSyncConfirming || isBatchSyncing.value) return;
      if (!divSyncTarget.value || !divSyncResult.value) return;
      divSyncConfirming = true;
      let resultSnapshot = divSyncResult.value;
      divSyncResult.value = null;
      let addAmount = Number(resultSnapshot.suggested) || 0;
      if (addAmount <= 0) {
        divSyncConfirming = false;
        showAppAlert("無須補登！您的股息紀錄已是最新，或已超過系統試算值。");
        return;
      }

      // [修正] 因為 divSyncTarget 拿到的是 computed 渲染用的拷貝分身，
      // 必須透過 symbol 找回 data.investments 裡面的「真實本體」，對本體進行修改！
      let realInv = data.investments.find(
        (i) => i && i.symbol === divSyncTarget.value.symbol,
      );
      if (!realInv) {
        divSyncConfirming = false;
        return showAppAlert("找不到該標的，已取消補登。");
      }
      let currentRecorded = realInv.div_history_cutoff
        ? Number(realInv.div_backfilled_after_cutoff) || 0
        : Number(realInv.base_dividend) || 0;
      (data.transactions || []).forEach((tx) => {
        if (tx && tx.invest_action === "dividend" && tx.invest_symbol === realInv.symbol && !tx.is_refunded && !tx.is_refund) {
          (tx.credits || []).forEach((c) => {
            if (c && c.account_id === "4202") currentRecorded += Number(c.amount) || 0;
          });
        }
      });
      addAmount = Math.max(0, Math.min(addAmount, (Number(resultSnapshot.expected) || 0) - currentRecorded));
      if (addAmount <= 0) {
        divSyncConfirming = false;
        return showAppAlert("無須補登！您的股息紀錄已是最新。");
      }
      realInv.base_dividend = (Number(realInv.base_dividend) || 0) + addAmount;
      if (realInv.div_history_cutoff)
        realInv.div_backfilled_after_cutoff = (Number(realInv.div_backfilled_after_cutoff) || 0) + addAmount;
      divSyncConfirming = false;

      showDividendSyncModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert(
        `✅ 成功補登歷史股息 $${typeof formatNumber === "function" ? formatNumber(addAmount) : addAmount} 至基期餘額中！`,
      );
    };
    // ==========================================
    // 一鍵全盤歷史股息追溯 (批次處理防 Ban 引擎)
    // ==========================================
    const isBatchSyncing = ref(false);
    const batchSyncProgress = ref("");

    const runBatchDividendSync = async () => {
      if (isBatchSyncing.value || divSyncLoading.value) return;
      if (
        !await showAppConfirm(
          "即將為所有庫存標的執行歷史配息智能追溯。\n為避免 API 阻擋，系統將逐一排隊抓取，預計需要幾十秒，請保持網頁開啟。",
        )
      )
        return;

      isBatchSyncing.value = true;
      let updatedCount = 0;
      let totalSuggested = 0;

      const seenDividendSymbols = new Set();
      let targets = (data.investments || []).filter((i) => {
        if (!i || !i.symbol) return false;
        const key = rawStockSymbol(i.symbol) + "|" + String(i.currency || "TWD").toUpperCase();
        if (seenDividendSymbols.has(key)) return false;
        seenDividendSymbols.add(key);
        return true;
      });
      let failedCount = 0;
      let failureDetails = [];
      let rateLimited = false;
      let rateLimitRetryAfterMs = 0;

      for (let i = 0; i < targets.length; i++) {
        let inv = targets[i];
        batchSyncProgress.value = `(${i + 1}/${targets.length}) 正在精算 ${inv.name || inv.symbol}...`;

        try {
          const dividendResult = await fetchDividendEvents(inv.symbol, inv);
          if (!dividendResult.ok) {
            const err = new Error(dividendResult.error === "rate_limited" ? "API_RATE_LIMITED" : "API_BLOCKED");
            err.retryAfterMs = dividendResult.retryAfterMs;
            err.status = dividendResult.status;
            err.detail = dividendResult.detail || ((dividendResult.symbol || inv.symbol) + "：" + (dividendResult.source || "配息來源") + " " + (dividendResult.error || "unavailable"));
            throw err;
          }
          saveDividendSchedule(inv, dividendResult.events || [], dividendResult.source || "");
          let dividendEvents = dividendResult.events || [];

          let expectedTotal = 0;
          const dividendFxRate = investRate(inv.currency || "TWD");
          const divCutoff = inv.div_history_cutoff || "";
          dividendEvents.forEach((divObj) => {
            let divDateStr = divObj.date;

            if (divCutoff && divDateStr <= divCutoff) return;
            let sharesAtDate = divCutoff ? Number(inv.div_base_shares) || 0 : 0;
            (data.transactions || []).forEach((tx) => {
              if (
                tx &&
                tx.invest_symbol === inv.symbol &&
                tx.date < divDateStr &&
                (!divCutoff || tx.date > divCutoff)
              ) {
                if (
                  tx.invest_action === "buy" ||
                  tx.invest_action === "init" ||
                  tx.invest_action === "stock_dividend"
                ) {
                  sharesAtDate += Number(tx.invest_shares) || 0;
                } else if (tx.invest_action === "sell") {
                  sharesAtDate -= Number(tx.invest_shares) || 0;
                }
              }
            });
            if (sharesAtDate > 0)
              expectedTotal += Math.round(sharesAtDate * divObj.amount * dividendFxRate);
          });

          let recordedTotal = 0;
          (data.transactions || []).forEach((tx) => {
            if (
              tx &&
              tx.invest_action === "dividend" &&
              tx.invest_symbol === inv.symbol &&
              !tx.is_refunded &&
              !tx.is_refund
            ) {
              (tx.credits || []).forEach((c) => {
                if (c && c.account_id === "4202")
                  recordedTotal += Number(c.amount) || 0;
              });
            }
          });
          recordedTotal += inv.div_history_cutoff
            ? Number(inv.div_backfilled_after_cutoff) || 0
            : Number(inv.base_dividend) || 0;

          let suggestedAdd = expectedTotal - recordedTotal;
          if (suggestedAdd > 0) {
            inv.base_dividend = (Number(inv.base_dividend) || 0) + suggestedAdd;
            if (inv.div_history_cutoff)
              inv.div_backfilled_after_cutoff = (Number(inv.div_backfilled_after_cutoff) || 0) + suggestedAdd;
            updatedCount++;
            totalSuggested += suggestedAdd;
          }
        } catch (e) {
          failedCount++;
          failureDetails.push(e.detail || (inv.symbol + "：" + (e.message || "查詢失敗")));
          console.warn(`追溯 ${inv.symbol} 失敗:`, e);
          if (e.message === "API_RATE_LIMITED") {
            rateLimited = true;
            rateLimitRetryAfterMs = e.retryAfterMs || 0;
            batchSyncProgress.value = `(${i + 1}/${targets.length}) ${inv.symbol} 遭限流，停止後續查詢...`;
            break;
          }
          batchSyncProgress.value = `(${i + 1}/${targets.length}) ${inv.symbol} 查詢失敗，略過...`;
        }

        if (i < targets.length - 1) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }

      isBatchSyncing.value = false;
      batchSyncProgress.value = "";

      if (updatedCount > 0) {
        autoBackup(true, true);
        updateCharts();
      }
      if (rateLimited) {
        showAppAlert(
          `⚠️ 配息來源已限流，已停止後續查詢。已完成校正 ${updatedCount} 檔、補登 $${typeof formatNumber === "function" ? formatNumber(totalSuggested) : totalSuggested}；其餘標的未查詢，請${stockCooldownText({ retryAfterMs: rateLimitRetryAfterMs })}。失敗明細：${failureDetails.join("；")}`,
        );
      } else if (updatedCount > 0) {
        showAppAlert(
          `✅ 全盤追溯完成！共校正 ${updatedCount} 檔標的，總計自動補登 $${typeof formatNumber === "function" ? formatNumber(totalSuggested) : totalSuggested} 歷史配息。${failedCount ? "另有 " + failedCount + " 檔查詢失敗：" + failureDetails.join("；") : ""}`,
        );
      } else if (failedCount > 0) {
        showAppAlert(`⚠️ 全盤掃描完成，但有 ${failedCount} 檔查詢失敗：${failureDetails.join("；")}；沒有新增可補登紀錄。請稍後再試或手動補登。`);
      } else {
        showAppAlert("✅ 全盤掃描完成！沒有新增可補登的紀錄。");
      }
    };
    // ==========================================
    const showRefundModal = ref(false);
    const showReimburseModal = ref(false);
    const editTxModal = ref(false);
    const showInstallmentModal = ref(false);
    const showProjectBudgetModal = ref(false);

    // ==========================================
    // [新增] 歷史明細 Action Sheet 狀態與邏輯
    // ==========================================
    const isActionSheetOpen = ref(false);
    const activeActionTx = ref(null);

    let swipeResetting = false;
    const resetAllSwipeRowsSoon = () => { requestAnimationFrame(() => resetSwipeRows(null)); setTimeout(() => resetSwipeRows(null), 120); };
    const resetSwipeRows = (exceptEl) => {
      if (swipeResetting) return;
      swipeResetting = true;
      document.querySelectorAll(".swipe-container").forEach((el) => {
        if (el !== exceptEl && el.scrollLeft > 0) el.scrollLeft = 0;
      });
      requestAnimationFrame(() => { swipeResetting = false; });
    };
    const handleSwipeScroll = (event) => {
      if (swipeResetting) return;
      const el = event && event.currentTarget ? event.currentTarget : null;
      // 只在使用者真的橫滑（scrollLeft 明顯位移）時收起其他列；
      // iPad Safari 的 scroll anchoring/慣性微位移不觸發，避免明細自己滑動連鎖。
      if (!el || !el.dataset.swipeTouched) { if (el && el.scrollLeft !== 0) el.scrollLeft = 0; return; }
      if (el.scrollLeft > 48) resetSwipeRows(el);
    };
    const markSwipeTouched = (event) => {
      const el = event && event.currentTarget ? event.currentTarget : null;
      if (el) { el.dataset.swipeTouched = "1"; setTimeout(() => { delete el.dataset.swipeTouched; }, 1200); }
    };

    // ⋮ 後備入口：點擊滑出/收起左滑操作區（專案中心等列，桌面與不熟左滑者可用）。
    const toggleSwipeRow = (event) => {
      const btn = event && event.currentTarget ? event.currentTarget : null;
      const el = btn && btn.closest ? btn.closest(".swipe-container") : null;
      if (!el) return;
      el.dataset.swipeTouched = "1";
      setTimeout(() => { delete el.dataset.swipeTouched; }, 1500);
      const target = el.scrollLeft > 24 ? 0 : el.scrollWidth;
      try { el.scrollTo({ left: target, behavior: "smooth" }); } catch (e) { el.scrollLeft = target; }
    };

    const openActionSheet = (tx) => {
      if (!tx) return;
      resetSwipeRows(null);
      activeActionTx.value = tx;
      isActionSheetOpen.value = true;
    };

    const closeActionSheet = () => {
      resetSwipeRows(null);
      isActionSheetOpen.value = false;
      setTimeout(() => {
        activeActionTx.value = null;
      }, 300); // 等待下沉動畫結束再清空資料
    };

    // 刪除確認改用 App 內彈窗，避免手機 PWA 原生 confirm 無反應。
    const showDeleteTxModal = ref(false);
    const pendingDeleteTx = ref(null);
    const showImportModeModal = ref(false);
    const importOverwriteConfirm = ref(false);
    let importModeResolve = null;
    const askImportMode = () => new Promise((resolve) => {
      importModeResolve = resolve;
      importOverwriteConfirm.value = false;
      showImportModeModal.value = true;
    });
    const chooseImportMode = (mode) => {
      if (mode === "overwrite" && !importOverwriteConfirm.value) {
        importOverwriteConfirm.value = true;
        return;
      }
      showImportModeModal.value = false;
      importOverwriteConfirm.value = false;
      if (importModeResolve) importModeResolve(mode);
      importModeResolve = null;
    };

    const openDeleteTxModal = (tx) => {
      if (!tx || !tx.id) return;
      pendingDeleteTx.value = tx;
      showDeleteTxModal.value = true;
    };

    const cancelDeleteTx = () => {
      showDeleteTxModal.value = false;
      pendingDeleteTx.value = null;
    };

    const confirmDeleteTx = async () => {
      let tx = pendingDeleteTx.value;
      if (!tx || !tx.id) {
        cancelDeleteTx();
        return;
      }
      let deleted = await deleteTransaction(tx.id, true);
      cancelDeleteTx();
      resetSwipeRows(null);
      showAppAlert(deleted ? "✅ 紀錄已永久刪除" : "⚠️ 找不到要刪除的紀錄");
    };

    const showGroupSplitProjectModal = ref(false);
    const showGroupSplitRecordModal = ref(false);
    const showGroupSettleLedgerModal = ref(false);

    const showRolloverModal = ref(false);
    const rolloverDate = ref("");
    const hasDownloadedBackup = ref(false);
    // --- 收據圖片放大預覽（v1.1.101 安全恢復）---
    // 防卡住原則：彈窗在 #app 內由 Vue 控制、狀態不持久化、只開真實可解碼圖片、
    // X／背景／Esc／返回鍵皆可關閉、壞圖不開啟、還原頁面(pageshow)自動關閉。
    const previewImageUrl = ref("");
    const previewImageError = ref(false);
    const closeImagePreview = () => {
      previewImageUrl.value = "";
      previewImageError.value = false;
    };
    const forceRemoveReceiptPreview = () => {
      closeImagePreview();
      try { ["previewImageUrl","receiptPreview","imagePreview","kaduPreview"].forEach((k) => { localStorage.removeItem(k); sessionStorage.removeItem(k); }); } catch (e) {}
    };
    const openImagePreview = (srcOrEvent) => {
      let src = "";
      if (typeof srcOrEvent === "string") src = srcOrEvent;
      else if (srcOrEvent && srcOrEvent.currentTarget) src = srcOrEvent.currentTarget.currentSrc || srcOrEvent.currentTarget.src || "";
      else if (srcOrEvent && srcOrEvent.target) src = srcOrEvent.target.currentSrc || srcOrEvent.target.src || "";
      // 只接受本機圖片資料，頁面網址/壞圖/未載入縮圖一律不開，避免黑屏卡住。
      if (!src || !(src.startsWith("data:image/") || src.startsWith("blob:"))) return;
      const probe = new Image();
      probe.onload = () => {
        if (probe.naturalWidth > 0) { previewImageError.value = false; previewImageUrl.value = src; }
      };
      probe.onerror = () => { closeImagePreview(); };
      probe.src = src;
    };
    const onPreviewImageError = () => { closeImagePreview(); };
    const openReceiptPreview = async (tx) => {
      if (!tx) return;
      if (tx.receipt_image && String(tx.receipt_image).startsWith("data:image")) { openImagePreview(tx.receipt_image); return; }
      if (!tx.receipt_image_id || typeof StorageDB === "undefined" || !StorageDB.getImg) return;
      try {
        const stored = await StorageDB.getImg(tx.receipt_image_id);
        const src = window.__kaduDecryptReceiptImage ? await window.__kaduDecryptReceiptImage(stored) : stored;
        if (src && typeof src === "string" && src.startsWith("data:image")) openImagePreview(src);
        else showAppAlert("收據照片無法載入，可能尚未同步到這台裝置。");
      } catch (e) { showAppAlert("收據照片無法載入，可能尚未同步到這台裝置。"); }
    };
    // --- 全新：常見 Q&A 彈窗狀態與摺疊邏輯 ---
    const showQAModal = ref(false);
    const activeQaIndex = ref(null);

    const toggleQa = (index) => {
      activeQaIndex.value = activeQaIndex.value === index ? null : index;
    };

    const qaList = ref([
      {
        q: "Q1：資料存在哪裡？安全嗎？",
        a: "卡度記帳是純前端應用，資料存在瀏覽器網站資料中（IndexedDB），不是獨立的手機檔案空間，也可備份／同步到您自己的 Google Drive；平常記帳不用登入，建議一週登入同步一次，或換裝置前同步。一般模式（建議）像多數 App：Google 登入即可同步，PIN 只是防窺鎖，忘記可重設且不刪資料；但拿到已解鎖裝置或 Google 帳號的人可能看到資料。進階加密模式會另外加密瀏覽器中的帳本、收據圖片與 Drive 備份（含加密圖片），可用 4 位 PIN 或 10 字以上長密碼（建議 12 字以上）；一般模式收據圖片未加密。忘記 PIN／長密碼必須用救援碼，兩者都遺失便無法還原。",
      },
      {
        q: "Q2：什麼是「公款代墊」與「報銷入帳」？",
        a: "當您幫公司或朋友先付款時，記帳請勾選「公款代墊」，這筆錢會跑到資產的「應收款項」中，不會算成您的個人開銷。當對方還錢時，在明細中對該筆紀錄執行「代墊報銷入帳」，資金就會流回您的存款帳戶且沖平應收款！",
      },
      {
        q: "Q3：歷史明細如何修改、退款或分期？",
        a: "在「明細」頁面，找到該筆紀錄，<strong class='text-blue-600 dark:text-blue-400'>手機向左滑動、電腦點擊金額旁的圓點按鈕</strong>，即可展開「編輯、退款、報銷、複製、分期檢視、刪除」等強大操作選單。",
      },
      {
        q: "Q4：股票投資的「智能追溯」功能是什麼？",
        a: "台股配息資料來源為 FinMind，查不到時使用 Yahoo Finance 備援；美股使用 Yahoo Finance。系統會比對持股變動與歷史配息，試算應得卻漏記的股利。遇到 HTTP 402／429 會停止後續查詢並冷卻，失敗會列出標的與原因。",
      },
      {
        q: "Q5：什麼時候該使用「封存舊資料」？",
        a: "當明細超過 5,000 筆時，鈴鐺會提醒您考慮封存；資料年份較久但筆數不多時不會提醒。建議保留最近 2 年明細，將更早的損益與資產負債結算為一筆「期初結轉」並刪除舊明細以釋放空間；總資產與帳戶餘額會保留。執行前請先匯出 JSON 備份。",
      },
      {
        q: "Q6：忘記 PIN 碼防窺鎖怎麼辦？",
        a: "一般模式：PIN 只是 App 防窺鎖，忘記時可在解鎖畫面重設 PIN 鎖，不會刪除帳本。進階加密模式：PIN 參與資料加密，忘記時必須輸入啟用時保存的救援碼並設定新 PIN；PIN 與救援碼都遺失時，加密備份無法還原。舊版 PIN-only／v1 加密格式已不支援；若遇到舊備份，系統不會空白覆寫，會提示匯入 JSON 取代或重置本機測試資料。",
      },
      {
        q: "Q7：「個人」與「家庭」的帳務歸屬有何差異？",
        a: "這方便您將「私人花費」與「家用支出」分開。在「總覽」和「財務三大報表」的頂部都有 帳務歸屬篩選（全部／個人／家庭），切換後即可瞬間分離出純個人或純家庭的財務狀況，不會互相混淆。",
      },
      {
        q: "Q8：如何使用「多帳本」功能？",
        a: "多帳本可以讓您將「公司帳」與「個人帳」完全獨立。在「設定 > 帳本管理與切換」中可建立新帳本，每個帳本皆擁有獨立的資產、明細與 Google Drive 備份檔，進階加密模式下，切換帳本會以加密形式存檔當前進度；一般模式 PIN 只鎖 App，不加密帳本。",
      },
      {
        q: "Q9：什麼是「高頻記帳範本」？",
        a: "在「設定 > 記帳範本」中，您可以預先將常買的咖啡、便當或固定的轉帳設定好名稱與金額。設定完成後，在「記帳」頁面頂部會出現專屬的閃電按鈕，點擊即可一鍵帶入所有資料！",
      },
      {
        q: "Q10：每個月固定的房租或訂閱費可以自動記嗎？",
        a: "當然可以！請前往左側選單的「週期排程」，建立您的每月固定收支項目並指定扣款日與帳戶。系統會在每天啟動時自動檢查，若時間到達便會自動幫您入帳。",
      },
      {
        q: "Q11：車貸或房貸該如何記帳？",
        a: "建議先在「資產與貸款」中新增「貸款項目」，輸入您的本金與利率。接著在記帳頁面選擇「貸款」模式進行每月還款，系統內建的「智慧本息自動拆分預覽」會自動幫您算出這筆錢有多少是用來還本金、多少是被扣除的利息費用！若貸款有寬限期，建立時選「寬限期（先還利息，再還本金）」並填月數，寬限期內只還利息、本金不減少，期滿後自動改為本息一起還；記帳時也可手動切換還款方式。",
      },
      {
        q: "Q12：買了手機或電腦，如何使用「折舊」功能？",
        a: "當您在記帳時勾選「登錄為動產/固定資產」，這筆花費就不會一次性重擊您當月的損益表！它會被列入固定資產中，系統會依據您設定的「折舊月數」，每個月自動攤提費用，讓財務報表更平穩。",
      },
      {
        q: "Q13：股票的配股配息該怎麼記？",
        a: "在記帳頁面選擇「投資」模式，點擊「領配息」或「領配股」。若是配息，資金會真實流入您的銀行帳戶；若是配股，系統則會啟動備忘錄機制，僅增加您的庫存股數並自動攤平每股均價，不會影響現金流。",
      },
      {
        q: "Q14：預算管理是如何計算的？",
        a: "您必須先在設定中建立「支出主類別」（如：飲食、交通），然後在「預算管理」頁面為這些主類別設定每月上限。系統會依據您設定的「結算起算日」自動抓取當期區間的所有相關消費，並提供綠色/紅色的進度條視覺警告。",
      },
      {
        q: "Q15：「專案與分帳中心」怎麼用？",
        a: "分帳三步驟：1. 建立群組分帳並加入成員。2. 在專案內記代墊，選先付者與每位成員的分攤金額。3. 查看結算結果，依「誰給誰多少」轉帳，也可分享結算明細。當您與朋友出遊或合資時，可以建立一個「群組結算專案」。在裡面您可以隨意記錄「誰先代墊了什麼」，系統會自動利用演算法算出「最佳轉帳指示」（誰該給誰多少錢）。個人專案靠標籤連動：記帳時在備註加 #專案標籤或點標籤按鈕，支出自動計入專案，改專案標籤時舊明細會一起更新。分帳群組請在專案內記代墊（需先付者與成員分攤欄位）；一般記帳選到分帳標籤時系統會詢問是否轉成分帳。結算後可解除結算修改，尾差由先付者承擔。結算完畢後，還能一鍵將您應負擔的費用精準寫入您自己的帳本中！",
      },
      {
        q: "Q16：台股股價來源與更新方式？",
        a: "台股股價資料來源為 FinMind。系統會逐檔查詢上市／上櫃持股最近交易日的收盤價，不需要輸入 token；查詢會去重、快取並依序進行。遇到免費額度限流（HTTP 402／429）會停止後續查詢並冷卻，查不到的標的依序使用 Yahoo Finance 備援，上市標的再使用 TWSE 備援；仍失敗時保留原股價，並可手動更新或貼上匯入。美股維持原有手動更新與配息查詢方式。",
      },
      {
        q: "Q17：Google Drive 備份檔名是什麼？需要設定 Client ID 嗎？",
        a: "不需要設定 Client ID，App 已內建登入設定。每本帳本會同步到您自己的 Google Drive，檔名格式為 ledger_data_帳本ID.json；例如預設帳本是 ledger_data_default.json。同步權限只限 App 建立的備份檔。",
      },
      {
        q: "Q18：複式記帳的借方與貸方是什麼？",
        a: "卡度以複式記帳為核心：每一筆同時記借方（錢去哪裡，例如支出分類或資產增加）與貸方（錢從哪裡來，例如付款帳戶或收入）。借方總額永遠等於貸方總額，所以資產、負債與損益能自動對帳；一般記帳時系統會自動帶入，不需要手動填借貸。",
      },
      {
        q: "Q19：三大財務表怎麼看？",
        a: "資產負債表看某個時間點「有什麼、欠什麼、淨資產多少」；損益表看一段期間「收入、支出與淨利」；現金流量表看「現金實際流入流出多少」，和損益不同（例如刷卡消費已計支出、現金還沒流出）。三張表由複式記帳自動產生，可用全部／個人／家庭篩選。",
      },
      {
        q: "Q20：股票投資紀錄怎麼開始？",
        a: "已有持股先用「期初建倉」補登股數與均價；之後買賣、配息、配股在記帳頁「投資」模式記錄，資金會連動銀行帳戶。投資總覽可更新現價看市值、未實現與已實現損益；台股價格來源 FinMind，額度用完時可稍後再更新或手動貼上。",
      },
      {
        q: "Q21：分享連結安全嗎？",
        a: "分帳分享連結內含完整結算明細，任何拿到連結的人都能看，且連結永久有效、無法撤銷或設到期（沒有後端伺服器）。請只傳給相關成員，不要公開貼在社群；超過 30 天的舊連結開啟時會跳警告。",
      },
      {
        q: "Q22：每週同步與 PIN／進階加密差別？",
        a: "不用登入也能記帳，資料存在瀏覽器中；建議一週登入 Google 同步備份一次，或換裝置前同步。登入憑證約 1 小時到期是正常現象，不影響記帳。一般模式 PIN 只是防窺鎖、忘記可重設；進階加密會真的加密帳本與備份，忘記 PIN 必須用救援碼，兩者都遺失便無法還原。",
      },
      {
        q: "Q24：複式記帳小學堂與貸款估算是什麼？",
        a: "小學堂在首次記帳區與設定說明附近，先圖文教學再用生活情境題練習，說明收入、支出、轉帳、信用卡繳費、貸款、代墊報銷、退款、股票買賣配息與分帳；例如從銀行領錢到錢包、繳信用卡費都是轉帳。不知道貸款利率時可用剩餘本金、月付與期數估算，修正後從下一期開始計算，不會回溯修改過去明細。",
      },
      {
        q: "Q23：清除 cookie 或網站資料會怎樣？",
        a: "帳本存在瀏覽器網站資料中。清除 cookie 或網站資料，會連帳本和收據照片一起清掉。清除前請先登入 Google 同步備份，或匯出 JSON 備份。桌面圖示與瀏覽器共用同一份網站資料，所以清除後桌面開啟也會是空白帳本；還原時登入 Google 同步備份，或匯入 JSON 備份。",
      },
    ]);

    // --- 全新：記帳提醒邏輯 (判斷今日是否已記帳) ---
    const showDailyReminder = computed(() => {
      let today =
        typeof getLocalISODate === "function"
          ? getLocalISODate()
          : new Date().toISOString().split("T")[0];
      // 尋找交易紀錄中，有沒有「今天」且「非系統自動生成」的明細
      let hasTodayTx = (data.transactions || []).some(
        (tx) => tx && tx.date === today && !tx.auto_generated,
      );
      return !hasTodayTx; // 如果今天沒有紀錄，就回傳 true (顯示提醒)
    });

    // --- Phase 4: 分享結算報告彈窗 ---
    const showSharedSettlementModal = ref(false);
    const shareFirstVisitor = ref(false);
    const sharedData = ref(null);
    const closeSharedSettlementModal = () => {
      showSharedSettlementModal.value = false;
      sharedData.value = null;
      try { delete window.__kaduSharedParam; sessionStorage.removeItem("kadu_shared_param_pending"); } catch (e) { window.__kaduSharedParam = null; }
      // LINE 分享連結首次訪客：關閉分帳明細後接歡迎/首次登入引導；老使用者直接回 App。
      try {
        const hasTx = data && data.transactions && data.transactions.length > 0;
        if (shareFirstVisitor.value || window.__kaduFirstVisit || (!settings.hasSeenOnboarding && !hasTx)) { openOnboarding(); try { localStorage.setItem("kadu_seen_welcome", "1"); } catch (e) {} }
        shareFirstVisitor.value = false;
      } catch (e) {}
    };

    // ------------------------------------------------------------------------
    // 4. 設定與全域資料模型 (Data Models)
    // ------------------------------------------------------------------------
    const settings = reactive({
      appName: "Kadu｜卡度記帳",
      googleClientId: DEFAULT_GOOGLE_CLIENT_ID,
      googleToken: "",
      fileId: "",
      fileIds: {},
      securityMode: "simple",
      pendingDrivePlainMigrationBooks: {},
      pinEnabled: false,
      pinVerifier: null,
      pinKeyring: null,
      pinHint: "",
      notificationsEnabled: false,
      notificationTime: "20:00",
      showDebitCreditLabels: true, // 明細借/貸標籤預設顯示（維持借貸用詞），使用者可在設定關閉
      currentBookId: "default",
      booksIndex: [{ id: "default", name: "日常帳本" }],
      billingStartDay: 1,
      lastJsonExportAt: null,
      lastGoogleSyncAt: null,
      googleLinked: false,
      deviceId: "",
      theme: "system", // 新增深淺色模式設定
      appearanceTheme: "c",
      fontScale: "standard", // 字體大小：standard 100% / large 112.5%
      stockFeeDiscount: 10, // 股票手續費折數，10=無折讓，6=六折
    });

    let sessionPin = "";
    let sessionDataKeyBytes = null;
    let pendingPinRecovery = null;
    const hasValidPinKeyring = (keyring) =>
      !!(keyring && keyring.version === 2 && keyring.pinWrap && keyring.recoveryWrap);
    const isAdvancedEncryption = () =>
      settings.securityMode === "advanced" && !!settings.pinEnabled &&
      hasValidPinKeyring(settings.pinKeyring);
    // 供 lazy-base64 指令解密收據圖片（進階模式）；一般模式明文直接回傳。
    if (typeof window !== "undefined") {
      window.__kaduDecryptReceiptImage = async (value) => {
        if (typeof value === "string" && value.startsWith("data:image")) return value;
        return CryptoUtils.decryptImageValue(value, sessionDataKeyBytes);
      };
    }
    // 啟用進階加密後，把既有明文圖片逐張加密；失敗保留原圖不刪。
    const encryptExistingReceiptImages = async () => {
      if (!sessionDataKeyBytes || typeof StorageDB === "undefined") return 0;
      const ids = new Set();
      (data.transactions || []).forEach((tx) => { if (tx && tx.receipt_image_id) ids.add(tx.receipt_image_id); });
      let count = 0;
      for (const id of ids) {
        try {
          const img = await StorageDB.getImg(id);
          if (typeof img === "string" && img.startsWith("data:image")) {
            await StorageDB.setImg(id, await CryptoUtils.encryptImageValue(img, sessionDataKeyBytes));
            count++;
          }
        } catch (e) {}
      }
      return count;
    };
    const hasPendingDrivePlainMigration = () =>
      !!(
        settings.pendingDrivePlainMigrationBooks &&
        Object.keys(settings.pendingDrivePlainMigrationBooks).length
      );
    const appearanceOptions = [
      { id: "a", name: "霧海藍灰" },
      { id: "b", name: "深墨綠" },
      { id: "c", name: "暖陶土" },
      { id: "d", name: "淡紫灰" },
      { id: "royal", name: "經典寶藍" },
      { id: "lake", name: "Tiffany 綠" },
    ];
    const applyAppearanceTheme = (themeId) => {
      if (themeId === "cream") themeId = "c";
      const valid = appearanceOptions.some((option) => option.id === themeId);
      const nextTheme = valid ? themeId : "c";
      settings.appearanceTheme = nextTheme;
      document.documentElement.setAttribute("data-appearance", nextTheme);
      try {
        localStorage.setItem("kadu_appearance_theme", nextTheme);
      } catch (e) {}
      return nextTheme;
    };
    const selectAppearanceTheme = (themeId) => {
      applyAppearanceTheme(themeId);
      saveSettings(false);
      setTimeout(updateCharts, 50);
    };
    // 字體大小：縮放 root font-size，Tailwind rem 尺寸（字級/間距）等比放大。
    const applyFontScale = (scale) => {
      const next = scale === "large" ? "large" : "standard";
      settings.fontScale = next;
      document.documentElement.setAttribute("data-font-scale", next);
      document.documentElement.style.fontSize = next === "large" ? "112.5%" : "100%";
      try { localStorage.setItem("kadu_font_scale", next); } catch (e) {}
      return next;
    };
    const selectFontScale = (scale) => {
      applyFontScale(scale);
      saveSettings(false);
      setTimeout(updateCharts, 50);
    };

    // 佈景主題切換邏輯
    const applyTheme = (themeVal) => {
      const htmlEl = document.documentElement;
      if (themeVal === "dark") {
        htmlEl.classList.add("dark");
      } else if (themeVal === "light") {
        htmlEl.classList.remove("dark");
      } else {
        // 跟隨系統
        if (
          window.matchMedia &&
          window.matchMedia("(prefers-color-scheme: dark)").matches
        ) {
          htmlEl.classList.add("dark");
        } else {
          htmlEl.classList.remove("dark");
        }
      }
    };

    // 監聽主題變更，自動套用並重新渲染圖表顏色
    watch(
      () => settings.theme,
      (newVal) => {
        applyTheme(newVal);
        if (
          ["dashboard", "reports", "budget", "group_split"].includes(
            activeTab.value,
          )
        ) {
          setTimeout(updateCharts, 50);
        }
      },
    );

    watch(
      () => settings.appearanceTheme,
      (newVal) => {
        applyAppearanceTheme(newVal);
        if (
          ["dashboard", "reports", "budget", "group_split"].includes(
            activeTab.value,
          )
        ) {
          setTimeout(updateCharts, 50);
        }
      },
    );

    const currentBookId = ref("default");
    const newBookName = ref("");

    const data = reactive({
      version: "6.4.0",
      defaults_initialized: false,
      deleted_ids: [],
      deleted_id_times: {},
      currencyRates: { TWD: 1, USD: 32.5, JPY: 0.22 },
      budgets: {},
      recurring: [],
      quick_tags: [],
      smart_tags: {},
      main_categories: { Expense: [], Income: [] },
      accounts: [],
      transactions: [],
      fixed_assets: [],
      investments: [],
      installments: [],
      loans: [],
      savings_goals: [],
      project_budgets: [],
      custom_tags: [],
      split_projects: [],
      split_records: [],
      quick_entries: [
        {
          id: "qe_1",
          name: "咖啡",
          amount: 100,
          desc: "買咖啡",
          type: "expense",
        },
        {
          id: "qe_2",
          name: "客運通勤",
          amount: 65,
          desc: "交通花費",
          type: "expense",
        },
        {
          id: "qe_3",
          name: "房租",
          amount: 20000,
          desc: "房租費用",
          type: "expense",
        },
      ],
    });

    // ------------------------------------------------------------------------
    // 5. 表單綁定狀態 (Forms Data)
    // ------------------------------------------------------------------------
    const newTx = reactive({
      date: getLocalISODate(),
      scope: "personal",
      desc: "",
      amount: null,
      currency: "TWD",
      mainCategory: "",
      subAccount: "",
      paymentAcc: "",
      fromAcc: "",
      toAcc: "",
      investAction: "buy",
      symbol: "",
      stockName: "",
      shares: null,
      price: null,
      fee: null,
      tax: null,
      feeDiscount: null,
      settlementTotal: null,
      isInst: false,
      periods: 3,
      isFA: false,
      faName: "",
      faMonths: 60,
      loanId: "",
      loanRepayType: "principal_interest",
      loanPrepayMode: "shorten",
      recurringId: "",
      isReimbursement: false,
      investDividendSymbol: "",
      investCurrency: "TWD",
      manualSymbol: "",
      manualName: "",
      investSelectedSymbol: "",
      tags: [],
      receiptImage: null,
      receiptImageId: null, // 新增：用於紀錄 IndexedDB 的鍵值
    });
    const entryDateForOffset = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() - (Number(offset) || 0));
      return typeof getLocalISODate === "function" ? getLocalISODate(d) : d.toISOString().split("T")[0];
    };
    const setEntryDateOffset = (offset) => { newTx.date = entryDateForOffset(offset); };
    const isEntryDateOffset = (offset) => newTx.date === entryDateForOffset(offset);
    const isUploadingImage = ref(false);

    const handleReceiptUpload = async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      if (!/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "") && !/^image\//.test(file.type || "")) {
        showAppAlert("請選擇 JPG、PNG、WebP 或 HEIC 圖片檔案。");
        return;
      }
      isUploadingImage.value = true;
      try {
        // 壓縮成最大 800px 且品質 60% 的輕量 JPEG
        const base64Str = await compressImage(file, 800, 800, 0.6);
        const imgId = makeUniqueId("img_");
        // 進階加密：圖片以資料金鑰加密後才落地；一般模式明文（FAQ 明示）。
        const storedImg = isAdvancedEncryption() && sessionDataKeyBytes
          ? await CryptoUtils.encryptImageValue(base64Str, sessionDataKeyBytes)
          : base64Str;
        await StorageDB.setImg(imgId, storedImg);
        newTx.receiptImageId = imgId;
        newTx.receiptImage = base64Str; // 僅保留一份供畫面上即時預覽使用
      } catch (err) {
        const quota = err && (err.name === "QuotaExceededError" || /quota|空間已滿/i.test(String(err.message || err)));
        showAppDialog(quota ? "⚠️ 本機儲存空間已滿，收據照片尚未儲存。請先匯出 JSON 備份，再刪除不需要的照片或釋放裝置空間後重試。" : "⚠️ 圖片處理失敗，請嘗試其他照片。");
      } finally {
        isUploadingImage.value = false;
      }
    };
    const handleEditReceiptUpload = async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      if (!/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "") && !/^image\//.test(file.type || ""))
        return showAppAlert("請選擇 JPG、PNG、WebP 或 HEIC 圖片檔案。");
      isUploadingImage.value = true;
      try {
        const base64Str = await compressImage(file, 800, 800, 0.6);
        const imgId = makeUniqueId("img_");
        const storedImg = isAdvancedEncryption() && sessionDataKeyBytes
          ? await CryptoUtils.encryptImageValue(base64Str, sessionDataKeyBytes)
          : base64Str;
        await StorageDB.setImg(imgId, storedImg);
        editingTx.receiptImageId = imgId;
        editingTx.receiptRemoved = false;
      } catch (err) {
        const quota = err && (err.name === "QuotaExceededError" || /quota|空間已滿/i.test(String(err.message || err)));
        showAppDialog(quota ? "⚠️ 本機儲存空間已滿，收據照片尚未儲存。請先匯出 JSON 備份，再刪除不需要的照片或釋放裝置空間後重試。" : "⚠️ 圖片處理失敗，請嘗試其他照片。");
      } finally {
        isUploadingImage.value = false;
      }
    };
    const removeEditReceipt = () => { editingTx.receiptImageId = null; editingTx.receiptRemoved = true; };
    const initStock = reactive({
      date:
        typeof getLocalISODate === "function"
          ? getLocalISODate()
          : new Date().toISOString().split("T")[0],
      symbol: "",
      name: "",
      shares: null,
      price: null,
      cost: null,
      unitType: "share",
      currency: "TWD",
    });
    const newAssetAcc = reactive({
      name: "",
      type: "Asset",
      initBalance: null,
      currency: "TWD",
      icon: "",
      billingDay: 1,
      paymentDueDay: null,
    });
    const initFA = reactive({
      name: "",
      date: getLocalISODate(),
      cost: null,
      months: 60,
      scope: "personal",
    });
    const disposalAsset = ref(null);

    const initLoan = reactive({
      name: "",
      principal: null,
      rate: null,
      payment: null,
      autoDeduct: false,
      deductDay: 1,
      deductAccountId: "",
      repayType: "principal_interest",
      graceMonths: null,
      loanKind: "existing",
      disbursementAccountId: "",
      remainingPeriods: null,
      unknownRate: false,
      unknownPrincipal: false,
      originalPrincipal: null,
      totalPeriods: null,
      paidPeriods: null,
    });
    const estimatedLoanPrincipal = computed(() => {
      const payment = Number(initLoan.payment) || 0;
      let periods = Number(initLoan.remainingPeriods) || 0;
      if (!periods && Number(initLoan.totalPeriods) > 0) periods = Math.max(0, Number(initLoan.totalPeriods) - (Number(initLoan.paidPeriods) || 0));
      if (!(payment > 0) || !(periods > 0)) return 0;
      const monthlyRate = initLoan.unknownRate ? 0 : (Number(initLoan.rate) || 0) / 1200;
      let principal = monthlyRate > 0 ? payment * (1 - Math.pow(1 + monthlyRate, -periods)) / monthlyRate : payment * periods;
      if (Number(initLoan.originalPrincipal) > 0) principal = Math.min(principal, Number(initLoan.originalPrincipal));
      return Math.round(principal);
    });
    const syncLoanRemainingPeriods = () => {
      const total = Number(initLoan.totalPeriods) || 0;
      const paid = Number(initLoan.paidPeriods) || 0;
      if (total > 0) initLoan.remainingPeriods = Math.max(0, total - paid);
    };
    const activeLoan = ref(null);
    const editingLoanId = ref("");
    const editingRecurringId = ref("");
    const editingQuickEntryId = ref("");
    const rateData = reactive({ rate: null });
    const newRecurring = reactive({
      type: "expense",
      desc: "",
      amount: null,
      day: 1,
      account: "",
      toAccount: "",
      categoryAcc: "",
    });
    const showUpcomingBills = ref(false);
    const undoState = ref(null);
    let undoTimer = null;
    const depreciationPresets = [
      { label: "電腦／手機", months: 36 },
      { label: "家具", months: 60 },
      { label: "家電", months: 60 },
      { label: "機車", months: 60 },
      { label: "汽車", months: 60 },
      { label: "裝潢", months: 120 },
    ];
    const applyDepreciationPreset = (target, preset) => {
      if (!target || !preset) return;
      target.months = preset.months;
      if (target === newTx) target.faMonths = preset.months;
    };
    const recurringCategoryAccounts = computed(() =>
      (data.accounts || []).filter((a) =>
        a && !a.is_hidden && a.id !== "5102" && a.id !== "5103" &&
        ((newRecurring.type === "income" && a.type === "Income") ||
          (newRecurring.type === "expense" && a.type === "Expense")),
      ),
    );

    // ==========================================
    // 快捷記帳範本管理邏輯
    // ==========================================
    const newQuickEntry = reactive({
      name: "",
      amount: null,
      desc: "",
      type: "expense",
      fromAcc: "", // [新增] 支援轉出帳戶
      toAcc: "", // [新增] 支援轉入帳戶
      subAccount: "",
      paymentAcc: "",
      currency: "TWD",
    });
    const quickEntryCategoryAccounts = computed(() =>
      (data.accounts || []).filter((a) =>
        a && ((newQuickEntry.type === "income" && a.type === "Income") ||
          (newQuickEntry.type !== "income" && a.type === "Expense")) && !a.is_hidden,
      ),
    );

    const currentModeQuickEntries = computed(() => {
      return (data.quick_entries || []).filter(
        (q) => q && q.type === entryMode.value,
      );
    });

    const openEditQuickEntry = (qe) => {
      if (!qe) return;
      editingQuickEntryId.value = qe.id;
      newQuickEntry.name = qe.name || "";
      newQuickEntry.amount = Number(qe.amount) || null;
      newQuickEntry.desc = qe.desc || "";
      newQuickEntry.type = qe.type || "expense";
      newQuickEntry.fromAcc = qe.fromAcc || "";
      newQuickEntry.toAcc = qe.toAcc || "";
      newQuickEntry.subAccount = qe.subAccount || "";
      newQuickEntry.paymentAcc = qe.paymentAcc || "";
      newQuickEntry.currency = qe.currency || "TWD";
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    const cancelEditQuickEntry = () => {
      editingQuickEntryId.value = "";
      newQuickEntry.name = ""; newQuickEntry.amount = null; newQuickEntry.desc = "";
      newQuickEntry.type = "expense"; newQuickEntry.fromAcc = ""; newQuickEntry.toAcc = "";
      newQuickEntry.subAccount = ""; newQuickEntry.paymentAcc = ""; newQuickEntry.currency = "TWD";
    };
    const addQuickEntry = () => {
      const templateName = String(newQuickEntry.name || "").trim();
      if (!templateName || !isFinite(Number(newQuickEntry.amount)) || Number(newQuickEntry.amount) <= 0) {
        return showAppAlert("請填妥範本名稱與大於 0 的預設金額！");
      }
      if ((data.quick_entries || []).some((q) => q && q.id !== editingQuickEntryId.value && String(q.name || "").trim().toLowerCase() === templateName.toLowerCase()))
        return showAppAlert("已有相同名稱的記帳範本，請改用不同名稱");
      if (newQuickEntry.type !== "transfer") {
        const categoryAcc = (data.accounts || []).find((a) => a && a.id === newQuickEntry.subAccount);
        const expectedType = newQuickEntry.type === "income" ? "Income" : "Expense";
        if (newQuickEntry.subAccount && (!categoryAcc || categoryAcc.type !== expectedType))
          return showAppAlert("範本分類不存在或類型不符，請重新選擇分類");
        const paymentAcc = (data.accounts || []).find((a) => a && a.id === newQuickEntry.paymentAcc);
        if (newQuickEntry.paymentAcc && (!paymentAcc || (paymentAcc.type !== "Asset" && paymentAcc.type !== "Liability")))
          return showAppAlert("範本付款／入帳帳戶不存在，請重新選擇帳戶");
      }
      // [新增] 轉帳模式防呆
      if (
        newQuickEntry.type === "transfer" &&
        (!newQuickEntry.fromAcc || !newQuickEntry.toAcc)
      ) {
        return showAppAlert("請選擇轉出與轉入帳戶！");
      }
      if (!data.quick_entries) data.quick_entries = [];
      if (editingQuickEntryId.value) {
        const qe = data.quick_entries.find((q) => q && q.id === editingQuickEntryId.value);
        if (!qe) return showAppAlert("找不到要編輯的範本");
        qe.name = templateName; qe.amount = newQuickEntry.amount; qe.desc = newQuickEntry.desc;
        qe.type = newQuickEntry.type; qe.fromAcc = newQuickEntry.fromAcc; qe.toAcc = newQuickEntry.toAcc;
        qe.subAccount = newQuickEntry.subAccount; qe.paymentAcc = newQuickEntry.paymentAcc;
        qe.subAccountName = ((data.accounts || []).find((x) => x && x.id === newQuickEntry.subAccount) || {}).name || "";
        qe.paymentAccName = ((data.accounts || []).find((x) => x && x.id === newQuickEntry.paymentAcc) || {}).name || "";
        qe.fromAccName = ((data.accounts || []).find((x) => x && x.id === newQuickEntry.fromAcc) || {}).name || "";
        qe.toAccName = ((data.accounts || []).find((x) => x && x.id === newQuickEntry.toAcc) || {}).name || "";
        qe.currency = newQuickEntry.currency || "TWD"; qe.updated_at = Date.now();
        cancelEditQuickEntry();
        autoBackup(true, true);
        showAppAlert("✅ 記帳範本已更新");
        return;
      }
      data.quick_entries.push({
        id: makeUniqueId("qe_"),
        name: templateName,
        amount: newQuickEntry.amount,
        desc: newQuickEntry.desc,
        type: newQuickEntry.type,
        fromAcc: newQuickEntry.fromAcc,
        toAcc: newQuickEntry.toAcc,
        subAccount: newQuickEntry.subAccount,
        paymentAcc: newQuickEntry.paymentAcc,
        subAccountName: ((data.accounts || []).find((x) => x && x.id === newQuickEntry.subAccount) || {}).name || "",
        paymentAccName: ((data.accounts || []).find((x) => x && x.id === newQuickEntry.paymentAcc) || {}).name || "",
        fromAccName: ((data.accounts || []).find((x) => x && x.id === newQuickEntry.fromAcc) || {}).name || "",
        toAccName: ((data.accounts || []).find((x) => x && x.id === newQuickEntry.toAcc) || {}).name || "",
        currency: newQuickEntry.currency || "TWD",
        updated_at: Date.now(),
      });
      newQuickEntry.name = "";
      newQuickEntry.amount = null;
      newQuickEntry.desc = "";
      newQuickEntry.type = "expense";
      newQuickEntry.fromAcc = "";
      newQuickEntry.toAcc = "";
      newQuickEntry.subAccount = "";
      newQuickEntry.paymentAcc = "";
      newQuickEntry.currency = "TWD";
      autoBackup(true, true);
      showAppAlert("✅ 記帳範本建立成功！");
    };

    const deleteQuickEntry = async (id) => {
      if (!id) return;
      if (await showAppConfirm("確定刪除此記帳範本？")) {
        trackDeletion(id);
        data.quick_entries = (data.quick_entries || []).filter(
          (q) => q && q.id !== id,
        );
        autoBackup(true, true);
      }
    };

    const applyQuickEntry = (entry) => {
      if (!entry) return;
      const findByIdOrName = (id, name, types) => {
        let acc = (data.accounts || []).find((x) => x && x.id === id && (!types || types.indexOf(x.type) >= 0));
        if (acc) return acc;
        if (name) acc = (data.accounts || []).find((x) => x && x.name === name && (!types || types.indexOf(x.type) >= 0));
        return acc || null;
      };
      const keywordCategory = () => {
        const text = String(entry.name || "") + " " + String(entry.desc || "");
        const rules = [
          [/咖啡|飲料|奶茶|手搖/, "飲料點心"], [/客運|通勤|公車|捷運|交通/, "大眾運輸"],
          [/房租/, "房租"], [/早餐/, "早餐"], [/午餐/, "午餐"], [/晚餐/, "晚餐"], [/加油|油錢/, "油錢"],
        ];
        for (const rule of rules) {
          if (rule[0].test(text)) {
            const acc = (data.accounts || []).find((x) => x && x.type === "Expense" && String(x.name || "").indexOf(rule[1]) >= 0);
            if (acc) return acc;
          }
        }
        return null;
      };
      let repaired = false;
      if (entry.type === "transfer") {
        const fromAcc = findByIdOrName(entry.fromAcc, entry.fromAccName, ["Asset", "Liability"]);
        const toAcc = findByIdOrName(entry.toAcc, entry.toAccName, ["Asset", "Liability"]);
        if (fromAcc && entry.fromAcc !== fromAcc.id) { entry.fromAcc = fromAcc.id; entry.fromAccName = fromAcc.name; repaired = true; }
        if (toAcc && entry.toAcc !== toAcc.id) { entry.toAcc = toAcc.id; entry.toAccName = toAcc.name; repaired = true; }
        newTx.fromAcc = fromAcc ? fromAcc.id : "";
        newTx.toAcc = toAcc ? toAcc.id : "";
        newTx.subAccount = ""; newTx.paymentAcc = ""; newTx.mainCategory = "";
      } else {
        const expectedType = entry.type === "income" ? "Income" : "Expense";
        let categoryAcc = findByIdOrName(entry.subAccount, entry.subAccountName, [expectedType]);
        if (!categoryAcc && expectedType === "Expense") categoryAcc = keywordCategory();
        let paymentAcc = findByIdOrName(entry.paymentAcc, entry.paymentAccName, ["Asset", "Liability"]);
        if (categoryAcc && entry.subAccount !== categoryAcc.id) { entry.subAccount = categoryAcc.id; entry.subAccountName = categoryAcc.name; repaired = true; }
        if (paymentAcc && entry.paymentAcc !== paymentAcc.id) { entry.paymentAcc = paymentAcc.id; entry.paymentAccName = paymentAcc.name; repaired = true; }
        newTx.subAccount = categoryAcc ? categoryAcc.id : "";
        newTx.mainCategory = categoryAcc ? categoryAcc.category || "" : "";
        newTx.paymentAcc = paymentAcc ? paymentAcc.id : "";
        newTx.fromAcc = ""; newTx.toAcc = "";
      }
      entryMode.value = entry.type || "expense";
      newTx.amount = entry.amount || null;
      newTx.currency = entry.currency || "TWD";
      newTx.desc = entry.desc || entry.name || "";
      newTx.date = typeof getLocalISODate === "function" ? getLocalISODate() : new Date().toISOString().split("T")[0];
      if (repaired) autoBackup(true, true);
    };

    const initGoal = reactive({
      id: "",
      name: "",
      target: null,
      deadline: "",
      tag: "",
    });
    const editGoal = (goal) => {
      if (!goal) return;
      initGoal.id = goal.id;
      initGoal.name = goal.name;
      initGoal.tag = goal.tag || "";
      initGoal.target = goal.target;
      initGoal.deadline = goal.deadline || "";
      showAddGoalModal.value = true;
    };
    const activeGoal = ref(null);
    const updateGoalData = reactive({ amount: null, type: "add" });
    const activeRefundTx = ref(null);
    const refundData = reactive({ amount: 0, maxAmount: 0, account: "" });
    const activeReimburseTx = ref(null);
    const reimburseData = reactive({ account: "" });
    const editingTx = reactive({
      id: "",
      date: "",
      desc: "",
      amount: 0,
      scope: "personal",
      debitAcc: "",
      creditAcc: "",
      investAction: "",
      tags: "",
      receiptImageId: null,
      receiptRemoved: false,
    });
    const selectedInstallment = ref(null);
    const projectBudgetForm = reactive({
      name: "",
      tag: "",
      limit: null,
      startDate: "",
      endDate: "",
    });
    const editingProjectId = ref(null);

    const openEditProjectBudgetModal = (proj) => {
      if (!proj) return;
      editingProjectId.value = proj.id;
      projectBudgetForm.name = proj.name;
      projectBudgetForm.tag = proj.tag;
      projectBudgetForm.limit = proj.limit;
      projectBudgetForm.startDate = proj.startDate;
      projectBudgetForm.endDate = proj.endDate;
      showProjectBudgetModal.value = true;
    };

    const closeProjectBudgetModal = () => {
      showProjectBudgetModal.value = false;
      editingProjectId.value = null;
      projectBudgetForm.name = "";
      projectBudgetForm.tag = "";
      projectBudgetForm.limit = null;
      projectBudgetForm.startDate = "";
      projectBudgetForm.endDate = "";
    };

    const txError = ref("");
    const historyFilter = reactive({
      keyword: "",
      accountId: "",
      investSymbol: "",
      scope: "all",
      dateFrom: "",
      dateTo: "",
      category: "",
      filterAccountId: "",
      amountMin: "",
      amountMax: "",
    });
    const showHistoryFilterPanel = ref(false);
    const clearHistoryFilters = () => {
      historyFilter.keyword = "";
      historyFilter.accountId = "";
      historyFilter.investSymbol = "";
      historyFilter.scope = "all";
      historyFilter.dateFrom = "";
      historyFilter.dateTo = "";
      historyFilter.category = "";
      historyFilter.filterAccountId = "";
      historyFilter.amountMin = "";
      historyFilter.amountMax = "";
    };
    const settingCategoryMode = ref("Expense");
    const newPreset = ref("");
    const newMainCat = ref("");
    const newSubCat = reactive({ main: "", name: "", icon: "" });

    let tokenClient = null;

    // ------------------------------------------------------------------------
    // 6. 類 Lightsplit 群組結算中心邏輯 (含 Phase 4 分享功能)
    // ------------------------------------------------------------------------
    const activeSplitProjectId = ref("");
    const groupSplitProjectForm = reactive({
      id: "",
      name: "",
      members: [{ name: "我" }, { name: "" }],
    });
    const groupSplitRecordForm = reactive({
      id: "",
      desc: "",
      expenseAcc: "",
      advanceAcc: "",
      payer: "我",
      amount: null,
      mode: "even",
      splits: [],
    });
    const groupSettleLedgerForm = reactive({ advanceAcc: "", settleAcc: "" });

    const activeSplitProject = computed(() =>
      (data.split_projects || []).find(
        (p) => p.id === activeSplitProjectId.value,
      ),
    );
    const activeSplitRecords = computed(() =>
      (data.split_records || []).filter(
        (r) => r.project_id === activeSplitProjectId.value,
      ),
    );

    const activeSplitBalances = computed(() => {
      if (!activeSplitProject.value) return {};
      return typeof calculateNetBalances === "function"
        ? calculateNetBalances(
            activeSplitRecords.value,
            activeSplitProject.value.members,
          )
        : {};
    });

    const activeSplitMemberSummaries = computed(() => {
      if (!activeSplitProject.value) return [];
      const members = (activeSplitProject.value.members || []).map((m) => String((m && m.name) || "").trim()).filter(Boolean);
      const map = {};
      members.forEach((name) => { map[name] = { name: name, consumption: 0, paid: 0, balance: 0, categories: {} }; });
      (activeSplitRecords.value || []).forEach((rec) => {
        if (!rec) return;
        if (!map[rec.payer]) map[rec.payer] = { name: rec.payer, consumption: 0, paid: 0, balance: 0, categories: {} };
        map[rec.payer].paid += Math.round(Number(rec.amount) || 0);
        (rec.splits || []).forEach((sp) => {
          if (!sp || !sp.member) return;
          if (!map[sp.member]) map[sp.member] = { name: sp.member, consumption: 0, paid: 0, balance: 0, categories: {} };
          const amt = Math.round(Number(sp.amount) || 0);
          map[sp.member].consumption += amt;
          const cat = typeof getSplitRecordCategory === "function" ? getSplitRecordCategory(rec) : "未分類";
          map[sp.member].categories[cat] = (map[sp.member].categories[cat] || 0) + amt;
        });
      });
      return Object.values(map).map((row) => {
        row.balance = row.paid - row.consumption;
        row.categoryList = Object.entries(row.categories).map(([name, amount]) => ({ name: name, amount: amount })).sort((a,b)=>b.amount-a.amount);
        return row;
      });
    });
    const splitProjectMemberSummaries = (proj) => {
      if (!proj) return [];
      const members = (proj.members || []).map((m) => String((m && m.name) || "").trim()).filter(Boolean);
      const map = {};
      members.forEach((name) => { map[name] = { name: name, consumption: 0, paid: 0, balance: 0 }; });
      (data.split_records || []).filter((r) => r && r.project_id === proj.id).forEach((rec) => {
        if (!map[rec.payer]) map[rec.payer] = { name: rec.payer, consumption: 0, paid: 0, balance: 0 };
        map[rec.payer].paid += Math.round(Number(rec.amount) || 0);
        (rec.splits || []).forEach((sp) => {
          if (!sp || !sp.member) return;
          if (!map[sp.member]) map[sp.member] = { name: sp.member, consumption: 0, paid: 0, balance: 0 };
          map[sp.member].consumption += Math.round(Number(sp.amount) || 0);
        });
      });
      return Object.values(map).map((row) => { row.balance = row.paid - row.consumption; return row; });
    };
    const mySplitCategorySummary = computed(() => {
      const mine = activeSplitMemberSummaries.value.find((r) => r.name === "我");
      return mine ? mine.categoryList : [];
    });
    const activeSplitSettlements = computed(() => {
      return typeof optimizeSettlements === "function"
        ? optimizeSettlements(activeSplitBalances.value)
        : [];
    });

    const activeSplitProjects = computed(() => (data.split_projects || []).filter((p) => p && !p.is_settled));
    const settledSplitProjects = computed(() => (data.split_projects || []).filter((p) => p && p.is_settled));
    const showSettledSplitHistory = ref(false);
    const projectCenterTab = ref("active"); // active | ended | all
    const projectCenterSearch = ref("");
    const projectCenterSort = ref("recent"); // recent | amount | endDate
    const splitVisibleCount = ref(50);
    const personalVisibleCount = ref(50);
    const resetProjectCenterVisible = () => { splitVisibleCount.value = 50; personalVisibleCount.value = 50; };
    const projectSearchHit = (parts) => {
      const q = String(projectCenterSearch.value || "").trim().toLowerCase().replace(/^#/, "");
      if (!q) return true;
      return (parts || []).some((x) => String(x || "").toLowerCase().replace(/^#/, "").includes(q));
    };
    const splitProjectRecentAt = (proj) => {
      let at = Number(proj && proj.updated_at) || Date.parse((proj && proj.date) || "") || 0;
      (data.split_records || []).forEach((r) => { if (r && proj && r.project_id === proj.id) at = Math.max(at, Number(r.updated_at) || Date.parse(r.date || "") || 0); });
      return at;
    };
    const splitProjectEndDate = (proj) => {
      const dates = (data.split_records || []).filter((r) => r && proj && r.project_id === proj.id && r.date).map((r) => r.date).sort();
      return dates.length ? dates[dates.length - 1] : ((proj && proj.date) || "9999-12-31");
    };
    const splitProjectYear = (proj) => String(splitProjectEndDate(proj) || "").slice(0, 4) || "未定年份";
    const filteredSplitProjects = computed(() => {
      let rows = (data.split_projects || []).filter((p) => p && (projectCenterTab.value === "all" || (projectCenterTab.value === "ended" ? p.is_settled : !p.is_settled)));
      rows = rows.filter((p) => projectSearchHit([p.name].concat((p.members || []).map((m) => m && m.name))));
      rows = rows.slice();
      if (projectCenterSort.value === "amount") rows.sort((a,b) => splitProjectTotal(b) - splitProjectTotal(a));
      else if (projectCenterSort.value === "endDate") rows.sort((a,b) => String(splitProjectEndDate(a)).localeCompare(String(splitProjectEndDate(b))));
      else rows.sort((a,b) => splitProjectRecentAt(b) - splitProjectRecentAt(a));
      return rows;
    });
    const visibleSplitProjects = computed(() => filteredSplitProjects.value.slice(0, splitVisibleCount.value));
    const isFirstSplitYear = (proj, idx) => projectCenterTab.value === "ended" && (idx === 0 || splitProjectYear(visibleSplitProjects.value[idx - 1]) !== splitProjectYear(proj));
    const splitProjectTotal = (proj) => (data.split_records || []).filter((r) => r && proj && r.project_id === proj.id).reduce((s, r) => s + Math.round(Number(r.amount) || 0), 0);
    const mySplitProjectBalance = (proj) => {
      const mine = splitProjectMemberSummaries(proj).find((r) => r.name === "我");
      return mine ? mine.balance : 0;
    };
    const openGroupSplitCenter = () => {
      activeSplitProjectId.value = "";
      activeTab.value = "group_split";
      isDrawerOpen.value = false;
    };
    const viewGroupSplitProject = (id) => {
      activeSplitProjectId.value = id;
    };
    const backToSplitProjects = () => {
      activeSplitProjectId.value = "";
    };

    const addSplitMemberField = () => {
      groupSplitProjectForm.members.push({ name: "" });
    };
    const removeSplitMemberField = (idx) => {
      groupSplitProjectForm.members.splice(idx, 1);
    };

    // 新增：群組專案編輯函式
    const editGroupSplitProject = (proj) => {
      if (!proj) return;
      groupSplitProjectForm.id = proj.id;
      groupSplitProjectForm.name = proj.name;
       groupSplitProjectForm.members = (proj.members || []).map((m) => ({
name: m && m.name? m.name: "",
_origName: m && m.name? m.name: "",
}));
      showGroupSplitProjectModal.value = true;
    };

    const saveGroupSplitProject = () => {
      groupSplitProjectForm.name = String(groupSplitProjectForm.name || "").trim();
      if (!groupSplitProjectForm.name) return showAppAlert("請填寫專案名稱");
      if ((data.split_projects || []).some((p) => p && p.id !== groupSplitProjectForm.id && String(p.name || "").trim().toLowerCase() === groupSplitProjectForm.name.toLowerCase()))
        return showAppAlert("已有相同名稱的分帳專案，請改用不同名稱");
      if (!data.split_projects) data.split_projects = [];

      let memberNames = groupSplitProjectForm.members
        .map((m) => String((m && m.name) || "").trim())
        .filter((name) => name !== "");
      if (new Set(memberNames).size !== memberNames.length)
        return showAppAlert("分帳成員不可重名，請改用不同名稱");
      let validMembers = memberNames.map((name) => ({ name: name }));
      if (!validMembers.find((m) => m.name === "我"))
        validMembers.unshift({ name: "我" });
      if (validMembers.length < 2)
        return showAppAlert("請至少加入一位分帳成員");

       if (groupSplitProjectForm.id) {
// 編輯模式：改名連動既有代墊明細；已有明細的成員不可直接移除，避免結算孤兒。
let p = data.split_projects.find(
(x) => x && x.id === groupSplitProjectForm.id,
);
if (p) {
const renameMap = {};
const keptOrigNames = [];
(groupSplitProjectForm.members || []).forEach((m) => {
const nextName = String((m && m.name) || "").trim();
const origName = String((m && m._origName) || "").trim();
if (origName && nextName) {
keptOrigNames.push(origName);
if (origName!== nextName) renameMap[origName] = nextName;
}
});
const removedNames = (p.members || [])
.map((m) => String((m && m.name) || "").trim())
.filter((name) => name && name!== "我" &&!keptOrigNames.includes(name));
const linkedRemoved = removedNames.filter((name) =>
(data.split_records || []).some((rec) =>
rec && rec.project_id === p.id &&
(rec.payer === name || (rec.splits || []).some((split) => split && split.member === name)),
),
);
if (linkedRemoved.length)
return showAppAlert("成員「" + linkedRemoved.join("、") + "」已有代墊明細，不能直接移除。請先結清或刪除相關明細，或改名保留紀錄。");
(data.split_records || []).forEach((rec) => {
if (!rec || rec.project_id!== p.id) return;
if (renameMap[rec.payer]) rec.payer = renameMap[rec.payer];
(rec.splits || []).forEach((split) => {
if (split && renameMap[split.member]) split.member = renameMap[split.member];
});
rec.updated_at = Date.now();
});
const oldSplitTag = String(p.name || "").replace(/\s+/g, "");
const newSplitTag = String(groupSplitProjectForm.name || "").replace(/\s+/g, "");
if (oldSplitTag && newSplitTag && oldSplitTag !== newSplitTag) {
(data.transactions || []).forEach((tx) => { if (!tx) return; let changed=false;
if (Array.isArray(tx.tags)) tx.tags = tx.tags.map((t)=>{ const c=String(t).replace(/#/g,"").trim(); if(c===oldSplitTag){changed=true;return newSplitTag;} return t; });
if (tx.desc && tx.desc.includes("#" + oldSplitTag)) { tx.desc = replaceExactHashtag(tx.desc, oldSplitTag, newSplitTag); changed=true; }
if (String(tx.desc || "") === "[群組結算] " + p.name) { tx.desc = "[群組結算] " + groupSplitProjectForm.name; changed=true; }
if (changed) tx.updated_at = Date.now(); });
const renameList2 = (list) => Array.from(new Set((list || []).map((t)=>String(t).replace(/#/g,"").trim()===oldSplitTag ? newSplitTag : t)));
data.quick_tags = renameList2(data.quick_tags); data.custom_tags = renameList2(data.custom_tags);
if (newTx.desc && newTx.desc.includes("#" + oldSplitTag)) newTx.desc = replaceExactHashtag(newTx.desc, oldSplitTag, newSplitTag);
}
p.name = groupSplitProjectForm.name;
p.members = validMembers;
p.updated_at = Date.now();
}
} else {
        // 新增模式
        data.split_projects.push({
          id: makeUniqueId("gsp_"),
          name: groupSplitProjectForm.name,
          date:
            typeof getLocalISODate === "function"
              ? getLocalISODate()
              : getLocalISODate(),
          members: validMembers,
          is_settled: false,
        });
      }
      groupSplitProjectForm.name = "";
      groupSplitProjectForm.members = [{ name: "我" }, { name: "" }];
      showGroupSplitProjectModal.value = false;
      autoBackup(true, true);
    };

     const deleteGroupSplitProject = async (id) => {
if (!await showAppConfirm("確定刪除此分帳專案？(將一併刪除內部所有代墊明細)")) return;
(data.split_records || []).forEach((r) => {
if (r && r.project_id === id) trackDeletion(r.id);
});
data.split_projects = data.split_projects.filter((p) => p.id!== id);
data.split_records = data.split_records.filter(
(r) => r.project_id!== id,
);
if (activeSplitProjectId.value === id) activeSplitProjectId.value = "";
trackDeletion(id);
      autoBackup(true, true);
    };

    const initGroupSplitRecordForm = () => {
      if (!activeSplitProject.value) return;
      groupSplitRecordForm.id = ""; // 清空 ID 確保為新增模式
      groupSplitRecordForm.desc = "";
      groupSplitRecordForm.expenseAcc = "";
      groupSplitRecordForm.advanceAcc = "";
      groupSplitRecordForm.payer = "我";
      groupSplitRecordForm.amount = null;
      groupSplitRecordForm.mode = "even";
      groupSplitRecordForm.splits = activeSplitProject.value.members.map(
        (m) => ({ member: m.name, amount: null, included: true }),
      );
      showGroupSplitRecordModal.value = true;
    };

    const editGroupSplitRecord = (rec) => {
      if (!rec) return;
      const ownerProj = (data.split_projects || []).find((proj) => proj && proj.id === rec.project_id);
      if ((ownerProj && ownerProj.is_settled) || (activeSplitProject.value && activeSplitProject.value.is_settled)) return showAppAlert("已結算分帳不可直接修改代墊，請先解除結算。");
      groupSplitRecordForm.id = rec.id;
      groupSplitRecordForm.desc = rec.desc;
      groupSplitRecordForm.expenseAcc = rec.expenseAcc || "";
      groupSplitRecordForm.advanceAcc = rec.advanceAcc || "";
      groupSplitRecordForm.payer = rec.payer;
      groupSplitRecordForm.amount = rec.amount;
      groupSplitRecordForm.mode = "custom";
      groupSplitRecordForm.splits = JSON.parse(JSON.stringify(rec.splits));
      showGroupSplitRecordModal.value = true;
    };

    const calculateGroupSplitRecord = () => {
      if (groupSplitRecordForm.mode === "even") {
        let includedCount = groupSplitRecordForm.splits.filter(
          (s) => s.included,
        ).length;
        if (includedCount === 0) return;

        // 整數元均分：尾差由先付者承擔（先付者未參與時由第一位參與者承擔）。
        let total = Math.round(Number(groupSplitRecordForm.amount) || 0);
        let base = Math.floor(total / includedCount);
        let remainder = total - base * includedCount;
        let payerSplit = groupSplitRecordForm.splits.find((s) => s.included && s.member === groupSplitRecordForm.payer);
        let remainderTarget = payerSplit || groupSplitRecordForm.splits.find((s) => s.included);
        groupSplitRecordForm.splits.forEach((s) => {
          s.amount = s.included ? base + (s === remainderTarget ? remainder : 0) : 0;
        });
      }
    };

    watch(() => groupSplitRecordForm.amount, calculateGroupSplitRecord);
    watch(() => groupSplitRecordForm.mode, calculateGroupSplitRecord);
    watch(() => groupSplitRecordForm.payer, calculateGroupSplitRecord);
    watch(() => groupSplitRecordForm.splits, calculateGroupSplitRecord, {
      deep: true,
    });
    watch(
      () => newTx.subAccount,
      (newVal) => {
        if (newVal && !newTx.isReimbursement) {
          let acc = (data.accounts || []).find((a) => a && a.id === newVal);
          if (acc && acc.category) newTx.mainCategory = acc.category;
        }
      },
    );

    const saveGroupSplitRecord = () => {
      if (
        !groupSplitRecordForm.desc ||
        !(Number(groupSplitRecordForm.amount) > 0) ||
        !groupSplitRecordForm.expenseAcc
      )
        return showAppAlert(!groupSplitRecordForm.desc ? "請輸入花費項目" : !(Number(groupSplitRecordForm.amount) > 0) ? "請輸入總金額（必須大於 0）" : "請選擇支出科目");
      if ((groupSplitRecordForm.splits || []).some((s) => !isFinite(Number(s.amount)) || Number(s.amount) < 0))
        return showAppAlert("成員分攤金額不可為負數");
      if (
        groupSplitRecordForm.payer === "我" &&
        !groupSplitRecordForm.advanceAcc
      )
        return showAppAlert("請選擇您先代墊付款的實體帳戶/信用卡");

      let totalSplit = groupSplitRecordForm.splits.reduce(
        (sum, s) => sum + (Number(s.amount) || 0),
        0,
      );
      groupSplitRecordForm.amount = Math.round(Number(groupSplitRecordForm.amount) || 0);
      groupSplitRecordForm.splits.forEach((s) => { s.amount = Math.round(Number(s.amount) || 0); });
      totalSplit = groupSplitRecordForm.splits.reduce((sum, s) => sum + s.amount, 0);
      if (totalSplit !== groupSplitRecordForm.amount)
        return showAppAlert("成員分攤總額與該筆總金額不符，請檢查分配金額。");

      if (groupSplitRecordForm.id) {
        // 編輯模式
        let rec = data.split_records.find(
          (r) => r.id === groupSplitRecordForm.id,
        );
        if (rec) {
          rec.desc = groupSplitRecordForm.desc;
          rec.expenseAcc = groupSplitRecordForm.expenseAcc;
          rec.advanceAcc = groupSplitRecordForm.advanceAcc;
          rec.payer = groupSplitRecordForm.payer;
          rec.amount = groupSplitRecordForm.amount;
          rec.splits = JSON.parse(JSON.stringify(groupSplitRecordForm.splits));
        }
      } else {
        // 新增模式
        data.split_records.push({
          id: makeUniqueId("gsr_"),
          project_id: activeSplitProjectId.value,
          date: getLocalISODate(),
          desc: groupSplitRecordForm.desc,
          expenseAcc: groupSplitRecordForm.expenseAcc,
          advanceAcc: groupSplitRecordForm.advanceAcc,
          payer: groupSplitRecordForm.payer,
          amount: groupSplitRecordForm.amount,
          splits: JSON.parse(JSON.stringify(groupSplitRecordForm.splits)),
        });
      }
      showGroupSplitRecordModal.value = false;
      autoBackup(true, true);
    };

    const deleteGroupSplitRecord = async (id) => {
      const rec = (data.split_records || []).find((r) => r && r.id === id);
      const ownerProj = rec ? (data.split_projects || []).find((proj) => proj && proj.id === rec.project_id) : null;
      if ((ownerProj && ownerProj.is_settled) || (activeSplitProject.value && activeSplitProject.value.is_settled)) return showAppAlert("已結算分帳不可直接刪除代墊，請先解除結算。");
      if (await showAppConfirm("確定刪除此筆代墊紀錄？")) {
        trackDeletion(id);
        data.split_records = data.split_records.filter((r) => r.id !== id);
        autoBackup(true, true);
      }
    };

    // 分帳分享：精簡壓縮連結、簡潔／完整文字、結算圖與只複製連結。
    const showShareOptionsModal = ref(false);
    let settlementShareCache = null;
    const settlementShareSignature = () => JSON.stringify([
      activeSplitProject.value && activeSplitProject.value.id,
      activeSplitRecords.value.map((r) => [r.id, r.amount, r.payer, r.desc]),
      activeSplitSettlements.value,
    ]);
    const openShareOptions = () => {
      if (!activeSplitProject.value) return;
      showShareOptionsModal.value = true;
      // 預先產生連結與結算圖，點分享時同一次點擊直接送出，避免授權時效過期。
      const signature = settlementShareSignature();
      if (!settlementShareCache || settlementShareCache.signature !== signature) {
        settlementShareCache = { signature: signature, promise: (async () => {
          const magicLink = await generateMagicLink();
          const blob = await createSettlementImageBlob();
          return { magicLink: magicLink, blob: blob };
        })() };
        settlementShareCache.promise.catch(() => { settlementShareCache = null; });
      }
    };
    const closeShareOptions = () => {
      showShareOptionsModal.value = false;
    };

    const buildSharedPayload = () => {
      if (!activeSplitProject.value) return null;
      const members = [];
      const categories = [];
      const normalizeMemberName = (member) => {
        if (!member) return "";
        if (typeof member === "object") return String(member.name || "");
        return String(member);
      };
      const memberIndex = (name) => {
        const value = normalizeMemberName(name);
        let idx = members.indexOf(value);
        if (idx < 0) {
          members.push(value);
          idx = members.length - 1;
        }
        return idx;
      };
      const categoryIndex = (name) => {
        const value = String(name || "");
        let idx = categories.indexOf(value);
        if (idx < 0) {
          categories.push(value);
          idx = categories.length - 1;
        }
        return idx;
      };
      (activeSplitProject.value.members || []).forEach((member) => {
        const name = normalizeMemberName(member);
        if (name) memberIndex(name);
      });
      const dateOffset = (dateStr) => {
        const parts = String(dateStr || "").split("-").map(Number);
        if (parts.length !== 3 || parts.some((n) => !isFinite(n))) return null;
        const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
        if (
          date.getUTCFullYear() !== parts[0] ||
          date.getUTCMonth() !== parts[1] - 1 ||
          date.getUTCDate() !== parts[2]
        ) return null;
        // 2020 年以前使用負偏移，舊版連結的 -1 也能正確還原為 2019-12-31。
        return Math.round((date.getTime() - Date.UTC(2020, 0, 1)) / 86400000);
      };
      return [
        3,
        activeSplitProject.value.name,
        members,
        categories,
        activeSplitRecords.value.map((rec) => [
          rec.desc || "",
          memberIndex(rec.payer),
          Number(rec.amount) || 0,
          dateOffset(rec.date),
          categoryIndex(getSplitRecordCategory(rec)),
          (rec.splits || []).map((sp) => [memberIndex(sp && sp.member), Math.round(Number(sp && sp.amount) || 0)]),
        ]),
        activeSplitSettlements.value.map((stl) => [
          memberIndex(stl.from),
          memberIndex(stl.to),
          Number(stl.amount) || 0,
        ]),
        { createdAt: Date.now() },
      ];
    };

    const buildLegacySharedPayload = () => [
      activeSplitProject.value.name,
      activeSplitRecords.value.map((rec) => [
        rec.desc || "",
        rec.payer || "",
        Number(rec.amount) || 0,
        rec.date || "",
        getSplitRecordCategory(rec),
      ]),
      activeSplitSettlements.value.map((stl) => [
        stl.from || "",
        stl.to || "",
        Number(stl.amount) || 0,
      ]),
      activeSplitProject.value.members
        ? activeSplitProject.value.members.length
        : 0,
    ];

    const generateMagicLink = async () => {
      const payload = buildSharedPayload();
      if (!payload) return "";
      let encoded = "";
      if (typeof encodeSharedPayload === "function") {
        const candidates = await Promise.all([
          encodeSharedPayload(payload),
          encodeSharedPayload(buildLegacySharedPayload()),
        ]);
        encoded = candidates.sort((a, b) => a.length - b.length)[0] || "";
      } else {
        encoded = b64EncodeUnicode(JSON.stringify(payload));
      }
      if (encoded && encoded.length > 60000) {
        showAppAlert("⚠️ 結算明細太多，分享連結過長。請改用結算圖，或分批結算後再分享。");
        return "";
      }
      // 用 fragment（#s=）避免明細進伺服器 log／Referer；舊 ?s= 連結仍可讀。
      return encoded
        ? window.location.origin +
            window.location.pathname +
            "#s=" +
            encodeURIComponent(encoded)
        : "";
    };

    const buildShareText = (format, magicLink) => {
      const project = activeSplitProject.value;
      const records = activeSplitRecords.value;
      const settlements = activeSplitSettlements.value;
      const total = records.reduce(
        (sum, rec) => sum + (Number(rec.amount) || 0),
        0,
      );
      const memberCount =
        project && project.members ? project.members.length : 0;
      let text = "📍 " + project.name + " 結算報告\n";
      text +=
        "總支出 $" +
        formatNumber(total) +
        "｜" +
        records.length +
        " 筆代墊｜" +
        memberCount +
        " 位成員\n";

      if (format === "complete") {
        text += "\n💰 代墊明細：\n";
        records.forEach((r) => {
          text +=
            "- " +
            r.desc +
            "：" +
            r.payer +
            " 先付 $" +
            formatNumber(r.amount) +
            "\n";
        });
      }

      text += "\n📊 轉帳指示：\n";
      if (settlements.length === 0) {
        text += "✅ 大家互不相欠！\n";
      } else {
        settlements.forEach((s) => {
          text +=
            "👉 " +
            s.from +
            " → " +
            s.to +
            " $" +
            formatNumber(s.amount) +
            "\n";
        });
      }
      if (magicLink) {
        text += "\n🔗 查看代墊明細：\n" + magicLink + "\n";
      }
      text += "\n(Powered by Kadu｜卡度記帳)";
      return text;
    };

    const copyShareText = async (text) => {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (err) {
        // Clipboard API 失敗時，繼續使用傳統 DOM 複製備援。
      }
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.opacity = "0";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch (err) {
        copied = false;
      }
      document.body.removeChild(textArea);
      return copied;
    };

    const shareTextWithFallback = async (text, copiedMessage) => {
      const sharePayload = {
        title: activeSplitProject.value.name,
        text: text,
      };
      const canUseNativeShare =
        navigator.share &&
        (!navigator.canShare || navigator.canShare(sharePayload));
      if (canUseNativeShare) {
        try {
          await navigator.share(sharePayload);
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
      const copied = await copyShareText(text);
      showAppAlert(
        copied
          ? copiedMessage
          : "⚠️ 分享與自動複製都失敗，請再試一次或改用其他瀏覽器。",
      );
    };

    const loadSettlementLogo = () =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = "./icons/icon-512.png";
      });

    const createSettlementImageBlob = async () => {
      const project = activeSplitProject.value;
      const records = activeSplitRecords.value;
      const settlements = activeSplitSettlements.value;
      const visibleSettlements = settlements.slice(0, 20);
      const total = records.reduce(
        (sum, rec) => sum + (Number(rec.amount) || 0),
        0,
      );
      const memberCount =
        project && project.members ? project.members.length : 0;
      const memberSummaries = activeSplitMemberSummaries.value || [];
      const width = 1080;
      const rowHeight = 150;
      const memberRowHeight = 132;
      const height =
        956 +
        Math.max(1, visibleSettlements.length) * rowHeight +
        (settlements.length > visibleSettlements.length ? 70 : 0) +
        150 + Math.max(1, memberSummaries.length) * memberRowHeight + 90;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      const roundRect = (x, y, w, h, r) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      };
      const font = (size, bold) =>
        (bold ? "700 " : "400 ") +
        size +
        "px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

      const themeStyle = getComputedStyle(document.documentElement);
      const themePrimary =
        themeStyle.getPropertyValue("--primary-600-hex").trim() || "#8A7163";
      const themeAccent =
        themeStyle.getPropertyValue("--accent-500-hex").trim() || "#A67C5E";
      const themeBg =
        themeStyle.getPropertyValue("--app-bg-hex").trim() || "#FAFAF8";
      ctx.fillStyle = themeBg;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = themePrimary;
      ctx.fillRect(0, 0, width, 330);
      ctx.fillStyle = themeAccent;
      ctx.beginPath();
      ctx.arc(980, -40, 300, 0, Math.PI * 2);
      ctx.fill();

      const logo = await loadSettlementLogo();
      ctx.fillStyle = "#FFFFFF";
      roundRect(72, 58, 76, 76, 18);
      ctx.fill();
      if (logo) ctx.drawImage(logo, 81, 67, 58, 58);
      ctx.fillStyle = "#FFF8EE";
      ctx.font = font(34, true);
      ctx.fillText("Kadu｜卡度記帳", 168, 108);
      ctx.fillStyle = "#FFFFFF";
      ctx.font = font(72, true);
      const title = project.name + "結算報告";
      ctx.fillText(title, 72, 252, 936);

      ctx.fillStyle = "#FFFFFF";
      roundRect(72, 386, 936, 264, 36);
      ctx.fill();
      ctx.strokeStyle = "#E2E2DF";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#4C4C47";
      ctx.font = font(34, false);
      ctx.fillText("總支出", 116, 468);
      ctx.fillStyle = "#2C2C29";
      ctx.font = font(76, true);
      ctx.fillText("$" + formatNumber(total), 116, 566);
      ctx.strokeStyle = "#E2E2DF";
      ctx.beginPath();
      ctx.moveTo(610, 438);
      ctx.lineTo(610, 598);
      ctx.stroke();
      ctx.fillStyle = "#4C4C47";
      ctx.font = font(32, false);
      ctx.fillText("代墊筆數", 656, 468);
      ctx.fillText("成員", 842, 468);
      ctx.fillStyle = "#2C2C29";
      ctx.font = font(52, true);
      ctx.fillText(records.length + " 筆", 656, 552);
      ctx.fillText(memberCount + " 位", 842, 552);

      ctx.fillStyle = "#2C2C29";
      ctx.font = font(52, true);
      ctx.fillText("轉帳指示", 72, 746);
      ctx.fillStyle = "#4C4C47";
      ctx.font = font(32, false);
      ctx.fillText("照下面轉帳，就結清了", 72, 802);

      let y = 846;
      if (visibleSettlements.length === 0) {
        ctx.fillStyle = "#FFFFFF";
        roundRect(72, y, 936, 132, 32);
        ctx.fill();
        ctx.fillStyle = themePrimary;
        ctx.font = font(42, true);
        ctx.textAlign = "center";
        ctx.fillText("大家互不相欠", width / 2, y + 84);
        ctx.textAlign = "left";
        y += rowHeight;
      } else {
        visibleSettlements.forEach((stl) => {
          ctx.fillStyle = "#FFFFFF";
          roundRect(72, y, 936, 132, 32);
          ctx.fill();
          ctx.strokeStyle = "#E2E2DF";
          ctx.stroke();
          [
            [150, stl.from],
            [410, stl.to],
          ].forEach((pair) => {
            ctx.fillStyle = themeBg;
            ctx.beginPath();
            ctx.arc(pair[0], y + 66, 46, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = themePrimary;
            ctx.font = font(40, true);
            ctx.textAlign = "center";
            ctx.fillText(String(pair[1] || ""), pair[0], y + 82, 82);
            ctx.textAlign = "left";
          });
          ctx.fillStyle = themeAccent;
          ctx.font = font(48, false);
          ctx.fillText("→", 252, y + 84);
          ctx.fillStyle = "#2C2C29";
          ctx.font = font(56, true);
          const amount = "$" + formatNumber(stl.amount);
          ctx.fillText(amount, 952 - ctx.measureText(amount).width, y + 88);
          y += rowHeight;
        });
      }
      if (settlements.length > visibleSettlements.length) {
        ctx.fillStyle = "#4C4C47";
        ctx.font = font(30, false);
        ctx.fillText(
          "另有 " +
            (settlements.length - visibleSettlements.length) +
            " 筆轉帳，請點分享連結查看",
          72,
          y + 24,
        );
        y += 70;
      }
      // 每人消費與分帳結果
      y += 66;
      ctx.fillStyle = "#2C2C29";
      ctx.font = font(52, true);
      ctx.fillText("每人消費與分帳結果", 72, y + 52);
      y += 96;
      if (memberSummaries.length === 0) {
        ctx.fillStyle = "#4C4C47";
        ctx.font = font(34, false);
        ctx.fillText("尚無消費紀錄", 72, y + 44);
        y += memberRowHeight;
      } else {
        memberSummaries.forEach((row) => {
          ctx.fillStyle = "#FFFFFF";
          roundRect(72, y, 936, 116, 28);
          ctx.fill();
          ctx.strokeStyle = "#E2E2DF";
          ctx.stroke();
          ctx.fillStyle = "#2C2C29";
          ctx.font = font(40, true);
          ctx.fillText(String(row.name || ""), 108, y + 52, 520);
          ctx.fillStyle = "#4C4C47";
          ctx.font = font(34, false);
          ctx.fillText("總消費 $" + formatNumber(row.consumption) + "・已付 $" + formatNumber(row.paid), 108, y + 96, 840);
          const balText = row.balance > 0 ? "應收 $" + formatNumber(row.balance)
            : row.balance < 0 ? "應付 $" + formatNumber(-row.balance) : "已結清";
          ctx.fillStyle = row.balance > 0 ? "#3E7C4F" : row.balance < 0 ? "#B3402E" : "#8A8A84";
          ctx.font = font(40, true);
          ctx.fillText(balText, 972 - ctx.measureText(balText).width, y + 74);
          y += memberRowHeight;
        });
      }
      ctx.fillStyle = "#4C4C47";
      ctx.font = font(32, false);
      ctx.fillText("完整代墊明細請點分享連結查看", 72, y + 42);

      return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    };

    const shareSettlementImage = async (magicLink, preparedBlob) => {
      const blob = preparedBlob || await createSettlementImageBlob();
      if (!blob) return showAppAlert("⚠️ 結算圖產生失敗，請改用文字分享。");
      const safeName = String(activeSplitProject.value.name || "settlement")
        .replace(/[\\/:*?"<>|]/g, "-")
        .trim();
      const file = new File([blob], safeName + "-結算圖.png", {
        type: "image/png",
      });
      const text = "明細請參考連結\n" + magicLink;
      // LINE 等 App 分享圖片時常忽略文字，先複製連結文字，傳圖後可直接貼上。
      const copied = await copyShareText(text);
      const sharePayload = {
        title: activeSplitProject.value.name,
        text: text,
        url: magicLink,
        files: [file],
      };
      const payloadVariants = [
        sharePayload,
        { title: activeSplitProject.value.name, text: text, files: [file] },
        { title: activeSplitProject.value.name, files: [file] },
      ];
      const payload = payloadVariants.find((item) => navigator.share && navigator.canShare && navigator.canShare(item));
      if (payload) {
        try {
          await navigator.share(payload);
          if (copied) showAppAlert("✅ 結算圖已直接分享（未存相簿），明細連結也已複製。若對話裡只出現圖片，請再貼上連結。");
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
      if (!await showAppConfirm("此裝置不支援直接分享圖片。明細連結已複製。\n要改為下載結算圖到相簿／下載資料夾嗎？按取消則不下載。")) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showAppAlert(
        copied
          ? "✅ 結算圖已下載，明細連結也已複製。傳圖後請再貼上連結。"
          : "✅ 結算圖已下載，可手動傳到 LINE 或其他通訊軟體。",
      );
    };

    const shareGroupSettlement = async (format) => {
      if (!activeSplitProject.value) return;
      if (!await showAppConfirm("分享連結內含完整結算明細，拿到連結的人都能查看，且連結無法到期或撤銷。確定分享？")) return;
      const selectedFormat = format || "concise";
      closeShareOptions();
      let magicLink = "";
      let preparedBlob = null;
      try {
        if (settlementShareCache && settlementShareCache.signature === settlementShareSignature()) {
          const prepared = await settlementShareCache.promise;
          magicLink = prepared.magicLink;
          preparedBlob = prepared.blob;
        } else magicLink = await generateMagicLink();
      } catch (e) {
        console.warn("產生分享連結失敗", e);
        return showAppAlert("⚠️ 分享連結產生失敗，請再試一次。");
      }
      if (selectedFormat === "image") {
        await shareSettlementImage(magicLink, preparedBlob);
        return;
      }
      if (selectedFormat === "link") {
        const copied = await copyShareText(magicLink);
        showAppAlert(
          copied
            ? "✅ 分享連結已複製至剪貼簿！"
            : "⚠️ 自動複製失敗，請再試一次或改用其他瀏覽器。",
        );
        return;
      }
      const text = buildShareText(selectedFormat, magicLink);
      await shareTextWithFallback(
        text,
        "✅ 結算報告已複製至剪貼簿！可直接貼上至 LINE 或其他通訊軟體。",
      );
    };

    const normalizeSharedData = (parsed) => {
      if (Array.isArray(parsed) && parsed[0] === 3) {
        const members = Array.isArray(parsed[2]) ? parsed[2] : [];
        const categories = Array.isArray(parsed[3]) ? parsed[3] : [];
        const records = Array.isArray(parsed[4]) ? parsed[4] : [];
        const settlements = Array.isArray(parsed[5]) ? parsed[5] : [];
        const offsetDate = (offset) => {
          if (typeof offset !== "number" || !isFinite(offset)) return "";
          return new Date(Date.UTC(2020, 0, 1) + offset * 86400000)
            .toISOString()
            .slice(0, 10);
        };
        const memberSummaries = members.map((name) => ({ name: name, consumption: 0, paid: 0, balance: 0 }));
        records.forEach((rec) => {
          if (!rec) return;
          if (memberSummaries[rec[1]]) memberSummaries[rec[1]].paid += Math.round(Number(rec[2]) || 0);
          (Array.isArray(rec[5]) ? rec[5] : []).forEach((sp) => {
            if (sp && memberSummaries[sp[0]]) memberSummaries[sp[0]].consumption += Math.round(Number(sp[1]) || 0);
          });
        });
        // 舊連結可能沒有 splits：用轉帳指示反推 balance，再推回消費，避免每人消費整區消失。
        if (memberSummaries.every((row) => !row.consumption) && settlements.length) {
          settlements.forEach((stl) => {
            if (stl && memberSummaries[stl[0]]) memberSummaries[stl[0]].balance -= Math.round(Number(stl[2]) || 0);
            if (stl && memberSummaries[stl[1]]) memberSummaries[stl[1]].balance += Math.round(Number(stl[2]) || 0);
          });
          memberSummaries.forEach((row) => { row.consumption = row.paid - row.balance; });
        } else {
          memberSummaries.forEach((row) => { row.balance = row.paid - row.consumption; });
        }
        return {
          n: parsed[1] || "",
          memberSummaries: memberSummaries,
          r: records.map((rec) => ({
            d: rec && rec[0] ? rec[0] : "",
            p: rec && members[rec[1]] ? members[rec[1]] : "",
            a: rec && rec[2] ? Number(rec[2]) || 0 : 0,
            date: rec ? offsetDate(rec[3]) : "",
            category: rec && categories[rec[4]] ? categories[rec[4]] : "",
          })),
          s: settlements.map((stl) => ({
            f: stl && members[stl[0]] ? members[stl[0]] : "",
            t: stl && members[stl[1]] ? members[stl[1]] : "",
            a: stl && stl[2] ? Number(stl[2]) || 0 : 0,
          })),
          memberCount: members.length,
          createdAt: parsed[6] && Number(parsed[6].createdAt) ? Number(parsed[6].createdAt) : null,
          isOldShare: !!(parsed[6] && Number(parsed[6].createdAt) &&
            Date.now() - Number(parsed[6].createdAt) > 30 * 86400000),
        };
      }
      if (Array.isArray(parsed)) {
        const records = Array.isArray(parsed[1]) ? parsed[1] : [];
        const settlements = Array.isArray(parsed[2]) ? parsed[2] : [];
        const legacySummaries = {};
        const legacyRow = (name) => legacySummaries[name] || (legacySummaries[name] = { name: name, consumption: 0, paid: 0, balance: 0 });
        records.forEach((rec) => { if (rec && rec[1]) legacyRow(rec[1]).paid += Math.round(Number(rec[2]) || 0); });
        settlements.forEach((stl) => {
          if (stl && stl[0]) legacyRow(stl[0]).balance -= Math.round(Number(stl[2]) || 0);
          if (stl && stl[1]) legacyRow(stl[1]).balance += Math.round(Number(stl[2]) || 0);
        });
        Object.values(legacySummaries).forEach((row) => { row.consumption = row.paid - row.balance; });
        return {
          n: parsed[0] || "",
          memberSummaries: Object.values(legacySummaries),
          r: records.map((rec) => ({
            d: rec && rec[0] ? rec[0] : "",
            p: rec && rec[1] ? rec[1] : "",
            a: rec && rec[2] ? Number(rec[2]) || 0 : 0,
            date: rec && rec[3] ? rec[3] : "",
            category: rec && rec[4] ? rec[4] : "",
          })),
          s: settlements.map((stl) => ({
            f: stl && stl[0] ? stl[0] : "",
            t: stl && stl[1] ? stl[1] : "",
            a: stl && stl[2] ? Number(stl[2]) || 0 : 0,
          })),
          memberCount: Number(parsed[3]) || 0,
        };
      }
      return parsed;
    };

    const checkSharedUrl = async () => {
      const params = new URLSearchParams(window.location.search);
      const hashParams = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
      let pendingShared = null; try { pendingShared = sessionStorage.getItem("kadu_shared_param_pending"); } catch (e) {}
      const sharedObj = hashParams.get("s") || window.__kaduSharedParam || params.get("s") || params.get("shared") || pendingShared;
      if (sharedObj && sharedObj.length > 120000) {
        sharedData.value = { n: "分享連結過大，無法讀取", r: [], s: [], error: true };
        showSharedSettlementModal.value = true;
        window.history.replaceState({}, document.title, window.location.pathname);
        return;
      }
      if (!sharedObj) return;
      try { shareFirstVisitor.value = !!window.__kaduFirstVisit || (!settings.hasSeenOnboarding && !(data && data.transactions && data.transactions.length > 0)); } catch (e) { shareFirstVisitor.value = !!window.__kaduFirstVisit; }

      try {
        const parsed =
          typeof decodeSharedPayload === "function"
            ? await decodeSharedPayload(sharedObj)
            : JSON.parse(b64DecodeUnicode(sharedObj));
        const normalized = normalizeSharedData(parsed);
        if (
          normalized &&
          normalized.n &&
          Array.isArray(normalized.r) && normalized.r.length <= 500 &&
          Array.isArray(normalized.s) && normalized.s.length <= 500
        ) {
          normalized.total = normalized.r.reduce(
            (sum, rec) => sum + (Number(rec.a) || 0),
            0,
          );
          normalized.recordCount = normalized.r.length;
          if (!normalized.memberCount) {
            const names = new Set();
            normalized.r.forEach((rec) => {
              if (rec.p) names.add(rec.p);
            });
            normalized.s.forEach((stl) => {
              if (stl.f) names.add(stl.f);
              if (stl.t) names.add(stl.t);
            });
            normalized.memberCount = names.size;
          }
          sharedData.value = normalized;
        } else {
          sharedData.value = {
            n: "分享連結無法讀取",
            r: [],
            s: [],
            error: true,
          };
        }
      } catch (e) {
        console.warn("解析分享連結失敗", e);
        sharedData.value = {
          n: "分享連結無法讀取",
          r: [],
          s: [],
          error: true,
        };
      }
      showSharedSettlementModal.value = true;
      window.history.replaceState({}, document.title, window.location.pathname);
    };

    const isGroupSettlementTx = (tx, proj) => {
      if (!tx || !proj) return false;
      const compact = String(proj.name || "").replace(/\s+/g, "");
      return tx.split_project_id === proj.id ||
        String(tx.desc || "") === "[群組結算] " + proj.name ||
        (String(tx.desc || "").indexOf("[群組結算]") === 0 && Array.isArray(tx.tags) && tx.tags.includes(compact));
    };
    const hasGroupSettlementTx = computed(() =>
      !!activeSplitProject.value && (data.transactions || []).some((tx) => isGroupSettlementTx(tx, activeSplitProject.value)),
    );
    // 舊分帳小數正規化：總額與分攤改整數元，尾差由先付者承擔，總和不變。
    const normalizeSplitRecordIntegers = (rec) => {
      if (!rec) return rec;
      const total = Math.round(Number(rec.amount) || 0);
      const splits = Array.isArray(rec.splits) ? rec.splits : [];
      const raw = splits.map((sp) => Math.max(0, Number(sp && sp.amount) || 0));
      const rawTotal = raw.reduce((a,b)=>a+b,0);
      let assigned = raw.map((v) => rawTotal > 0 ? Math.floor(v / rawTotal * total) : 0);
      let remainder = total - assigned.reduce((a,b)=>a+b,0);
      let payerIdx = splits.findIndex((sp) => sp && sp.member === rec.payer && raw[splits.indexOf(sp)] > 0);
      if (payerIdx < 0) payerIdx = raw.findIndex((v)=>v>0);
      if (payerIdx >= 0) assigned[payerIdx] += remainder;
      else if (splits.length) assigned[0] += remainder;
      const changed = rec.amount !== total || splits.some((sp,i)=>Number(sp.amount)!==assigned[i]);
      rec.amount = total;
      splits.forEach((sp,i)=>{ if (sp) sp.amount = assigned[i]; });
      if (changed) rec.updated_at = Date.now();
      return rec;
    };
    const writeGroupSettlementToLedger = () => {
      if (!activeSplitProject.value) return;
      activeSplitRecords.value.forEach((rec) => normalizeSplitRecordIntegers(rec));
      if (activeSplitProject.value.is_settled || hasGroupSettlementTx.value)
        return showAppAlert("此專案已寫入帳本，請勿重複結算。");
      if (!groupSettleLedgerForm.settleAcc)
        return showAppAlert("請選擇結算轉帳收付款用的實體帳戶");

      let myBalance = activeSplitBalances.value["我"] || 0;
      let myTotalPaid = 0;
      let myExpensesByCategory = {};
      let myTotalExpense = 0;
      let advanceCreditsMap = {}; // 精準記錄各代墊帳戶的扣款總額

      activeSplitRecords.value.forEach((r) => {
        if (r.payer === "我") {
          myTotalPaid += Number(r.amount);
          let advAcc =
            r.advanceAcc || groupSettleLedgerForm.advanceAcc || "1101"; // 防呆預設為現金
          advanceCreditsMap[advAcc] =
            (advanceCreditsMap[advAcc] || 0) + Number(r.amount);
        }
        let mySplit = r.splits.find((s) => s.member === "我");
        if (mySplit && Number(mySplit.amount) > 0) {
          let amt = Number(mySplit.amount);
          myTotalExpense += amt;
          let expAcc = r.expenseAcc || "5102"; // 系統防呆
          myExpensesByCategory[expAcc] =
            (myExpensesByCategory[expAcc] || 0) + amt;
        }
      });

      if (myTotalPaid === 0 && myTotalExpense === 0)
        return showAppAlert("您在此專案中沒有任何花費與代墊，無需寫入帳本。");

      let txObj = {
        id: makeUniqueId("tx_gsp_"),
        date: getLocalISODate(),
        scope: "personal",
        desc: `[群組結算] ${activeSplitProject.value.name}`,
        split_project_id: activeSplitProject.value.id,
        tags: [activeSplitProject.value.name.replace(/\s+/g, "")],
        updated_at: Date.now(),
        debits: [],
        credits: [],
      };

      // 1. 將實際開銷細緻化認列為各科目支出 (借方)
      for (let accId in myExpensesByCategory) {
        txObj.debits.push({
          account_id: accId,
          amount: myExpensesByCategory[accId],
        });
      }

      // 2. 結算淨結餘 (雙軌帳戶處理)
      if (myBalance > 0) {
        // 別人欠我錢：增加應收款 (借方)
        txObj.debits.push({ account_id: "1104", amount: myBalance });
      } else if (myBalance < 0) {
        // 我欠別人錢：直接從結算實體帳戶掏錢轉帳還款 (貸方)
        txObj.credits.push({
          account_id: groupSettleLedgerForm.settleAcc,
          amount: amountForAccount(groupSettleLedgerForm.settleAcc, Math.abs(myBalance)),
        });
      }

      // 3. 從當初代墊的各帳戶真實扣款 (貸方)
      for (let adv in advanceCreditsMap) {
        txObj.credits.push({ account_id: adv, amount: amountForAccount(adv, advanceCreditsMap[adv]) });
      }

      // 陣列整合壓平防呆
      const consolidate = (entries) => {
        let map = {};
        entries.forEach((e) => {
          map[e.account_id] = (map[e.account_id] || 0) + e.amount;
        });
        return Object.keys(map)
          .map((k) => ({ account_id: k, amount: map[k] }))
          .filter((e) => e.amount > 0);
      };
      txObj.debits = consolidate(txObj.debits);
      txObj.credits = consolidate(txObj.credits);

      data.transactions.unshift(txObj);
      activeSplitProject.value.is_settled = true;
      activeSplitProject.value.updated_at = Date.now();
      showGroupSettleLedgerModal.value = false;
      autoBackup(true, true);
      updateCharts();
      refreshIcons();
      showAppAlert("✅ 群組結算已成功完美認列至複式帳本！");
    };


    const unlockGroupSettlement = async () => {
      if (!activeSplitProject.value) return;
      const settlementTxs = (data.transactions || []).filter((tx) => isGroupSettlementTx(tx, activeSplitProject.value));
      if (!activeSplitProject.value.is_settled && !settlementTxs.length) return;
      if (!await showAppConfirm("解除結算會沖銷（刪除）已寫入帳本的群組結算明細，專案回到未結算可修改狀態。確定？")) return;
      settlementTxs.forEach((tx) => trackDeletion(tx.id));
      const removeIds = new Set(settlementTxs.map((tx)=>tx.id));
      data.transactions = (data.transactions || []).filter((tx) => !(tx && removeIds.has(tx.id)));
      activeSplitRecords.value.forEach((rec) => normalizeSplitRecordIntegers(rec));
      activeSplitProject.value.is_settled = false;
      activeSplitProject.value.updated_at = Date.now();
      autoBackup(true, true);
      updateCharts();
      showSaveToast("已解除結算（移除 " + settlementTxs.length + " 筆結算明細），可修改代墊後重新結算");
    };
    // ------------------------------------------------------------------------
    // 計算機與語音處理邏輯
    // ------------------------------------------------------------------------
    const calcAppend = (val) => {
      calcExpression.value += val;
    };
    const calcClear = () => {
      calcExpression.value = "";
    };
    const calcBackspace = () => {
      calcExpression.value = calcExpression.value.slice(0, -1);
    };
    const calcConfirm = () => {
      let res =
        typeof evaluateCalc === "function"
          ? evaluateCalc(calcExpression.value)
          : null;
      if (res !== null && res > 0) newTx.amount = res;
      isCalcOpen.value = false;
      calcExpression.value = "";
    };

    let activeRecognition = null;
    let recognitionStopTimer = null;
    const stopVoiceRecognition = (forceAbort) => {
      if (recognitionStopTimer) { clearTimeout(recognitionStopTimer); recognitionStopTimer = null; }
      const rec = activeRecognition;
      activeRecognition = null;
      isListening.value = false;
      if (rec) {
        // iPad Safari 橘色麥克風指示：abort 後再 stop、或延遲 abort 都可能讓指示殘留。
        // 正常結束只呼叫 stop() 一次並等 onend 釋放；取消/逾時/離頁只 abort() 一次。
        rec.onresult = null; rec.onerror = null; rec.onstart = null;
        rec.onend = () => { rec.onend = null; };
        try { if (forceAbort) rec.abort(); else rec.stop(); } catch (e) {}
      }
    };
    const startVoiceRecognition = () => {
      if (isListening.value || activeRecognition) { stopVoiceRecognition(true); return; }
      // 嚴格檢查 Web Speech API 支援度 (攔截舊版 iOS Safari)
      const SpeechRecognition =
        window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        return showAppAlert(
          "⚠️ 您的瀏覽器不支援語音輸入功能。\n建議您改用 Chrome，或於 iOS 設定中開啟 Safari 相關權限。",
        );
      }

      try {
        const recognition = new SpeechRecognition();
        recognition.lang = "zh-TW";
        recognition.interimResults = false;
        recognition.maxAlternatives = 5;
        recognition.continuous = false;

        activeRecognition = recognition;
        recognition.onstart = () => {
          isListening.value = true;
          if (recognitionStopTimer) clearTimeout(recognitionStopTimer);
          recognitionStopTimer = setTimeout(() => stopVoiceRecognition(true), 12000);
        };

        recognition.onresult = (event) => {
          const alternatives = Array.from(event.results[0] || []).map((a) => a && a.transcript).filter(Boolean);
          let transcript = alternatives[0] || "";
          let parsed = { amount: null, desc: transcript, tags: [], paymentAcc: "" };
          if (typeof parseVoiceCommand === "function") {
            let bestScore = -1;
            alternatives.forEach((candidate) => {
              const p = parseVoiceCommand(candidate, data.accounts, data.investments);
              let score = 0;
              if (p.mode) score += 2;
              if (p.symbol) score += 3;
              if (p.shares) score += 3;
              if (p.price) score += 3;
              if (p.amount) score += 2;
              if (p.shares && p.shares >= 100000) score -= 5;
              if (score > bestScore) { bestScore = score; parsed = p; transcript = candidate; }
            });
          }
          stopVoiceRecognition();

          if (parsed.mode) {
            newTx.subAccount = ""; newTx.paymentAcc = ""; newTx.fromAcc = ""; newTx.toAcc = ""; newTx.mainCategory = "";
          }
          if (parsed.amount !== null && parsed.amount !== undefined) newTx.amount = parsed.amount;
          if (parsed.paymentAcc) newTx.paymentAcc = parsed.paymentAcc;
          if (parsed.mode === "transfer") {
            entryMode.value = "transfer";
            if (parsed.fromAcc) newTx.fromAcc = parsed.fromAcc;
            if (parsed.toAcc) newTx.toAcc = parsed.toAcc;
          } else if (parsed.mode === "invest" && (parsed.investAction === "buy" || parsed.investAction === "sell")) {
            entryMode.value = "invest";
            newTx.investAction = parsed.investAction;
            newTx.shares = null; newTx.price = null;
            if (parsed.symbol) {
              newTx.symbol = parsed.symbol;
              const knownHolding = (data.investments || []).some((i) => i && String(i.symbol || "").toUpperCase() === String(parsed.symbol).toUpperCase());
              newTx.investSelectedSymbol = knownHolding ? parsed.symbol : "manual";
            }
            if (parsed.stockName) newTx.stockName = parsed.stockName;
            if (parsed.shares) newTx.shares = parsed.shares;
            if (parsed.price) newTx.price = parsed.price;
            if (!newTx.paymentAcc) {
              const defAcc = (data.accounts || []).find((a) => a && a.type === "Asset" && /存款|銀行|活存/.test(a.name || "")) || (data.accounts || []).find((a) => a && a.type === "Asset" && !a.is_hidden);
              if (defAcc) newTx.paymentAcc = defAcc.id;
            }
            newTx.amount = null;
          } else if (parsed.mode === "invest" && parsed.investAction === "dividend") {
            entryMode.value = "invest";
            newTx.investAction = "dividend";
            if (parsed.dividendSymbol) {
              newTx.investDividendSymbol = parsed.dividendSymbol;
              newTx.symbol = parsed.dividendSymbol;
            }
            if (!newTx.paymentAcc) {
              const defAcc = (data.accounts || []).find((a) => a && a.type === "Asset" && /存款|銀行|活存/.test(a.name || "")) || (data.accounts || []).find((a) => a && a.type === "Asset" && !a.is_hidden);
              if (defAcc) newTx.paymentAcc = defAcc.id;
            }
            if (parsed.dividendName) {
              newTx.stockName = parsed.dividendName;
              if (!parsed.dividendSymbol) { newTx.investDividendSymbol = "manual"; newTx.manualName = parsed.dividendName; }
            }
          } else if (parsed.mode === "income") {
            entryMode.value = "income";
            if (parsed.mainCategory) newTx.mainCategory = parsed.mainCategory;
            if (parsed.subAccount) newTx.subAccount = parsed.subAccount;
          } else if (parsed.subAccount) {
            entryMode.value = "expense";
            newTx.mainCategory = parsed.mainCategory || "飲食";
            newTx.subAccount = parsed.subAccount;
          }

          let finalDesc = parsed.desc;
          const descTags = (parsed.tags || []).filter(
            (t) => t !== parsed.categoryName && finalDesc.indexOf(t) < 0,
          );
          if (descTags.length > 0)
            finalDesc += " " + descTags.map((t) => "#" + t).join(" ");
          newTx.desc = finalDesc.trim();
        };

        recognition.onerror = (event) => {
          console.warn("Speech error:", event.error);
          let errorMsg = "語音辨識發生未知錯誤。";

          // 針對 iOS 與未授權環境給予精準反饋
          if (event.error === "not-allowed") {
            errorMsg =
              "麥克風未授權 🎤\n請至瀏覽器設定中「允許」網站存取麥克風。";
          } else if (event.error === "network") {
            errorMsg = "網路連線異常，無法解析語音。";
          } else if (event.error === "no-speech") {
            errorMsg = "未偵測到聲音，請再按一次麥克風。";
          }
          stopVoiceRecognition();
          if (event.error !== "aborted") showAppAlert("⚠️ " + errorMsg);
        };

        recognition.onend = () => {
          if (activeRecognition === recognition) { activeRecognition = null; isListening.value = false; if (recognitionStopTimer) { clearTimeout(recognitionStopTimer); recognitionStopTimer = null; } }
          else isListening.value = false;
        };

        recognition.start();
      } catch (e) {
        console.error("Speech Init Error:", e);
        showAppAlert("⚠️ 語音系統初始化失敗，請確認設備權限或重新整理頁面。");
        isListening.value = false;
      }
    };

    // ------------------------------------------------------------------------
    // 事件處理與核心邏輯
    // ------------------------------------------------------------------------
    const stockDirectory = ref((() => { try { const x = JSON.parse(localStorage.getItem("kadu_stock_directory") || "null"); return x && Array.isArray(x.items) ? x : { updated_at: 0, items: [] }; } catch (e) { return { updated_at: 0, items: [] }; } })());
    const stockDirectoryMap = computed(() => { const m = {}; (stockDirectory.value.items || []).forEach((x) => { if (x && x.symbol) m[x.symbol] = x.name; }); if (typeof STOCK_DICTIONARY !== "undefined") Object.assign(m, STOCK_DICTIONARY); return m; });
    const stockSuggestions = computed(() => {
      const q = String(newTx.symbol || initStock.symbol || newTx.manualSymbol || "").trim().toUpperCase();
      const items = Object.keys(stockDirectoryMap.value).map((symbol) => ({ symbol: symbol, name: stockDirectoryMap.value[symbol] }));
      if (!q) return items.slice(0, 50);
      return items.filter((x) => x.symbol.toUpperCase().indexOf(q) === 0 || String(x.name || "").indexOf(q) >= 0).slice(0, 50);
    });
    let stockDirectoryRefreshing = false;
    const refreshStockDirectoryMonthly = async () => {
      if (stockDirectoryRefreshing || Date.now() - (Number(stockDirectory.value.updated_at) || 0) < 30 * 24 * 60 * 60 * 1000) return;
      stockDirectoryRefreshing = true;
      try {
        const res = await fetch("https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockInfo");
        if (!res.ok) return;
        const payload = await res.json();
        const items = (payload.data || []).filter((x) => x && x.stock_id && x.stock_name).map((x) => ({ symbol: String(x.stock_id).trim(), name: String(x.stock_name).trim(), market: x.type || "" }));
        if (items.length > 100) { stockDirectory.value = { updated_at: Date.now(), items: items }; try { localStorage.setItem("kadu_stock_directory", JSON.stringify(stockDirectory.value)); } catch (e) {} }
      } catch (e) {} finally { stockDirectoryRefreshing = false; }
    };
    watch(entryMode, (mode) => { if (mode === "invest") refreshStockDirectoryMonthly(); });
    const onSymbolInput = (target) => {
      let val = target === "tx" ? newTx.symbol : initStock.symbol;
      if (!val) return;
      let symbol = rawStockSymbol(val);
      let matchName = "";
      if (stockDirectoryMap.value[symbol]) {
        matchName = stockDirectoryMap.value[symbol];
      } else {
        const byName = Object.keys(stockDirectoryMap.value).find((k) => stockDirectoryMap.value[k] === String(val).trim());
        if (byName) { symbol = byName; matchName = stockDirectoryMap.value[byName]; if (target === "tx") newTx.symbol = byName; if (target === "init") initStock.symbol = byName; }
      }
      if (!matchName) {
        let existing = (data.investments || []).find(
          (i) =>
            i &&
            i.symbol &&
            rawStockSymbol(i.symbol) === symbol,
        );
        if (existing)
          matchName = (existing.name || "").replace(/^\[.*?\]\s*/, "");
      }
      if (matchName) {
        if (target === "tx") newTx.stockName = matchName;
        if (target === "init") initStock.name = matchName;
      }
    };

    const onStockNameInput = (target) => {
      const raw = String(target === "init" ? initStock.name : newTx.stockName || "").trim();
      const currentSymbol = rawStockSymbol(target === "init" ? initStock.symbol : newTx.symbol);
      if (!raw) {
        if (target === "init") initStock.symbol = "";
        else newTx.symbol = "";
        return;
      }
      const entries = Object.keys(stockDirectoryMap.value).map((symbol) => ({ symbol: symbol, name: String(stockDirectoryMap.value[symbol] || "") }));
      // 只在完整名稱相符時自動帶代號；部分輸入保留給建議清單，避免刪字時被舊名稱彈回、無法修改。
      let hit = entries.find((x) => x.name === raw);
      if (!hit) {
        const inv = (data.investments || []).find((i) => i && String(i.name || "").replace(/^\[.*?\]\s*/, "") === raw);
        if (inv) hit = { symbol: rawStockSymbol(inv.symbol), name: raw };
      }
      if (hit) {
        if (target === "init") initStock.symbol = hit.symbol;
        else newTx.symbol = hit.symbol;
      } else if (currentSymbol && stockDirectoryMap.value[currentSymbol] && stockDirectoryMap.value[currentSymbol] !== raw) {
        if (target === "init") initStock.symbol = "";
        else newTx.symbol = "";
      }
    };
    const estimateStockFee = () => {
      const base = (Number(newTx.shares) || 0) * (Number(newTx.price) || 0);
      if (!(base > 0)) return null;
      const discount = Number(newTx.feeDiscount || settings.stockFeeDiscount || 10);
      const rate = String(newTx.investCurrency || "TWD").toUpperCase() === "TWD" ? 0.001425 : 0;
      if (!rate) return null;
      return Math.max(1, Math.round(base * rate * Math.min(10, Math.max(0, discount)) / 10));
    };
    const estimateStockTax = () => {
      if (newTx.investAction !== "sell") return null;
      const base = (Number(newTx.shares) || 0) * (Number(newTx.price) || 0);
      if (!(base > 0)) return null;
      if (String(newTx.investCurrency || "TWD").toUpperCase() !== "TWD") return null;
      const sym = rawStockSymbol(newTx.symbol || newTx.investSelectedSymbol || "");
      const isEtf = /^00\d{2,4}[A-Z]?$/.test(sym);
      return Math.round(base * (isEtf ? 0.001 : 0.003));
    };
    const applyEstimatedStockFee = () => {
      const fee = estimateStockFee();
      if (fee === null) return showAppAlert("請先填成交股數與單價；目前只自動估算台股手續費與證交稅。");
      newTx.fee = fee;
      const tax = estimateStockTax();
      if (tax !== null) newTx.tax = tax;
      if (newTx.feeDiscount) { settings.stockFeeDiscount = Number(newTx.feeDiscount); saveSettings(false); }
    };
    const applySettlementTotal = () => {
      const base = (Number(newTx.shares) || 0) * (Number(newTx.price) || 0);
      const total = Number(newTx.settlementTotal);
      if (!(base > 0) || !(total > 0)) return showAppAlert("請先填成交股數、單價與實際交割總額。");
      if (newTx.investAction === "buy") {
        if (total < base) return showAppAlert("買進交割總額小於成交金額，請確認股數、單價或總額。");
        newTx.fee = Math.round((total - base) * 100) / 100;
      } else if (newTx.investAction === "sell") {
        if (!Number(newTx.tax)) { const estTax = estimateStockTax(); if (estTax !== null) newTx.tax = estTax; }
        const tax = Number(newTx.tax) || 0;
        const fee = base - tax - total;
        if (fee < 0) return showAppAlert("賣出交割總額大於成交金額扣稅後金額，請確認資料。");
        newTx.fee = Math.round(fee * 100) / 100;
      }
    };

    const onInvestSelectedSymbolChange = () => {
      if (
        newTx.investSelectedSymbol === "manual" ||
        !newTx.investSelectedSymbol
      ) {
        newTx.symbol = "";
        newTx.stockName = "";
      } else {
        let inv = (data.investments || []).find(
          (i) => i && i.symbol === newTx.investSelectedSymbol,
        );
        if (inv) {
          newTx.symbol = inv.symbol;
          newTx.stockName = (inv.name || "").replace(/^\[.*?\]\s*/, "");
          newTx.investCurrency = inv.currency || "TWD";
        }
      }
    };

    const latestDividendInfo = (inv) => {
      if (!inv) return null;
      const schedule = (inv.dividend_schedule || []).filter((e) => e && Number(e.amount) > 0).slice().sort((a, b) => String(b.paymentDate || b.date || "").localeCompare(String(a.paymentDate || a.date || "")));
      if (schedule.length) return { perShare: Number(schedule[0].amount), date: schedule[0].paymentDate || schedule[0].date || "", source: schedule[0].source || inv.dividend_schedule_source || "" };
      const past = (data.transactions || []).filter((tx) => tx && tx.invest_action === "dividend" && rawStockSymbol(tx.invest_symbol || "") === rawStockSymbol(inv.symbol || "")).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      if (past.length) {
        const total = (past[0].debits || []).reduce((s, d) => s + (Number(d && d.amount) || 0), 0);
        if (total > 0) return { total: total, date: past[0].date || "", source: "上次配息紀錄" };
      }
      return null;
    };
    const onDividendSymbolChange = () => {
      newTx.dividendHint = "";
      if (
        newTx.investDividendSymbol === "manual" ||
        !newTx.investDividendSymbol
      ) {
        newTx.stockName = "";
      } else {
        let inv = (data.investments || []).find(
          (i) => i && i.symbol === newTx.investDividendSymbol,
        );
        if (inv) {
          newTx.stockName = (inv.name || "").replace(/^\[.*?\]\s*/, "");
          const info = latestDividendInfo(inv);
          const shares = Number(inv.shares) || 0;
          if (info && info.perShare > 0 && shares > 0) {
            newTx.amount = Math.round(info.perShare * shares);
            newTx.dividendHint = "已依最近配息帶入：每股 $" + info.perShare + " × " + shares + " 股" + (info.date ? "（" + info.date + "）" : "") + "，可再修改。";
          } else if (info && info.total > 0) {
            newTx.amount = Math.round(info.total);
            newTx.dividendHint = "已依上次配息帶入 $" + Math.round(info.total) + (info.date ? "（" + info.date + "）" : "") + "，可再修改。";
          }
        }
      }
    };

    const calculateInitStockCost = (changedField) => {
      let s = Number(initStock.shares) || 0;
      if (initStock.unitType === "lot") s *= 1000;
      let p = Number(initStock.price) || 0;
      let c = Number(initStock.cost) || 0;
      if (
        changedField === "price" ||
        changedField === "shares" ||
        changedField === "unitType"
      ) {
        initStock.cost = Math.round(s * p) || null;
      } else if (changedField === "cost") {
        if (s > 0) initStock.price = Number((c / s).toFixed(2));
      }
    };

    const changeTab = (tab) => {
      stopVoiceRecognition();
      resetAllSwipeRowsSoon();
      if (activeTab.value !== tab) {
        try { window.history.pushState({ kaduTab: tab }, "", window.location.pathname + window.location.search); } catch (e) {}
      }
      activeTab.value = tab;
      isDrawerOpen.value = false;
    };

    // 底部四個主要分頁：只接受螢幕左右邊緣起手的水平滑動，
    // 避免和明細左滑操作、橫向捲動 chip／圖表及一般垂直捲動衝突。
    const EDGE_SWIPE_TABS = ["dashboard", "entry", "history", "budget"];
    let edgeSwipeStart = null;
    const clearEdgeSwipeVisual = () => {
      const main = document.querySelector("main");
      if (!main) return;
      main.style.transition = "transform .18s ease-out";
      main.style.transform = "";
      setTimeout(() => { main.style.transition = ""; }, 200);
    };
    const handleEdgeSwipeStart = (event) => {
      edgeSwipeStart = null;
      if (!event || !event.touches || event.touches.length !== 1) return;
      if (!EDGE_SWIPE_TABS.includes(activeTab.value)) return;
      if (!isUnlocked.value || encryptedBackupLocked.value || isDrawerOpen.value) return;
      if (previewImageUrl.value || showOnboardingModal.value || showNotificationCenter.value) return;
      const touch = event.touches[0];
      const width = window.innerWidth || document.documentElement.clientWidth || 0;
      const edge = touch.clientX <= 36 ? "left" : (width && touch.clientX >= width - 36 ? "right" : "");
      if (!edge) return;
      const target = event.target;
      if (target && target.closest && target.closest("input, textarea, select, canvas, nav, header, aside, .swipe-container, .overflow-x-auto, .fixed.inset-0, [role='dialog']")) return;
      edgeSwipeStart = { edge, x: touch.clientX, y: touch.clientY, time: Date.now(), tab: activeTab.value, locked: false };
    };
    const handleEdgeSwipeMove = (event) => {
      const start = edgeSwipeStart;
      if (!start || !event || !event.touches || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!start.locked) {
        if (Math.abs(dy) > 24 && Math.abs(dy) >= Math.abs(dx)) { edgeSwipeStart = null; return; }
        if (Math.abs(dx) <= 12 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
        if ((start.edge === "right" && dx > 0) || (start.edge === "left" && dx < 0)) { edgeSwipeStart = null; return; }
        start.locked = true;
      }
      const main = document.querySelector("main");
      if (main) {
        const damped = Math.sign(dx) * Math.min(56, Math.abs(dx) * 0.35);
        main.style.transition = "none";
        main.style.transform = "translateX(" + damped + "px)";
      }
    };
    const handleEdgeSwipeEnd = (event) => {
      const start = edgeSwipeStart;
      edgeSwipeStart = null;
      clearEdgeSwipeVisual();
      if (!start || !event || !event.changedTouches || event.changedTouches.length !== 1) return;
      if (activeTab.value !== start.tab || Date.now() - start.time > 1400) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < 48 || Math.abs(dy) > 72 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      const index = EDGE_SWIPE_TABS.indexOf(start.tab);
      let nextIndex = index;
      if (start.edge === "right" && dx < 0) nextIndex = index + 1;
      else if (start.edge === "left" && dx > 0) nextIndex = index - 1;
      else return;
      if (nextIndex < 0 || nextIndex >= EDGE_SWIPE_TABS.length) return;
      changeTab(EDGE_SWIPE_TABS[nextIndex]);
      window.scrollTo({ top: 0, behavior: "auto" });
    };
    const handleEdgeSwipeCancel = () => { edgeSwipeStart = null; clearEdgeSwipeVisual(); };

    // --- 1. 明細頁面返回鍵邏輯 ---
    const historyPreviousTab = ref(null);
    const clearHistoryFilterAndBack = () => {
      historyFilter.keyword = "";
      historyFilter.accountId = "";
      historyFilter.investSymbol = "";
      historyFilter.dateFrom = "";
      historyFilter.dateTo = "";
      activeTab.value = historyPreviousTab.value || "assets";
      historyPreviousTab.value = null;
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }, 50);
    };

    // (修改原本的 filterByAccount，加入記錄前一頁的功能)
    const openExpenseCategory = (category) => {
      if (!category) return;
      clearHistoryFilters();
      historyPreviousTab.value = activeTab.value;
      historyFilter.category = category;
      historyFilter.scope = dashboardScope.value || "all";
      const period = activeBillingPeriod.value;
      if (period && period.startDate && period.endDate) {
        historyFilter.dateFrom = period.startDate;
        historyFilter.dateTo = period.endDate;
      } else if (dashboardMonth.value) {
        const parts = String(dashboardMonth.value).split("-");
        const lastDay = new Date(Number(parts[0]), Number(parts[1]), 0).getDate();
        historyFilter.dateFrom = dashboardMonth.value + "-01";
        historyFilter.dateTo = dashboardMonth.value + "-" + String(lastDay).padStart(2, "0");
      }
      activeTab.value = "history";
      setTimeout(() => { window.scrollTo({ top: 0, behavior: "smooth" }); }, 50);
    };

    const filterByAccount = (acc, fromDate = "", toDate = "") => {
      if (!acc) return;
      historyPreviousTab.value = activeTab.value; // 紀錄是從哪個 Tab 過來的
      historyFilter.keyword = acc.name || acc.symbol || "";
      historyFilter.accountId = acc.id || "";
      historyFilter.investSymbol = acc.symbol ? normalizeStockSymbol(acc.symbol) : "";
      historyFilter.dateFrom = fromDate || "";
      historyFilter.dateTo = toDate || "";
      historyFilter.scope = "all";
      activeTab.value = "history";
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }, 50);
    };

    // --- 2. 帳戶編輯與刪除彈窗邏輯 ---
    const showEditAccountModal = ref(false);
    const editingAccount = reactive({ id: "", name: "", icon: "", type: "", billingDay: 1, paymentDueDay: null });

    const openEditAccountModal = (acc) => {
      editingAccount.id = acc.id;
      editingAccount.name = acc.name;
      editingAccount.icon = acc.icon || "🏦";
      editingAccount.type = acc.type || "";
      editingAccount.billingDay = acc.billing_day || 1;
      editingAccount.paymentDueDay = acc.payment_due_day || null;
      showEditAccountModal.value = true;
    };

    const saveEditAccount = () => {
      const accountName = String(editingAccount.name || "").trim();
      if (!accountName) return showAppAlert("請輸入帳戶名稱");
      if ((data.accounts || []).some((a) => a && a.id !== editingAccount.id && String(a.name || "").trim().toLowerCase() === accountName.toLowerCase()))
        return showAppAlert("已有相同名稱的帳戶或科目，請改用不同名稱");
      editingAccount.name = accountName;
      let acc = data.accounts.find((a) => a.id === editingAccount.id);
      if (acc && acc.type === "Liability") {
        let bd = Number(editingAccount.billingDay);
        let dd = editingAccount.paymentDueDay ? Number(editingAccount.paymentDueDay) : null;
        if (!Number.isInteger(bd) || bd < 1 || bd > 31 || (dd !== null && (!Number.isInteger(dd) || dd < 1 || dd > 31)))
          return showAppAlert("結帳日與繳款日必須是 1 到 31 的整數");
      }
      if (acc) {
        acc.name = editingAccount.name;
        acc.icon = editingAccount.icon;
        acc.updated_at = Date.now();
        if (acc.type === "Liability") {
          acc.billing_day = Number(editingAccount.billingDay) || 1;
          acc.payment_due_day = editingAccount.paymentDueDay
            ? Number(editingAccount.paymentDueDay)
            : null;
        }
        autoBackup(true, true);
      }
      showEditAccountModal.value = false;
      refreshIcons();
    };

    const executeDeleteAccountFromModal = async () => {
      let id = editingAccount.id;

      // 【新增】系統核心帳戶防刪保護
      const systemReservedIds = [
        "1101",
        "1103",
        "1104",
        "1201",
        "1201-DEP",
        "3101",
        "4201",
        "4202",
        "5102",
        "5103",
      ];
      if (systemReservedIds.includes(id)) {
        showAppAlert(
          "⚠️ 此為系統核心保留帳戶（用於公款代墊、投資或折舊等進階功能），無法刪除！\n\n💡 若不想在畫面上看到它，請至「設定 > 分類與標籤」中將其停用/隱藏。",
        );
        return;
      }

      const linkedTxCount = (data.transactions || []).filter((tx) => tx && [].concat(tx.debits || [], tx.credits || []).some((e) => e && e.account_id === id)).length;
      const linkedRefCount = (data.quick_entries || []).filter((q) => q && [q.subAccount,q.paymentAcc,q.fromAcc,q.toAcc].includes(id)).length + (data.loans || []).filter((l) => l && [l.liability_acc_id,l.deduct_account_id].includes(id)).length + (data.installments || []).filter((i) => i && [i.debit_acc,i.credit_acc].includes(id)).length;
      if (linkedTxCount) {
        showAppAlert("⚠️ 該帳戶／分類已有 " + linkedTxCount + " 筆交易紀錄" + (linkedRefCount ? "，另有 " + linkedRefCount + " 個範本／貸款／分期連動" : "") + "，無法直接刪除。\n若不再使用，請至「設定 > 分類與標籤」中點選停用即可隱藏。");
        return;
      }
      if (await showAppConfirm((linkedRefCount ? "⚠️ 此帳戶／分類仍被 " + linkedRefCount + " 個範本／貸款／分期使用，刪除後那些設定會失效。\n\n" : "") + "確定要永久刪除此帳戶嗎？此操作無法復原。")) {
        trackDeletion(id); // 將帳戶 ID 寫入墓碑
        data.accounts = data.accounts.filter((a) => a && a.id !== id);
        showEditAccountModal.value = false;
        autoBackup(true, true);
        if (typeof refreshIcons === "function") refreshIcons();
      }
    };

    // --- 3. 外幣匯率自訂與自動更新邏輯 ---
    const newCurrencyCode = ref("");

    const addCustomCurrency = () => {
      let code = newCurrencyCode.value.toUpperCase().trim();
      if (!code || code.length !== 3)
        return showAppAlert("請輸入3碼英文幣別 (如: EUR, GBP)");
      if (data.currencyRates[code]) return showAppAlert("該幣別已經存在列表囉");
      clearDeletedKey("rate:" + code);
      data.currencyRates[code] = 0;
      markObjectUpdated("currencyRates");
      newCurrencyCode.value = "";
      autoBackup(true, true);
      showAppAlert("已新增幣別 " + code + "，請在下方填寫有效匯率；未填寫前，相關記帳會被阻擋，不會以 1:1 換算。");
    };

    const deleteCustomCurrency = async (code) => {
      if (code === "USD" || code === "JPY" || code === "TWD")
        return showAppAlert("系統預設幣別無法刪除");
      const usedByAccount = (data.accounts || []).some((acc) => acc && acc.currency === code);
      const usedByInvestment = (data.investments || []).some((inv) => inv && inv.currency === code);
      if (usedByAccount || usedByInvestment)
        return showAppAlert("幣別 " + code + " 仍被帳戶或投資標的使用，不能刪除匯率，以免金額以 1:1 錯誤換算。");
      if (
        !await showAppConfirm(
          `確定要刪除幣別 ${code} 嗎？\n(注意：若有使用該幣別的帳戶，換算可能會受影響)`,
        )
      )
        return;
      delete data.currencyRates[code];
      trackDeletedKey("rate:" + code);
      markObjectUpdated("currencyRates");
      autoBackup(true, true);
    };

    const currencyRateValue = (code) => {
      const normalized = String(code || "TWD").trim().toUpperCase() || "TWD";
      if (normalized === "TWD") return 1;
      const rate = Number(data.currencyRates && data.currencyRates[normalized]);
      return isFinite(rate) && rate > 0 ? rate : null;
    };
    const missingCurrencyRates = computed(() => {
      const codes = new Set();
      Object.keys(data.currencyRates || {}).forEach((code) => {
        if (code !== "TWD" && !currencyRateValue(code)) codes.add(code);
      });
      (data.accounts || []).forEach((acc) => {
        if (acc && acc.currency && acc.currency !== "TWD" && !currencyRateValue(acc.currency)) codes.add(acc.currency);
      });
      (data.investments || []).forEach((inv) => {
        if (inv && inv.currency && inv.currency !== "TWD" && !currencyRateValue(inv.currency)) codes.add(inv.currency);
      });
      return Array.from(codes).sort();
    });
    const requireCurrencyRates = (codes) => {
      const missing = Array.from(new Set((codes || []).map((code) => String(code || "TWD").trim().toUpperCase()).filter((code) => code && code !== "TWD" && !currencyRateValue(code))));
      if (missing.length) {
        showAppAlert("⚠️ 幣別 " + missing.join("、") + " 尚未設定有效匯率，已取消入帳，避免以 1:1 錯誤換算。請先到設定填寫匯率或執行雲端更新。");
        return false;
      }
      return true;
    };
    let fxUpdateInFlight = false;
    const updateFxRates = async (options) => {
      const opts = options && typeof options === "object" ? options : {};
      const silent = !!opts.silent;
      if (fxUpdateInFlight || encryptedBackupLocked.value || !dataLoaded.value) return false;
      const bookId = settings.currentBookId || currentBookId.value || "default";
      const today = getLocalISODate();
      const stampKey = "ledger_fx_auto_update_stamp_" + bookId;
      if (silent) {
        const usedCurrencies = new Set();
        (data.accounts || []).forEach((acc) => { if (acc && acc.currency && acc.currency !== "TWD") usedCurrencies.add(acc.currency); });
        (data.investments || []).forEach((inv) => { if (inv && inv.currency && inv.currency !== "TWD") usedCurrencies.add(inv.currency); });
        Object.keys(data.currencyRates || {}).forEach((code) => {
          if (code !== "TWD" && code !== "USD" && code !== "JPY") usedCurrencies.add(code);
        });
        if (!usedCurrencies.size) return false;
        try {
          if (localStorage.getItem(stampKey) === today) return false;
          localStorage.setItem(stampKey, today);
        } catch (e) {}
      }
      fxUpdateInFlight = true;
      try {
        const res = await fetchWithTimeout("https://api.exchangerate-api.com/v4/latest/TWD", {}, 12000);
        if (!res || !res.ok) throw new Error("FX_HTTP_" + (res ? res.status : 0));
        const apiData = await res.json();
        if (!apiData || apiData.base !== "TWD" || !apiData.rates || typeof apiData.rates !== "object") throw new Error("FX_INVALID_DATA");
        if (encryptedBackupLocked.value || !dataLoaded.value || (settings.currentBookId || currentBookId.value) !== bookId) return false;
        let updatedCount = 0;
        const unsupported = [];
        Object.keys(data.currencyRates || {}).forEach((cur) => {
          if (cur === "TWD") return;
          const foreignPerTwd = Number(apiData.rates[cur]);
          if (!isFinite(foreignPerTwd) || foreignPerTwd <= 0) { unsupported.push(cur); return; }
          const nextRate = Number((1 / foreignPerTwd).toFixed(6));
          if (isFinite(nextRate) && nextRate > 0 && data.currencyRates[cur] !== nextRate) {
            data.currencyRates[cur] = nextRate;
            updatedCount++;
          }
        });
        if (updatedCount > 0) {
          data.currencyRates_updated_at = Date.now();
          autoBackup(true, true);
          updateCharts();
        }
        try { localStorage.setItem(stampKey, today); } catch (e) {}
        if (!silent) {
          showAppAlert(updatedCount > 0
            ? "✅ 外幣匯率已更新 " + updatedCount + " 個幣別。" + (unsupported.length ? "\n以下幣別來源不支援，已保留原設定：" + unsupported.join("、") : "")
            : "匯率已是最新，未變更。" + (unsupported.length ? "\n以下幣別來源不支援，已保留原設定：" + unsupported.join("、") : ""));
        }
        return true;
      } catch (e) {
        if (!silent) showAppAlert("⚠️ 無法更新匯率（連線或資料來源異常），已保留原匯率，請稍後再試。");
        return false;
      } finally { fxUpdateInFlight = false; }
    };
    const scheduleDailyFxAutoUpdate = () => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return;
      setTimeout(() => { updateFxRates({ silent: true }); }, 1500);
    };

    const viewProjectDetails = (tag) => {
      if (!tag) return;
      historyPreviousTab.value = activeTab.value; // 補上這行：紀錄從哪個分頁跳轉過去的
      historyFilter.keyword = "#" + tag;
      historyFilter.dateFrom = "";
      historyFilter.dateTo = "";
      historyFilter.scope = "all";
      activeTab.value = "history";
      isDrawerOpen.value = false;
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }, 50);
    };

    const resetData = () => {
      data.defaults_initialized = false;
      data.deleted_ids = [];
      data.deleted_id_times = {};
      data.deleted_keys = [];
      data.deleted_key_times = {};
      data.deleted_key_readded_at = {};
      data.currencyRates = { TWD: 1, USD: 32.5, JPY: 0.22 };
      data.budgets_updated_at = 0;
      data.smart_tags_updated_at = 0;
      data.currencyRates_updated_at = 0;
      data.archived_dividends_by_symbol = {};
      data.archived_dividend_meta_by_symbol = {};
      data.archived_realized_by_symbol = {};
      data.quick_entries = [
        { id: "qe_1", name: "咖啡", amount: 100, desc: "買咖啡", type: "expense" },
        { id: "qe_2", name: "客運通勤", amount: 65, desc: "交通花費", type: "expense" },
        { id: "qe_3", name: "房租", amount: 20000, desc: "房租費用", type: "expense" },
      ];
      data.transactions = [];
      data.accounts = [];
      data.fixed_assets = [];
      data.investments = [];
      data.installments = [];
      data.loans = [];
      data.savings_goals = [];
      data.recurring = [];
      data.quick_tags = [];
      data.smart_tags = {};
      data.main_categories = { Expense: [], Income: [] };
      data.budgets = {};
      data.project_budgets = [];
      data.custom_tags = [];
      data.split_projects = [];
      data.split_records = [];
    };

    const quickEntryContentKey = (q) => JSON.stringify([String((q && q.type) || "expense"), String((q && q.name) || "").trim().toLowerCase(), Number(q && q.amount) || 0, String((q && q.desc) || "").trim(), (q && q.subAccount) || "", (q && q.paymentAcc) || "", (q && q.fromAcc) || "", (q && q.toAcc) || "", String((q && q.currency) || "TWD")]);
    const dedupeQuickEntries = (list) => {
      const seen = new Map(); const out = [];
      (list || []).forEach((q) => {
        if (!q || typeof q !== "object") return;
        const key = quickEntryContentKey(q);
        if (!seen.has(key)) { seen.set(key, q); out.push(q); return; }
        const first = seen.get(key);
        if ((Number(q.updated_at) || 0) > (Number(first.updated_at) || 0)) {
          const at = out.indexOf(first); if (at >= 0) out[at] = q; seen.set(key, q);
        }
      });
      return out;
    };
    const migrateLegacyData = () => {
      if (!data.installments) data.installments = [];
      if (!data.savings_goals) data.savings_goals = [];
      if (!data.project_budgets) data.project_budgets = [];
      if (!data.custom_tags) data.custom_tags = [];
      if (!data.split_projects) data.split_projects = [];
      if (!data.split_records) data.split_records = [];
      if (Array.isArray(data.quick_entries)) data.quick_entries = dedupeQuickEntries(data.quick_entries);
      if (settings.billingStartDay === undefined) settings.billingStartDay = 1;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.notificationTime || "")) settings.notificationTime = "20:00";
      if (typeof patchAccountIcons === "function") {
        patchAccountIcons(data.accounts);
      }
      (data.transactions || []).forEach((tx) => {
        if (tx && tx.invest_symbol) tx.invest_symbol = normalizeStockSymbol(tx.invest_symbol);
      });
      if (Array.isArray(data.investments)) {
        const mergedInvestments = [];
        const investmentBySymbol = {};
        data.investments.forEach((inv) => {
          if (!inv) return;
          inv.symbol = normalizeStockSymbol(inv.symbol);
          if (!inv.symbol) { mergedInvestments.push(inv); return; }
          const mergeKey = rawStockSymbol(inv.symbol) + "|" + String(inv.currency || "TWD").toUpperCase();
          const existing = investmentBySymbol[mergeKey];
          if (!existing) {
            investmentBySymbol[mergeKey] = inv;
            mergedInvestments.push(inv);
            return;
          }
          if (!/\.(TW|TWO)$/.test(existing.symbol) && /\.(TW|TWO)$/.test(inv.symbol)) existing.symbol = inv.symbol;
          existing.shares = (Number(existing.shares) || 0) + (Number(inv.shares) || 0);
          existing.total_cost = (Number(existing.total_cost) || 0) + (Number(inv.total_cost) || 0);
          existing.base_dividend = (Number(existing.base_dividend) || 0) + (Number(inv.base_dividend) || 0);
          existing.archived_dividend_total = (Number(existing.archived_dividend_total) || 0) + (Number(inv.archived_dividend_total) || 0);
          if (inv.dividend_start_date && (!existing.dividend_start_date || inv.dividend_start_date < existing.dividend_start_date)) existing.dividend_start_date = inv.dividend_start_date;
          existing.base_realized_gain = (Number(existing.base_realized_gain) || 0) + (Number(inv.base_realized_gain) || 0);
          existing.base_sold_cost = (Number(existing.base_sold_cost) || 0) + (Number(inv.base_sold_cost) || 0);
          const invQuoteDate = String(inv.last_price_date || "");
          const existingQuoteDate = String(existing.last_price_date || "");
          if (Number(inv.last_price) > 0 && (invQuoteDate > existingQuoteDate || (invQuoteDate === existingQuoteDate && (Number(inv.last_price_at) || 0) >= (Number(existing.last_price_at) || 0)))) {
            existing.last_price = inv.last_price;
            existing.last_price_at = inv.last_price_at;
            existing.last_price_date = inv.last_price_date;
            existing.last_price_source = inv.last_price_source;
          }
          if (!existing.currency || existing.currency === "TWD") existing.currency = inv.currency || existing.currency;
          existing.updated_at = Math.max(Number(existing.updated_at) || 0, Number(inv.updated_at) || 0, Date.now());
        });
        data.investments = mergedInvestments;
      }
    };

    const activeBookName = computed(() => {
      let b = settings.booksIndex.find(
        (x) => x && x.id === currentBookId.value,
      );
      return b ? b.name : "Kadu｜卡度記帳";
    });
    const availableBooks = computed(() => settings.booksIndex || []);

    const assetAccounts = computed(() => {
      return (data.accounts || []).filter(
        (a) =>
          a &&
          a.type === "Asset" &&
          !a.is_contra &&
          a.id !== "1103" &&
          a.id !== "1201" &&
          !a.is_hidden,
      );
    });
    const paymentAccounts = computed(() => {
      return (data.accounts || []).filter(
        (a) =>
          a &&
          ((a.type === "Asset" &&
            !a.is_contra &&
            a.id !== "1103" &&
            a.id !== "1201") ||
            a.type === "Liability") &&
          !(a.id || "").startsWith("loan_liab_") &&
          !a.is_hidden,
      );
    });
    const liabilityAccounts = computed(() => {
      return (data.accounts || []).filter(
        (a) =>
          a &&
          a.type === "Liability" &&
          !(a.id || "").startsWith("loan_liab_") &&
          !a.is_hidden,
      );
    });

    const activeInstallments = computed(() =>
      (data.installments || []).filter((i) => i && i.paid_periods < i.periods),
    );
    const getSubAccounts = (type, mainCat, incHidden = false) => {
      const seen = {};
      return (data.accounts || []).filter((a) => {
        if (!a || a.type !== type || (mainCat && a.category !== mainCat) || (!incHidden && a.is_hidden)) return false;
        const key = String(a.category || "") + "|" + String(a.name || "").trim();
        if (seen[key]) return false;
        seen[key] = true;
        return true;
      });
    };

    const safeQuickTags = computed(() => data.quick_tags || []);
    const activeProjectTags = computed(() => {
      let tags = [];
      (data.project_budgets || []).forEach((p) => {
        if (p && p.tag) tags.push(p.tag);
      });
      (data.split_projects || []).forEach((p) => {
        if (p && !p.is_settled && p.name) tags.push(p.name.replace(/\s+/g, ""));
      });
      (data.savings_goals || []).forEach((g) => {
        if (g && g.tag) tags.push(g.tag);
        else if (g && g.name) tags.push(g.name.replace(/\s+/g, ""));
      });
      return [...new Set(tags)];
    });

    const stripTxTags = (tx) =>
      getTxDesc(tx).replace(/#\S+/g, "").replace(/\s+/g, " ").trim();
    const getRecentTxLabel = (tx) => stripTxTags(tx) || "無摘要";
    const manualExpenseTransactions = computed(() =>
      sortedTransactions.value.filter((tx) => {
        if (
          !tx ||
          tx.is_refunded ||
          tx.is_refund ||
          tx.is_reimbursed ||
          tx.auto_generated ||
          !tx.debits ||
          tx.debits.length === 0
        )
          return false;
        if (tx.debits.some((d) => d && d.account_id === "5103")) return false;
        const acc = (data.accounts || []).find(
          (a) => a && a.id === tx.debits[0].account_id,
        );
        return !!(acc && acc.type === "Expense");
      }),
    );
    const recentTxKey = (tx) => {
      const expenseId =
        tx && tx.debits && tx.debits[0] ? tx.debits[0].account_id : "";
      const paymentId =
        tx && tx.credits && tx.credits[0] ? tx.credits[0].account_id : "";
      return [stripTxTags(tx).toLowerCase(), expenseId, paymentId].join("|");
    };
    const dedupedRecentExpenses = computed(() => {
      const seen = {};
      const result = [];
      manualExpenseTransactions.value.forEach((tx) => {
        const key = recentTxKey(tx);
        if (!seen[key] && result.length < 6) {
          seen[key] = true;
          result.push(tx);
        }
      });
      return result;
    });
    // 相容既有名稱：最近常用（已去重，最多 6 筆）。
    const recentExpenses = dedupedRecentExpenses;
    const lastExpenseTx = computed(() =>
      manualExpenseTransactions.value.length
        ? manualExpenseTransactions.value[0]
        : null,
    );
    // 第一顆固定「重複上一筆」，其餘最近常用最多 5 顆，合計 6 顆。
    const recentCommonExpenses = computed(() => {
      const lastKey = lastExpenseTx.value ? recentTxKey(lastExpenseTx.value) : "";
      return dedupedRecentExpenses.value
        .filter((tx) => recentTxKey(tx) !== lastKey)
        .slice(0, 5);
    });

    const combinedQuickTags = computed(() => {
      // 記帳頁一般標籤只顯示「常用快捷標籤管理」清單；custom_tags 是歷史使用紀錄，
      // 不混入（避免 #哈哈哈哈哈 等未管理標籤出現），專案標籤維持獨立置頂。
      const projects = activeProjectTags.value;
      const presets = Array.from(new Set((data.quick_tags || []).map((t) => String(t || "").replace(/#/g, "").trim()).filter(Boolean)))
        .filter((t) => !projects.includes(t));
      return { projects, presets };
    });

    const applyRecentTx = (tx) => {
      if (!tx) return;
      entryMode.value = "expense";
      newTx.desc = stripTxTags(tx);
      newTx.amount = getDebitAmount(tx);
      newTx.currency = "TWD";
      if (tx.debits && tx.debits[0]) {
        let expAcc = (data.accounts || []).find(
          (a) => a && a.id === tx.debits[0].account_id,
        );
        if (expAcc) {
          newTx.mainCategory = expAcc.category || "";
          newTx.subAccount = expAcc.id || "";
        }
      }
      if (tx.credits && tx.credits[0])
        newTx.paymentAcc = tx.credits[0].account_id || "";
    };
    const safeInvestments = computed(() => data.investments || []);
    const safeFixedAssets = computed(() =>
      (data.fixed_assets || []).filter((fa) => fa && !fa.is_disposed),
    );
    const safeLoans = computed(() => (data.loans || []).filter((loan) => loan && !loan.closed));
    const safeRecurring = computed(() => data.recurring || []);
    const safeSavingsGoals = computed(() => data.savings_goals || []);
    const receivableOriginalAmount = (tx) => (tx && tx.debits ? tx.debits : []).filter((d) => d && d.account_id === "1104").reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
    const receivableRemainingAmount = (tx) => Math.max(0, receivableOriginalAmount(tx) - (Number(tx && tx.reimbursed_amount) || 0));
    const receivableItems = computed(() =>
      (data.transactions || [])
        .filter((tx) => tx && !tx.is_reimbursed && (tx.debits || []).some((d) => d && d.account_id === "1104"))
        .map((tx) => {
          const original = (tx.debits || []).filter((d) => d && d.account_id === "1104").reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
          const remaining = receivableRemainingAmount(tx);
          return { tx: tx, id: tx.id, name: stripTxTags(tx) || "代墊款", date: tx.date || "", amount: remaining, source: tx.split_project_id ? "分帳代墊" : "公款／朋友代墊" };
        })
        .filter((item) => item.amount > 0.005)
        .sort((a, b) => String(b.date).localeCompare(String(a.date))),
    );
    const receivableTotal = computed(() =>
      Math.round(receivableItems.value.reduce((sum, item) => sum + item.amount, 0) * 100) / 100,
    );
    const scrollToSection = (id) => {
      let tries = 0;
      const attempt = () => {
        const el = document.getElementById(id);
        if (el && el.scrollIntoView) { el.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
        if (++tries < 12) setTimeout(attempt, 80);
      };
      setTimeout(attempt, 60);
      setTimeout(attempt, 420);
    };
    const openReceivables = () => {
      changeTab("assets");
      scrollToSection("receivables-section");
    };
    const openUpcomingBills = () => {
      changeTab("dashboard");
      showUpcomingBills.value = true;
      scrollToSection("upcoming-bills-section");
    };
    const recurringGroups = computed(() => {
      const groups = [
        { key: "income", title: "收入排程", items: [] },
        { key: "expense", title: "支出排程", items: [] },
        { key: "transfer", title: "轉帳排程", items: [] },
        { key: "loan", title: "貸款自動扣款", items: [] },
        { key: "installment", title: "分期自動入帳", items: [] },
        { key: "depreciation", title: "固定資產折舊", items: [] },
      ];
      const byKey = {};
      groups.forEach((g) => { byKey[g.key] = g; });
      (data.recurring || []).forEach((rec) => {
        if (!rec) return;
        const key = rec.type === "income" ? "income" : rec.type === "transfer" ? "transfer" : "expense";
        byKey[key].items.push({ id: "rec:" + rec.id, kind: key, name: rec.desc || "排程", day: rec.day || 1, amount: Number(rec.amount) || 0, rec: rec, readonly: false, paused: !!rec.paused, note: rec.paused ? "已暫停" : "" });
      });
      (data.loans || []).filter((loan) => loan && loan.auto_deduct && !loan.closed).forEach((loan) => {
        byKey.loan.items.push({ id: "loan:" + loan.id, kind: "loan", name: loan.name || "貸款", day: loan.deduct_day || 1, amount: Number(loan.monthly_payment) || 0, readonly: true, note: "貸款自動扣款" });
      });
      (data.installments || []).filter((inst) => inst && Number(inst.paid_periods) < Number(inst.periods)).forEach((inst) => {
        byKey.installment.items.push({ id: "inst:" + inst.id, kind: "installment", name: inst.desc || "分期付款", day: inst.date_day || 1, amount: Number(inst.amount_per_period) || 0, readonly: true, note: "已繳 " + (Number(inst.paid_periods) || 0) + "/" + (Number(inst.periods) || 0) + " 期" });
      });
      (data.fixed_assets || []).filter((fa) => fa && !fa.is_disposed).forEach((fa) => {
        byKey.depreciation.items.push({ id: "fa:" + fa.id, kind: "depreciation", name: fa.name || "固定資產", day: 1, amount: Number(fa.monthly_depreciation) || 0, readonly: true, note: "每月自動折舊" });
      });
      return groups.filter((g) => g.items.length > 0);
    });
    const currentHoldings = computed(() =>
      safeInvestments.value
        .filter((i) => i && i.shares > 0)
        .map((i) => ({
          symbol: i.symbol,
          name: `[${i.symbol}] ${(i.name || "").replace(/^\[.*?\]\s*/, "")}`,
        })),
    );
    const historicalHoldings = computed(() => {
      let currentSyms = currentHoldings.value.map((i) => (i ? i.symbol : ""));
      let hist = [];
      safeInvestments.value.forEach((inv) => {
        if (inv && inv.shares === 0 && !currentSyms.includes(inv.symbol))
          hist.push({
            symbol: inv.symbol,
            name: `[${inv.symbol}] ${(inv.name || "").replace(/^\[.*?\]\s*/, "")}`,
          });
      });
      return hist;
    });

    const calculateBalance = (id, scope = "all", asOfDate = "") => {
      let bal = 0;
      (data.transactions || []).forEach((tx) => {
        if (!tx) return;
        if (asOfDate && String(tx.date || "") > asOfDate) return;
        if (scope !== "all" && tx.scope !== scope) return;
        if (tx.debits)
          tx.debits.forEach((d) => {
            if (d && d.account_id === id) bal += Number(d.amount) || 0;
          });
        if (tx.credits)
          tx.credits.forEach((c) => {
            if (c && c.account_id === id) bal -= Number(c.amount) || 0;
          });
      });
      let acc = (data.accounts || []).find((a) => a && a.id === id);
      return acc && (acc.type === "Asset" || acc.type === "Expense")
        ? bal
        : -bal;
    };

    const getBaseBalance = (id, baseBalance) => {
      let acc = (data.accounts || []).find((a) => a && a.id === id);
      if (!acc || !acc.currency || acc.currency === "TWD") return baseBalance;
      return baseBalance * (data.currencyRates[acc.currency] || 1);
    };
    // 分錄金額語意：資產／負債科目存該帳戶原幣，損益與權益存 TWD。
    // 輸入端先算 TWD baseAmt，再換成付款／入帳帳戶原幣，避免顯示時重複換算。
    const amountForAccount = (accountId, baseAmount) => {
      let acc = (data.accounts || []).find((a) => a && a.id === accountId);
      let amt = Number(baseAmount) || 0;
      if (!acc || !acc.currency || acc.currency === "TWD") return amt;
      let rate = Number(data.currencyRates[acc.currency]) || 1;
      return Math.round((amt / rate) * 100) / 100;
    };
    const baseAmountForAccount = (accountId, accountAmount) =>
      getBaseBalance(accountId, Number(accountAmount) || 0);
    const accountCurrency = (accountId) => {
      let acc = (data.accounts || []).find((a) => a && a.id === accountId);
      return acc && acc.currency ? acc.currency : "TWD";
    };
    const inferInvestCurrency = (symbol, existingInv, paymentAcc) => {
      if (existingInv && existingInv.currency) return existingInv.currency;
      if (newTx.investCurrency && newTx.investCurrency !== "TWD") return newTx.investCurrency;
      let payCur = accountCurrency(paymentAcc);
      if (payCur !== "TWD") return payCur;
      if (/^[A-Za-z]/.test(String(symbol || ""))) return "USD";
      return newTx.investCurrency || "TWD";
    };
    const investRate = (currency) => Number(data.currencyRates[currency || "TWD"]) || 1;
    const txEntryBaseAmount = (entry) => {
      if (!entry) return 0;
      let acc = (data.accounts || []).find((a) => a && a.id === entry.account_id);
      let amt = Number(entry.amount) || 0;
      if (acc && (acc.type === "Asset" || acc.type === "Liability"))
        return amt * investRate(acc.currency || "TWD");
      return amt;
    };
    const txBaseAmount = (tx) => {
      if (!tx) return 0;
      let debitBase = (tx.debits || []).reduce((sum, d) => sum + txEntryBaseAmount(d), 0);
      let creditBase = (tx.credits || []).reduce((sum, c) => sum + txEntryBaseAmount(c), 0);
      return Math.round(Math.max(debitBase, creditBase) * 100) / 100;
    };

    const accountsWithBalance = (accList, asOfDate = "") => {
      return accList.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        category: a.category,
        currency: a.currency || "TWD",
        is_hidden: a.is_hidden,
        icon: a.icon || "🏷️",
        billing_day: a.billing_day || null,
        payment_due_day: a.payment_due_day || null,
        balance: calculateBalance(a.id, "all", asOfDate),
        baseBalance: getBaseBalance(a.id, calculateBalance(a.id, "all", asOfDate)),
      }));
    };

    const paymentAccountsWithBalance = computed(() =>
      accountsWithBalance(paymentAccounts.value),
    );
    const assetAccountsWithBalance = computed(() =>
      accountsWithBalance(assetAccounts.value),
    );
    const liquidAccountsWithBalance = computed(() =>
      accountsWithBalance(assetAccounts.value.filter((a) => a && a.id !== "1104"), getLocalISODate()),
    );
    const liabilityAccountsWithBalance = computed(() =>
      accountsWithBalance(liabilityAccounts.value),
    );

    const totalLiquidAssets = computed(() =>
      liquidAccountsWithBalance.value.reduce(
        (s, acc) => s + (acc.baseBalance || 0),
        0,
      ),
    );

    const upcomingBillItems = computed(() => {
      const items = [];
      const addItem = (item) => { if (item && Number(item.amount) > 0) items.push(item); };
      const todayStr = getLocalISODate();
      const today = new Date(todayStr + "T00:00:00");
      const horizon = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
      const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
      const horizonStr = iso(horizon);
      const clampedDate = (year, monthIndex, day) => {
        const last = new Date(year, monthIndex + 1, 0).getDate();
        return new Date(year, monthIndex, Math.min(Math.max(1, Number(day) || 1), last));
      };
      const withinHorizon = (d) => d && iso(d) <= horizonStr;
      liabilityAccountsWithBalance.value.forEach((acc) => {
        if (!(acc.baseBalance > 0)) return;
        const rawAcc = (data.accounts || []).find((a) => a && a.id === acc.id);
        if (rawAcc && rawAcc.billing_day && typeof getCreditCardCycle === "function") {
          const cycle = getCreditCardCycle(rawAcc, data.transactions || [], data.accounts || [], todayStr);
          if (cycle && cycle.remainingAmount > 0 && (!cycle.dueDate || cycle.daysUntilDue <= 30))
            addItem({ id: "card:" + acc.id, kind: "信用卡", name: acc.name || "信用卡", date: cycle.dueDate || "", amount: baseAmountForAccount(acc.id, cycle.remainingAmount), actionLabel: "繳款", accountId: acc.id });
          else if (!cycle) addItem({ id: "card:" + acc.id, kind: "信用卡／負債", name: acc.name || "負債", date: "", amount: acc.baseBalance, actionLabel: "繳款", accountId: acc.id });
        } else {
          addItem({ id: "liability:" + acc.id, kind: "信用卡／負債", name: acc.name || "負債", date: "", amount: acc.baseBalance, actionLabel: "繳款", accountId: acc.id });
        }
      });
      activeInstallments.value.forEach((inst) => {
        if (!inst || !inst.next_month) return;
        let remaining = Math.max(0, (Number(inst.periods) || 0) - (Number(inst.paid_periods) || 0));
        let paidCursor = Number(inst.paid_periods) || 0;
        let cursor = String(inst.next_month);
        let guard = 0;
        while (remaining > 0 && guard++ < 600) {
          const parts = cursor.split("-");
          const due = clampedDate(Number(parts[0]), Number(parts[1]) - 1, inst.date_day || 1);
          if (due > horizon) break;
          const alreadyGenerated = (data.transactions || []).some((tx) => tx && tx.inst_id === inst.id && String(tx.date || "").substring(0, 7) === cursor);
          if (!alreadyGenerated && !(Array.isArray(inst.deleted_months) && inst.deleted_months.includes(cursor))) {
            addItem({ id: "inst:" + inst.id + ":" + cursor, kind: "分期", name: (inst.desc || "分期付款") + "（" + (paidCursor + 1) + "/" + (Number(inst.periods) || 0) + "期）", date: iso(due), amount: Number(paidCursor === 0 && inst.first_amount ? inst.first_amount : inst.amount_per_period) || 0, actionLabel: "查看排程" });
          }
          remaining--;
          paidCursor++;
          const next = new Date(Number(parts[0]), Number(parts[1]), 1);
          cursor = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
        }
      });
      safeLoans.value.forEach((loan) => {
        if (!loan || !(Number(loan.monthly_payment) > 0)) return;
        const balance = Math.abs(calculateBalance(loan.liability_acc_id, "all"));
        if (!(balance > 0)) return;
        let due = clampedDate(today.getFullYear(), today.getMonth(), loan.deduct_day || 1);
        const txId = "tx_loan_auto_" + loan.id + "_" + todayStr.substring(0, 7);
        if (due < today || (data.transactions || []).some((tx) => tx && tx.id === txId))
          due = clampedDate(today.getFullYear(), today.getMonth() + 1, loan.deduct_day || 1);
        if (withinHorizon(due)) {
          const interest = Math.round(balance * ((Number(loan.interest_rate) || 0) / 100 / 12));
          addItem({ id: "loan:" + loan.id + ":" + iso(due), kind: "貸款", name: loan.name || "貸款", date: iso(due), amount: Math.min(Number(loan.monthly_payment) || 0, balance + interest), actionLabel: "還款", loanId: loan.id });
        }
      });
      safeRecurring.value.forEach((rec) => {
        if (!rec || rec.type !== "expense" || !(Number(rec.amount) > 0)) return;
        let startMonth = rec.start_month || todayStr.substring(0, 7);
        if (startMonth > horizonStr.substring(0, 7)) return;
        let cursor = startMonth > todayStr.substring(0, 7) ? startMonth : todayStr.substring(0, 7);
        for (let guard = 0; guard < 24; guard++) {
          let parts = cursor.split("-");
          let due = clampedDate(Number(parts[0]), Number(parts[1]) - 1, rec.day || 1);
          const txId = "tx_rec_" + rec.id + "_" + cursor;
          let already = (data.transactions || []).some((tx) => tx && tx.id === txId) ||
            (data.deleted_ids || []).includes(txId) ||
            (rec.last_exec_month && cursor <= rec.last_exec_month);
          if (due >= today && (!rec.start_date || iso(due) >= rec.start_date) && !already) {
            if (withinHorizon(due)) addItem({ id: "rec:" + rec.id + ":" + cursor, kind: "固定支出", name: rec.desc || "固定支出", date: iso(due), amount: Number(rec.amount) || 0, actionLabel: "立即記帳", recurringId: rec.id });
          }
          if (due > horizon) break;
          let next = new Date(Number(parts[0]), Number(parts[1]), 1);
          cursor = next.getFullYear() + "-" + String(next.getMonth() + 1).padStart(2, "0");
          if (cursor > horizonStr.substring(0, 7)) break;
        }
      });
      return items.sort((a, b) => String(a.date || "9999-12-31").localeCompare(String(b.date || "9999-12-31")));
    });
    const upcomingBillsTotal = computed(() =>
      Math.round(upcomingBillItems.value.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) * 100) / 100,
    );

    const cashflowWarning = computed(
      () => totalLiquidAssets.value < upcomingBillsTotal.value * 1.2,
    );
    // 尚未設定資產：只有預設現金/銀行且活存為 0 時，不用「現金流風險」嚇新使用者。
    const noAssetsYet = computed(() => {
      if (totalLiquidAssets.value > 0.005) return false;
      const customAsset = (data.accounts || []).some((a) => a && a.type === "Asset" && !a.is_contra && !a.is_hidden && !["1101", "1102", "1103", "1104", "1201"].includes(a.id));
      if (customAsset) return false;
      // 曾有入帳/期初設定（借方進資產帳戶）代表已設定過資產，不再用中性文案。
      const assetIds = assetAccounts.value.map((a) => a && a.id).filter((id) => id && id !== "1104");
      const everFunded = (data.transactions || []).some((tx) => tx && (tx.debits || []).some((d) => d && assetIds.includes(d.account_id)));
      return !everFunded;
    });
    const cashflowStatusText = computed(() => noAssetsYet.value ? "尚未設定資產" : (cashflowWarning.value ? "現金流風險" : "現金充足"));

    const creditCardCycles = computed(() => {
      if (typeof getCreditCardCycle !== "function") return [];
      return liabilityAccounts.value
        .map((acc) =>
          getCreditCardCycle(acc, data.transactions || [], data.accounts || [], getLocalISODate()),
        )
        .filter(Boolean);
    });
    const creditCardCycleById = computed(() => {
      const map = {};
      creditCardCycles.value.forEach((cycle) => { map[cycle.accountId] = cycle; });
      return map;
    });
    const creditCardReminders = computed(() =>
      creditCardCycles.value.filter((cycle) => cycle.needsReminder),
    );
    const getCreditCycleForAccount = (acc) =>
      acc && creditCardCycleById.value[acc.id]
        ? creditCardCycleById.value[acc.id]
        : null;

    const backupReminder = computed(() => {
      const last = settings.lastJsonExportAt
        ? new Date(settings.lastJsonExportAt).getTime()
        : 0;
      if (!last || !isFinite(last)) return true;
      return Date.now() - last > 30 * 24 * 60 * 60 * 1000;
    });
    const lastJsonExportLabel = computed(() => {
      if (!settings.lastJsonExportAt) return "尚未記錄 JSON 匯出";
      const d = new Date(settings.lastJsonExportAt);
      if (isNaN(d.getTime())) return "尚未記錄 JSON 匯出";
      return "上次匯出 JSON：" + d.toLocaleDateString("zh-TW");
    });
    const googleSyncAgeDays = computed(() => {
      if (!settings.lastGoogleSyncAt) return null;
      const last = new Date(settings.lastGoogleSyncAt).getTime();
      if (!isFinite(last)) return null;
      return Math.max(0, Math.floor((Date.now() - last) / (24 * 60 * 60 * 1000)));
    });
    const lastGoogleSyncLabel = computed(() => {
      if (!settings.lastGoogleSyncAt) return "上次 Google 同步：尚未同步";
      const d = new Date(settings.lastGoogleSyncAt);
      if (isNaN(d.getTime())) return "上次 Google 同步：尚未同步";
      const age = googleSyncAgeDays.value;
      const ageText = age === 0 ? "今天" : age + " 天前";
      return "上次 Google 同步：" + ageText + "（" + d.toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) + "）";
    });
    const googleWeeklySyncDue = computed(() => {
      if (!settings.googleLinked) return false;
      const last = settings.lastGoogleSyncAt ? new Date(settings.lastGoogleSyncAt).getTime() : 0;
      if (!last || !isFinite(last)) return true;
      return Date.now() - last > 7 * 24 * 60 * 60 * 1000;
    });
    const googleWeeklySyncText = computed(() => {
      if (!settings.googleLinked) return "尚未連結 Google；不用登入也能記帳，資料存在瀏覽器中，連結後建議一週同步一次。";
      if (googleSyncAgeDays.value === null) return "需要同步：尚未記錄 Google 同步，建議現在登入同步一次；平常記帳不用登入。";
      if (googleWeeklySyncDue.value) return "需要同步：上次同步是 " + googleSyncAgeDays.value + " 天前，已超過一週，建議登入 Google 同步一次；平常記帳不用登入。";
      return "本週已同步：上次同步是 " + (googleSyncAgeDays.value === 0 ? "今天" : googleSyncAgeDays.value + " 天前") + "，下次約一週後或換裝置前再同步。";
    });
    const backupStatusStale = computed(() => backupReminder.value || googleWeeklySyncDue.value);
    const backupReminderText = computed(() =>
      settings.lastJsonExportAt
        ? "已超過 30 天未匯出 JSON 備份，建議到設定匯出一份。"
        : "尚未記錄 JSON 備份，建議到設定匯出一份。",
    );

    const invEffectivePrice = (inv) => {
      if (!inv) return 0;
      if (Number(inv.last_price) > 0) return Number(inv.last_price);
      let shares = Number(inv.shares) || 0;
      let rate = data.currencyRates[inv.currency || "TWD"] || 1;
      return shares > 0 && rate > 0 ? (Number(inv.total_cost) || 0) / shares / rate : 0;
    };
    const invAsOf = (inv, asOfDate) => {
      let shares = Number(inv && inv.shares) || 0;
      let cost = Number(inv && inv.total_cost) || 0;
      if (!inv || !asOfDate) return { shares, cost };
      (data.transactions || []).forEach((tx) => {
        if (!tx || !tx.date || tx.date <= asOfDate || normalizeStockSymbol(tx.invest_symbol) !== normalizeStockSymbol(inv.symbol)) return;
        const txShares = Number(tx.invest_shares) || 0;
        const txCost = Number(tx.invest_cost_value) || 0;
        if (["buy", "init", "stock_dividend"].includes(tx.invest_action)) { shares -= txShares; cost -= txCost; }
        else if (tx.invest_action === "sell") { shares += txShares; cost += txCost; }
      });
      shares = Math.max(0, shares);
      return { shares, cost: shares > 0 ? Math.max(0, cost) : 0 };
    };
    const invRealizedStats = (inv) => {
      let gain = Number(inv && inv.base_realized_gain) || 0;
      let soldCost = Number(inv && inv.base_sold_cost) || 0;
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.invest_action !== "sell" || !inv || tx.invest_symbol !== inv.symbol) return;
        soldCost += Number(tx.invest_cost_value) || 0;
        (tx.credits || []).forEach((c) => { if (c && c.account_id === "4201") gain += Number(c.amount) || 0; });
        (tx.debits || []).forEach((d) => { if (d && d.account_id === "4201") gain -= Number(d.amount) || 0; });
      });
      return { gain, soldCost };
    };
    const totalAssets = computed(() => {
      let scope = dashboardScope.value;
      let sum = 0;
      const todayStr = getLocalISODate();
      (data.accounts || []).forEach((a) => {
        if (a && a.type === "Asset")
          sum += getBaseBalance(a.id, calculateBalance(a.id, scope, todayStr));
      });
      let allStockCost = calculateBalance("1103", "all", todayStr);
      let scopeStockCost = calculateBalance("1103", scope, todayStr);
      let scopeRatio = allStockCost ? scopeStockCost / allStockCost : 0;
      let totalInvMV = 0;
      let totalInvCost = 0;
      (data.investments || []).forEach((inv) => {
        if (inv) {
          let rate = data.currencyRates[inv.currency || "TWD"] || 1;
          const asOf = invAsOf(inv, todayStr);
          totalInvMV += asOf.shares * invEffectivePrice(inv) * rate;
          totalInvCost += asOf.cost;
        }
      });
      sum += (totalInvMV - totalInvCost) * scopeRatio;
      return sum;
    });

    const assetAllocationHasData = computed(() => {
      const scope = dashboardScope.value;
      let liquid = 0;
      (data.accounts || []).forEach((a) => {
        if (a && a.type === "Asset" && !a.is_contra && a.id !== "1103" && a.id !== "1201" && a.id !== "1104")
          liquid += getBaseBalance(a.id, calculateBalance(a.id, scope, getLocalISODate()));
      });
      let stock = 0;
      (data.investments || []).forEach((inv) => {
        if (inv) stock += invAsOf(inv, getLocalISODate()).shares * invEffectivePrice(inv) * (data.currencyRates[inv.currency || "TWD"] || 1);
      });
      const todayStr = getLocalISODate();
      const allCost = calculateBalance("1103", "all", todayStr);
      stock = allCost ? stock * (calculateBalance("1103", scope, todayStr) / allCost) : 0;
      const fixed = calculateBalance("1201", scope, todayStr) + calculateBalance("1201-DEP", scope, todayStr);
      const receivable = getBaseBalance("1104", calculateBalance("1104", scope, todayStr));
      return liquid > 0 || stock > 0 || fixed > 0 || receivable > 0;
    });

    const expenseChartHasData = computed(() => {
      const month = dashboardMonth.value || "";
      const period = activeBillingPeriod.value;
      const txById = {};
      (data.transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
      let total = 0;
      (data.transactions || []).forEach((tx) => {
        if (!tx || !tx.date) return;
        const inPeriod = period && period.startDate && period.endDate ? tx.date >= period.startDate && tx.date <= period.endDate : tx.date.substring(0, 7) === month.substring(0, 7);
        if (!inPeriod) return;
        if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
        if (tx.is_refunded) return;
        const original = tx.is_refund && tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
        if (tx.is_refund && ((tx.ref_tx_id && !original) || (original && original.is_refunded))) return;
        const entries = tx.is_refund ? tx.credits || [] : tx.debits || [];
        entries.forEach((entry) => {
          const account = (data.accounts || []).find((a) => a && a.id === entry.account_id);
          if (account && account.type === "Expense") total += (tx.is_refund ? -1 : 1) * (Number(entry.amount) || 0);
        });
      });
      return total > 0;
    });

    const enrichedInvestments = computed(() => {
      const dividendBySymbol = {};
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.is_refunded || tx.is_refund || !tx.invest_symbol) return;
        let amount = 0;
        (tx.credits || []).forEach((c) => { if (c && c.account_id === "4202") amount += Number(c.amount) || 0; });
        if (!amount) return;
        const item = dividendBySymbol[tx.invest_symbol] || (dividendBySymbol[tx.invest_symbol] = { amount: 0, startDate: "" });
        item.amount += amount;
        if (tx.date && (!item.startDate || tx.date < item.startDate)) item.startDate = tx.date;
      });
      return (safeInvestments.value || [])
        .filter((i) => i && i.shares > 0)
        .map((inv) => {
          let totalCost = Number(inv.total_cost) || 0;
          let shares = Number(inv.shares) || 0;
          let rate = data.currencyRates[inv.currency || "TWD"] || 1;
          let currentPrice = invEffectivePrice(inv);
          let marketValue = shares * currentPrice * rate;
          let unrealized = marketValue - totalCost;

          // [核心修復] 確保 base_dividend 被正確讀取與加總
          let sym = inv.symbol || "";
          const dividendInfo = dividendBySymbol[sym] || { amount: 0, startDate: "" };
          let totalDiv = (Number(inv.base_dividend) || 0) + dividendInfo.amount;
          const dividendStartDate = [inv.dividend_start_date || "", dividendInfo.startDate || ""].filter(Boolean).sort()[0] || "";
          const archivedDividendTotal = inv.archived_dividend_total !== undefined
            ? Number(inv.archived_dividend_total) || 0
            : (inv.div_history_cutoff ? Number(inv.base_dividend) || 0 : 0);

          let realizedStats = invRealizedStats(inv);
          let totalReturn = unrealized + totalDiv + realizedStats.gain;
          let roiBasis = totalCost + realizedStats.soldCost;
          let roi = roiBasis > 0 ? (totalReturn / roiBasis) * 100 : 0;

          return {
            ...inv,
            marketValue,
            unrealized,
            realizedGain: realizedStats.gain,
            totalDiv,
            dividendStartDate,
            archivedDividendTotal,
            totalReturn,
            roi,
          };
        })
        .sort((a, b) => b.marketValue - a.marketValue);
    });

    const portfolioStats = computed(() => {
      let totalCost = 0;
      let totalMV = 0;
      let totalRealized = 0;
      let totalSoldCost = 0;
      let totalBaseDiv = 0; // [新增] 計算所有股票的基期股利總額
      let dividendStartDate = "";
      let archivedDividendTotal = 0;

      (safeInvestments.value || []).forEach((inv) => {
        if (!inv) return;
        // 已賣出標的的歷史股利仍保留在總股利，不因 shares=0 消失。
        totalBaseDiv += Number(inv.base_dividend) || 0;
        if (inv.dividend_start_date && (!dividendStartDate || inv.dividend_start_date < dividendStartDate)) dividendStartDate = inv.dividend_start_date;
        archivedDividendTotal += inv.archived_dividend_total !== undefined ? Number(inv.archived_dividend_total) || 0 : (inv.div_history_cutoff ? Number(inv.base_dividend) || 0 : 0);
        let realizedStats = invRealizedStats(inv);
        totalRealized += realizedStats.gain;
        totalSoldCost += realizedStats.soldCost;
        if (inv.shares > 0) {
          totalCost += Number(inv.total_cost) || 0;
          let rate = data.currencyRates[inv.currency || "TWD"] || 1;
          totalMV +=
            (Number(inv.shares) || 0) * invEffectivePrice(inv) * rate;
        }
      });
      Object.keys(data.archived_dividends_by_symbol || {}).forEach((key) => {
        totalBaseDiv += Number(data.archived_dividends_by_symbol[key]) || 0;
        archivedDividendTotal += Number(data.archived_dividends_by_symbol[key]) || 0;
        const meta = (data.archived_dividend_meta_by_symbol || {})[key] || {};
        if (meta.start_date && (!dividendStartDate || meta.start_date < dividendStartDate)) dividendStartDate = meta.start_date;
      });
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.is_refunded || tx.is_refund || !tx.date) return;
        if ((tx.credits || []).some((c) => c && c.account_id === "4202") && (!dividendStartDate || tx.date < dividendStartDate)) dividendStartDate = tx.date;
      });

      // 取出帳本中所有的股利收入餘額 (4202) 並加上所有股票的基期股利
      Object.keys(data.archived_realized_by_symbol || {}).forEach((key) => {
        let item = data.archived_realized_by_symbol[key] || {};
        totalRealized += Number(item.gain) || 0;
        totalSoldCost += Number(item.sold_cost) || 0;
      });
      let totalDiv = calculateBalance("4202", "all") + totalBaseDiv;
      let unrealized = totalMV - totalCost;
      let totalReturn = unrealized + totalDiv + totalRealized;
      let roiBasis = totalCost + totalSoldCost;
      let roi = roiBasis > 0 ? (totalReturn / roiBasis) * 100 : 0;

      return { totalCost, totalMV, totalDiv, dividendStartDate, archivedDividendTotal, unrealized, realizedGain: totalRealized, totalReturn, roi };
    });

    const investmentInsights = computed(() => {
      const holdings = enrichedInvestments.value || [];
      const totalMV = portfolioStats.value ? Number(portfolioStats.value.totalMV) || 0 : 0;
      const allocation = holdings.map((inv) => ({
        symbol: inv.symbol,
        name: inv.name || inv.symbol,
        marketValue: Number(inv.marketValue) || 0,
        pct: totalMV > 0 ? Math.round(((Number(inv.marketValue) || 0) / totalMV) * 1000) / 10 : 0,
      })).sort((a, b) => b.marketValue - a.marketValue);
      const currencyMap = {};
      let foreignMV = 0;
      holdings.forEach((inv) => {
        const currency = String(inv.currency || "TWD").toUpperCase();
        currencyMap[currency] = (currencyMap[currency] || 0) + (Number(inv.marketValue) || 0);
        if (currency !== "TWD") foreignMV += Number(inv.marketValue) || 0;
      });
      const currencyAllocation = Object.keys(currencyMap).map((currency) => ({
        currency: currency,
        marketValue: currencyMap[currency],
        pct: totalMV > 0 ? Math.round((currencyMap[currency] / totalMV) * 1000) / 10 : 0,
        rate: investRate(currency),
      })).sort((a, b) => b.marketValue - a.marketValue);
      const today = getLocalISODate();
      const upcomingDividends = [];
      (data.investments || []).forEach((inv) => {
        if (!inv || !(Number(inv.shares) > 0) || !Array.isArray(inv.dividend_schedule)) return;
        inv.dividend_schedule.forEach((event) => {
          if (!event || !(Number(event.amount) > 0)) return;
          const exDate = String(event.date || "");
          const paymentDate = String(event.paymentDate || "");
          if (exDate < today && (!paymentDate || paymentDate < today)) return;
          upcomingDividends.push({
            symbol: inv.symbol,
            name: inv.name || inv.symbol,
            exDate: exDate,
            paymentDate: paymentDate,
            perShare: Number(event.amount) || 0,
            estimated: Math.round((Number(inv.shares) || 0) * (Number(event.amount) || 0) * investRate(inv.currency || "TWD")),
            source: event.source || inv.dividend_schedule_source || "",
          });
        });
      });
      upcomingDividends.sort((a, b) => String(a.paymentDate || a.exDate).localeCompare(String(b.paymentDate || b.exDate)));
      const quoteDates = holdings.map((inv) => inv.last_price_date || "").filter(Boolean).sort();
      const staleQuotes = holdings.filter((inv) => !inv.last_price_date).map((inv) => inv.symbol);
      return {
        allocation: allocation,
        currencyAllocation: currencyAllocation,
        foreignMV: foreignMV,
        fxSensitivity1Pct: Math.round(foreignMV * 0.01),
        upcomingDividends: upcomingDividends.slice(0, 6),
        latestQuoteDate: quoteDates.length ? quoteDates[quoteDates.length - 1] : "",
        oldestQuoteDate: quoteDates.length ? quoteDates[0] : "",
        staleQuotes: staleQuotes,
        quoteFailures: stockQuoteFailures.value || [],
      };
    });

    const totalLiabilities = computed(() => {
      let scope = dashboardScope.value;
      let sum = 0;
      (data.accounts || []).forEach((a) => {
        if (a && a.type === "Liability")
          sum += getBaseBalance(a.id, calculateBalance(a.id, scope, getLocalISODate()));
      });
      return sum;
    });

    const netWorth = computed(() => totalAssets.value - totalLiabilities.value);

    const activeBillingPeriod = computed(() => {
      return typeof getCurrentBillingPeriod === "function"
        ? getCurrentBillingPeriod(
            dashboardMonth.value + "-01",
            settings.billingStartDay || 1,
          )
        : {
            startDate: dashboardMonth.value + "-01",
            endDate: dashboardMonth.value + "-31",
          };
    });

    const currentMonthIncome = computed(() => {
      let sum = 0;
      let p = activeBillingPeriod.value;
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.date < p.startDate || tx.date > p.endDate) return;
        if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
        (tx.credits || []).forEach((c) => {
          let a = data.accounts.find((ac) => ac && ac.id === c.account_id);
          if (a && a.type === "Income") sum += Number(c.amount) || 0;
        });
        (tx.debits || []).forEach((d) => {
          let a = data.accounts.find((ac) => ac && ac.id === d.account_id);
          if (a && a.type === "Income") sum -= Number(d.amount) || 0;
        });
      });
      return sum;
    });

    const currentMonthExpense = computed(() => {
      let sum = 0;
      let p = activeBillingPeriod.value;
      const txById = {};
      (data.transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.date < p.startDate || tx.date > p.endDate) return;
        if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
        if (tx.is_refund) {
          const original = tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
          if ((tx.ref_tx_id && !original) || (original && original.is_refunded)) return;
          (tx.credits || []).forEach((c) => {
            let a = data.accounts.find((ac) => ac && ac.id === c.account_id);
            if (a && a.type === "Expense") sum -= Number(c.amount) || 0;
          });
          return;
        }
        if (tx.is_refunded) return;
        (tx.debits || []).forEach((d) => {
          let a = data.accounts.find((ac) => ac && ac.id === d.account_id);
          if (a && a.type === "Expense") sum += Number(d.amount) || 0;
        });
      });
      return sum;
    });

    const dashboardBudgets = computed(() => {
      let res = {};
      let p = activeBillingPeriod.value;
      let expObj = {};
      const txById = {};
      (data.transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.date < p.startDate || tx.date > p.endDate) return;
        if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
        if (tx.is_refund) {
          const original = tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
          if ((tx.ref_tx_id && !original) || (original && original.is_refunded)) return;
          (tx.credits || []).forEach((c) => {
            let a = (data.accounts || []).find((ac) => ac && ac.id === c.account_id);
            if (a && a.type === "Expense") {
              let cat = a.category || "未分類";
              if (!expObj[cat]) expObj[cat] = 0;
              expObj[cat] -= Number(c.amount) || 0;
            }
          });
          return;
        }
        if (tx.is_refunded) return;
        (tx.debits || []).forEach((d) => {
          let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
          if (a && a.type === "Expense") {
            let cat = a.category || "未分類";
            if (!expObj[cat]) expObj[cat] = 0;
            expObj[cat] += Number(d.amount) || 0;
          }
        });
      });
      for (let cat in data.budgets || {}) {
        let limit = Number(data.budgets[cat]) || 0;
        if (limit <= 0) continue;
        let spent = expObj[cat] || 0;
        res[cat] = {
          limit: limit,
          spent: spent,
          pct: Math.round((spent / limit) * 100),
        };
      }
      return res;
    });

    const touchBudget = (cat) => {
      let value = Number(data.budgets[cat]);
      if (!isFinite(value) || value <= 0) {
        delete data.budgets[cat];
        trackDeletedKey("budget:" + cat);
      } else {
        data.budgets[cat] = value;
        clearDeletedKey("budget:" + cat);
      }
      markObjectUpdated("budgets");
      autoBackup(true, true);
    };
    const budgetStats = computed(() => {
      let limit = 0,
        spent = 0;
      for (let cat in dashboardBudgets.value) {
        limit += dashboardBudgets.value[cat].limit;
        spent += dashboardBudgets.value[cat].spent;
      }
      let remaining = limit - spent;
      let d = new Date();
      let p = activeBillingPeriod.value;
      let endD = new Date(p.endDate);
      let daysLeft = Math.max(Math.ceil((endD - d) / (1000 * 60 * 60 * 24)), 1);
      const overCategories = Object.keys(dashboardBudgets.value || {})
        .filter((cat) => dashboardBudgets.value[cat].spent > dashboardBudgets.value[cat].limit)
        .map((cat) => ({ category: cat, limit: dashboardBudgets.value[cat].limit, spent: dashboardBudgets.value[cat].spent, over: dashboardBudgets.value[cat].spent - dashboardBudgets.value[cat].limit }));
      return {
        totalLimit: limit,
        totalSpent: spent,
        totalRemaining: remaining,
        dailyRemaining: remaining > 0 ? Math.floor(remaining / daysLeft) : 0,
        daysLeft,
        overCategories: overCategories,
      };
    });

    const dashboardInsights = computed(() => {
      const periodCategoryTotals = (period) => {
        const totals = {};
        const txById = {};
        (data.transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
        (data.transactions || []).forEach((tx) => {
          if (!tx || tx.date < period.startDate || tx.date > period.endDate) return;
          if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
          if (tx.is_refund) {
            const original = tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
            if ((tx.ref_tx_id && !original) || (original && original.is_refunded)) return;
            (tx.credits || []).forEach((c) => {
              const acc = (data.accounts || []).find((a) => a && a.id === c.account_id);
              if (acc && acc.type === "Expense") {
                const cat = acc.category || "未分類";
                totals[cat] = (totals[cat] || 0) - (Number(c.amount) || 0);
              }
            });
            return;
          }
          if (tx.is_refunded) return;
          (tx.debits || []).forEach((d) => {
            const acc = (data.accounts || []).find((a) => a && a.id === d.account_id);
            if (acc && acc.type === "Expense") {
              const cat = acc.category || "未分類";
              totals[cat] = (totals[cat] || 0) + (Number(d.amount) || 0);
            }
          });
        });
        Object.keys(totals).forEach((cat) => { if (totals[cat] <= 0) delete totals[cat]; });
        return totals;
      };
      const currentCats = periodCategoryTotals(activeBillingPeriod.value);
      const monthParts = String(dashboardMonth.value || getLocalISODate().substring(0, 7)).split("-");
      const prevDate = new Date(Number(monthParts[0]), Number(monthParts[1]) - 2, 1);
      const prevMonth = prevDate.getFullYear() + "-" + String(prevDate.getMonth() + 1).padStart(2, "0");
      const prevPeriod = typeof getCurrentBillingPeriod === "function"
        ? getCurrentBillingPeriod(prevMonth + "-01", settings.billingStartDay || 1)
        : { startDate: prevMonth + "-01", endDate: prevMonth + "-31" };
      const prevCats = periodCategoryTotals(prevPeriod);
      const previousExpense = Object.values(prevCats).reduce((sum, value) => sum + value, 0);
      const sortedCats = Object.keys(currentCats).map((cat) => ({ category: cat, amount: currentCats[cat] }))
        .sort((a, b) => b.amount - a.amount);
      let anomaly = null;
      sortedCats.forEach((item) => {
        const prev = Number(prevCats[item.category]) || 0;
        if (prev <= 0) return;
        const diff = item.amount - prev;
        const pct = Math.round((diff / prev) * 100);
        if (diff >= 500 && pct >= 30 && (!anomaly || pct > anomaly.pct)) {
          anomaly = { category: item.category, amount: item.amount, previous: prev, diff: diff, pct: pct };
        }
      });
      const budget = budgetStats.value || {};
      return {
        monthlyBalance: currentMonthIncome.value - currentMonthExpense.value,
        previousExpense: previousExpense,
        expenseChange: currentMonthExpense.value - previousExpense,
        maxExpense: sortedCats.length ? sortedCats[0] : null,
        anomaly: anomaly,
        budgetUsedPct: budget.totalLimit > 0 ? Math.min(100, Math.max(0, Math.round((budget.totalSpent / budget.totalLimit) * 100))) : 0,
        hasBudget: budget.totalLimit > 0,
      };
    });


    const financialSummary = computed(() => {
      if (typeof calculateFinancialSummary !== "function") return null;
      return calculateFinancialSummary({
        accounts: data.accounts || [], transactions: data.transactions || [],
        investments: data.investments || [], currencyRates: data.currencyRates || { TWD: 1 },
        startDate: reportStartDate.value, endDate: reportEndDate.value, today: getLocalISODate(),
        budgets: data.budgets || {}, savingsGoals: data.savings_goals || [],
        upcomingDues: upcomingBillsTotal.value,
      });
    });
    const financialSummaryAdvice = computed(() => {
      const s = financialSummary.value;
      if (!s) return [];
      const money = (v) => "$" + displayAmount(Math.abs(Number(v) || 0));
      if (s.insufficient) return ["本期資料還太少，先累積幾筆收入與支出，摘要才會準確。"];
      const lines = [];
      const top = s.topCategories && s.topCategories.length ? s.topCategories[0] : null;
      if (s.net < 0 && top) lines.push("本期結餘為負，先看最大支出「" + top.category + "」" + money(top.amount) + "，它是目前最值得調整的一項。");
      else if (s.biggestIncrease && s.biggestIncrease.change >= 500 && s.biggestIncrease.changePct !== null && s.biggestIncrease.changePct >= 20) {
        const cut = Math.max(100, Math.round(s.biggestIncrease.change / 2 / 100) * 100);
        lines.push("「" + s.biggestIncrease.category + "」比前期增加 " + money(s.biggestIncrease.change) + "；若每月少花 " + money(cut) + "，一年約可多存 " + money(cut * 12) + "。");
      }
      const goal = s.goals && s.goals.length ? s.goals[0] : null;
      if (goal && goal.remaining > 0 && s.upcomingDues > 0) lines.push("未來 30 天應繳 " + money(s.upcomingDues) + " 先保留，再把結餘投入「" + goal.name + "」，還差 " + money(goal.remaining) + "。");
      else if (goal && goal.remaining > 0 && goal.monthsToGoal) lines.push("照近 3 個月平均結餘，「" + goal.name + "」約 " + goal.monthsToGoal + " 個月可達成。");
      if (s.budget && s.budget.overBudget && s.budget.overBudget.length) {
        const over = s.budget.overBudget[0];
        lines.push("「" + over.category + "」已超過預算 " + money(over.over) + "，下期先把這一類控制在預算內。");
      }
      if (!lines.length) lines.push(s.net >= 0 ? "本期收支穩定，沒有明顯異常增加的分類，維持目前節奏即可。" : "本期支出高於收入，建議先找出最大支出分類再調整。");
      return lines.slice(0, 3);
    });

    const isDashboardEmpty = computed(() => !data.transactions || data.transactions.length === 0);
    const entryProjectTagHint = computed(() => {
      const tags = (String(newTx.desc || "").match(/#[^\s#，。,.!?;；:：]+/g) || []).map((tag) => tag.substring(1));
      if (!tags.length) return "";
      const personal = (data.project_budgets || []).find((proj) => proj && tags.includes(String(proj.tag || "").replace(/#/g, "").trim()));
      if (personal) return "已連到個人專案「" + (personal.name || personal.tag) + "」，這筆會自動計入該專案。";
      const split = (data.split_projects || []).find((proj) => proj && !proj.is_settled && tags.includes(String(proj.name || "").replace(/\s+/g, "")));
      if (split) return "「" + split.name + "」是分帳群組；只加標籤不會進分帳結算，要分攤請到專案內記代墊。";
      return "標籤會跟著這筆明細保存；若要自動計入個人專案，請使用專案的 #標籤。";
    });

    // 提醒時機：空帳本不催促（安裝/同步/JSON/今天還沒記帳先隱藏，鈴鐺內容與未讀數一致）；
    // 記完第一筆後，同步/JSON 提醒延後到滿 5 筆或隔天才出現。
    const firstEntryDate = () => {
      try {
        const saved = localStorage.getItem("kadu_first_entry_date");
        if (saved) return saved;
      } catch (e) {}
      const dates = (data.transactions || []).map((tx) => tx && tx.date).filter(Boolean).sort();
      const first = dates.length ? dates[0] : "";
      if (first) { try { localStorage.setItem("kadu_first_entry_date", first); } catch (e) {} }
      return first;
    };
    const syncRemindersReady = computed(() => {
      const count = (data.transactions || []).length;
      if (count === 0) return false;
      if (count >= 5) return true;
      const first = firstEntryDate();
      return !!first && getLocalISODate() > first;
    });
    // 封存提醒門檻：只看明細筆數 >5,000，年份較久但筆數不多不提醒；
    // 鈴鐺專屬（不上總覽、不跳窗），id 固定，開過鈴鐺後不再亮未讀。
    const archiveReminder = computed(() => {
      const count = (data.transactions || []).length;
      if (count <= 5000) return null;
      return {
        title: "封存舊資料提醒",
        body: "明細已達 " + count.toLocaleString() + " 筆（超過 5,000 筆）。建議保留最近 2 年明細，將更早的資料封存為期初結轉，讓報表與操作保持順暢。點此前往封存（執行前請先匯出 JSON 備份）。",
      };
    });
    const notificationItems = computed(() => {
      const items = [];
      const today = getLocalISODate();
      const txCount = (data.transactions || []).length;
      const hasEntry = txCount > 0;
      if (updateReady.value) items.push({ id: "app-update-ready", title: "新版已準備好", body: "點此更新，帳本資料不會被清除。", action: "app-update", actionLabel: "立即更新", dashboard: false });
      if (hasEntry && showInstallBanner.value) items.push({ id: "install", title: "安裝卡度記帳", body: "將卡度記帳安裝至桌面，享受秒開速度與全螢幕。", action: "install", dashboard: false });
      if (syncRemindersReady.value && !settings.googleLinked) items.push({ id: "local-bookkeeping", title: "同步備份提醒", body: "建議一週登入 Google 同步備份一次，或換裝置前同步。", action: "sync", actionLabel: "立即同步", dashboard: false });
      if (syncRemindersReady.value && backupReminder.value) items.push({ id: "json-backup", title: "JSON 備份提醒", body: backupReminderText.value, action: "settings", actionLabel: "去備份", dashboard: false });
      if (syncRemindersReady.value && googleWeeklySyncDue.value) items.push({ id: "weekly-sync", title: "每週同步提醒", body: googleWeeklySyncText.value, action: "sync", actionLabel: "立即同步", dashboard: false });
      if (archiveReminder.value) items.push({ id: "archive-old-data", title: archiveReminder.value.title, body: archiveReminder.value.body, action: "archive", actionLabel: "去封存", dashboard: false });
      const pendingAutoDebits = (data.loans || []).filter((loan) => loan && loan.pending_auto_debit);
      if (pendingAutoDebits.length) items.push({ id: "loan-auto-pending:" + pendingAutoDebits.map((loan) => loan.id + ":" + loan.pending_auto_debit.month).join("|"), title: "自動扣款待處理", body: pendingAutoDebits.map((loan) => loan.name + " " + loan.pending_auto_debit.month + " 扣款帳戶餘額不足，尚未扣款，請補足後到貸款區處理。").join("；"), action: "loan-repay", actionLabel: "去還款", loanId: pendingAutoDebits[0].id, dashboard: true });
      if (budgetStats.value && budgetStats.value.overCategories && budgetStats.value.overCategories.length) items.push({ id: "budget-over:" + today.substring(0,7) + ":" + budgetStats.value.overCategories.map((x) => x.category).join("|"), title: "預算已超過", body: budgetStats.value.overCategories.map((x) => x.category + "已超過 $" + displayAmount(x.over)).join("；"), action: "budget-detail", actionLabel: "查看明細", category: budgetStats.value.overCategories[0].category, dashboard: true });
      if (creditCardReminders.value && creditCardReminders.value.length) {
        const lines = creditCardReminders.value.map((cycle) => cycle.accountName + "｜" + (cycle.isOverdue ? "已逾期" : (cycle.daysUntilDue === 0 ? "今天到期" : cycle.daysUntilDue + " 天後到期")) + "（" + cycle.dueDate + "）$" + displayAmount(cycle.remainingAmount));
        const fingerprint = creditCardReminders.value.map((cycle) => cycle.accountId + ":" + cycle.dueDate + ":" + cycle.remainingAmount).join("|");
        items.push({ id: "credit-card:" + fingerprint, title: "信用卡繳費提醒", body: lines.join("；"), action: "credit-card", actionLabel: "去繳款", accountId: creditCardReminders.value.slice().sort((a,b)=>String(a.dueDate||"9999").localeCompare(String(b.dueDate||"9999")))[0].accountId, dashboard: true });
      }
      if (upcomingBillsTotal.value > 0) items.push({ id: "payable-30:" + today + ":" + upcomingBillsTotal.value, title: "30 天內應繳", body: "未來 30 天應繳 $" + displayAmount(upcomingBillsTotal.value) + "，活存 $" + displayAmount(totalLiquidAssets.value) + (noAssetsYet.value ? "，尚未設定資產。" : (cashflowWarning.value ? "，請留意現金流風險。" : "，現金充足。")), action: "upcoming-bills", actionLabel: "看應繳項目", dashboard: true });
      if (hasEntry && showDailyReminder.value) items.push({ id: "no-entry:" + today, title: "今天還沒記帳", body: "點此快速記一筆。", action: "entry", actionLabel: "立即記帳", dashboard: true });
      if (!isOnline.value) items.push({ id: "offline:" + today, title: "目前離線", body: "連上網路後自動同步。", action: "dashboard", dashboard: true });
      if (isOnline.value && (syncStatus.value === "warning" || syncStatus.value === "error")) items.push({ id: "sync-warning:" + today + ":" + syncStatus.value, title: "同步需要處理", body: syncStatusText.value + "，點此前往設定檢查同步。", action: "sync", actionLabel: "立即同步", dashboard: true });
      if (dashboardInsights.value && dashboardInsights.value.anomaly) {
        const anomaly = dashboardInsights.value.anomaly;
        items.push({ id: "anomaly:" + today + ":" + anomaly.category + ":" + anomaly.diff, title: "異常支出提醒", body: anomaly.category + "比上月多 " + anomaly.pct + "%（+$" + displayAmount(anomaly.diff) + "）。", action: "dashboard", dashboard: true });
      }
      return items;
    });
    const notificationCount = computed(() => notificationItems.value.length);
    const unreadNotificationCount = computed(() => notificationItems.value.filter((item) => !seenNotificationIds.value.includes(item.id)).length); // 未讀數與鈴鐺內容一致；空帳本的催促型提醒已在 notificationItems 隱藏
    const openNotificationCenter = () => {
      showNotificationCenter.value = true;
      seenNotificationIds.value = notificationItems.value.map((item) => item.id);
      saveSeenNotificationIds();
    };
    watch(notificationItems, (items) => {
      const currentIds = items.map((item) => item.id);
      const pruned = seenNotificationIds.value.filter((id) => currentIds.includes(id));
      if (pruned.length !== seenNotificationIds.value.length) {
        seenNotificationIds.value = pruned;
        saveSeenNotificationIds();
      }
    });
    const dashboardReminderItems = computed(() => notificationItems.value.filter((item) => item.dashboard && !dismissedDashboardReminders.value[item.id]));
    const openNotificationItem = (item) => {
      if (!item) return;
      showNotificationCenter.value = false;
      if (item.action === "app-update") { applyAppUpdate(); return; }
      if (item.action === "install") { installPWA(); return; }
      if (item.action === "archive") { changeTab("settings"); openRolloverModal(); return; }
      if (item.action === "credit-card") { openCreditCardPayment(item.accountId); return; }
      if (item.action === "loan-repay") { const loan = (data.loans || []).find((l) => l && l.id === item.loanId); if (loan) openLoanRepayment(loan); else changeTab("assets"); return; }
      if (item.action === "budget-detail") { openBudgetCategoryDetail(item.category); return; }
      if (item.action === "upcoming-bills") { openUpcomingBills(); return; }
      if (item.action === "sync") { openImmediateSync(); return; }
      if (item.action === "entry" || item.action === "settings" || item.action === "dashboard") changeTab(item.action);
    };

    const sortedTransactions = computed(() => {
      return (data.transactions || []).slice().sort((a, b) => {
        let d1 = a && a.date ? a.date : "";
        let d2 = b && b.date ? b.date : "";
        if (d1 !== d2) return d1 < d2 ? 1 : -1;
        let id1 = a && a.id ? a.id : "";
        let id2 = b && b.id ? b.id : "";
        return id2.localeCompare(id1);
      });
    });

    const filteredTransactions = computed(() => {
      return sortedTransactions.value.filter((tx) => {
        if (!tx) return false;
        let kw = historyFilter.keyword.toLowerCase(),
          desc = getTxDesc(tx).toLowerCase(),
          accD = getDebitAccName(tx).toLowerCase(),
          accC = getCreditAccName(tx).toLowerCase();

         // #標籤搜尋採精確 token 比對，避免 #旅遊 誤含 #旅遊2027。
const exactTagKeyword = /^#[^\s#]+$/.test(kw)? kw.substring(1): "";
const descTagTokens = (String(tx.desc || tx.description || "").match(/#[^\s#，。,.!?;；:：]+/g) || [])
.map((t) => t.substring(1).toLowerCase());
let matchTags = exactTagKeyword
? (tx.tags || []).some((t) => String(t).replace(/#/g, "").trim().toLowerCase() === exactTagKeyword) ||
descTagTokens.includes(exactTagKeyword)
: (tx.tags || []).some((t) => ("#" + t).toLowerCase().includes(kw));

let matchKw = exactTagKeyword
? matchTags
:!kw ||
desc.includes(kw) ||
accD.includes(kw) ||
accC.includes(kw) ||
matchTags;
        if (historyFilter.accountId) {
          matchKw = [].concat(tx.debits || [], tx.credits || []).some((entry) => entry && entry.account_id === historyFilter.accountId);
        } else if (historyFilter.investSymbol) {
          matchKw = normalizeStockSymbol(tx.invest_symbol) === historyFilter.investSymbol;
        }
        let matchScope =
          historyFilter.scope === "all" || tx.scope === historyFilter.scope;
        let matchDate =
          (!historyFilter.dateFrom || tx.date >= historyFilter.dateFrom) &&
          (!historyFilter.dateTo || tx.date <= historyFilter.dateTo);
        const entries = [].concat(tx.debits || [], tx.credits || []);
        let matchCategory = !historyFilter.category || entries.some((entry) => {
          const acc = (data.accounts || []).find((a) => a && entry && a.id === entry.account_id);
          return acc && acc.category === historyFilter.category;
        });
        let matchAccount = !historyFilter.filterAccountId ||
          entries.some((entry) => entry && entry.account_id === historyFilter.filterAccountId);
        const txAmount = entries.reduce((max, entry) => Math.max(max, Math.abs(Number(entry && entry.amount) || 0)), 0);
        const amtMin = historyFilter.amountMin === "" || historyFilter.amountMin === null ? null : Number(historyFilter.amountMin);
        const amtMax = historyFilter.amountMax === "" || historyFilter.amountMax === null ? null : Number(historyFilter.amountMax);
        let matchAmount = (amtMin === null || !isFinite(amtMin) || txAmount >= amtMin) &&
          (amtMax === null || !isFinite(amtMax) || txAmount <= amtMax);
        return matchKw && matchScope && matchDate && matchCategory && matchAccount && matchAmount;
      });
    });

    // --- 新增：明細分頁與限制渲染 ---
    const historyDisplayLimit = ref(50);

    // 將原本綁定畫面的 filteredTransactions 再包一層切片
     const paginatedTransactions = computed(() => {
return filteredTransactions.value.slice(0, historyDisplayLimit.value);
});
const groupedPaginatedTransactions = computed(() => {
const groups = [];
const byDate = {};
paginatedTransactions.value.forEach((tx) => {
const date = tx && tx.date? String(tx.date): "未標日期";
if (!byDate[date]) {
byDate[date] = { date: date, transactions: []};
groups.push(byDate[date]);
}
byDate[date].transactions.push(tx);
});
return groups;
});

    const loadMoreHistory = () => {
      historyDisplayLimit.value += 50;
    };

    // 當搜尋條件改變時，重置顯示筆數
    watch(
      historyFilter,
      () => {
        historyDisplayLimit.value = 50;
      },
      { deep: true },
    );

    const ytdDividend = computed(() => {
      let sum = 0;
      let y = new Date().getFullYear().toString();
      (data.transactions || []).forEach((tx) => {
        if (
          tx &&
          tx.date &&
          tx.date.startsWith(y) &&
          tx.credits &&
          !tx.is_refunded &&
          !tx.is_refund
        ) {
          tx.credits.forEach((c) => {
            if (c && c.account_id === "4202") sum += Number(c.amount) || 0;
          });
        }
      });
      return sum;
    });

    const expenseCategories = computed(() =>
      Array.from(new Set((data.main_categories && data.main_categories.Expense) || [])),
    );
    const incomeCategories = computed(() =>
      Array.from(new Set((data.main_categories && data.main_categories.Income) || [])),
    );

    // [新增] 安全過濾收入子類別，隱藏系統自動生成的處分與股利科目
    const filteredIncomeSubAccounts = computed(() => {
      return getSubAccounts("Income", newTx.mainCategory).filter(
        (a) => a && a.id !== "4201" && a.id !== "4202",
      );
    });

    // 記帳負擔：帳戶預選上次使用（無紀錄時現金錢包），只在未選或已失效時帶入，不覆寫使用者選擇。
    const lastUsedEntryAccountId = (eligible) => {
      const okId = (id) => !!id && eligible.some((a) => a && a.id === id);
      try { const saved = localStorage.getItem("kadu_last_entry_account"); if (okId(saved)) return saved; } catch (e) {}
      const txs = (data.transactions || []).slice().sort((a, b) => String(b && b.date || "").localeCompare(String(a && a.date || "")) || String(b && b.id || "").localeCompare(String(a && a.id || "")));
      for (const tx of txs) {
        const legs = [].concat(tx && tx.credits || [], tx && tx.debits || []);
        for (const leg of legs) { if (leg && okId(leg.account_id)) return leg.account_id; }
      }
      const cash = eligible.find((a) => a && a.id === "1101") || eligible.find((a) => a && a.type === "Asset" && /現金/.test(String(a.name || "")));
      return cash ? cash.id : (eligible[0] ? eligible[0].id : "");
    };
    const ensureEntryAccountPreselect = () => {
      if (entryMode.value === "transfer") {
        if (!paymentAccounts.value.some((a) => a && a.id === newTx.fromAcc)) newTx.fromAcc = lastUsedEntryAccountId(paymentAccounts.value);
        return;
      }
      const eligible = entryMode.value === "income" ? assetAccounts.value : paymentAccounts.value;
      if (!eligible.some((a) => a && a.id === newTx.paymentAcc)) newTx.paymentAcc = lastUsedEntryAccountId(eligible);
    };
    const switchEntryMode = (mode) => {
      if (mode !== entryMode.value) {
        newTx.subAccount = ""; newTx.mainCategory = "";
        newTx.symbol = ""; newTx.stockName = ""; newTx.shares = null; newTx.price = null; newTx.fee = null; newTx.tax = null; newTx.feeDiscount = null; newTx.settlementTotal = null;
        newTx.manualSymbol = ""; newTx.manualName = ""; newTx.investDividendSymbol = ""; newTx.investSelectedSymbol = "";
        newTx.loanId = ""; newTx.recurringId = ""; newTx.isReimbursement = false; newTx.isInst = false; newTx.isFA = false;
        if (mode === "transfer") newTx.desc = "";
      }
      entryMode.value = mode;
      ensureEntryAccountPreselect();
    };
    // v1.1.124 快捷動作：提醒／卡片直接帶到下一步並預填，避免新手自己找功能或記錯方向。
    const openCreditCardPayment = (accOrId) => {
      const acc = typeof accOrId === "string" ? (data.accounts || []).find((a) => a && a.id === accOrId) : accOrId;
      if (!acc || !acc.id) { changeTab("assets"); return; }
      const cycle = getCreditCycleForAccount(acc);
      const payable = cycle && Number(cycle.remainingAmount) > 0 ? Number(cycle.remainingAmount) : Math.abs(calculateBalance(acc.id, "all"));
      switchEntryMode("transfer");
      const fromCandidates = paymentAccounts.value.filter((a) => a && a.id !== acc.id && a.type === "Asset");
      if (!fromCandidates.some((a) => a.id === newTx.fromAcc)) newTx.fromAcc = lastUsedEntryAccountId(fromCandidates);
      newTx.toAcc = acc.id;
      newTx.amount = payable > 0 ? Math.round(payable * 100) / 100 : null;
      newTx.currency = acc.currency || "TWD";
      newTx.date = cycle && cycle.dueDate && cycle.dueDate >= getLocalISODate() ? cycle.dueDate : getLocalISODate();
      newTx.desc = (acc.name || "信用卡") + "繳款";
      changeTab("entry");
    };
    const openLoanRepayment = (loan) => {
      if (!loan || !loan.id) { changeTab("assets"); return; }
      switchEntryMode("loan_repay");
      newTx.loanId = loan.id;
      newTx.amount = Number(loan.monthly_payment) > 0 ? Number(loan.monthly_payment) : null;
      newTx.date = getLocalISODate();
      newTx.desc = "貸款還款: " + (loan.name || "");
      const deduct = (data.accounts || []).find((a) => a && a.id === loan.deduct_account_id && a.type === "Asset");
      if (deduct) newTx.paymentAcc = deduct.id; else ensureEntryAccountPreselect();
      onLoanSelect();
      changeTab("entry");
    };
    const openStockShortcut = (inv, action) => {
      if (!inv || !inv.symbol) { changeTab("investments"); return; }
      switchEntryMode("invest");
      newTx.investAction = action === "dividend" ? "dividend" : "sell";
      newTx.symbol = inv.symbol; newTx.stockName = inv.name || "";
      newTx.manualSymbol = inv.symbol; newTx.manualName = inv.name || "";
      newTx.investSelectedSymbol = inv.symbol; newTx.investDividendSymbol = inv.symbol;
      newTx.investCurrency = inv.currency || "TWD"; newTx.currency = inv.currency || "TWD";
      newTx.price = newTx.investAction === "sell" && Number(inv.last_price) > 0 ? Number(inv.last_price) : null;
      newTx.shares = null; newTx.amount = null; newTx.date = getLocalISODate();
      ensureEntryAccountPreselect();
      changeTab("entry");
    };
    const openSplitSettle = (proj) => {
      if (!proj || !proj.id) return;
      activeSplitProjectId.value = proj.id;
      changeTab("group_split");
      if (!proj.is_settled) showGroupSettleLedgerModal.value = true;
    };
    const openBudgetCategoryDetail = (category) => {
      historyPreviousTab.value = activeTab.value;
      clearHistoryFilters();
      historyFilter.category = category || "";
      const period = activeBillingPeriod.value || {};
      historyFilter.dateFrom = period.startDate || ""; historyFilter.dateTo = period.endDate || "";
      changeTab("history");
    };
    const openRecurringEntry = (rec) => {
      if (!rec || !rec.id) return;
      const month = getLocalISODate().substring(0, 7);
      const already = (data.transactions || []).some((tx) => tx && tx.recurring_id === rec.id && String(tx.date || "").substring(0, 7) === month);
      if (already) { showAppAlert("本月這筆週期排程已經記過了，避免重複記帳。"); return; }
      switchEntryMode(rec.type === "income" ? "income" : rec.type === "transfer" ? "transfer" : "expense");
      const catAcc = (data.accounts || []).find((a) => a && a.id === rec.category_acc);
      newTx.date = getLocalISODate(); newTx.amount = Number(rec.amount) || null;
      newTx.desc = "[定期] " + (rec.desc || ""); newTx.paymentAcc = rec.account || "";
      newTx.fromAcc = rec.account || ""; newTx.toAcc = rec.to_account || "";
      newTx.mainCategory = catAcc ? (catAcc.category || "") : ""; newTx.subAccount = catAcc ? catAcc.id : "";
      newTx.recurringId = rec.id; newTx.currency = "TWD";
      changeTab("entry");
    };
    const openUpcomingBillAction = (item) => {
      if (!item) return;
      showUpcomingBills.value = false;
      if (item.accountId) { openCreditCardPayment(item.accountId); return; }
      if (item.loanId) { const loan = (data.loans || []).find((l) => l && l.id === item.loanId); if (loan) openLoanRepayment(loan); return; }
      if (item.recurringId) { const rec = (data.recurring || []).find((r) => r && r.id === item.recurringId); if (rec) openRecurringEntry(rec); return; }
      changeTab("recurring");
    };
    const openImmediateSync = () => {
      if (settings.googleToken) { syncWithGoogleDrive(true); return; }
      changeTab("settings");
      if (typeof handleGoogleAuth === "function") handleGoogleAuth();
    };
    watch(entryMode, () => { ensureEntryAccountPreselect(); });
    watch(activeTab, (tab) => { if (tab === "entry") ensureEntryAccountPreselect(); });
    watch(dataLoaded, (loaded) => { if (loaded) ensureEntryAccountPreselect(); });

    const currentSettingCategories = computed(() =>
      data.main_categories && data.main_categories[settingCategoryMode.value]
        ? data.main_categories[settingCategoryMode.value]
        : [],
    );

    const getAccName = (id) => {
      let a = (data.accounts || []).find((ac) => ac && ac.id === id);
      return a ? (a.icon ? `${a.icon} ${a.name}` : a.name) : id || "未知";
    };
    const getSplitRecordCategory = (rec) => {
      if (!rec || !rec.expenseAcc) return "未分類";
      return getAccName(rec.expenseAcc);
    };
    const getSettlementBreakdown = (tx) => {
      if (!tx || !tx.desc || tx.desc.indexOf("[群組結算]") !== 0) return "";
      const debitText = (tx.debits || [])
        .map(
          (d) =>
            getAccName(d.account_id) +
            " $" +
            formatNumber(Number(d.amount) || 0),
        )
        .join("、");
      const creditText = (tx.credits || [])
        .map(
          (c) =>
            getAccName(c.account_id) +
            " $" +
            formatNumber(Number(c.amount) || 0),
        )
        .join("、");
      if (!debitText && !creditText) return "";
      return "結算拆解：借 " + debitText + "／貸 " + creditText;
    };
    const formatCurrencyRate = (rate) => {
      const value = Number(rate);
      if (!isFinite(value)) return "";
      return String(Math.round(value * 10000) / 10000);
    };
    const markObjectUpdated = (key) => { data[key + "_updated_at"] = Date.now(); autoBackup(); };
    const updateCurrencyRate = (cur, event) => {
      const value = Number(event && event.target ? event.target.value : 0);
      if (!cur || !isFinite(value) || value <= 0) return;
      data.currencyRates[cur] = Math.round(value * 10000) / 10000;
      markObjectUpdated("currencyRates");
    };
    const getTxDesc = (tx) =>
      tx && (tx.desc || tx.description) ? tx.desc || tx.description : "無摘要";
    const getDebitAccName = (tx) => {
      if (!tx || !tx.debits || tx.debits.length === 0) return "未知";
      let names = [...new Set(tx.debits.map((d) => getAccName(d.account_id)))];
      return names.length > 2
        ? names.slice(0, 2).join(", ") + "..."
        : names.join(", ");
    };
    const getCreditAccName = (tx) => {
      if (!tx || !tx.credits || tx.credits.length === 0) return "未知";
      let names = [...new Set(tx.credits.map((c) => getAccName(c.account_id)))];
      return names.length > 2
        ? names.slice(0, 2).join(", ") + "..."
        : names.join(", ");
    };
    const getDebitAmount = (tx) => {
      if (!tx || !tx.debits) return 0;
      return tx.debits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
    };
    const getDebitAccType = (tx) => {
      if (tx && tx.debits && tx.debits[0]) {
        let a = data.accounts.find(
          (ac) => ac && ac.id === tx.debits[0].account_id,
        );
        return a ? a.type : "";
      }
      return "";
    };

    const getCreditAccType = (tx) => {
      if (tx && tx.credits && tx.credits[0]) {
        let a = data.accounts.find((ac) => ac && ac.id === tx.credits[0].account_id);
        return a ? a.type : "";
      }
      return "";
    };
    const getInvestTotalAmount = () => {
      if (newTx.investAction === "dividend") return Number(newTx.amount) || 0;
      let base = (Number(newTx.shares) || 0) * (Number(newTx.price) || 0);
      return newTx.investAction === "buy"
        ? base + (Number(newTx.fee) || 0)
        : base - (Number(newTx.fee) || 0) - (Number(newTx.tax) || 0);
    };
    const getInvCurrentValue = (inv) =>
      inv
        ? (Number(inv.shares) || 0) *
          invEffectivePrice(inv) *
          (data.currencyRates[inv.currency || "TWD"] || 1)
        : 0;
    const getUnrealizedGain = (inv) =>
      inv ? getInvCurrentValue(inv) - (Number(inv.total_cost) || 0) : 0;
    const getFAAccDep = (fa) => {
      if (!fa) return 0;
      // 瘦身後舊折舊明細已結轉，基期累計折舊保存在固定資產物件。
      let sum = Number(fa.base_accumulated_depreciation) || 0;
      // 精準透過 asset_id 加總，避免多個固定資產的折舊額混淆
      (data.transactions || []).forEach((tx) => {
        if (tx && tx.asset_id === fa.id && !tx.is_refunded && !tx.is_refund) {
          (tx.credits || []).forEach((c) => {
            if (c && c.account_id === fa.accumulated_dep_account_id)
              sum += Number(c.amount) || 0;
          });
        }
      });
      return sum;
    };
    const getFABookValue = (fa) =>
      fa ? (Number(fa.original_cost) || 0) - getFAAccDep(fa) : 0;
    const getAccumulatedInterest = (loanId) => {
      let sum = 0;
      (data.transactions || []).forEach((tx) => {
        if (
          tx &&
          tx.loan_id === loanId &&
          tx.debits &&
          !tx.is_refunded &&
          !tx.is_refund
        ) {
          tx.debits.forEach((d) => {
            if (d && d.account_id === "5103") sum += Number(d.amount) || 0;
          });
        }
      });
      return sum;
    };

    // --- 新增：即時外幣換算屬性 ---
    const newTxBaseAmount = computed(() => {
      let amt = Number(newTx.amount) || 0;
      if (newTx.currency !== "TWD" && amt > 0 && entryMode.value !== "invest") {
        let rate = data.currencyRates[newTx.currency] || 1;
        return Math.round(amt * rate);
      }
      return amt;
    });

    const loanRepayPreview = computed(() => {
      let loan = (data.loans || []).find((l) => l && l.id === newTx.loanId);
      let baseAmt = Math.max(0, Number(newTxBaseAmount.value) || 0);
      if (!loan || !baseAmt) return { interest: 0, interestDue: 0, principal: 0, excess: 0, current_principal: 0, unpaidInterest: 0 };
      let cp = Math.abs(calculateBalance(loan.liability_acc_id, "all"));
      let month = String(newTx.date || getLocalISODate()).substring(0, 7);
      let paidInterestThisMonth = 0;
      (data.transactions || []).forEach((tx) => {
        if (!tx || tx.loan_id !== loan.id || String(tx.date || "").substring(0,7) !== month || tx.is_refund || tx.is_refunded) return;
        (tx.debits || []).forEach((d) => { if (d && d.account_id === "5103") paidInterestThisMonth += Number(d.amount) || 0; });
      });
      let monthlyInterest = Math.round(cp * ((Number(loan.interest_rate) || 0) / 100 / 12));
      let interestDue = Math.max(0, monthlyInterest + (Number(loan.unpaid_interest) || 0) - paidInterestThisMonth);
      if (newTx.loanRepayType === "prepay") interestDue = 0;
      let interest = Math.min(baseAmt, interestDue);
      let grace = newTx.loanRepayType === "grace_interest";
      let principal = grace ? 0 : Math.min(Math.max(baseAmt - interest, 0), cp);
      let excess = Math.max(baseAmt - interest - principal, 0);
      return { interest, interestDue, principal, excess, grace, current_principal: cp, unpaidInterest: Math.max(0, interestDue - interest), paidInterestThisMonth };
    });

    const getLoanBalanceInfo = (loan) => {
      if (!loan) return { initial: 0, repaidPrincipal: 0, balance: 0 };
      const balance = Math.abs(calculateBalance(loan.liability_acc_id, "all"));
      let initial = 0;
      (data.transactions || []).forEach((tx) => {
        if (tx && (tx.loan_init_id === loan.id || tx.loan_account_id === loan.liability_acc_id)) {
          (tx.credits || []).forEach((c) => { if (c && c.account_id === loan.liability_acc_id) initial += Number(c.amount) || 0; });
        }
      });
      if (!initial) initial = Number(loan.archived_initial_principal) || balance;
      const repaid = Math.max(Number(loan.archived_repaid_principal) || 0, initial - balance);
      return { initial: Math.max(initial, balance + repaid), repaidPrincipal: repaid, balance: balance };
    };
    const selectedLoanInfo = computed(() => getLoanBalanceInfo((data.loans || []).find((l) => l && l.id === newTx.loanId)));
    const onLoanSelect = () => {
      let loan = (data.loans || []).find((l) => l && l.id === newTx.loanId);
      newTx.loanRepayType = "principal_interest";
      if (loan && Number(loan.grace_months) > 0 && loan.grace_start_month) {
        let cur = String(newTx.date || getLocalISODate()).substring(0, 7).split("-");
        let start = String(loan.grace_start_month).split("-");
        let elapsed = (Number(cur[0]) - Number(start[0])) * 12 + (Number(cur[1]) - Number(start[1]));
        if (elapsed >= 0 && elapsed < Number(loan.grace_months)) newTx.loanRepayType = "grace_interest";
      }
    };
    const getTxColorBand = (tx) => {
      let tD = null,
        tC = null;
      let list = data.accounts || [];
      if (tx && tx.debits && tx.debits[0]) {
        let acc = list.find((a) => a && a.id === tx.debits[0].account_id);
        if (acc) tD = acc.type;
      }
      if (tx && tx.credits && tx.credits[0]) {
        let acc = list.find((a) => a && a.id === tx.credits[0].account_id);
        if (acc) tC = acc.type;
      }
      let desc = getTxDesc(tx);
      if (tx && tx.is_refund) return "bg-slate-400";
      if (tD === "Expense") return "bg-red-500";
      if (tC === "Income") return "bg-green-500";
      if (
        desc.includes("買進") ||
        desc.includes("賣出") ||
        desc.includes("配息") ||
        desc.includes("建倉")
      )
        return "bg-orange-500";
      if (tx && tx.loan_id) return "bg-rose-500";
      return "bg-purple-500";
    };

    const getTxAmountColor = (tx) => {
      if (tx && tx.is_refunded) return "text-slate-400 line-through";
      let tD = getDebitAccType(tx);
      if (tD === "Expense") return "text-red-500";
      if (tD === "Asset" && !getTxDesc(tx).includes("轉帳"))
        return "text-green-600 dark:text-green-400";
      return "text-slate-700 dark:text-slate-300";
    };

     const applyQuickTag = async (tag) => {
const cleanTag = String(tag || "").replace(/#/g, "").trim();
if (!cleanTag) return;
const splitProj = (data.split_projects || []).find((p) => p && !p.is_settled && String(p.name || "").replace(/\s+/g, "") === cleanTag);
if (splitProj && await showAppConfirm("「" + splitProj.name + "」是分帳群組，需要先付者與成員分攤欄位。要轉到分帳專案記代墊嗎？按取消只加標籤做統計，不進分帳結算。")) {
  activeSplitProjectId.value = splitProj.id;
  openGroupSplitCenter();
  initGroupSplitRecordForm();
  groupSplitRecordForm.desc = String(newTx.desc || "").replace(/#\S+/g, "").trim();
  groupSplitRecordForm.amount = Number(newTx.amount) || null;
  return;
}
const tokens = (String(newTx.desc || "").match(/#[^\s#，。,.!?;；:：]+/g) || [])
.map((t) => t.substring(1));
if (tokens.includes(cleanTag)) return;
newTx.desc = newTx.desc? newTx.desc + " #" + cleanTag: "#" + cleanTag;
};

    watch(
      reportPeriod,
      (newVal) => {
        let d = new Date();
        if (newVal === "this_month") {
          reportStartDate.value = getLocalISODate(
            new Date(d.getFullYear(), d.getMonth(), 1),
          );
          reportEndDate.value = getLocalISODate(
            new Date(d.getFullYear(), d.getMonth() + 1, 0),
          );
        } else if (newVal === "this_quarter") {
          let q = Math.floor(d.getMonth() / 3);
          reportStartDate.value = getLocalISODate(
            new Date(d.getFullYear(), q * 3, 1),
          );
          reportEndDate.value = getLocalISODate(
            new Date(d.getFullYear(), q * 3 + 3, 0),
          );
        } else if (newVal === "this_year") {
          reportStartDate.value = getLocalISODate(
            new Date(d.getFullYear(), 0, 1),
          );
          reportEndDate.value = getLocalISODate(
            new Date(d.getFullYear(), 11, 31),
          );
        }
      },
      { immediate: true },
    );

    // ==========================================
    // [第二階段優化] 報表 Web Worker 背景非同步運算
    // ==========================================
    const bsData = ref(null);
    const isData = ref(null);
    const cfData = ref(null);
    const isReportCalculating = ref(false);
    let reportWorker = null;
    let reportReqId = 0;
    let lastReportRequest = null;
    const computeReportLocally = (request) => {
      if (!request) return;
      const payload = request.payload || {};
      try {
        if (request.type === "CALC_BALANCE_SHEET") {
          bsData.value = calculateBalanceSheet(payload.accounts, payload.transactions, payload.investments, payload.currencyRates, payload.endDate);
        } else if (request.type === "CALC_INCOME_STATEMENT") {
          isData.value = calculateIncomeStatement(payload.accounts, payload.transactions, payload.startDate, payload.endDate);
        } else if (request.type === "CALC_CASH_FLOW") {
          cfData.value = calculateCashFlow(payload.accounts, payload.transactions, payload.startDate, payload.endDate, payload.currencyRates);
        }
      } catch (e) {
        console.warn("報表本機計算失敗", e);
      } finally {
        isReportCalculating.value = false;
      }
    };
    try {
      if (window.Worker) {
        reportWorker = new Worker("./worker.js?v=1.1.134");
        reportWorker.onmessage = (e) => {
          const msg = e.data || {};
          if (Number(msg.reqId) !== reportReqId) return;
          if (msg.type === "SUCCESS") {
            if (msg.reqType === "CALC_BALANCE_SHEET") bsData.value = msg.data;
            else if (msg.reqType === "CALC_INCOME_STATEMENT") isData.value = msg.data;
            else if (msg.reqType === "CALC_CASH_FLOW") cfData.value = msg.data;
            isReportCalculating.value = false;
          } else {
            computeReportLocally(lastReportRequest);
          }
        };
        reportWorker.onerror = () => {
          reportWorker = null;
          computeReportLocally(lastReportRequest);
        };
      }
    } catch (e) {
      reportWorker = null;
    }

    const updateReportsBg = () => {
      if (reportView.value === "summary") {
        isReportCalculating.value = false;
        return;
      }
      isReportCalculating.value = true;
      reportReqId++;
      const basePayload = {
        accounts: JSON.parse(JSON.stringify(data.accounts || [])),
        transactions: JSON.parse(JSON.stringify(data.transactions || [])),
      };
      let request = null;
      if (reportView.value === "balance") {
        request = { type: "CALC_BALANCE_SHEET", reqId: reportReqId, payload: { ...basePayload, investments: JSON.parse(JSON.stringify(data.investments || [])), currencyRates: JSON.parse(JSON.stringify(data.currencyRates || {})), endDate: reportEndDate.value } };
      } else if (reportView.value === "income") {
        request = { type: "CALC_INCOME_STATEMENT", reqId: reportReqId, payload: { ...basePayload, startDate: reportStartDate.value, endDate: reportEndDate.value } };
      } else if (reportView.value === "cashflow") {
        request = { type: "CALC_CASH_FLOW", reqId: reportReqId, payload: { ...basePayload, startDate: reportStartDate.value, endDate: reportEndDate.value, currencyRates: JSON.parse(JSON.stringify(data.currencyRates || {})) } };
      }
      if (!request) { isReportCalculating.value = false; return; }
      lastReportRequest = request;
      if (!reportWorker) { computeReportLocally(request); return; }
      try { reportWorker.postMessage(request); }
      catch (e) { reportWorker = null; computeReportLocally(request); }
    };

    // 智慧依賴監聽：只在報表頁面，且資料變更時才觸發背景精算
    watch(
      [
        () => data.transactions,
        () => data.accounts,
        reportView,
        reportStartDate,
        reportEndDate,
      ],
      () => {
        if (activeTab.value === "reports") {
          clearTimeout(window.reportDebounce);
          window.reportDebounce = setTimeout(updateReportsBg, 250);
        }
      },
      { deep: true },
    );

    watch(activeTab, (newTab) => {
      if (newTab === "reports") updateReportsBg();
    });

    watch([entryMode, () => newTx.loanId, () => newTx.paymentAcc, () => newTx.amount, () => newTx.subAccount, () => newTx.fromAcc, () => newTx.toAcc, () => newTx.symbol, () => newTx.shares, () => newTx.price], () => { txError.value = ""; });
    let submitInFlight = false;
    const submitTransaction = async () => {
      if (submitInFlight) return;
      submitInFlight = true;
      try { return await submitTransactionInner(); } finally { submitInFlight = false; }
    };
    const submitTransactionInner = async () => {
      if (!isValidDateString(newTx.date)) return (txError.value = "日期無效，請重新選擇日期");
      txError.value = "";
      if (entryMode.value !== "invest" && (!isFinite(Number(newTx.amount)) || Number(newTx.amount) <= 0))
        return (txError.value = "請輸入金額（金額必須大於 0）");
      if (entryMode.value !== "invest" && newTx.currency === "TWD" && !Number.isInteger(Number(newTx.amount)))
        return (txError.value = "台幣金額請輸入整數，避免出現 $0 明細");
      if (newTx.isFA && (!Number.isInteger(Number(newTx.faMonths)) || Number(newTx.faMonths) <= 0))
        return (txError.value = "固定資產折舊月數必須是大於 0 的整數");
      let baseAmt = newTxBaseAmount.value;
      {
        // v1.1.124：可能記錯時只跳一次彙整確認，避免連續彈窗造成疲勞。
        const warnings = [];
        const today = getLocalISODate();
        const yr = Number(String(newTx.date || "").substring(0,4));
        const thisYr = new Date().getFullYear();
        if (yr < 2000 || yr > thisYr + 1) warnings.push("日期年份是 " + yr + " 年，明細可能不在本月列表，請確認日期正確。");
        else if (newTx.date > today) warnings.push("日期是未來日期（" + newTx.date + "），請確認不是打錯日期。");
        const warningAmt = entryMode.value === "invest" ? Math.abs(Number(getInvestTotalAmount()) || 0) * investRate(newTx.investCurrency || "TWD") : baseAmt;
        if (warningAmt >= 1000000) warnings.push("金額很大（約 $" + displayAmount(warningAmt) + "），請確認沒有多打一個 0。");
        const descNorm = String(newTx.desc || "").trim().toLowerCase();
        const invoiceMatch = String(newTx.desc || "").match(/[A-Za-z]{2}\d{8}/);
        if (invoiceMatch) {
          const invNo = invoiceMatch[0].toUpperCase();
          if ((data.transactions || []).some((tx) => tx && String(tx.desc || "").toUpperCase().includes(invNo)))
            warnings.push("發票號碼 " + invNo + " 已有明細，可能是重複掃描。");
        }
        const entryIds = (tx, side) => (tx && tx[side] ? tx[side].map((e) => e && e.account_id).filter(Boolean) : []);
        const duplicate = (data.transactions || []).some((tx) => {
          if (!tx || tx.date !== newTx.date || tx.is_refund || tx.is_refunded || Math.abs(txBaseAmount(tx) - warningAmt) > 0.01) return false;
          if (entryMode.value === "expense") return entryIds(tx,"debits").includes(newTx.isReimbursement ? "1104" : newTx.subAccount) && entryIds(tx,"credits").includes(newTx.paymentAcc);
          if (entryMode.value === "income") return entryIds(tx,"debits").includes(newTx.paymentAcc) && entryIds(tx,"credits").includes(newTx.subAccount);
          if (entryMode.value === "transfer") return entryIds(tx,"debits").includes(newTx.toAcc) && entryIds(tx,"credits").includes(newTx.fromAcc);
          if (entryMode.value === "loan_repay") return tx.loan_id === newTx.loanId && entryIds(tx,"credits").includes(newTx.paymentAcc);
          if (entryMode.value === "invest") return tx.invest_action === newTx.investAction && normalizeStockSymbol(tx.invest_symbol) === normalizeStockSymbol(newTx.symbol || newTx.investDividendSymbol || newTx.manualSymbol);
          return false;
        });
        if (duplicate) warnings.push("疑似重複記帳：同日已有相同金額、分類／帳戶的明細。");
        const findAcc = (id) => (data.accounts || []).find((a) => a && a.id === id);
        const subAcc = findAcc(newTx.subAccount);
        const payAcc = findAcc(newTx.paymentAcc);
        if (entryMode.value === "expense" && subAcc && subAcc.type !== "Expense") warnings.push("支出分類「" + subAcc.name + "」不是支出科目，請確認分類選對。");
        if (entryMode.value === "income" && subAcc && subAcc.type !== "Income") warnings.push("收入分類「" + subAcc.name + "」不是收入科目，請確認分類選對。");
        if (entryMode.value === "income" && payAcc && payAcc.type === "Liability") warnings.push("收入入帳到負債／信用卡帳戶「" + payAcc.name + "」，這會減少應繳而不是增加存款，請確認。");
        const specialIds = [newTx.paymentAcc, newTx.fromAcc, newTx.toAcc].filter((id) => id === "1104" || String(id || "").startsWith("loan_liab_"));
        if (specialIds.length) warnings.push("選到了應收款項或貸款負債等特殊帳戶，新手容易誤選，請確認用途。");
        if (entryMode.value === "transfer") {
          const fromAcc = findAcc(newTx.fromAcc), toAcc = findAcc(newTx.toAcc);
          if ((fromAcc && !["Asset","Liability"].includes(fromAcc.type)) || (toAcc && !["Asset","Liability"].includes(toAcc.type)))
            warnings.push("轉帳帳戶包含收入／支出科目，轉帳通常只在資產與負債帳戶之間，請確認。");
          if (toAcc && toAcc.type === "Liability" && !String(toAcc.id || "").startsWith("loan_liab_")) {
            const payable = calculateBalance(toAcc.id, "all");
            const payAmt = amountForAccount(toAcc.id, baseAmt);
            if (payAmt > Math.max(0, payable) + 0.01) warnings.push("信用卡／負債繳款超過目前應繳：應繳 $" + displayAmount(Math.max(0,payable)) + "，這筆繳 $" + displayAmount(payAmt) + "，多繳 $" + displayAmount(payAmt - Math.max(0,payable)) + "。");
          }
        }
        if (entryMode.value === "loan_repay" && newTx.loanId) {
          const preview = loanRepayPreview.value;
          if (preview && preview.excess > 0.01) warnings.push("貸款還款超過剩餘本金與應付利息，超額 $" + displayAmount(preview.excess) + " 會轉到應收款項，請確認金額。");
        }
        const debitAccountId = entryMode.value === "transfer" ? newTx.fromAcc : newTx.paymentAcc;
        const needsDebit = ["expense","transfer","loan_repay"].includes(entryMode.value) || (entryMode.value === "invest" && newTx.investAction === "buy");
        const debitAcc = findAcc(debitAccountId);
        if (needsDebit && debitAcc && debitAcc.type === "Asset" && warningAmt > 0) {
          const bal = calculateBalance(debitAcc.id, "all");
          const after = bal - amountForAccount(debitAcc.id, warningAmt);
          if (after < 0) warnings.push("帳戶餘額不足：" + debitAcc.name + "目前 $" + displayAmount(bal) + "，扣款後會變成 -$" + displayAmount(Math.abs(after)) + "。");
        }
        if (entryMode.value === "expense" && newTx.subAccount && !newTx.isReimbursement) {
          const cat = subAcc ? subAcc.category : "";
          const b = cat && dashboardBudgets.value ? dashboardBudgets.value[cat] : null;
          if (b && b.spent + baseAmt > b.limit) warnings.push("超過預算：「" + cat + "」預算 $" + displayAmount(b.limit) + "，加上這筆後會超過 $" + displayAmount(b.spent + baseAmt - b.limit) + "。");
          else if (b && b.limit > 0 && b.spent + baseAmt >= b.limit * 0.9) warnings.push("預算快用完：「" + cat + "」加上這筆後已用 " + Math.round((b.spent + baseAmt) / b.limit * 100) + "%，只剩 $" + displayAmount(Math.max(0,b.limit - b.spent - baseAmt)) + "。");
        }
        if (warnings.length && !await showAppConfirm("請確認這筆記帳\n\n• " + warnings.join("\n• ") + "\n\n按「確定」仍要記帳，按「取消」取消修改。")) return;
      }
      let extractedTags = [];
      let tagMatches = (newTx.desc || "").match(/#\S+/g);
      if (tagMatches) extractedTags = tagMatches.map((t) => t.substring(1));

      const savingsGoalIdsForTags = () => {
        if (!["expense", "transfer"].includes(entryMode.value)) return [];
        let ids = [];
        extractedTags.forEach((tag) => {
          let matchedGoal = (data.savings_goals || []).find(
            (g) => g && (g.name === tag || g.tag === tag),
          );
          if (matchedGoal && !ids.includes(matchedGoal.id)) ids.push(matchedGoal.id);
        });
        return ids;
      };
      const applySavingsGoalContributions = (target, amount) => {
        let contributions = savingsGoalIdsForTags().map((id) => ({ id, amount }));
        contributions.forEach((item) => {
          let goal = (data.savings_goals || []).find((g) => g && g.id === item.id);
          if (goal) goal.saved = Math.max(0, (Number(goal.saved) || 0) + amount);
        });
        target.savings_goal_contributions = contributions;
      };

      let finalDesc = (newTx.desc || "").trim();
      if (!finalDesc && entryMode.value !== "transfer" && newTx.subAccount && !newTx.isReimbursement) {
        let acc = (data.accounts || []).find(
          (a) => a && a.id === newTx.subAccount,
        );
        if (acc && acc.name) finalDesc = acc.name;
      }
      if (!finalDesc) finalDesc = "無摘要";
      const invoiceDescMatch = String(finalDesc).match(/^發票\s+([A-Za-z]{2}\d{8})$/);
      if (invoiceDescMatch && entryMode.value === "expense" && newTx.subAccount) {
        const invoiceCatAcc = (data.accounts || []).find((a) => a && a.id === newTx.subAccount);
        if (invoiceCatAcc && invoiceCatAcc.name) finalDesc = invoiceCatAcc.name + "-發票 " + invoiceDescMatch[1].toUpperCase();
      }

      // 智慧附註：若是外幣記帳，自動將原幣別金額加入摘要後方
      if (
        newTx.currency !== "TWD" &&
        newTx.amount > 0 &&
        entryMode.value !== "invest"
      ) {
        finalDesc += ` (${newTx.currency} ${newTx.amount})`;
      }

       if (extractedTags.length) {
if (!Array.isArray(data.custom_tags)) data.custom_tags = [];
extractedTags.forEach((tag) => {
const cleanTag = String(tag || "").replace(/#/g, "").trim();
if (cleanTag &&!data.custom_tags.includes(cleanTag)) {
clearDeletedKey("ctag:" + cleanTag);
data.custom_tags.push(cleanTag);
}
});
}
const involvedCurrencies = [newTx.currency, newTx.investCurrency];
      [newTx.paymentAcc, newTx.fromAcc, newTx.toAcc].forEach((accountId) => {
        const acc = (data.accounts || []).find((a) => a && a.id === accountId);
        if (acc && acc.currency) involvedCurrencies.push(acc.currency);
      });
      if (entryMode.value === "invest" && newTx.symbol) {
        const existingInv = (data.investments || []).find((inv) => inv && normalizeStockSymbol(inv.symbol) === normalizeStockSymbol(newTx.symbol));
        if (existingInv && existingInv.currency) involvedCurrencies.push(existingInv.currency);
      }
      if (!requireCurrencyRates(involvedCurrencies)) return;
let txObj = {
id: makeUniqueId("tx_"),
        date: newTx.date,
        scope: newTx.scope,
        desc: finalDesc,
        tags: extractedTags,
        debits: [],
        credits: [],
        receipt_image_id: newTx.receiptImageId || null, // 改存 ID
        receipt_image: null, // 設為 null 徹底釋放 JSON 空間
        invoice_seller_id: newTx.invoiceSellerId || null,
      };

      if (entryMode.value === "expense") {
        if (!baseAmt) return (txError.value = "請輸入金額");
        if (!newTx.paymentAcc) return (txError.value = "請選擇扣款帳戶");
        let debitAcc = newTx.isReimbursement ? "1104" : newTx.subAccount;
        if (!debitAcc) return (txError.value = "請選擇支出子類別（或勾選公款代墊）");
        if (!newTx.isReimbursement && newTx.desc) {
          if (!data.smart_tags) data.smart_tags = {};
          data.smart_tags[newTx.desc] = newTx.paymentAcc;
        }

        if (newTx.isInst && newTx.periods > 1) {
          let perAmt = Math.round(baseAmt / newTx.periods);
          let firstAmt = baseAmt - perAmt * (newTx.periods - 1);
          let nextM =
            newTx.date && newTx.date.length >= 7
              ? newTx.date.substring(0, 7)
              : getLocalISODate().substring(0, 7);
          let nextD =
            newTx.date && newTx.date.length >= 10
              ? newTx.date.substring(8, 10)
              : "01";
          data.installments.push({
            id: makeUniqueId("inst_"),
            desc: newTx.desc || "無摘要",
            total_amount: baseAmt,
            periods: newTx.periods,
            amount_per_period: perAmt,
            first_amount: firstAmt,
            paid_periods: 0,
            next_month: nextM,
            date_day: nextD,
            debit_acc: debitAcc,
            credit_acc: newTx.paymentAcc,
            scope: newTx.scope,
            savings_goal_ids: savingsGoalIdsForTags(),
          });
          runAutoTasks();
          try { if (newTx.paymentAcc) localStorage.setItem("kadu_last_entry_account", newTx.paymentAcc); } catch (e) {}
          newTx.amount = null;
          newTx.desc = "";
          newTx.isInst = false;
          newTx.isReimbursement = false;
          persistWithFeedback();
          return;
        } else {
          txObj.debits.push({ account_id: debitAcc, amount: baseAmt });
          txObj.credits.push({ account_id: newTx.paymentAcc, amount: amountForAccount(newTx.paymentAcc, baseAmt) });
        }
        if (!newTx.isReimbursement && newTx.isFA && newTx.faMonths > 0) {
          let monthlyDep = Math.round(baseAmt / newTx.faMonths);
          let newFaId = makeUniqueId("fa_");
          data.fixed_assets.push({
            id: newFaId,
            name: newTx.faName || newTx.desc,
            purchase_date: newTx.date,
            original_cost: baseAmt,
            monthly_depreciation: monthlyDep,
            asset_account_id: "1201",
            accumulated_dep_account_id: "1201-DEP",
            expense_account_id: "5102",
            last_depreciation_date: newTx.date,
            is_disposed: false,
            scope: newTx.scope || "personal",
          });
          txObj.debits[0].account_id = "1201";
          txObj.desc = `購入固定資產: ${newTx.faName || newTx.desc}`;
          txObj.fa_init_id = newFaId;
          newTx.isFA = false;
          newTx.faMonths = 60;
          newTx.faName = "";
        }
      } else if (entryMode.value === "income") {
        if (!baseAmt) return (txError.value = "請輸入金額");
        if (!newTx.subAccount) return (txError.value = "請選擇收入子類別");
        if (!newTx.paymentAcc) return (txError.value = "請選擇入帳帳戶");
        if (newTx.desc) {
          if (!data.smart_tags) data.smart_tags = {};
          data.smart_tags[newTx.desc] = newTx.paymentAcc;
        }
        txObj.debits.push({ account_id: newTx.paymentAcc, amount: amountForAccount(newTx.paymentAcc, baseAmt) });
        txObj.credits.push({ account_id: newTx.subAccount, amount: baseAmt });
      } else if (entryMode.value === "transfer") {
        if (!baseAmt) return (txError.value = "請輸入金額");
        if (!newTx.fromAcc) return (txError.value = "請選擇轉出帳戶");
        if (!newTx.toAcc) return (txError.value = "請選擇轉入帳戶");
        if (newTx.fromAcc === newTx.toAcc)
          return (txError.value = "轉出入不可相同");
        txObj.debits.push({ account_id: newTx.toAcc, amount: amountForAccount(newTx.toAcc, baseAmt) });
        txObj.credits.push({ account_id: newTx.fromAcc, amount: amountForAccount(newTx.fromAcc, baseAmt) });
        if (txObj.desc === "無摘要") txObj.desc = "轉帳";
      } else if (entryMode.value === "invest") {
        newTx.symbol = normalizeStockSymbol(newTx.symbol);
        newTx.manualSymbol = normalizeStockSymbol(newTx.manualSymbol);
        if (newTx.investDividendSymbol && newTx.investDividendSymbol !== "manual")
          newTx.investDividendSymbol = normalizeStockSymbol(newTx.investDividendSymbol);
        newTx.stockName = String(newTx.stockName || "").trim();
        newTx.manualName = String(newTx.manualName || "").trim();
        let investFee = Number(newTx.fee) || 0;
        let investTax = Number(newTx.tax) || 0;
        if (!isFinite(investFee) || investFee < 0 || !isFinite(investTax) || investTax < 0)
          return (txError.value = "手續費與稅額不可為負數");
        if (newTx.investAction === "dividend") {
          if (!isFinite(Number(newTx.amount)) || Number(newTx.amount) <= 0 || investFee >= Number(newTx.amount))
            return (txError.value = "配息金額必須大於 0，且手續費須小於配息金額");
        } else if (!isFinite(Number(newTx.shares)) || Number(newTx.shares) <= 0) {
          return (txError.value = "股數必須大於 0");
        } else if (newTx.investAction !== "stock_dividend" && (!isFinite(Number(newTx.price)) || Number(newTx.price) <= 0)) {
          return (txError.value = "價格必須大於 0");
        } else if (newTx.investAction === "sell" && getInvestTotalAmount() < 0) {
          return (txError.value = "賣出淨額不可為負數，請檢查手續費與稅額");
        }
        {
          const sym = normalizeStockSymbol(newTx.investAction === "dividend" ? (newTx.investDividendSymbol === "manual" ? newTx.manualSymbol : newTx.investDividendSymbol) : newTx.symbol);
          const holding = sym ? (data.investments || []).find((i) => i && normalizeStockSymbol(i.symbol) === sym) : null;
          if (newTx.investAction === "sell" && sym) {
            let available = 0;
            (data.transactions || []).filter((tx) => tx && normalizeStockSymbol(tx.invest_symbol) === sym && String(tx.date || "") <= newTx.date)
              .slice().sort((a,b) => String(a.date || "").localeCompare(String(b.date || "")))
              .forEach((tx) => { if (["buy","init","stock_dividend"].includes(tx.invest_action)) available += Number(tx.invest_shares) || 0; else if (tx.invest_action === "sell") available -= Number(tx.invest_shares) || 0; });
            if ((Number(newTx.shares) || 0) > available + 0.000001) return (txError.value = "賣出日期當下庫存不足（當時約 " + available + " 股），請檢查買進／賣出日期");
          }
          if ((newTx.investAction === "dividend" || newTx.investAction === "stock_dividend") && sym && (!holding || !(Number(holding.shares) > 0))) {
            if (!await showAppConfirm("目前無此持股（" + sym + "）。仍要記錄這筆" + (newTx.investAction === "dividend" ? "配息" : "配股") + "嗎？")) return;
          }
          if (newTx.investAction === "dividend" && sym) {
            const dup = (data.transactions || []).some((tx) => tx && tx.invest_action === "dividend" && normalizeStockSymbol(tx.invest_symbol) === sym && tx.date === newTx.date && Math.abs(txBaseAmount(tx) - (Number(newTx.amount) || 0)) < 0.01);
            if (dup && !await showAppConfirm("疑似重複配息：同日已有相同股票與金額的配息。仍要再記一筆嗎？")) return;
          }
        }
        // [修復] 將投資區塊的子判斷式改為正常的 if/else，移除錯亂的結尾大括號
        if (newTx.investAction === "dividend") {
          let finalName =
            newTx.investDividendSymbol === "manual"
              ? newTx.manualName
              : newTx.stockName;
          let finalSym =
            newTx.investDividendSymbol === "manual"
              ? newTx.manualSymbol
              : newTx.investDividendSymbol;

          let dividendInv = finalSym
            ? (data.investments || []).find((i) => i && i.symbol === finalSym)
            : null;
          let dividendCurrency = inferInvestCurrency(finalSym, dividendInv, newTx.paymentAcc);
          let dividendRate = investRate(dividendCurrency);
          let grossAmt = Math.round((Number(newTx.amount) || 0) * dividendRate * 100) / 100;
          let feeAmt = Math.round((Number(newTx.fee) || 0) * dividendRate * 100) / 100;
          let netAmt = grossAmt - feeAmt;

          if (!newTx.paymentAcc) return (txError.value = "請選擇入帳帳戶");
          if (netAmt <= 0)
            return (txError.value = "配息實收淨額必須大於 0，請檢查配息金額與手續費");

          // 智慧尋找手續費科目
          let feeAcc = (data.accounts || []).find(
            (a) =>
              a &&
              a.type === "Expense" &&
              (a.name.includes("手續費") || a.name.includes("匯費")),
          );

          if (feeAmt > 0 && feeAcc) {
            txObj.debits.push({ account_id: newTx.paymentAcc, amount: amountForAccount(newTx.paymentAcc, netAmt) });
            txObj.debits.push({ account_id: feeAcc.id, amount: feeAmt });
            txObj.credits.push({ account_id: "4202", amount: grossAmt });
            txObj.desc = finalName
              ? `領取配息: ${finalName} (總額$${grossAmt},扣匯費$${feeAmt})`
              : `領取配息 (總額$${grossAmt},扣匯費$${feeAmt})`;
          } else {
            txObj.debits.push({ account_id: newTx.paymentAcc, amount: amountForAccount(newTx.paymentAcc, netAmt) });
            txObj.credits.push({ account_id: "4202", amount: netAmt });
            txObj.desc = finalName ? `領取配息: ${finalName}` : "領取股利/配息";
            if (feeAmt > 0) txObj.desc += ` (已扣除匯費$${feeAmt})`;
          }

          if (finalDesc && finalDesc !== "無摘要") {
            txObj.desc += ` - ${finalDesc}`;
          }

          txObj.invest_action = "dividend";
          if (finalSym) txObj.invest_symbol = finalSym;
        } else if (newTx.investAction === "stock_dividend") {
          // --- 配股專用邏輯 ---
          if (!newTx.symbol) return (txError.value = "請輸入配股股票代號");
          if (!newTx.shares) return (txError.value = "請輸入配股股數");
          let inv = (data.investments || []).find(
            (i) => i && i.symbol === newTx.symbol,
          );
          txObj.desc = `配發股票股利: ${newTx.stockName || newTx.symbol} ${newTx.shares}股`;
          txObj.invest_action = "stock_dividend";
          txObj.invest_symbol = newTx.symbol;
          txObj.invest_shares = newTx.shares;
          txObj.invest_cost_value = 0;

          if (inv) {
            inv.shares += newTx.shares;
            inv.updated_at = Date.now();
          } else {
            data.investments.push({
              id: makeUniqueId("inv_"),
              symbol: newTx.symbol,
              name: newTx.stockName || newTx.symbol,
              shares: newTx.shares,
              total_cost: 0,
              last_price: 0,
              currency: inferInvestCurrency(newTx.symbol, null, newTx.paymentAcc),
              updated_at: Date.now(),
            });
          }
        } else {
          // --- 買賣邏輯 ---
          if (!newTx.symbol) return (txError.value = "請輸入股票代號");
          if (!newTx.shares) return (txError.value = "請輸入股數");
          if (!newTx.price) return (txError.value = "請輸入價格");
          if (!newTx.paymentAcc) return (txError.value = "請選擇扣款／入帳帳戶");
          let nativeTotalAmt = getInvestTotalAmount();
          let inv = (data.investments || []).find(
            (i) => i && i.symbol === newTx.symbol,
          );
          let investCurrency = inferInvestCurrency(newTx.symbol, inv, newTx.paymentAcc);
          let totalAmt = Math.round(nativeTotalAmt * investRate(investCurrency) * 100) / 100;
          txObj.invest_currency = investCurrency;
          txObj.invest_native_amount = nativeTotalAmt;
          if (newTx.investAction === "buy") {
            txObj.debits.push({ account_id: "1103", amount: totalAmt });
            txObj.credits.push({
              account_id: newTx.paymentAcc,
              amount: amountForAccount(newTx.paymentAcc, totalAmt),
            });
            txObj.desc = `買進 ${newTx.stockName || newTx.symbol} ${newTx.shares}股`;
            txObj.invest_action = "buy";
            txObj.invest_symbol = newTx.symbol;
            txObj.invest_shares = newTx.shares;
            txObj.invest_cost_value = totalAmt;
            if (inv) {
              inv.shares += newTx.shares;
              inv.total_cost += totalAmt;
              inv.currency = investCurrency;
              if (!inv.last_price_at || newTx.date >= new Date(inv.last_price_at).toISOString().substring(0, 10)) {
                inv.last_price = Number(newTx.price) || inv.last_price || 0;
                inv.last_price_at = Date.parse(newTx.date) || Date.now();
              }
              inv.updated_at = Date.now();
            } else {
              data.investments.push({
                id: makeUniqueId("inv_"),
                symbol: newTx.symbol,
                name: newTx.stockName || newTx.symbol,
                shares: newTx.shares,
                total_cost: totalAmt,
                last_price: Number(newTx.price) || 0,
                last_price_at: Date.parse(newTx.date) || Date.now(),
                currency: investCurrency,
                updated_at: Date.now(),
              });
            }
          } else {
            if (!inv || inv.shares < newTx.shares)
              return (txError.value = "賣出股數不可超過庫存");
            let costProp =
              inv.shares > 0
                ? Math.round(inv.total_cost * (newTx.shares / inv.shares))
                : 0;
            let gain = totalAmt - costProp;
            txObj.desc = `賣出 ${newTx.stockName || newTx.symbol} ${newTx.shares}股`;
            txObj.invest_action = "sell";
            txObj.invest_symbol = newTx.symbol;
            txObj.invest_shares = newTx.shares;
            txObj.invest_cost_value = costProp;
            txObj.debits.push({
              account_id: newTx.paymentAcc,
              amount: amountForAccount(newTx.paymentAcc, totalAmt),
            });
            txObj.credits.push({ account_id: "1103", amount: costProp });
            if (gain > 0) {
              txObj.credits.push({ account_id: "4201", amount: gain });
            } else if (gain < 0) {
              txObj.debits.push({ account_id: "4201", amount: Math.abs(gain) });
            }
            inv.shares -= newTx.shares;
            inv.total_cost -= costProp;
            inv.currency = investCurrency;
            if (!inv.last_price_at || newTx.date >= new Date(inv.last_price_at).toISOString().substring(0, 10)) {
              inv.last_price = Number(newTx.price) || inv.last_price || 0;
              inv.last_price_at = Date.parse(newTx.date) || Date.now();
            }
            inv.updated_at = Date.now();
          }
        }
      } else if (entryMode.value === "loan_repay") {
        if (!newTx.loanId) return (txError.value = "請選擇貸款項目");
        if (!newTx.paymentAcc) return (txError.value = "請選擇扣款帳戶");
        if (!baseAmt) return (txError.value = "請輸入還款金額");
        let loan = (data.loans || []).find((l) => l && l.id === newTx.loanId);
        if (!loan) return (txError.value = "貸款資料錯誤");
        let preview = loanRepayPreview.value;
        txObj.loan_id = loan.id;
        txObj.loan_repay_type = newTx.loanRepayType === "prepay" ? "prepay" : (preview.grace ? "grace_interest" : "principal_interest");
        txObj.loan_unpaid_interest_after = preview.unpaidInterest || 0;
        loan.unpaid_interest = preview.unpaidInterest || 0;
        if (newTx.loanRepayType === "prepay") {
          txObj.desc = newTx.desc || ("提前還款: " + loan.name);
          if (newTx.loanPrepayMode === "reduce_payment" && Number(loan.remaining_periods) > 0) {
            const remainPrincipal = Math.max(0, preview.current_principal - preview.principal);
            const r = (Number(loan.interest_rate) || 0) / 100 / 12;
            loan.monthly_payment = r > 0 ? Math.round(remainPrincipal * r / (1 - Math.pow(1 + r, -Number(loan.remaining_periods)))) : Math.round(remainPrincipal / Number(loan.remaining_periods));
          } else if (Number(loan.remaining_periods) > 0 && Number(loan.monthly_payment) > 0) {
            loan.remaining_periods = Math.max(0, Math.ceil(Math.max(0, preview.current_principal - preview.principal) / Number(loan.monthly_payment)));
          }
        } else if (Number(loan.remaining_periods) > 0) loan.remaining_periods = Math.max(0, Number(loan.remaining_periods) - 1);
        txObj.desc = newTx.desc || `貸款還款: ${loan.name}`;
        if (newTx.currency !== "TWD")
          txObj.desc += ` (${newTx.currency} ${newTx.amount})`;
        if (preview.principal > 0)
          txObj.debits.push({
            account_id: loan.liability_acc_id,
            amount: preview.principal,
          });
        if (preview.interest > 0)
          txObj.debits.push({
            account_id: "5103",
            amount: preview.interest,
          });
        if (preview.excess > 0) {
          txObj.debits.push({ account_id: "1104", amount: preview.excess });
          txObj.desc += ` (超額還款轉應收款項 $${preview.excess})`;
        }
        txObj.credits.push({ account_id: newTx.paymentAcc, amount: amountForAccount(newTx.paymentAcc, baseAmt) });
      }

      // 發票賣方分類學習：手動選過的分類記住，下次同統編自動帶入。
      if (txObj.invoice_seller_id && entryMode.value === "expense" && newTx.subAccount) {
        if (!data.invoice_seller_categories || typeof data.invoice_seller_categories !== "object") data.invoice_seller_categories = {};
        data.invoice_seller_categories[txObj.invoice_seller_id] = newTx.subAccount;
      }
      if (newTx.recurringId && ["expense", "income", "transfer"].includes(entryMode.value)) txObj.recurring_id = newTx.recurringId;
      applySavingsGoalContributions(txObj, baseAmt);
      txObj.updated_at = Date.now();
      data.transactions.unshift(txObj);
      try { const lastAcc = entryMode.value === "transfer" ? newTx.fromAcc : newTx.paymentAcc; if (lastAcc) localStorage.setItem("kadu_last_entry_account", lastAcc); } catch (e) {}
      try { if (!localStorage.getItem("kadu_first_entry_date")) localStorage.setItem("kadu_first_entry_date", newTx.date || getLocalISODate()); } catch (e) {}
      newTx.amount = null;
      newTx.desc = "";
      newTx.isReimbursement = false;
      newTx.receiptImage = null;
      newTx.receiptImageId = null; // 補上清空 ID
      newTx.invoiceSellerId = "";
      newTx.currency = "TWD";
      newTx.shares = null;
      newTx.price = null;
      newTx.fee = null;
      newTx.tax = null;
      newTx.loanId = "";
      newTx.loanRepayType = "principal_interest";
      newTx.manualSymbol = "";
      newTx.manualName = "";
      newTx.investCurrency = "TWD";
      persistWithFeedback();
      if (isSimpleUndoTx(txObj)) offerUndo({ kind: "created", tx: cloneForUndo(txObj), label: "已記帳" });
      highlightedTxId.value = txObj.id;
      historyFilter.keyword = ""; historyFilter.accountId = ""; historyFilter.investSymbol = "";
      historyFilter.dateFrom = ""; historyFilter.dateTo = ""; historyFilter.category = "";
      historyFilter.filterAccountId = ""; historyFilter.amountMin = ""; historyFilter.amountMax = "";
      historyFilter.scope = "all";
      { const idx = sortedTransactions.value.findIndex((tx) => tx && tx.id === txObj.id); historyDisplayLimit.value = Math.max(50, idx + 1); }
      changeTab("history");
      setTimeout(() => { const el = document.getElementById("tx-" + txObj.id); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" }); }, 80);
      setTimeout(() => { if (highlightedTxId.value === txObj.id) highlightedTxId.value = ""; }, 4000);
    };

    const switchBook = async (targetId) => {
      if (encryptedBackupLocked.value || !dataLoaded.value || !hasPinSession()) {
        return showAppAlert("⚠️ 本機加密備份尚未解鎖，已取消切換帳本，避免覆寫原備份。");
      }
      let newId = currentBookId.value;
      if (targetId && targetId.target && targetId.target.value) {
        newId = targetId.target.value;
      } else if (typeof targetId === "string") {
        newId = targetId;
      }
      let oldId = settings.currentBookId || currentBookId.value || "default";
      if (!newId || newId === oldId) return;

      // 先讀取並解密目標帳本；失敗時保留目前帳本與設定，絕不先清空或寫入空白資料。
      let backup = await StorageDB.get("ledger_backup_" + newId);
      if (!backup) backup = localStorage.getItem("ledger_backup_" + newId);
      let targetData = null;
      if (backup) {
        let decryptedStr = backup;
        if (isAdvancedEncryption() || isEncryptedBackup(backup)) {
          decryptedStr = await decryptBookData(backup);
        }
        if (!decryptedStr) {
          return showAppAlert(CryptoUtils.isUnsupportedEncryptedPayload(backup)
            ? "⚠️ 目標帳本是本版不支援的舊版加密格式，已保留目前帳本與原備份。可刪除該測試帳本，或重置後匯入 JSON。"
            : "⚠️ 目標帳本備份無法解密，已保留目前帳本與原備份。請確認 PIN 或使用救援碼。");
        }
        try {
          targetData = JSON.parse(decryptedStr);
        } catch (e) {
          return showAppAlert("⚠️ 目標帳本備份格式異常，已保留目前帳本與原備份。");
        }
      }

      let oldDataStr = JSON.stringify(data);
      if (isAdvancedEncryption()) oldDataStr = await encryptBookData(oldDataStr);
      await StorageDB.set("ledger_backup_" + oldId, oldDataStr);

      currentBookId.value = newId;
      settings.currentBookId = newId;
      saveSettings(false);
      resetData();
      if (targetData) Object.assign(data, sanitizePrototypeKeys(targetData));
      else data.version = "6.4.0";
      dataLoaded.value = true;
      encryptedBackupLocked.value = false;

      if (typeof setupDefaultData === "function")
        setupDefaultData(data, typeof DEFAULT_CATEGORIES !== "undefined" ? DEFAULT_CATEGORIES : {});
      migrateLegacyData();
      runAutoTasks();
      setHistoryToCurrentMonth();
      isDrawerOpen.value = false;
      if (expenseChartInstance.value) { expenseChartInstance.value.destroy(); expenseChartInstance.value = null; }
      if (assetChartInstance.value) { assetChartInstance.value.destroy(); assetChartInstance.value = null; }
      if (netWorthChartInstance.value) { netWorthChartInstance.value.destroy(); netWorthChartInstance.value = null; }
      if (["dashboard", "reports", "budget", "group_split"].includes(activeTab.value)) updateCharts();
      autoBackup(false);
      showSaveToast("已切換至：" + activeBookName.value);
    };

    const createNewBook = () => {
      if (encryptedBackupLocked.value || !dataLoaded.value)
        return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能建立或切換帳本。");
      showNewBookModal.value = true;
    };

    const submitNewBook = () => {
      if (encryptedBackupLocked.value || !dataLoaded.value)
        return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能建立或切換帳本。");
      const bookName = String(newBookName.value || "").trim();
      if (!bookName) return showAppAlert("請輸入帳本名稱");
      if ((settings.booksIndex || []).some((b) => b && String(b.name || "").trim().toLowerCase() === bookName.toLowerCase()))
        return showAppAlert("已有相同名稱的帳本，請改用不同名稱");
      newBookName.value = bookName;
      let newId = makeUniqueId("book_");
      settings.booksIndex.push({ id: newId, name: newBookName.value });
      // 【修復核心】：建立帳本後立刻將 settings 儲存至本機，確保網頁重整不遺失
      saveSettings(false);
      switchBook(newId);
      newBookName.value = "";
      showNewBookModal.value = false;
    };

    const deleteBook = async (targetId) => {
      if (encryptedBackupLocked.value || !dataLoaded.value)
        return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能刪除帳本。");
      if (settings.booksIndex.length <= 1) {
        return showAppAlert("系統至少須保留一個帳本，無法刪除！");
      }
      if (
        !await showAppConfirm("確定要永久刪除此帳本及其所有本機儲存紀錄？此操作無法復原！\n\n注意：Google Drive 上的備份檔不會自動刪除，如需刪除請到 Drive 手動處理；本機收據圖片會一併清除。")
      )
        return;

      // 清除此帳本引用的本機收據圖片（目前帳本可直接取得；其他帳本盡力解析備份）
      try {
        const collectImgIds = (obj) => ((obj && obj.transactions) || []).map((tx) => tx && tx.receipt_image_id).filter(Boolean);
        let imgIds = targetId === currentBookId.value ? collectImgIds(data) : [];
        if (!imgIds.length && typeof StorageDB !== "undefined" && StorageDB.get) {
          StorageDB.get("ledger_backup_" + targetId).then((raw) => {
            try { collectImgIds(typeof raw === "string" ? JSON.parse(raw) : raw).forEach((id) => StorageDB.removeImg(id).catch(() => {})); } catch (e) {}
          }).catch(() => {});
        }
        imgIds.forEach((id) => { if (StorageDB.removeImg) StorageDB.removeImg(id).catch(() => {}); });
      } catch (e) {}
      // 同步刪除 IndexedDB 裡面的備份
      if (typeof StorageDB !== "undefined" && StorageDB.remove) {
        StorageDB.remove("ledger_backup_" + targetId);
      }
      localStorage.removeItem("ledger_backup_" + targetId);

      settings.booksIndex = settings.booksIndex.filter((b) => b && b.id !== targetId,); if (settings.fileIds && typeof settings.fileIds === 'object') delete settings.fileIds[targetId]; if (settings.fileIdBookId === targetId) { settings.fileId = ''; settings.fileIdBookId = ''; }

      if (targetId === currentBookId.value) {
        // 【修復核心】：若刪除的是「正在使用」的帳本，直接設定回預設帳本並「強制重新整理」，避免觸發 switchBook 錯把被刪除的記憶體資料寫回新帳本
        const fallbackBookId = settings.booksIndex[0].id; currentBookId.value = fallbackBookId; settings.currentBookId = fallbackBookId; saveSettings(false); window.location.reload(true);
      } else {
        saveSettings(false);
        showAppAlert("✅ 帳本刪除成功");
      }
    };

    const rolloverPreview = computed(() => {
      let cutoff = rolloverDate.value || "";
      let oldTxs = cutoff ? (data.transactions || []).filter((tx) => tx && tx.date <= cutoff) : [];
      let scopes = {};
      oldTxs.forEach((tx) => { let sc = tx.scope || "personal"; scopes[sc] = (scopes[sc] || 0) + 1; });
      let otherCount = Object.keys(scopes)
        .filter((scope) => scope !== "personal" && scope !== "family")
        .reduce((sum, scope) => sum + scopes[scope], 0);
      const yearCounts = {};
      oldTxs.forEach((tx) => { const y = String(tx.date || "").slice(0,4) || "未定年份"; yearCounts[y] = (yearCounts[y] || 0) + 1; });
      const archiveYears = Object.keys(yearCounts).sort().map((y) => y + " 年 " + yearCounts[y] + " 筆").join("、");
      const endedSplitCount = cutoff ? (data.split_projects || []).filter((proj) => proj && proj.is_settled && (data.split_records || []).filter((r) => r && r.project_id === proj.id).every((r) => !r.date || r.date <= cutoff)).length : 0;
      const endedPersonalCount = cutoff ? (data.project_budgets || []).filter((p) => p && (p.archived_at || (p.endDate && p.endDate !== "2099-12-31" && p.endDate < getLocalISODate())) && p.endDate && p.endDate <= cutoff).length : 0;
      return {
        archiveYears: archiveYears,
        endedSplitCount: endedSplitCount,
        endedPersonalCount: endedPersonalCount,
        cutoff: cutoff,
        removeCount: oldTxs.length,
        remainCount: (data.transactions || []).length - oldTxs.length,
        personalCount: scopes.personal || 0,
        familyCount: scopes.family || 0,
        otherCount: otherCount,
        isFuture: !!cutoff && cutoff > getLocalISODate(),
        removesAll: oldTxs.length > 0 && oldTxs.length === (data.transactions || []).length,
      };
    });

    const openRolloverModal = () => {
      // 預設保留最近 2 年明細：基準日為 2 年前的昨天（含）以前封存。
      let d = new Date();
      let cutoff = new Date(d.getFullYear() - 2, d.getMonth(), d.getDate() - 1);
      rolloverDate.value =
        typeof getLocalISODate === "function"
          ? getLocalISODate(cutoff)
          : cutoff.toISOString().split("T")[0];
      hasDownloadedBackup.value = false;
      showRolloverModal.value = true;
    };

     const downloadBackupForRollover = async () => {
hasDownloadedBackup.value = !!(await exportData());
};

    const executeRollover = async () => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能執行封存。");
      if ((data.transactions || []).some((tx) => tx && tx.rollover_overlap_conflict))
        return showAppAlert("⚠️ 偵測到兩台裝置封存來源部分重疊，共同明細可能重複計算。已阻擋再次封存，請先匯出 JSON 備份，停用第二台裝置記帳，並以單一裝置的正確備份還原後再處理。");
      if (!hasDownloadedBackup.value) return showAppAlert("請先下載備份檔！");
      if (!rolloverDate.value) return showAppAlert("請選擇切帳基準日！");
      const cutoffDate = rolloverDate.value;
      if (cutoffDate >= getLocalISODate())
        return showAppAlert("切帳基準日必須早於今天，避免建立未來日期的期初結轉，已取消封存。");
      const oldTxs = data.transactions.filter((tx) => tx && tx.date <= cutoffDate);
      const newTxs = data.transactions.filter((tx) => tx && tx.date > cutoffDate);
      if (oldTxs.length === 0) return showAppAlert("該日期前沒有任何明細可結轉！");
      let preview = rolloverPreview.value;
      let warning = "將刪除 " + cutoffDate + "（含）以前 " + oldTxs.length + " 筆明細（個人 " + preview.personalCount + " 筆、家庭 " + preview.familyCount + " 筆" + (preview.otherCount ? "、其他歸屬 " + preview.otherCount + " 筆" : "") + "），保留 " + newTxs.length + " 筆，並依歸屬分別建立期初結轉。帳戶餘額與淨值應保持不變。";
      if (preview.archiveYears) warning += "\n封存年份：" + preview.archiveYears + "。";
      if (preview.endedSplitCount || preview.endedPersonalCount) warning += "\n另清除已結束專案：分帳 " + preview.endedSplitCount + " 個、個人 " + preview.endedPersonalCount + " 個。";
      warning += "\n請確認已下載 JSON 備份，清除後無法自動還原。";
      if (preview.removesAll)
        warning += "\n\n⚠️ 這會刪除全部歷史明細，只留下期初結轉。";
      if (!await showAppConfirm(warning + "\n\n確定執行？")) return;

      // 結轉前攔截歷史配息：明確標的固化至 base_dividend（含已賣出標的）；
      // 無標的或標的已刪除者封存於 archived_dividends_by_symbol，不誤歸其他股票也不遺失。
      if (!data.archived_dividends_by_symbol) data.archived_dividends_by_symbol = {};
      if (!data.archived_dividend_meta_by_symbol) data.archived_dividend_meta_by_symbol = {};
      oldTxs.forEach((tx) => {
        if (!tx || tx.is_refunded || tx.is_refund) return;
        let divAmount = 0;
        (tx.credits || []).forEach((c) => {
          if (c && c.account_id === "4202") divAmount += Number(c.amount) || 0;
        });
        if (divAmount <= 0) return;
        let targetInv = tx.invest_symbol
          ? (data.investments || []).find((i) => i && i.symbol === tx.invest_symbol)
          : null;
        if (targetInv) {
          targetInv.base_dividend = (Number(targetInv.base_dividend) || 0) + divAmount;
          targetInv.archived_dividend_total = Number(targetInv.base_dividend) || 0;
          if (tx.date && (!targetInv.dividend_start_date || tx.date < targetInv.dividend_start_date)) targetInv.dividend_start_date = tx.date;
        } else {
          const key = tx.invest_symbol || "__no_symbol__";
          data.archived_dividends_by_symbol[key] =
            (Number(data.archived_dividends_by_symbol[key]) || 0) + divAmount;
          const meta = data.archived_dividend_meta_by_symbol[key] || (data.archived_dividend_meta_by_symbol[key] = { start_date: "", total: 0 });
          if (tx.date && (!meta.start_date || tx.date < meta.start_date)) meta.start_date = tx.date;
          meta.total = Number(data.archived_dividends_by_symbol[key]) || 0;
        }
      });

      if (!data.archived_realized_by_symbol) data.archived_realized_by_symbol = {};
      (data.investments || []).forEach((inv) => {
        if (!inv || !inv.symbol) return;
        let postDelta = 0;
        newTxs.forEach((tx) => {
          if (!tx || tx.invest_symbol !== inv.symbol) return;
          if (["buy", "init", "stock_dividend"].includes(tx.invest_action)) postDelta += Number(tx.invest_shares) || 0;
          if (tx.invest_action === "sell") postDelta -= Number(tx.invest_shares) || 0;
        });
        inv.div_history_cutoff = cutoffDate;
        inv.div_base_shares = Math.max(0, (Number(inv.shares) || 0) - postDelta);
        inv.div_backfilled_after_cutoff = 0;
      });
      oldTxs.forEach((tx) => {
        if (!tx || tx.invest_action !== "sell" || tx.is_refunded || tx.is_refund) return;
        let gain = 0;
        (tx.credits || []).forEach((c) => { if (c && c.account_id === "4201") gain += Number(c.amount) || 0; });
        (tx.debits || []).forEach((d) => { if (d && d.account_id === "4201") gain -= Number(d.amount) || 0; });
        let soldCost = Number(tx.invest_cost_value) || 0;
        let targetInv = tx.invest_symbol
          ? (data.investments || []).find((i) => i && i.symbol === tx.invest_symbol)
          : null;
        if (targetInv) {
          targetInv.base_realized_gain = (Number(targetInv.base_realized_gain) || 0) + gain;
          targetInv.base_sold_cost = (Number(targetInv.base_sold_cost) || 0) + soldCost;
        } else {
          const key = tx.invest_symbol || "__no_symbol__";
          let archived = data.archived_realized_by_symbol[key] || { gain: 0, sold_cost: 0 };
          archived.gain = (Number(archived.gain) || 0) + gain;
          archived.sold_cost = (Number(archived.sold_cost) || 0) + soldCost;
          data.archived_realized_by_symbol[key] = archived;
        }
      });

      // 固定資產：把被結轉折舊明細的淨額固化為基期累計折舊，處分帳面價值與後續折舊上限才正確。
      (data.fixed_assets || []).forEach((fa) => {
        if (!fa) return;
        let depNet = 0;
        oldTxs.forEach((tx) => {
          if (!tx || tx.asset_id !== fa.id || tx.is_refunded || tx.is_refund) return;
          (tx.credits || []).forEach((c) => {
            if (c && c.account_id === fa.accumulated_dep_account_id) depNet += Number(c.amount) || 0;
          });
          (tx.debits || []).forEach((d) => {
            if (d && d.account_id === fa.accumulated_dep_account_id) depNet -= Number(d.amount) || 0;
          });
        });
        if (depNet !== 0) {
          fa.base_accumulated_depreciation = Math.max(
            0,
            Math.min(Number(fa.original_cost) || Infinity, (Number(fa.base_accumulated_depreciation) || 0) + depNet),
          );
        }
      });

      (data.loans || []).forEach((loan) => {
        if (!loan) return;
        const info = getLoanBalanceInfo(loan);
        loan.archived_initial_principal = Math.max(Number(loan.archived_initial_principal) || 0, info.initial);
        loan.archived_repaid_principal = Math.max(Number(loan.archived_repaid_principal) || 0, info.repaidPrincipal);
      });
      // 依 scope 分別彙總資產／負債原幣餘額；權益以 TWD 換算後平衡。
      let scopes = {};
      oldTxs.forEach((tx) => {
        let scope = tx.scope || "personal";
        if (!scopes[scope]) scopes[scope] = {};
        (tx.debits || []).forEach((d) => {
          if (d && d.account_id) scopes[scope][d.account_id] = (scopes[scope][d.account_id] || 0) + (Number(d.amount) || 0);
        });
        (tx.credits || []).forEach((c) => {
          if (c && c.account_id) scopes[scope][c.account_id] = (scopes[scope][c.account_id] || 0) - (Number(c.amount) || 0);
        });
      });

      let [y, m, d_str] = cutoffDate.split("-");
      let nd = new Date(Number(y), Number(m) - 1, Number(d_str));
      nd.setDate(nd.getDate() + 1);
      let nextDayStr = typeof getLocalISODate === "function"
        ? getLocalISODate(nd)
        : `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, "0")}-${String(nd.getDate()).padStart(2, "0")}`;

      let rolloverTxs = [];
      Object.keys(scopes).sort().forEach((scope, scopeIdx) => {
        let debits = [];
        let credits = [];
        let equityBase = 0;
        (data.accounts || []).forEach((acc) => {
          if (!acc || (acc.type !== "Asset" && acc.type !== "Liability")) return;
          let bal = scopes[scope][acc.id] || 0;
          if (Math.abs(bal) < 0.005) return;
          if (bal > 0) debits.push({ account_id: acc.id, amount: bal });
          else credits.push({ account_id: acc.id, amount: Math.abs(bal) });
          equityBase += baseAmountForAccount(acc.id, bal);
        });
        equityBase = Math.round(equityBase * 100) / 100;
        const creditStatements = [];
        if (typeof getCreditCardCycle === "function") {
          (data.accounts || []).forEach((acc) => {
            if (!acc || acc.type !== "Liability" || !acc.billing_day) return;
            const scopedTxs = (data.transactions || []).filter((tx) => tx && (tx.scope || "personal") === scope);
            const cycle = getCreditCardCycle(acc, scopedTxs, data.accounts || [], cutoffDate);
            if (cycle && (cycle.statementAmount > 0 || cycle.paidAmount > 0)) {
              creditStatements.push({
                account_id: acc.id,
                close_date: cycle.closeDate,
                statement_amount: cycle.statementAmount,
                paid_amount: cycle.paidAmount,
              });
            }
          });
        }
        if (equityBase > 0) credits.push({ account_id: "3101", amount: equityBase });
        if (equityBase < 0) debits.push({ account_id: "3101", amount: Math.abs(equityBase) });
        if (debits.length === 0 && credits.length === 0) return;
        const sourceIdSet = new Set();
        oldTxs
          .filter((tx) => tx && (tx.scope || "personal") === scope && tx.id)
          .forEach((tx) => {
            sourceIdSet.add(tx.id);
            // 巢狀瘦身：展開先前結轉的來源，避免與另一台裝置的原始來源集合無法比對子集。
            if (Array.isArray(tx.rollover_source_ids))
              tx.rollover_source_ids.forEach((id) => sourceIdSet.add(id));
          });
        const sourceIds = Array.from(sourceIdSet).sort();
        let hash1 = 2166136261, hash2 = 42424242;
        sourceIds.join("|").split("").forEach((ch) => {
          let code = ch.charCodeAt(0);
          hash1 = Math.imul(hash1 ^ code, 16777619);
          hash2 = Math.imul(hash2 ^ code, 1597334677);
        });
        const sourceHash = (hash1 >>> 0).toString(16).padStart(8, "0") + (hash2 >>> 0).toString(16).padStart(8, "0");
        rolloverTxs.push({
          id: "tx_rollover_" + cutoffDate + "_" + scope + "_" + sourceHash,
          date: nextDayStr,
          scope: scope,
          desc: `[系統結轉] ${cutoffDate} 前歷史資料合併（${scope === "family" ? "家庭" : "個人"}）`,
          tags: ["系統結轉"],
          debits: debits,
          credits: credits,
          auto_generated: true,
          is_rollover_opening: true,
          rollover_cutoff: cutoffDate,
          rollover_source_ids: sourceIds,
          rollover_source_hash: sourceHash,
          rollover_credit_statements: creditStatements,
          updated_at: Date.now(),
        });
      });

      // 墓碑：所有被刪除明細都記錄，合併／匯入／雲端同步不得復活。
      if (!data.deleted_ids) data.deleted_ids = [];
      let deletedSet = new Set(data.deleted_ids);
      oldTxs.forEach((tx) => {
        if (tx && tx.id) deletedSet.add(tx.id);
        if (tx && tx.receipt_image_id && typeof StorageDB !== "undefined" && StorageDB.removeImg)
          StorageDB.removeImg(tx.receipt_image_id).catch(() => {});
      });
      data.deleted_ids = Array.from(deletedSet);

      // 已結算分帳專案：代墊全在切帳日（含）以前者隨封存一併清除（墓碑防復活），進行中專案保留。
      const archivedSplitIds = new Set();
      (data.split_projects || []).forEach((proj) => {
        if (!proj || !proj.is_settled) return;
        const recs = (data.split_records || []).filter((r) => r && r.project_id === proj.id);
        if (recs.every((r) => !r.date || r.date <= cutoffDate)) archivedSplitIds.add(proj.id);
      });
      if (archivedSplitIds.size) {
        (data.split_records || []).forEach((r) => { if (r && archivedSplitIds.has(r.project_id) && r.id) deletedSet.add(r.id); });
        archivedSplitIds.forEach((id) => deletedSet.add(id));
        data.deleted_ids = Array.from(deletedSet);
        data.split_records = (data.split_records || []).filter((r) => !(r && archivedSplitIds.has(r.project_id)));
        data.split_projects = (data.split_projects || []).filter((p) => !(p && archivedSplitIds.has(p.id)));
        if (archivedSplitIds.has(activeSplitProjectId.value)) activeSplitProjectId.value = "";
      }

      const archivedPersonalIds = new Set((data.project_budgets || []).filter((p) => p && (p.archived_at || (p.endDate && p.endDate !== "2099-12-31" && p.endDate < getLocalISODate())) && p.endDate && p.endDate <= cutoffDate).map((p) => p.id));
      if (archivedPersonalIds.size) {
        archivedPersonalIds.forEach((id) => deletedSet.add(id));
        data.deleted_ids = Array.from(deletedSet);
        data.project_budgets = (data.project_budgets || []).filter((p) => !(p && archivedPersonalIds.has(p.id)));
      }
      data.transactions = rolloverTxs.concat(newTxs);
      data.transactions.sort((a, b) => {
        let d1 = a && a.date ? a.date : "";
        let d2 = b && b.date ? b.date : "";
        if (d1 !== d2) return d1 < d2 ? 1 : -1;
        let id1 = a && a.id ? a.id : "";
        let id2 = b && b.id ? b.id : "";
        return id2.localeCompare(id1);
      });
      showRolloverModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert(`✅ 結轉成功！已清除 ${cutoffDate} (含) 之前的 ${oldTxs.length} 筆歷史明細，並建立 ${rolloverTxs.length} 筆個人與家庭期初結轉。` + (archivedSplitIds.size ? `另清除 ${archivedSplitIds.size} 個已結算分帳專案。` : "") + (archivedPersonalIds.size ? `另清除 ${archivedPersonalIds.size} 個已結束個人專案。` : ""));
    };
    const submitNewAssetAccount = () => {
      const accountName = String(newAssetAcc.name || "").trim();
      if (!accountName) return showAppAlert("請輸入帳戶名稱");
      if ((data.accounts || []).some((a) => a && String(a.name || "").trim().toLowerCase() === accountName.toLowerCase()))
        return showAppAlert("已有相同名稱的帳戶或科目，請改用不同名稱");
      newAssetAcc.name = accountName;
      if (newAssetAcc.billingDay !== null && newAssetAcc.billingDay !== "" && newAssetAcc.billingDay !== undefined &&
          (!Number.isInteger(Number(newAssetAcc.billingDay)) || Number(newAssetAcc.billingDay) < 1 || Number(newAssetAcc.billingDay) > 31))
        return showAppAlert("結帳日必須是 1 到 31 的整數");
      if (newAssetAcc.paymentDueDay &&
          (!Number.isInteger(Number(newAssetAcc.paymentDueDay)) || Number(newAssetAcc.paymentDueDay) < 1 || Number(newAssetAcc.paymentDueDay) > 31))
        return showAppAlert("繳款日必須是 1 到 31 的整數");
      let finalType =
        newAssetAcc.name.includes("信用卡") ||
        newAssetAcc.name.includes("欠款") ||
        newAssetAcc.name.includes("貸款")
          ? "Liability"
          : newAssetAcc.type || "Asset";
      if (Number(newAssetAcc.initBalance) > 0 && !requireCurrencyRates([newAssetAcc.currency])) return;
      const newId =
        makeUniqueId(finalType === "Liability" ? "liab_" : "asset_");
      let finalIcon =
        newAssetAcc.icon || (finalType === "Liability" ? "💳" : "🏦");

      data.accounts.push({
        id: newId,
        name: newAssetAcc.name,
        type: finalType,
        currency: newAssetAcc.currency,
        is_hidden: false,
        icon: finalIcon,
        billing_day: finalType === "Liability" ? newAssetAcc.billingDay : null,
        payment_due_day:
          finalType === "Liability" && newAssetAcc.paymentDueDay
            ? Number(newAssetAcc.paymentDueDay)
            : null,
      });

      if (newAssetAcc.initBalance && newAssetAcc.initBalance > 0) {
        if (finalType === "Asset") {
          data.transactions.unshift({
            id: makeUniqueId("tx_init_"),
            date: getLocalISODate(),
            scope: "personal",
            desc: `期初餘額: ${newAssetAcc.name}`,
            debits: [{ account_id: newId, amount: newAssetAcc.initBalance }],
            credits: [{ account_id: "3101", amount: baseAmountForAccount(newId, newAssetAcc.initBalance) }],
          });
        } else {
          data.transactions.unshift({
            id: makeUniqueId("tx_init_"),
            date: getLocalISODate(),
            scope: "personal",
            desc: `期初欠款: ${newAssetAcc.name}`,
            debits: [{ account_id: "3101", amount: baseAmountForAccount(newId, newAssetAcc.initBalance) }],
            credits: [{ account_id: newId, amount: newAssetAcc.initBalance }],
          });
        }
      }
      newAssetAcc.name = "";
      newAssetAcc.type = "Asset";
      newAssetAcc.initBalance = null;
      newAssetAcc.currency = "TWD";
      showAddAccountModal.value = false;
      autoBackup(true, true);
      updateCharts();
      refreshIcons();
      showAppAlert("✅ 帳戶建立成功！");
      newAssetAcc.icon = "";
      newAssetAcc.billingDay = 1;
      newAssetAcc.paymentDueDay = null;
    };

    const openEditModal = (tx) => {
      resetSwipeRows(null);
      if (
        !tx ||
        tx.is_refunded ||
        tx.is_refund ||
        tx.is_reimbursed ||
        tx.auto_generated
      )
        return showAppAlert("特殊狀態明細無法直接編輯。");
      if (String(tx.id || "").startsWith("tx_gsp_") || tx.split_project_id) return showAppAlert("已結算分帳明細不可直接編輯，請先到分帳專案解除結算。");
      if (tx.loan_init_id) return showAppAlert("貸款建立明細不可直接編輯，避免負債與還款紀錄脫節。");

      editingTx.id = tx.id;
      editingTx.date = tx.date;

      // [修改] 將隱藏的標籤陣列重新組合回摘要文字框中，讓使用者可以編輯
      let cleanDesc = getTxDesc(tx).replace(/#\S+/g, "").trim();
      editingTx.desc = cleanDesc;
      editingTx.tags = (tx.tags || []).map((t) => String(t).replace(/#/g, "").trim()).filter(Boolean).join(" ");
      editingTx.receiptImageId = tx.receipt_image_id || null;
      editingTx.receiptRemoved = false;

      if (tx.invest_action === "stock_dividend") {
        editingTx.amount = Number(tx.invest_shares) || 0;
      } else if (tx.invest_action === "sell") {
        const paymentBase = (tx.debits || []).reduce((sum, entry) => {
          const acc = (data.accounts || []).find((a) => a && a.id === entry.account_id);
          return acc && (acc.type === "Asset" || acc.type === "Liability") ? sum + txEntryBaseAmount(entry) : sum;
        }, 0);
        editingTx.amount = Math.round(paymentBase * 100) / 100;
      } else {
        editingTx.amount = txBaseAmount(tx);
      }
      editingTx.scope = tx.scope || "personal";
      editingTx.investAction = tx.invest_action || "";
      editingTx.debitAcc =
        tx.debits && tx.debits[0] ? tx.debits[0].account_id : "";
      editingTx.creditAcc =
        tx.credits && tx.credits[0] ? tx.credits[0].account_id : "";
      editTxModal.value = true;
    };

    const saveEditTx = () => {
      if (!isValidDateString(editingTx.date)) return showAppAlert("日期無效，請重新選擇日期");
      let tx = data.transactions.find((t) => t && t.id === editingTx.id);
      if (!tx) return;
      if (String(tx.id || "").startsWith("tx_gsp_") || tx.split_project_id) return showAppAlert("已結算分帳明細不可直接編輯，請先解除結算。");
      if (tx.loan_init_id) return showAppAlert("貸款建立明細不可直接編輯。");
      const isStockDividendEdit = tx.invest_action === "stock_dividend";
      if (!isFinite(Number(editingTx.amount)) || Number(editingTx.amount) < 0 || (!isStockDividendEdit && tx.invest_action !== "sell" && Number(editingTx.amount) <= 0) || (isStockDividendEdit && Number(editingTx.amount) <= 0))
        return showAppAlert(isStockDividendEdit ? "配股股數必須大於 0" : "金額不可為負數");
      let newBaseAmt = Number(editingTx.amount) || 0;
      let refundedAmt = Number(tx.refunded_amount) || 0;
      let reimbursedAmt = Number(tx.reimbursed_amount) || 0;
      if (!isStockDividendEdit && newBaseAmt + 0.005 < refundedAmt)
        return showAppAlert("編輯後金額不可低於已退款金額 " + refundedAmt);
      if (!isStockDividendEdit && newBaseAmt + 0.005 < reimbursedAmt)
        return showAppAlert("編輯後金額不可低於已報銷金額 " + reimbursedAmt);
      if ((refundedAmt > 0 || reimbursedAmt > 0) &&
          ((editingTx.scope && editingTx.scope !== tx.scope) ||
           (tx.debits && tx.debits.length === 1 && editingTx.debitAcc && editingTx.debitAcc !== tx.debits[0].account_id)))
        return showAppAlert("已有退款／報銷的明細不可直接變更歸屬或支出科目，請先刪除退款／報銷紀錄");

      const oldContributions = Array.isArray(tx.savings_goal_contributions)
        ? JSON.parse(JSON.stringify(tx.savings_goal_contributions)) : null;
      const oldInvestDerived = (() => {
        if (!tx.invest_symbol) return null;
        let shares = 0, cost = 0;
        (data.transactions || []).forEach((item) => {
          if (!item || item.invest_symbol !== tx.invest_symbol) return;
          let sh = Number(item.invest_shares) || 0;
          let co = Number(item.invest_cost_value) || 0;
          if (item.invest_action === "buy" || item.invest_action === "init") { shares += sh; cost += co; }
          else if (item.invest_action === "stock_dividend") shares += sh;
          else if (item.invest_action === "sell") { shares -= sh; cost -= co; }
        });
        return { shares: shares, cost: cost };
      })();

      tx.date = editingTx.date;
      let extractedTags = [];
      let tagMatches = (editingTx.desc || "").match(/#\S+/g);
      if (tagMatches) extractedTags = tagMatches.map((t) => t.substring(1));
      String(editingTx.tags || "").split(/[\s,，]+/).forEach((t) => {
        const clean = t.replace(/#/g, "").trim();
        if (clean && !extractedTags.includes(clean)) extractedTags.push(clean);
      });
      const baseDesc = (editingTx.desc || "").replace(/#\S+/g, "").trim();
      tx.desc = (baseDesc + (extractedTags.length ? (baseDesc ? " " : "") + extractedTags.map((t) => "#" + t).join(" ") : "")).trim();
      if (editingTx.receiptRemoved || (editingTx.receiptImageId && editingTx.receiptImageId !== tx.receipt_image_id)) {
        if (tx.receipt_image_id && typeof StorageDB !== "undefined" && StorageDB.removeImg)
          StorageDB.removeImg(tx.receipt_image_id).catch(() => {});
      }
      tx.receipt_image_id = editingTx.receiptRemoved ? null : (editingTx.receiptImageId || tx.receipt_image_id || null);
      if (editingTx.receiptRemoved) tx.receipt_image = null;
       tx.tags = extractedTags;
if (extractedTags.length) {
if (!Array.isArray(data.custom_tags)) data.custom_tags = [];
extractedTags.forEach((tag) => {
const cleanTag = String(tag || "").replace(/#/g, "").trim();
if (cleanTag &&!data.custom_tags.includes(cleanTag)) {
clearDeletedKey("ctag:" + cleanTag);
data.custom_tags.push(cleanTag);
}
});
}
tx.scope = editingTx.scope;
      if (tx.debits && tx.debits.length === 1 && editingTx.debitAcc)
        tx.debits[0].account_id = editingTx.debitAcc;
      if (tx.credits && tx.credits.length === 1 && editingTx.creditAcc)
        tx.credits[0].account_id = editingTx.creditAcc;
      const scaleEntries = (entries) => {
        if (!entries || entries.length === 0) return;
        let oldBase = entries.reduce((sum, e) => sum + txEntryBaseAmount(e), 0);
        if (oldBase <= 0) {
          entries[0].amount = amountForAccount(entries[0].account_id, newBaseAmt);
          return;
        }
        let factor = newBaseAmt / oldBase;
        entries.forEach((e) => {
          e.amount = Math.round((Number(e.amount) || 0) * factor * 100) / 100;
        });
        let residual = Math.round((newBaseAmt - entries.reduce((sum, e) => sum + txEntryBaseAmount(e), 0)) * 100) / 100;
        if (Math.abs(residual) >= 0.01) {
          let target = entries.reduce((best, e) => txEntryBaseAmount(e) > txEntryBaseAmount(best) ? e : best, entries[0]);
          let acc = (data.accounts || []).find((a) => a && a.id === target.account_id);
          let rate = acc && (acc.type === "Asset" || acc.type === "Liability") ? investRate(acc.currency || "TWD") : 1;
          target.amount = Math.round(((Number(target.amount) || 0) + residual / rate) * 100) / 100;
        }
      };
      if (isStockDividendEdit) {
        tx.invest_shares = newBaseAmt;
        tx.invest_cost_value = 0;
        tx.debits = [];
        tx.credits = [];
      }
      let oldInvestCost = Number(tx.invest_cost_value) || 0;
      let oldInvestBase = txBaseAmount(tx);
      if (isStockDividendEdit) {
        // 配股只調整股數與庫存均價，不產生現金分錄。
      } else if (tx.invest_symbol && tx.invest_action === "sell") {
        // 賣出金額是成交淨額；成本由歷史平均成本重算，不隨售價等比縮放。
        let paymentEntry = (tx.debits || []).find((e) => {
          let a = (data.accounts || []).find((ac) => ac && ac.id === e.account_id);
          return a && (a.type === "Asset" || a.type === "Liability");
        }) || (tx.debits || [])[0];
        let otherDebitsBase = (tx.debits || []).filter((e) => e !== paymentEntry && e.account_id !== "4201")
          .reduce((sum, e) => sum + txEntryBaseAmount(e), 0);
        if (paymentEntry) paymentEntry.amount = amountForAccount(paymentEntry.account_id, Math.max(0, newBaseAmt - otherDebitsBase));
      } else if (tx.loan_id) {
        const interestEntry = (tx.debits || []).find((e) => e.account_id === "5103");
        const principalEntry = (tx.debits || []).find((e) => e.account_id !== "5103" && e.account_id !== "1104");
        const fixedInterest = interestEntry ? Number(interestEntry.amount) || 0 : 0;
        if (newBaseAmt < fixedInterest) return showAppAlert("還款總額不可低於當期利息 $" + fixedInterest);
        if (principalEntry) principalEntry.amount = Math.max(0, newBaseAmt - fixedInterest);
        tx.debits = (tx.debits || []).filter((e) => (Number(e.amount) || 0) > 0 || e.account_id === "5103");
        scaleEntries(tx.credits);
      } else {
        scaleEntries(tx.debits);
        scaleEntries(tx.credits);
        if (tx.invest_symbol && ["buy", "init"].includes(tx.invest_action) && oldInvestBase > 0)
          tx.invest_cost_value = Math.round(oldInvestCost * newBaseAmt / oldInvestBase * 100) / 100;
      }
      if (tx.invest_symbol && ["buy", "init", "sell", "stock_dividend"].includes(tx.invest_action)) {
        let inv = (data.investments || []).find((i) => i && i.symbol === tx.invest_symbol);
        if (inv && oldInvestDerived) {
          let baseShares = (Number(inv.shares) || 0) - oldInvestDerived.shares;
          let baseCost = (Number(inv.total_cost) || 0) - oldInvestDerived.cost;
          let shares = baseShares;
          let cost = baseCost;
          let symbolTxs = (data.transactions || [])
            .filter((item) => item && item.invest_symbol === tx.invest_symbol)
            .slice()
            .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || String(a.id || "").localeCompare(String(b.id || "")));
          symbolTxs.forEach((item) => {
            let sh = Number(item.invest_shares) || 0;
            if (item.invest_action === "buy" || item.invest_action === "init") {
              shares += sh; cost += Number(item.invest_cost_value) || 0;
            } else if (item.invest_action === "stock_dividend") {
              shares += sh;
            } else if (item.invest_action === "sell") {
              let avgCost = shares > 0 ? cost / shares : 0;
              let soldCost = Math.round(Math.min(cost, avgCost * Math.min(sh, Math.max(shares, 0))) * 100) / 100;
              item.invest_cost_value = soldCost;
              let proceedsBase = (item.debits || []).reduce((sum, e) => {
                if (e.account_id === "4201") return sum;
                const acc = (data.accounts || []).find((a) => a && a.id === e.account_id);
                return acc && (acc.type === "Asset" || acc.type === "Liability" || acc.type === "Expense") ? sum + txEntryBaseAmount(e) : sum;
              }, 0);
              let gain = Math.round((proceedsBase - soldCost) * 100) / 100;
              item.credits = (item.credits || []).filter((e) => e.account_id !== "1103" && e.account_id !== "4201");
              item.debits = (item.debits || []).filter((e) => e.account_id !== "4201");
              if (soldCost > 0) item.credits.push({ account_id: "1103", amount: soldCost });
              if (gain > 0) item.credits.push({ account_id: "4201", amount: gain });
              else if (gain < 0) item.debits.push({ account_id: "4201", amount: Math.abs(gain) });
              shares = Math.max(0, shares - sh);
              cost = Math.max(0, cost - soldCost);
              if (shares <= 0) cost = 0;
            }
          });
          inv.shares = Math.max(0, shares);
          inv.total_cost = inv.shares > 0 ? Math.max(0, Math.round(cost * 100) / 100) : 0;
          inv.updated_at = Date.now();
        }
      }
      // 儲蓄目標：依新標籤與新金額重算貢獻，差額同步到 goal.saved。
      {
        let debitTypes = (tx.debits || []).map((d) => {
          let acc = (data.accounts || []).find((a) => a && a.id === d.account_id);
          return acc ? acc.type : "";
        });
        let creditTypes = (tx.credits || []).map((c) => {
          let acc = (data.accounts || []).find((a) => a && a.id === c.account_id);
          return acc ? acc.type : "";
        });
        let eligible = !isStockDividendEdit && (debitTypes.includes("Expense") ||
          (debitTypes.includes("Asset") && !creditTypes.includes("Income")));
        let desired = [];
        if (eligible) {
          extractedTags.forEach((tag) => {
            let goal = (data.savings_goals || []).find((g) => g && (g.name === tag || g.tag === tag));
            if (goal && !desired.some((item) => item.id === goal.id))
              desired.push({ id: goal.id, amount: newBaseAmt });
          });
        }
        let oldMap = {};
        (oldContributions || []).forEach((item) => { oldMap[item.id] = (oldMap[item.id] || 0) + (Number(item.amount) || 0); });
        let rollbackMap = {};
        (data.transactions || []).forEach((item) => {
          if (item && item.is_refund && item.ref_tx_id === tx.id)
            (item.savings_goal_rollbacks || []).forEach((rb) => { rollbackMap[rb.id] = (rollbackMap[rb.id] || 0) + (Number(rb.amount) || 0); });
        });
        let desiredMap = {};
        desired.forEach((item) => { desiredMap[item.id] = item.amount; });
        Array.from(new Set([].concat(Object.keys(oldMap), Object.keys(desiredMap)))).forEach((id) => {
          let goal = (data.savings_goals || []).find((g) => g && g.id === id);
          if (!goal) return;
          let oldNet = Math.max(0, (oldMap[id] || 0) - (rollbackMap[id] || 0));
          let newNet = Math.max(0, (desiredMap[id] || 0) - (rollbackMap[id] || 0));
          goal.saved = Math.max(0, (Number(goal.saved) || 0) + newNet - oldNet);
        });
        if (oldContributions !== null || desired.length) tx.savings_goal_contributions = desired;
      }
      if (refundedAmt > 0) tx.is_refunded = newBaseAmt <= refundedAmt + 0.005;
      if (reimbursedAmt > 0) tx.is_reimbursed = newBaseAmt <= reimbursedAmt + 0.005;
      tx.updated_at = Date.now();
      editTxModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 明細修改成功");
    };

    const viewInstallmentDetails = (tx) => {
      if (tx && tx.inst_id) {
        let inst = data.installments.find((i) => i && i.id === tx.inst_id);
        if (inst) {
          selectedInstallment.value = inst;
          showInstallmentModal.value = true;
        }
      }
    };

    const openRefundModal = (tx) => {
      if (!tx) return;
      resetSwipeRows(null);
      activeRefundTx.value = tx;
      const expenseDebitTotal = (tx.debits || []).reduce((sum, d) => {
        let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
        return a && a.type === "Expense" ? sum + (Number(d.amount) || 0) : sum;
      }, 0);
      const originalAmt = expenseDebitTotal > 0 ? expenseDebitTotal : getDebitAmount(tx);
      const refundedAmt = Number(tx.refunded_amount) || 0;
      refundData.maxAmount = originalAmt - refundedAmt;
      refundData.amount = refundData.maxAmount;
      refundData.account =
        tx.credits && tx.credits[0] ? tx.credits[0].account_id : "";
      showRefundModal.value = true;
    };

    const closeRefundModal = () => {
      showRefundModal.value = false;
      activeRefundTx.value = null;
    };

    const submitRefund = () => {
      if (!activeRefundTx.value) return;
      if (refundData.amount <= 0 || refundData.amount > refundData.maxAmount)
        return showAppAlert("輸入金額無效或大於可退餘額");
      if (!refundData.account) return showAppAlert("請選擇退款入帳帳戶");
      let expenseEntries = (activeRefundTx.value.debits || []).filter((d) => {
        let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
        return a && a.type === "Expense" && Number(d.amount) > 0;
      });
      if (!expenseEntries.length && activeRefundTx.value.debits && activeRefundTx.value.debits[0])
        expenseEntries = [activeRefundTx.value.debits[0]];
      if (!expenseEntries.length) return showAppAlert("無法解析原始支出科目");
      let alreadyByAccount = {};
      (data.transactions || []).forEach((item) => {
        if (item && item.is_refund && item.ref_tx_id === activeRefundTx.value.id)
          (item.credits || []).forEach((c) => {
            alreadyByAccount[c.account_id] = (alreadyByAccount[c.account_id] || 0) + (Number(c.amount) || 0);
          });
      });
      let remainingEntries = expenseEntries.map((d) => ({
        account_id: d.account_id,
        remaining: Math.max(0, (Number(d.amount) || 0) - (alreadyByAccount[d.account_id] || 0)),
      })).filter((item) => item.remaining > 0);
      if (!remainingEntries.length) return showAppAlert("此明細已無可退餘額");
      let remainingTotal = remainingEntries.reduce((sum, item) => sum + item.remaining, 0);
      let allocated = 0;
      let refundCredits = remainingEntries.map((item, idx) => {
        let amount = idx === remainingEntries.length - 1
          ? Math.round((refundData.amount - allocated) * 100) / 100
          : Math.round(refundData.amount * item.remaining / remainingTotal * 100) / 100;
        amount = Math.min(item.remaining, Math.max(0, amount));
        allocated += amount;
        return { account_id: item.account_id, amount: amount };
      }).filter((item) => item.amount > 0);
      let residual = Math.round((refundData.amount - refundCredits.reduce((sum, item) => sum + item.amount, 0)) * 100) / 100;
      if (Math.abs(residual) >= 0.01 && refundCredits.length) {
        let target = refundCredits.reduce((best, item) => item.amount > best.amount ? item : best, refundCredits[0]);
        target.amount = Math.round((target.amount + residual) * 100) / 100;
      }

      let refundTx = {
        id: makeUniqueId("tx_refund_"),
        date: getLocalISODate(),
        scope: activeRefundTx.value.scope,
        desc: `[退款沖銷] ${activeRefundTx.value.desc || activeRefundTx.value.description || ""}`,
        debits: [{ account_id: refundData.account, amount: amountForAccount(refundData.account, refundData.amount) }],
        credits: refundCredits,
        is_refund: true,
        ref_tx_id: activeRefundTx.value.id,
        refund_amount: refundData.amount,
      };
      {
        let orig = activeRefundTx.value;
        let origAmt = (orig.debits || []).reduce((sum, d) => {
          let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
          return a && a.type === "Expense" ? sum + (Number(d.amount) || 0) : sum;
        }, 0) || getDebitAmount(orig);
        let ratio = origAmt > 0 ? Math.min(1, refundData.amount / origAmt) : 0;
        let contributions = Array.isArray(orig.savings_goal_contributions)
          ? orig.savings_goal_contributions
          : Array.from(new Map((orig.tags || []).map((tag) => {
              let g = (data.savings_goals || []).find((x) => x && (x.name === tag || x.tag === tag));
              return g ? [g.id, { id: g.id, amount: origAmt }] : null;
            }).filter(Boolean)).values());
        refundTx.savings_goal_rollbacks = contributions.map((item) => ({
          id: item.id,
          amount: Math.round((Number(item.amount) || 0) * ratio * 100) / 100,
        }));
        refundTx.savings_goal_rollbacks.forEach((item) => {
          let goal = (data.savings_goals || []).find((g) => g && g.id === item.id);
          if (goal) goal.saved = Math.max(0, (Number(goal.saved) || 0) - item.amount);
        });
      }
      data.transactions.unshift(refundTx);
      activeRefundTx.value.updated_at = Date.now();
      activeRefundTx.value.refunded_amount =
        (Number(activeRefundTx.value.refunded_amount) || 0) + refundData.amount;
      if (
        activeRefundTx.value.refunded_amount >=
        ((activeRefundTx.value.debits || []).reduce((sum, d) => {
          let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
          return a && a.type === "Expense" ? sum + (Number(d.amount) || 0) : sum;
        }, 0) || getDebitAmount(activeRefundTx.value))
      )
        activeRefundTx.value.is_refunded = true;
      closeRefundModal();
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 退款沖銷成功！");
    };

    const openReimburseModal = (tx) => {
      resetSwipeRows(null);
      activeReimburseTx.value = tx;
      reimburseData.account = "";
      reimburseData.originalAmount = receivableOriginalAmount(tx) || getDebitAmount(tx);
      reimburseData.maxAmount = receivableRemainingAmount(tx) || Math.max(0, getDebitAmount(tx) - (Number(tx.reimbursed_amount) || 0));
      reimburseData.amount = reimburseData.maxAmount;
      showReimburseModal.value = true;
    };
    const closeReimburseModal = () => {
      showReimburseModal.value = false;
      activeReimburseTx.value = null;
    };
    const submitReimburse = () => {
      if (!activeReimburseTx.value || !reimburseData.account)
        return showAppAlert("請選擇入帳帳戶");
      if (
        reimburseData.amount <= 0 ||
        reimburseData.amount > reimburseData.maxAmount
      )
        return showAppAlert("報銷金額無效或大於可報銷餘額");
      reimburseTx(
        activeReimburseTx.value,
        reimburseData.account,
        reimburseData.amount,
      );
      closeReimburseModal();
    };
    const reimburseTx = (tx, toAccountId, amount) => {
      if (!tx || !toAccountId || !amount) return;
      data.transactions.unshift({
        id: makeUniqueId("tx_reimb_"),
        date: getLocalISODate(),
        scope: tx.scope,
        desc: `[代墊報銷] ${tx.desc || tx.description || ""}`,
        debits: [{ account_id: toAccountId, amount: amountForAccount(toAccountId, amount) }],
        credits: [{ account_id: "1104", amount: amount }],
        ref_tx_id: tx.id,
      });
      tx.reimbursed_amount = (Number(tx.reimbursed_amount) || 0) + amount;
      if (tx.reimbursed_amount >= (receivableOriginalAmount(tx) || getDebitAmount(tx))) {
        tx.is_reimbursed = true;
      }
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 報銷沖銷成功！");
    };

    // ==========================================
    // [第三階段] Tombstone 刪除追蹤器
    // ==========================================
    const trackDeletion = (id) => {
      if (!id) return;
      if (!data.deleted_ids) data.deleted_ids = [];
      if (!data.deleted_ids.includes(id)) {
        data.deleted_ids.push(id);
        // 不截斷墓碑：截斷會讓瘦身／刪除明細在同步合併時復活重複計算。
      }
      if (!data.deleted_id_times || typeof data.deleted_id_times !== "object") data.deleted_id_times = {};
      data.deleted_id_times[id] = Date.now();
    };

    const trackDeletedKey = (key) => {
      if (!key) return;
      if (!Array.isArray(data.deleted_keys)) data.deleted_keys = [];
      if (!data.deleted_keys.includes(key)) data.deleted_keys.push(key);
      if (!data.deleted_key_times || typeof data.deleted_key_times !== "object") data.deleted_key_times = {};
      data.deleted_key_times[key] = Date.now();
    };
    const clearDeletedKey = (key) => {
      if (!key) return;
      if (Array.isArray(data.deleted_keys))
        data.deleted_keys = data.deleted_keys.filter((item) => item !== key);
      if (!data.deleted_key_readded_at || typeof data.deleted_key_readded_at !== "object")
        data.deleted_key_readded_at = {};
      data.deleted_key_readded_at[key] = Date.now();
    };
    const cloneForUndo = (value) => JSON.parse(JSON.stringify(value || null));
    const offerUndo = (state) => {
      if (undoTimer) clearTimeout(undoTimer);
      undoState.value = state;
      undoTimer = setTimeout(() => { undoState.value = null; }, 10000);
    };
    const dismissUndo = () => { if (undoTimer) clearTimeout(undoTimer); undoState.value = null; };
    const isSimpleUndoTx = (tx) => !!tx && !tx.auto_generated && !tx.invest_symbol && !tx.loan_id && !tx.loan_init_id && !tx.fa_init_id && !tx.split_project_id && !tx.is_refund && !tx.ref_tx_id && !tx.receipt_image_id && !(tx.savings_goal_contributions && tx.savings_goal_contributions.length);
    const performUndo = () => {
      const state = undoState.value;
      if (!state) return;
      if (state.kind === "created") {
        const current = (data.transactions || []).find((tx) => tx && tx.id === state.tx.id);
        if (!current || JSON.stringify(current) !== JSON.stringify(state.tx)) { showAppAlert("這筆資料已變更，為避免覆蓋新資料，取消復原。"); dismissUndo(); return; }
        data.transactions = data.transactions.filter((tx) => tx && tx.id !== state.tx.id);
        trackDeletion(state.tx.id);
      } else if (state.kind === "deleted") {
        if ((data.transactions || []).some((tx) => tx && tx.id === state.tx.id)) { showAppAlert("這筆明細已存在，取消復原。"); dismissUndo(); return; }
        data.deleted_ids = (data.deleted_ids || []).filter((id) => id !== state.tx.id);
        if (data.deleted_id_times) delete data.deleted_id_times[state.tx.id];
        const restored = cloneForUndo(state.tx);
        restored.updated_at = Date.now();
        data.transactions.unshift(restored);
      }
      dismissUndo();
      autoBackup(true, true);
      updateCharts();
    };
    const deleteTransaction = async (id, skipConfirm) => {
      if (
        !skipConfirm &&
        !await showAppConfirm("確定刪除？此操作將連動還原相關庫存或排程狀態（若有）。")
      )
        return false;
      let idx = data.transactions.findIndex((t) => t && t.id === id);
      if (idx === -1) return false;
      let tx = data.transactions[idx];
      if (tx && (tx.is_rollover_opening || String(tx.id || "").startsWith("tx_rollover_"))) {
        if (!await showAppConfirm("⚠️ 這是封存舊資料建立的期初結轉分錄，刪除後帳戶餘額與淨值將失衡，且舊明細不會自動回來。仍要永久刪除？"))
          return false;
      }

      let linkedReversals = (data.transactions || []).filter((item) =>
        item && item.id !== id && item.ref_tx_id === id &&
        (item.is_refund || String(item.id || "").startsWith("tx_reimb_")),
      );
      if (linkedReversals.length && !skipConfirm &&
          !await showAppConfirm("此明細有 " + linkedReversals.length + " 筆退款／報銷紀錄，將一併刪除，避免留下孤兒沖銷。確定繼續？"))
        return false;

      if (tx && tx.invest_symbol && ["buy", "init", "stock_dividend"].includes(tx.invest_action)) {
        const symbol = normalizeStockSymbol(tx.invest_symbol);
        const chronological = (data.transactions || [])
          .filter((item) => item && item.id !== id && normalizeStockSymbol(item.invest_symbol) === symbol)
          .slice()
          .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || String(a.id || "").localeCompare(String(b.id || "")));
        let availableShares = 0;
        let wouldGoNegative = false;
        chronological.forEach((item) => {
          const shares = Number(item.invest_shares) || 0;
          if (["buy", "init", "stock_dividend"].includes(item.invest_action)) availableShares += shares;
          else if (item.invest_action === "sell") {
            if (shares > availableShares + 0.000001) wouldGoNegative = true;
            availableShares -= shares;
          }
        });
        if (wouldGoNegative || availableShares < -0.000001)
          return showAppAlert("⚠️ 此買進／建倉／配股明細後面已有賣出紀錄，直接刪除會讓持股與已實現損益脫節。請先刪除或修正後續賣出明細，再刪除這一筆。") || false;
      }

      if (tx && tx.loan_init_id) {
        const repayCount = (data.transactions || []).filter((item) => item && item.loan_id === tx.loan_init_id).length;
        if (repayCount > 0) return showAppAlert("⚠️ 此貸款已有 " + repayCount + " 筆還款紀錄，不能只刪除貸款建立明細，否則會留下孤兒還款。請先刪除還款紀錄，或保留貸款。") || false;
      }
      if (tx && (String(tx.id || "").startsWith("tx_gsp_") || tx.split_project_id) && !skipConfirm) {
        if (!await showAppConfirm("這是已結算分帳明細，刪除後專案會回到未結算。確定刪除？")) return false;
      }
      // [Phase 3] 將此明細 ID 寫入墓碑防雲端覆蓋復活
      if (typeof trackDeletion === "function") trackDeletion(id);
      linkedReversals.forEach((item) => trackDeletion(item.id));

      // [Phase 1] 若有圖片 ID，同步刪除 IndexedDB 中的實體檔案釋放硬碟空間
      if (tx && tx.receipt_image_id) {
        if (typeof StorageDB !== "undefined" && StorageDB.removeImg) {
          StorageDB.removeImg(tx.receipt_image_id).catch(() => {});
        }
      }

      // === 以下為原有還原與防呆邏輯 ===
      if (tx && tx.auto_generated && tx.asset_id) {
        let a = data.fixed_assets.find((fa) => fa && fa.id === tx.asset_id);
        if (a) {
          if (!Array.isArray(a.deleted_depreciation_months)) a.deleted_depreciation_months = [];
          let month = String(tx.date || "").substring(0, 7);
          if (month && !a.deleted_depreciation_months.includes(month))
            a.deleted_depreciation_months.push(month);
          a.updated_at = Date.now();
        }
      }
      if (tx && tx.auto_generated && tx.inst_id) {
        let inst = data.installments.find((i) => i && i.id === tx.inst_id);
        if (inst) {
          // 已產生的期數視為已消耗：刪除明細不回退期數/月份，避免之後多產生一期。
          let deletedMonth = String(tx.date || "").substring(0, 7);
          if (!Array.isArray(inst.deleted_months)) inst.deleted_months = [];
          if (deletedMonth && !inst.deleted_months.includes(deletedMonth))
            inst.deleted_months.push(deletedMonth);
        }
      }
      {
        let hasRecordedContributions = Array.isArray(tx.savings_goal_contributions);
        let contributions = hasRecordedContributions
          ? tx.savings_goal_contributions
          : [];
        if (!hasRecordedContributions && Array.isArray(tx.tags)) {
          let debitTypes = (tx.debits || []).map((d) => {
            let acc = (data.accounts || []).find((a) => a && a.id === d.account_id);
            return acc ? acc.type : "";
          });
          if (debitTypes.includes("Expense") || debitTypes.includes("Asset")) {
            let seen = [];
            tx.tags.forEach((tag) => {
              let goal = (data.savings_goals || []).find((g) => g && (g.name === tag || g.tag === tag));
              if (goal && !seen.includes(goal.id)) {
                seen.push(goal.id);
                contributions.push({ id: goal.id, amount: txBaseAmount(tx) });
              }
            });
          }
        }
        let rollbackByGoal = {};
        linkedReversals.forEach((item) => {
          (item.savings_goal_rollbacks || []).forEach((rb) => {
            rollbackByGoal[rb.id] = (rollbackByGoal[rb.id] || 0) + (Number(rb.amount) || 0);
          });
        });
        contributions.forEach((item) => {
          let goal = (data.savings_goals || []).find((g) => g && g.id === item.id);
          let effective = Math.max(0, (Number(item.amount) || 0) - (rollbackByGoal[item.id] || 0));
          if (goal) goal.saved = Math.max(0, (Number(goal.saved) || 0) - effective);
        });
      }
      if (tx && tx.is_refund) {
        let orig = tx.ref_tx_id ? data.transactions.find((t) => t && t.id === tx.ref_tx_id) : null;
        if (orig) {
          let refundAmt = Number(tx.refund_amount) || (tx.credits || []).reduce((sum, c) => {
            let a = (data.accounts || []).find((ac) => ac && ac.id === c.account_id);
            return a && a.type === "Expense" ? sum + (Number(c.amount) || 0) : sum;
          }, 0) || txBaseAmount(tx);
          orig.refunded_amount = Math.max(
            0,
            (Number(orig.refunded_amount) || 0) - refundAmt,
          );
          if (orig.refunded_amount < getDebitAmount(orig))
            orig.is_refunded = false;
          orig.updated_at = Date.now();
        }
        (tx.savings_goal_rollbacks || []).forEach((item) => {
          let goal = (data.savings_goals || []).find((g) => g && g.id === item.id);
          if (goal) goal.saved = Math.max(0, (Number(goal.saved) || 0) + (Number(item.amount) || 0));
        });
      }
      if (tx && tx.id.startsWith("tx_reimb_") && tx.ref_tx_id) {
        let orig = data.transactions.find((t) => t && t.id === tx.ref_tx_id);
        if (orig) {
          let reimbAmt = (tx.credits || []).reduce((sum, c) => sum + txEntryBaseAmount(c), 0) || txBaseAmount(tx);
          orig.reimbursed_amount = Math.max(
            0,
            (Number(orig.reimbursed_amount) || 0) - reimbAmt,
          );
          if (orig.reimbursed_amount < getDebitAmount(orig))
            orig.is_reimbursed = false;
        }
      }
      if (tx && tx.invest_symbol && tx.invest_shares) {
        let inv = data.investments.find(
          (i) => i && i.symbol === tx.invest_symbol,
        );
        if (inv) {
          let s = Number(tx.invest_shares) || 0;
          let c = Number(tx.invest_cost_value) || 0;
          if (
            tx.invest_action === "buy" ||
            tx.invest_action === "init" ||
            tx.invest_action === "stock_dividend"
          ) {
            inv.shares = Math.max(0, inv.shares - s);
            inv.total_cost = Math.max(0, inv.total_cost - c);
          } else if (tx.invest_action === "sell") {
            inv.shares += s;
            inv.total_cost += c;
          }
          if (inv.shares <= 0) inv.total_cost = 0;
          inv.updated_at = Date.now();
        }
      }
      if (tx && tx.loan_init_id) {
        if (typeof trackDeletion === "function") trackDeletion(tx.loan_init_id);
        data.loans = data.loans.filter((l) => l && l.id !== tx.loan_init_id);
        if (tx.loan_account_id) {
          if (typeof trackDeletion === "function")
            trackDeletion(tx.loan_account_id);
          data.accounts = data.accounts.filter(
            (a) => a && a.id !== tx.loan_account_id,
          );
        }
      }
      if (tx && tx.fa_init_id) {
        if (typeof trackDeletion === "function") trackDeletion(tx.fa_init_id);
        data.fixed_assets = data.fixed_assets.filter(
          (fa) => fa && fa.id !== tx.fa_init_id,
        );
      }

      if (tx && tx.id.startsWith("tx_gsp_")) {
        let pName = tx.desc.replace("[群組結算] ", "").trim();
        let proj = data.split_projects.find((p) => p && (p.id === tx.split_project_id || p.name === pName));
        if (proj) proj.is_settled = false;
      }

      if (linkedReversals.length) {
        let linkedIds = new Set(linkedReversals.map((item) => item.id));
        data.transactions = data.transactions.filter((item) => item && !linkedIds.has(item.id));
        idx = data.transactions.findIndex((t) => t && t.id === id);
      }
      if (idx >= 0) data.transactions.splice(idx, 1);
      autoBackup(true, true);
      updateCharts();
      if (!skipConfirm && isSimpleUndoTx(tx) && !linkedReversals.length) offerUndo({ kind: "deleted", tx: cloneForUndo(tx), label: "已刪除明細" });
      return true;
    };

    const duplicateTransaction = (tx) => {
      resetSwipeRows(null);
      if (
        !tx ||
        tx.is_refunded ||
        tx.is_refund ||
        tx.is_reimbursed ||
        tx.auto_generated
      ) {
        return showAppAlert("特殊狀態或系統自動生成的明細，不支援直接複製。");
      }

      newTx.currency = "TWD";
      let copyCreditAcc = tx.credits && tx.credits[0]
        ? data.accounts.find((a) => a && a.id === tx.credits[0].account_id)
        : null;
      entryMode.value =
        copyCreditAcc && copyCreditAcc.type === "Income"
          ? "income"
          : getDebitAccType(tx) === "Expense"
            ? "expense"
            : "transfer";
      newTx.date =
        typeof getLocalISODate === "function"
          ? getLocalISODate()
          : new Date().toISOString().split("T")[0];
      newTx.scope = tx.scope || "personal";
      newTx.paymentAcc = "";
      newTx.fromAcc = "";
      newTx.toAcc = "";
      newTx.subAccount = "";
      newTx.mainCategory = "";
      newTx.desc = getTxDesc(tx).replace(/#\S+/g, "").trim();
      newTx.amount = getDebitAmount(tx);
      {
        let assetEntry = entryMode.value === "income"
          ? (tx.debits || [])[0]
          : entryMode.value === "expense"
            ? (tx.credits || [])[0]
            : null;
        let assetAcc = assetEntry
          ? (data.accounts || []).find((a) => a && a.id === assetEntry.account_id)
          : null;
        if (assetAcc && assetAcc.currency && assetAcc.currency !== "TWD") {
          newTx.currency = assetAcc.currency;
          newTx.amount = Number(assetEntry.amount) || 0;
          newTx.paymentAcc = assetAcc.id;
        }
      }

      if (tx.debits && tx.debits[0]) {
        let dAcc = data.accounts.find(
          (a) => a && a.id === tx.debits[0].account_id,
        );
                if (dAcc && dAcc.type === "Expense") {
          newTx.mainCategory = dAcc.category || "";
          newTx.subAccount = dAcc.id || "";
        } else if (entryMode.value === "income" && dAcc && (dAcc.type === "Asset" || dAcc.type === "Liability")) {
          newTx.paymentAcc = dAcc.id || "";
        } else if (entryMode.value === "transfer") {
          newTx.toAcc = dAcc ? dAcc.id : "";
        }
      }
      if (tx.credits && tx.credits[0]) {
        let cAcc = data.accounts.find(
          (a) => a && a.id === tx.credits[0].account_id,
        );
        if (cAcc && cAcc.type === "Income") {
          newTx.mainCategory = cAcc.category || "";
          newTx.subAccount = cAcc.id || "";
        } else {
          newTx.paymentAcc = cAcc ? cAcc.id : "";
          if (entryMode.value === "transfer") {
            newTx.fromAcc = cAcc ? cAcc.id : "";
          }
        }
      }

      if (tx.tags && tx.tags.length > 0) {
        newTx.desc +=
          (newTx.desc ? " " : "") + tx.tags.map((t) => "#" + t).join(" ");
      }

      activeTab.value = "entry";
      setTimeout(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }, 50);
    };

    const smartPredictEntry = () => {
      const now = new Date();
      const hour = now.getHours();

      if (entryMode.value === "income") {
        const salaryAcc = data.accounts.find(
          (a) => a.name === "本薪" && a.type === "Income",
        );
        if (salaryAcc) {
          newTx.mainCategory = salaryAcc.category || "";
          newTx.subAccount = salaryAcc.id;
          newTx.desc = "本月薪資";
          const bankAcc = data.accounts.find(
            (a) =>
              a.type === "Asset" &&
              !a.is_contra &&
              a.id !== "1101" &&
              a.id !== "1103" &&
              a.id !== "1201" &&
              a.id !== "1104",
          );
          if (bankAcc) newTx.paymentAcc = bankAcc.id;
        } else {
          showAppAlert("找不到「本薪」科目，請先於設定中建立。");
        }
        return;
      }

      if (entryMode.value === "expense") {
        let targetSubName = "飲料點心"; // 非正餐時間的預設值
        if (hour >= 5 && hour <= 10) targetSubName = "早餐";
        else if (hour >= 11 && hour <= 14) targetSubName = "午餐";
        else if (hour >= 17 && hour <= 21) targetSubName = "晚餐";

        const subAcc = data.accounts.find(
          (a) => a.name === targetSubName && a.type === "Expense",
        );
        if (subAcc) {
          newTx.mainCategory = subAcc.category || "";
          newTx.subAccount = subAcc.id;
          newTx.desc = `#${targetSubName}`;

          const recentMatch = data.transactions.find(
            (t) =>
              t.debits &&
              t.debits[0] &&
              t.debits[0].account_id === subAcc.id &&
              t.credits &&
              t.credits[0],
          );

          if (recentMatch) {
            newTx.paymentAcc = recentMatch.credits[0].account_id;
          } else {
            const cashAcc = data.accounts.find((a) => a.name === "現金錢包");
            if (cashAcc) newTx.paymentAcc = cashAcc.id;
          }
        } else {
          showAppAlert(`找不到「${targetSubName}」科目，請先於設定中建立。`);
        }
      }
    };
    // --- 電子發票 QR Code 掃描器：主鏡頭、變焦、點按對焦與照片備援 ---
    const showScannerModal = ref(false);
    const scannerStatus = ref("");
    const scannerStatusType = ref("info");
    const scannerBusy = ref(false);
    const scannerZoom = ref(1);
    const scannerZoomMin = ref(1);
    const scannerZoomMax = ref(1);
    const scannerZoomStep = ref(0.1);
    const scannerZoomSupported = ref(false);
    const scannerTorchSupported = ref(false);
    const scannerTorchOn = ref(false);
    const scannerNativeActive = ref(false);
    const scannerEngine = ref("native");
    let fallbackScannerStream = null;
    let fallbackScannerVideo = null;
    let fallbackScannerTrack = null;
    let fallbackScannerTimer = null;
    let fallbackScannerCanvas = null;
    let fallbackScannerCycle = 0;
    let fallbackDetectBusy = false;
    let fallbackDecoder = null;
    let nativeScannerStream = null;
    let nativeScannerVideo = null;
    let nativeScannerTrack = null;
    let nativeScannerTimer = null;
    let nativeDetectBusy = false;
    let scannerTimeout = null;
    let scannerVideoEl = null;
    let scannerTapHandler = null;
    let scannerNonInvoiceAt = 0;
    let scannerGeneration = 0;
    let scannerHandled = false;
    let scannerForceHtml5 = false;
    let scannerFallbackTimer = null;
    let nativeScannerCanvas = null;
    let nativeScannerCycle = 0;
    let scannerSnapshotTimer = null;
    let scannerSnapshotBusy = false;

    const setScannerStatus = (message, type) => {
      scannerStatus.value = message || "";
      scannerStatusType.value = type || "info";
    };

    const clearScannerTimers = () => {
      if (scannerTimeout) clearTimeout(scannerTimeout);
      scannerTimeout = null;
      if (scannerFallbackTimer) clearTimeout(scannerFallbackTimer);
      scannerFallbackTimer = null;
      if (scannerVideoEl && scannerTapHandler)
        scannerVideoEl.removeEventListener("click", scannerTapHandler);
      scannerVideoEl = null;
      scannerTapHandler = null;
    };

    const parseInvoiceQrText = (text) => {
      text = String(text || "").replace(/\s+/g, "");
      if (!text || text.length < 77) return null;
      const match = String(text).match(
        /^([A-Za-z]{2}\d{8})(\d{3})(\d{2})(\d{2})\d{4}([0-9A-Fa-f]{8})([0-9A-Fa-f]{8})\d{8}(\d{8})[A-Za-z0-9+/=]{24}(:[\s\S]*)?$/,
      );
      if (!match) return null;
      const rocYear = parseInt(match[2], 10);
      const month = parseInt(match[3], 10);
      const day = parseInt(match[4], 10);
      const salesAmount = parseInt(match[5], 16);
      const totalAmount = parseInt(match[6], 16);
      const year = rocYear + 1911;
      const date = new Date(Date.UTC(year, month - 1, day));
      if (
        rocYear < 90 ||
        rocYear > 200 ||
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day ||
        !isFinite(salesAmount) ||
        !isFinite(totalAmount) ||
        totalAmount < 0
      ) return null;
      return {
        invNumber: match[1].toUpperCase(),
        invoiceDate:
          year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0"),
        totalAmount: totalAmount,
        sellerId: match[7] || "",
      };
    };

    const handleDecodedInvoice = (decodedText) => {
      if (scannerHandled) return true;
      const parsed = parseInvoiceQrText(decodedText);
      if (parsed) {
        scannerHandled = true;
        const keepIncomeMode = entryMode.value === "income";
        if (!keepIncomeMode) entryMode.value = "expense";
        newTx.currency = "TWD";
        newTx.date = parsed.invoiceDate;
        newTx.amount = parsed.totalAmount;
        newTx.invoiceSellerId = parsed.sellerId || "";
        const staleDesc = !newTx.desc || newTx.desc === "無摘要" ||
          /賣出|買進|配息|轉帳|發票\s*[A-Za-z]{2}\d{8}/.test(String(newTx.desc));
        const categorySource = [(staleDesc ? "" : newTx.desc), decodedText, parsed.sellerId ? "seller:" + parsed.sellerId : ""].join(" ");
        newTx.desc = staleDesc ? `發票 ${parsed.invNumber}`
          : (newTx.desc.includes(parsed.invNumber) ? newTx.desc : newTx.desc + ` (發票 ${parsed.invNumber})`);
        if (!keepIncomeMode) { newTx.mainCategory = ""; newTx.subAccount = ""; }
        let inferredCategory = null;
        // 同賣方歷史學習：手動選過記住的分類優先，其次之前同統編發票的類別。
        if (!keepIncomeMode && parsed.sellerId && data.invoice_seller_categories && data.invoice_seller_categories[parsed.sellerId]) {
          const learnedAcc = (data.accounts || []).find((a) => a && a.id === data.invoice_seller_categories[parsed.sellerId] && a.type === "Expense");
          if (learnedAcc) inferredCategory = { mainCategory: learnedAcc.category || "", subAccount: learnedAcc.id, categoryName: learnedAcc.name };
        }
        if (!keepIncomeMode && !inferredCategory && parsed.sellerId) {
          const prev = (data.transactions || []).find((tx) => tx && tx.invoice_seller_id === parsed.sellerId && tx.debits && tx.debits[0]);
          if (prev) {
            const prevAcc = (data.accounts || []).find((a) => a && a.id === prev.debits[0].account_id && a.type === "Expense");
            if (prevAcc) inferredCategory = { mainCategory: prevAcc.category || "", subAccount: prevAcc.id, categoryName: prevAcc.name };
          }
        }
        if (inferredCategory) {
          if (inferredCategory.mainCategory) newTx.mainCategory = inferredCategory.mainCategory;
          if (inferredCategory.subAccount) newTx.subAccount = inferredCategory.subAccount;
        } else if (!keepIncomeMode && typeof inferInvoiceCategory === "function") {
          inferredCategory = inferInvoiceCategory(categorySource, data.accounts || []);
          if (inferredCategory) {
            if (inferredCategory.mainCategory) newTx.mainCategory = inferredCategory.mainCategory;
            if (inferredCategory.subAccount) newTx.subAccount = inferredCategory.subAccount;
          }
        }
        if (inferredCategory && inferredCategory.categoryName) newTx.desc = inferredCategory.categoryName + "-發票 " + parsed.invNumber;
        if (navigator.vibrate) navigator.vibrate(200);
        stopScanner();
        setTimeout(() => {
          showAppAlert(`✅ 發票掃描成功！\n\n日期：${parsed.invoiceDate}\n金額：$${parsed.totalAmount}` + (inferredCategory && inferredCategory.categoryName ? `\n分類：${inferredCategory.categoryName}` : ""));
        }, 100);
        return true;
      }
      const now = Date.now();
      if (now - scannerNonInvoiceAt > 2500) {
        scannerNonInvoiceAt = now;
        const raw = String(decodedText || "").replace(/\s+/g, "");
        if (raw.indexOf("**") === 0) {
          setScannerStatus("這是右側 QR，請改框左側 QR。", "warning");
        } else if (/^[A-Za-z]{2}\d{8}/.test(raw)) {
          setScannerStatus("QR 資料不完整，請讓左側 QR 填滿方框。", "warning");
        } else {
          setScannerStatus("這不是發票左側 QR，請改對準左側。", "warning");
        }
      }
      return false;
    };

    const chooseRearCameraId = async () => {
      try {
        let cameras = [];
        if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          cameras = devices.filter((d) => d.kind === "videoinput").map((d) => ({ id: d.deviceId, label: d.label }));
        }
        if ((!cameras || cameras.length === 0) && typeof Html5Qrcode !== "undefined" && Html5Qrcode.getCameras)
          cameras = await Html5Qrcode.getCameras();
        if (!cameras || cameras.length === 0) return "";
        const scored = cameras.map((camera, index) => {
          const label = String(camera.label || "").toLowerCase();
          let score = 0;
          if (/back|rear|environment|後|背面/.test(label)) score += 40;
          if (/main|wide|主|廣角/.test(label)) score += 15;
          if (/ultra|0\.5|超廣角/.test(label)) score -= 50;
          if (/tele|zoom|望遠|長焦/.test(label)) score -= 35;
          if (/macro|微距/.test(label)) score -= 80;
          if (/camera\s*0\b|相機\s*0/.test(label)) score += 25;
          if (/camera\s*[123]\b/.test(label)) score -= 20;
          if (/front|user|前|自拍/.test(label)) score -= 60;
          // 標籤空白時不猜 deviceId，交給 facingMode 選後置鏡頭。
          if (!label) score = -100;
          return { id: camera.id, score: score, index: index };
        });
        scored.sort((a, b) => b.score - a.score || a.index - b.index);
        return scored[0] && scored[0].score > -100 ? scored[0].id : "";
      } catch (e) {
        return "";
      }
    };

    const getActiveScannerTrack = () => {
      if (nativeScannerTrack) return nativeScannerTrack;
      if (fallbackScannerTrack) return fallbackScannerTrack;
      const reader = document.getElementById("qr-reader");
      const video = reader ? reader.querySelector("video") : null;
      const stream = video && video.srcObject ? video.srcObject : null;
      return stream && stream.getVideoTracks ? stream.getVideoTracks()[0] || null : null;
    };

    const updateScannerControls = () => {
      scannerZoomSupported.value = false;
      scannerTorchSupported.value = false;
      const track = getActiveScannerTrack();
      if (!track || !track.getCapabilities) return;
      try {
        const caps = track.getCapabilities() || {};
        if (caps.zoom && Number(caps.zoom.max) > Number(caps.zoom.min)) {
          scannerZoomMin.value = Number(caps.zoom.min) || 1;
          scannerZoomMax.value = Number(caps.zoom.max) || 1;
          scannerZoomStep.value = Number(caps.zoom.step) || 0.1;
          const settingsNow = track.getSettings ? track.getSettings() : {};
          scannerZoom.value = Number(settingsNow.zoom) || scannerZoomMin.value;
          scannerZoomSupported.value = true;
        }
        scannerTorchSupported.value = !!caps.torch;
      } catch (e) {}
    };

    const applyInitialScannerEnhancements = async () => {
      const track = getActiveScannerTrack();
      if (!track || !track.applyConstraints) return;
      updateScannerControls();
      const advanced = [];
      try {
        const caps = track.getCapabilities ? track.getCapabilities() || {} : {};
        if (caps.focusMode && caps.focusMode.indexOf && caps.focusMode.indexOf("continuous") >= 0) {
          const focus = { focusMode: "continuous" };
          if (caps.pointsOfInterest) focus.pointsOfInterest = [{ x: 0.5, y: 0.5 }];
          advanced.push(focus);
        }
        if (caps.exposureMode && caps.exposureMode.indexOf && caps.exposureMode.indexOf("continuous") >= 0)
          advanced.push({ exposureMode: "continuous" });
        if (caps.whiteBalanceMode && caps.whiteBalanceMode.indexOf && caps.whiteBalanceMode.indexOf("continuous") >= 0)
          advanced.push({ whiteBalanceMode: "continuous" });
        if (scannerZoomSupported.value && scannerZoomMax.value >= 1.4) {
          scannerZoom.value = Math.min(scannerZoomMax.value, Math.max(scannerZoomMin.value, 1.2));
          advanced.push({ zoom: Number(scannerZoom.value) });
        }
      } catch (e) {}
      // 逐項套用：單一不支援項目不拖垮其他對焦/曝光設定。
      for (const item of advanced) {
        try { await track.applyConstraints({ advanced: [item] }); } catch (err) {}
      }
      updateScannerControls();
    };

    const attachScannerTapFocus = (video) => {
      scannerVideoEl = video;
      scannerTapHandler = async (event) => {
        const track = getActiveScannerTrack();
        if (!track) return;
        const rect = video.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
        setScannerStatus("重新對焦中…", "info");
        try {
          await track.applyConstraints({
            advanced: [{ focusMode: "single-shot", pointsOfInterest: [{ x: x, y: y }] }],
          });
          setTimeout(() => {
            const currentTrack = getActiveScannerTrack();
            if (currentTrack && currentTrack.applyConstraints) {
              currentTrack.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
            }
          }, 900);
        } catch (e) {
          setScannerStatus("此鏡頭不支援點按對焦，請調整距離。", "warning");
        }
      };
      video.addEventListener("click", scannerTapHandler);
    };

    // 預覽以 object-fit: cover 顯示；把畫面正方形框座標換算回原始影像，
    // 確保使用者看到的框與實際送去辨識的裁切完全一致（橫向/直向串流皆然）。
    const computeScannerCropFromRects = (videoWidth, videoHeight, videoRect, frameRect, expand, offsetX, offsetY) => {
      if (!videoWidth || !videoHeight || !videoRect || !frameRect) return null;
      if (!videoRect.width || !videoRect.height || !frameRect.width || !frameRect.height) return null;
      const scale = Math.max(videoRect.width / videoWidth, videoRect.height / videoHeight);
      const visibleWidth = videoRect.width / scale;
      const visibleHeight = videoRect.height / scale;
      const visibleX = (videoWidth - visibleWidth) / 2;
      const visibleY = (videoHeight - visibleHeight) / 2;
      let size = Math.min(frameRect.width, frameRect.height) / scale;
      let centerX = visibleX + (frameRect.left - videoRect.left + frameRect.width / 2) / scale + (Number(offsetX) || 0) * (frameRect.width / scale);
      let centerY = visibleY + (frameRect.top - videoRect.top + frameRect.height / 2) / scale + (Number(offsetY) || 0) * (frameRect.height / scale);
      size = Math.min(videoWidth, videoHeight, size * (expand || 1));
      const x = Math.min(Math.max(0, centerX - size / 2), Math.max(0, videoWidth - size));
      const y = Math.min(Math.max(0, centerY - size / 2), Math.max(0, videoHeight - size));
      return { x: Math.round(x), y: Math.round(y), size: Math.round(size) };
    };

    const getScannerFrameCrop = (video, expand, offsetX, offsetY) => {
      const reader = document.getElementById("qr-reader");
      const frame = reader ? reader.querySelector(".scanner-frame") : null;
      if (!video || !frame) return null;
      return computeScannerCropFromRects(
        video.videoWidth || 0,
        video.videoHeight || 0,
        video.getBoundingClientRect(),
        frame.getBoundingClientRect(),
        expand, offsetX, offsetY,
      );
    };

    const drawScannerCrop = (video, canvas, expand, mode, requestedSize, offsetX, offsetY) => {
      const crop = getScannerFrameCrop(video, expand, offsetX, offsetY);
      if (!crop || !canvas) return false;
      const outputSize = requestedSize
        ? Math.max(480, Math.min(2048, Math.round(requestedSize)))
        : Math.max(720, Math.min(1600, crop.size));
      canvas.width = outputSize;
      canvas.height = outputSize;
      const ctx = canvas.getContext("2d", { willReadFrequently: mode === "threshold" || mode === "invert" });
      if (!ctx) return false;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outputSize, outputSize);
      ctx.imageSmoothingEnabled = mode !== "raw";
      ctx.imageSmoothingQuality = "high";
      ctx.filter = mode === "raw" ? "none" : mode === "threshold"
        ? "grayscale(1) contrast(1.55) brightness(1.06)"
        : mode === "invert"
          ? "grayscale(1) invert(1) contrast(1.35)"
          : "grayscale(1) contrast(1.25) brightness(1.03)";
      const pad = Math.round(outputSize * 0.05);
      ctx.save();
      if (mode === "flip") {
        ctx.translate(outputSize, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(
        video,
        crop.x, crop.y, crop.size, crop.size,
        pad, pad, outputSize - pad * 2, outputSize - pad * 2,
      );
      ctx.restore();
      ctx.filter = "none";
      if (mode === "threshold") {
        const imageData = ctx.getImageData(0, 0, outputSize, outputSize);
        const pixels = imageData.data;
        for (let i = 0; i < pixels.length; i += 4) {
          const value = pixels[i] > 150 ? 255 : 0;
          pixels[i] = value;
          pixels[i + 1] = value;
          pixels[i + 2] = value;
        }
        ctx.putImageData(imageData, 0, 0);
      }
      return true;
    };

    const getScannerCameraStream = async (cameraId) => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
        throw new Error("camera unavailable");
      const attempts = [];
      const sizes = [[1920,1080],[2560,1440],[1280,720],[1920,1920]];
      sizes.forEach((size) => {
        const video = { width: { ideal: size[0] }, height: { ideal: size[1] }, frameRate: { ideal: 30, max: 30 } };
        if (cameraId) attempts.push({ video: Object.assign({ deviceId: { exact: cameraId } }, video), audio: false });
        attempts.push({ video: Object.assign({ facingMode: { ideal: "environment" } }, video), audio: false });
      });
      attempts.push({ video: { facingMode: "environment" }, audio: false });
      let lastError = null;
      for (const constraints of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (e) {
          lastError = e;
        }
      }
      throw lastError || new Error("camera unavailable");
    };

    const mountScannerVideo = (stream) => {
      const reader = document.getElementById("qr-reader");
      if (!reader) return null;
      reader.innerHTML = "";
      const video = document.createElement("video");
      video.setAttribute("playsinline", "");
      video.muted = true;
      video.autoplay = true;
      video.srcObject = stream;
      reader.appendChild(video);
      const frame = document.createElement("div");
      frame.className = "scanner-frame";
      frame.setAttribute("aria-hidden", "true");
      reader.appendChild(frame);
      return video;
    };

    const stopScannerStream = (stream, video) => {
      if (stream) {
        stream.getTracks().forEach((track) => {
          try { track.stop(); } catch (e) {}
        });
      }
      if (video) {
        try { video.pause(); } catch (e) {}
        video.srcObject = null;
        video.remove();
      }
    };

    const stopNativeScanner = () => {
      if (scannerSnapshotTimer) clearInterval(scannerSnapshotTimer);
      scannerSnapshotTimer = null;
      scannerSnapshotBusy = false;
      if (scannerFallbackTimer) clearTimeout(scannerFallbackTimer);
      scannerFallbackTimer = null;
      nativeScannerCanvas = null;
      nativeScannerCycle = 0;
      if (nativeScannerTimer) clearInterval(nativeScannerTimer);
      nativeScannerTimer = null;
      nativeDetectBusy = false;
      stopScannerStream(nativeScannerStream, nativeScannerVideo);
      nativeScannerStream = null;
      nativeScannerTrack = null;
      nativeScannerVideo = null;
      scannerNativeActive.value = false;
      scannerZoomSupported.value = false;
      scannerTorchSupported.value = false;
      scannerTorchOn.value = false;
    };

    const stopFallbackScanner = () => {
      if (scannerSnapshotTimer) clearInterval(scannerSnapshotTimer);
      scannerSnapshotTimer = null;
      scannerSnapshotBusy = false;
      if (fallbackScannerTimer) clearInterval(fallbackScannerTimer);
      fallbackScannerTimer = null;
      fallbackScannerCanvas = null;
      fallbackScannerCycle = 0;
      fallbackDetectBusy = false;
      stopScannerStream(fallbackScannerStream, fallbackScannerVideo);
      fallbackScannerStream = null;
      fallbackScannerTrack = null;
      fallbackScannerVideo = null;
      if (fallbackDecoder) {
        try { fallbackDecoder.clear(); } catch (e) {}
        fallbackDecoder = null;
      }
      scannerZoomSupported.value = false;
      scannerTorchSupported.value = false;
      scannerTorchOn.value = false;
    };

    const updateNativeScannerControls = () => updateScannerControls();

    const applyScannerZoom = async () => {
      const track = getActiveScannerTrack();
      if (!track || !scannerZoomSupported.value) return;
      try {
        await track.applyConstraints({
          advanced: [{ zoom: Number(scannerZoom.value) }],
        });
      } catch (e) {
        setScannerStatus("此鏡頭無法調整變焦，請移動發票距離。", "warning");
      }
    };

    const toggleScannerTorch = async () => {
      const track = getActiveScannerTrack();
      if (!track || !scannerTorchSupported.value) return;
      const next = !scannerTorchOn.value;
      try {
        await track.applyConstraints({ advanced: [{ torch: next }] });
        scannerTorchOn.value = next;
      } catch (e) {
        setScannerStatus("此鏡頭無法開啟手電筒，請增加環境光線。", "warning");
      }
    };

    const startNativeScannerCamera = async (generation) => {
      if (!window.BarcodeDetector) return false;
      let detector = null;
      try {
        detector = new BarcodeDetector({ formats: ["qr_code"] });
      } catch (e) {
        return false;
      }
      const stream = await getScannerCameraStream(await chooseRearCameraId());
      if (generation !== scannerGeneration || !showScannerModal.value) {
        stopScannerStream(stream, null);
        return true;
      }
      const video = mountScannerVideo(stream);
      if (!video) {
        stopScannerStream(stream, null);
        return false;
      }
      nativeScannerStream = stream;
      nativeScannerVideo = video;
      nativeScannerTrack = stream.getVideoTracks()[0] || null;
      scannerNativeActive.value = true;
      scannerEngine.value = "native";
      attachScannerTapFocus(video);
      await video.play();
      await applyInitialScannerEnhancements();
      setScannerStatus("掃描中：發票距鏡頭約 20–30 公分，只讓左側 QR 填滿小框、右側 QR 在框外；太近會模糊，模糊時點左側 QR 對焦。", "info");
      nativeScannerCanvas = document.createElement("canvas");
      nativeScannerCycle = 0;
      const detectNativeFrame = async () => {
        const cycle = nativeScannerCycle++ % 12;
        if (cycle === 11) return detector.detect(nativeScannerVideo);
        const modes = ["raw", "normal", "normal", "raw", "normal", "threshold", "flip", "invert", "raw", "normal", "threshold"];
        const expands = [1, 0.72, 0.55, 0.85, 1.18, 0.62, 1, 0.72, 0.5, 1.35, 0.85];
        const sizes = [1080, 1200, 1400, 1600, 900, 1400, 1080, 1200, 1600, 800, 1200];
        const offsets = [[0,0],[-0.18,0.12],[0,0],[0.15,0.1],[0,0],[-0.25,0.18],[0,0],[0.18,-0.1],[0,0],[0,0],[-0.12,-0.12]];
        if (!drawScannerCrop(nativeScannerVideo, nativeScannerCanvas, expands[cycle], modes[cycle], sizes[cycle], offsets[cycle][0], offsets[cycle][1])) return [];
        return detector.detect(nativeScannerCanvas);
      };
      let nativeRefocusTick = 0;
      nativeScannerTimer = setInterval(async () => {
        // 不做週期 single-shot 重對焦：Samsung 上會反覆糊焦；維持 continuous。
        nativeRefocusTick++;
        if (
          nativeDetectBusy ||
          scannerSnapshotBusy ||
          scannerHandled ||
          generation !== scannerGeneration ||
          !showScannerModal.value ||
          !nativeScannerVideo ||
          nativeScannerVideo.readyState < 2
        ) return;
        nativeDetectBusy = true;
        try {
          const codes = await detectNativeFrame();
          for (const code of codes || []) {
            if (code && code.rawValue && handleDecodedInvoice(code.rawValue)) break;
          }
        } catch (e) {
          // 單幀辨識失敗是預期流程，下一幀換裁切方式繼續。
        } finally {
          nativeDetectBusy = false;
        }
      }, 140);
      startScannerSnapshotTimer(() => nativeScannerVideo, generation);
      scannerFallbackTimer = setTimeout(() => {
        if (
          generation === scannerGeneration &&
          showScannerModal.value &&
          scannerNativeActive.value &&
          !scannerHandled &&
          !scannerBusy.value
        ) {
          scannerForceHtml5 = true;
          setScannerStatus("切換備援掃描中…", "warning");
          startScannerCamera();
        }
      }, 6000);
      scannerTimeout = setTimeout(() => {
        if (showScannerModal.value) {
          setScannerStatus("還沒掃到：調整距離或光線，或用其他方式。", "warning");
        }
      }, 20000);
      return true;
    };

    let qrLibraryPromise = null;
    const ensureQrLibrary = () => {
      if (typeof Html5Qrcode !== "undefined") return Promise.resolve(true);
      if (qrLibraryPromise) return qrLibraryPromise;
      qrLibraryPromise = new Promise((resolve) => {
        const script = document.createElement("script");
        script.src = "./lib/html5-qrcode.min.js";
        script.onload = () => resolve(typeof Html5Qrcode !== "undefined");
        script.onerror = () => { qrLibraryPromise = null; resolve(false); };
        document.head.appendChild(script);
      });
      return qrLibraryPromise;
    };

    const createQrScanner = (elementId) => {
      const config = {
        experimentalFeatures: { useBarCodeDetectorIfSupported: false },
      };
      if (
        typeof Html5QrcodeSupportedFormats !== "undefined" &&
        Html5QrcodeSupportedFormats.QR_CODE !== undefined
      ) {
        config.formatsToSupport = [Html5QrcodeSupportedFormats.QR_CODE];
      }
      return new Html5Qrcode(elementId, config);
    };

    // 備援引擎不用 html5-qrcode 的相機模式（其裁切會縮到 CSS 像素且框座標
    // 與 cover 預覽不一致）；改用自有正方形框裁切 1080px 後交給其解碼器。
    const startFallbackScannerCamera = async (generation) => {
      if (!(await ensureQrLibrary())) return false;
      const cameraId = await chooseRearCameraId();
      if (generation !== scannerGeneration || !showScannerModal.value) return true;
      const stream = await getScannerCameraStream(cameraId);
      if (generation !== scannerGeneration || !showScannerModal.value) {
        stopScannerStream(stream, null);
        return true;
      }
      const video = mountScannerVideo(stream);
      if (!video) {
        stopScannerStream(stream, null);
        return false;
      }
      fallbackScannerStream = stream;
      fallbackScannerVideo = video;
      fallbackScannerTrack = stream.getVideoTracks()[0] || null;
      scannerEngine.value = "html5";
      fallbackDecoder = createQrScanner("qr-file-reader");
      attachScannerTapFocus(video);
      await video.play();
      await applyInitialScannerEnhancements();
      setScannerStatus("備援掃描中：發票距鏡頭約 20–30 公分，只讓左側 QR 填滿小框、右側 QR 在框外；太近會模糊，模糊時點左側 QR 對焦。", "info");
      fallbackScannerCanvas = document.createElement("canvas");
      fallbackScannerCycle = 0;
      const modes = ["raw", "normal", "tight", "rawtight", "threshold", "tighter", "flip", "expanded", "invert", "raw"];
      fallbackScannerTimer = setInterval(async () => {
        if (
          fallbackDetectBusy ||
          scannerSnapshotBusy ||
          scannerHandled ||
          generation !== scannerGeneration ||
          !showScannerModal.value ||
          !fallbackScannerVideo ||
          fallbackScannerVideo.readyState < 2 ||
          !fallbackDecoder
        ) return;
        fallbackDetectBusy = true;
        try {
          const mode = modes[fallbackScannerCycle++ % modes.length];
          const drawn = drawScannerCrop(
            fallbackScannerVideo,
            fallbackScannerCanvas,
            mode === "expanded" ? 1.18 : mode === "tight" || mode === "rawtight" || mode === "invert" ? 0.85 : mode === "tighter" ? 0.72 : 1,
            mode === "expanded" || mode === "tight" || mode === "tighter" ? "normal" : mode === "rawtight" ? "raw" : mode,
            [1080, 800, 1200, 1600, 1080, 1400, 1080, 900, 1200, 720][fallbackScannerCycle % 10],
          );
          if (!drawn) return;
          const file = await canvasToScannerFile(fallbackScannerCanvas, "invoice-frame.png");
          if (!file || generation !== scannerGeneration || scannerHandled) return;
          const result = fallbackDecoder.scanFileV2
            ? await fallbackDecoder.scanFileV2(file, false)
            : { decodedText: await fallbackDecoder.scanFile(file, false) };
          if (result && result.decodedText) handleDecodedInvoice(result.decodedText);
        } catch (e) {
          // 單幀未辨識是預期流程，下一幀換前處理方式繼續。
        } finally {
          fallbackDetectBusy = false;
        }
      }, 380);
      startScannerSnapshotTimer(() => fallbackScannerVideo, generation);
      scannerTimeout = setTimeout(() => {
        if (showScannerModal.value) {
          setScannerStatus("還沒掃到：調整距離或光線，或用其他方式。", "warning");
        }
      }, 20000);
      return true;
    };

    const startScannerCamera = async () => {
      const generation = ++scannerGeneration;
      clearScannerTimers();
      stopNativeScanner();
      stopFallbackScanner();
      try {
        if (!scannerForceHtml5 && await startNativeScannerCamera(generation)) return;
      } catch (e) {
        console.warn("原生 BarcodeDetector 相機啟動失敗，改用備援解碼", e);
        stopNativeScanner();
      }
      if (generation !== scannerGeneration || !showScannerModal.value) return;
      try {
        if (await startFallbackScannerCamera(generation)) return;
      } catch (e) {
        console.warn("備援掃描相機啟動失敗", e);
        stopFallbackScanner();
      }
      if (generation !== scannerGeneration || !showScannerModal.value) return;
      setScannerStatus("無法啟動相機，請確認權限或用其他方式。", "error");
    };

    const startScanner = () => {
      scannerHandled = false;
      scannerForceHtml5 = false;
      showScannerModal.value = true;
      setScannerStatus("正在啟動相機…", "info");
      nextTick(() => startScannerCamera());
    };

    const stopScanner = () => {
      scannerGeneration++;
      scannerZoomSupported.value = false;
      scannerTorchSupported.value = false;
      scannerTorchOn.value = false;
      showScannerModal.value = false;
      clearScannerTimers();
      stopNativeScanner();
      stopFallbackScanner();
    };

    const restartScannerCamera = () => {
      if (!showScannerModal.value || scannerBusy.value) return;
      scannerHandled = false;
      scannerForceHtml5 = false;
      setScannerStatus("正在重新啟動相機…", "info");
      nextTick(() => startScannerCamera());
    };

    const switchScannerEngine = () => {
      if (!showScannerModal.value || scannerBusy.value) return;
      scannerHandled = false;
      scannerForceHtml5 = scannerEngine.value === "native";
      setScannerStatus(
        scannerForceHtml5 ? "正在切換備援掃描引擎…" : "正在切換原生掃描引擎…",
        "info",
      );
      nextTick(() => startScannerCamera());
    };

    const isInvoiceQrText = (text) => !!parseInvoiceQrText(text);

    const loadScannerImage = async (file) => {
      if (window.createImageBitmap) {
        try {
          return await createImageBitmap(file, { imageOrientation: "from-image" });
        } catch (e) {
          try { return await createImageBitmap(file); } catch (err) {}
        }
      }
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        return img;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    };

    const canvasToScannerFile = (canvas, name) =>
      new Promise((resolve) => {
        canvas.toBlob((blob) => {
          resolve(blob ? new File([blob], name, { type: "image/png" }) : null);
        }, "image/png");
      });

    const buildScannerImageVariants = async (file, quick) => {
      const variants = [{ label: "原圖", file: file, canvas: null }];
      let image = null;
      try {
        image = await loadScannerImage(file);
        const sourceWidth = image.width || image.naturalWidth;
        const sourceHeight = image.height || image.naturalHeight;
        if (!sourceWidth || !sourceHeight) return variants;
        const makeVariant = async (label, crop, rotation, enhance, maxSide) => {
          maxSide = maxSide || 1800;
          const cropWidth = crop ? crop.width : sourceWidth;
          const cropHeight = crop ? crop.height : sourceHeight;
          const scale = Math.min(2.5, maxSide / Math.max(cropWidth, cropHeight));
          const drawWidth = Math.max(1, Math.round(cropWidth * scale));
          const drawHeight = Math.max(1, Math.round(cropHeight * scale));
          const canvas = document.createElement("canvas");
          const pad = Math.round(Math.max(drawWidth, drawHeight) * 0.06);
          canvas.width = (rotation % 180 ? drawHeight : drawWidth) + pad * 2;
          canvas.height = (rotation % 180 ? drawWidth : drawHeight) + pad * 2;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((rotation * Math.PI) / 180);
          if (enhance) ctx.filter = enhance === "threshold"
            ? "grayscale(1) contrast(1.55) brightness(1.06)"
            : enhance === "invert"
              ? "grayscale(1) invert(1) contrast(1.35)"
              : "grayscale(1) contrast(1.35) brightness(1.05)";
          ctx.drawImage(
            image,
            crop ? crop.x : 0,
            crop ? crop.y : 0,
            cropWidth,
            cropHeight,
            -drawWidth / 2,
            -drawHeight / 2,
            drawWidth,
            drawHeight,
          );
          ctx.restore();
          if (enhance === "threshold") {
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const pixels = imageData.data;
            for (let i = 0; i < pixels.length; i += 4) {
              const value = pixels[i] > 150 ? 255 : 0;
              pixels[i] = value;
              pixels[i + 1] = value;
              pixels[i + 2] = value;
            }
            ctx.putImageData(imageData, 0, 0);
          }
          const variantFile = await canvasToScannerFile(canvas, "invoice-" + label + ".png");
          if (variantFile) variants.push({ label: label, file: variantFile, canvas: canvas });
        };
        if (quick) {
          // 即時影格快照走與拍照相同的多尺度管線，但只取最有效的一組，
          // 避免每幾秒產生二十張圖拖慢手機。
          await makeVariant("快照2048", null, 0, false, 2048);
          await makeVariant("快照1600", null, 0, true, 1600);
          await makeVariant("快照1200", null, 0, true, 1200);
          await makeVariant("快照800", null, 0, true, 800);
          await makeVariant("快照反相", null, 0, "invert", 1400);
          await makeVariant("快照中心", { x: Math.round(sourceWidth * 0.19), y: Math.round(sourceHeight * 0.19), width: Math.round(sourceWidth * 0.62), height: Math.round(sourceHeight * 0.62) }, 0, true, 1400);
          await makeVariant("快照中心放大", { x: Math.round(sourceWidth * 0.275), y: Math.round(sourceHeight * 0.275), width: Math.round(sourceWidth * 0.45), height: Math.round(sourceHeight * 0.45) }, 0, "threshold", 1400);
          await makeVariant("快照左半", { x: 0, y: 0, width: Math.round(sourceWidth * 0.62), height: sourceHeight }, 0, true, 1600);
          return variants;
        }
        await makeVariant("縮放2048", null, 0, false, 2048);
        await makeVariant("縮放1600", null, 0, true, 1600);
        await makeVariant("縮放1200", null, 0, true, 1200);
        await makeVariant("縮放800", null, 0, true, 800);
        await makeVariant("高對比", null, 0, true, 1800);
        await makeVariant(
          "左半部",
          { x: 0, y: 0, width: Math.round(sourceWidth * 0.62), height: sourceHeight },
          0,
          true,
        );
        await makeVariant(
          "右半部",
          {
            x: Math.round(sourceWidth * 0.38),
            y: 0,
            width: Math.round(sourceWidth * 0.62),
            height: sourceHeight,
          },
          0,
          true,
        );
        await makeVariant(
          "上半部",
          { x: 0, y: 0, width: sourceWidth, height: Math.round(sourceHeight * 0.62) },
          0,
          true,
          1400,
        );
        await makeVariant(
          "下半部",
          {
            x: 0,
            y: Math.round(sourceHeight * 0.38),
            width: sourceWidth,
            height: Math.round(sourceHeight * 0.62),
          },
          0,
          true,
          1400,
        );
        await makeVariant(
          "中心",
          {
            x: Math.round(sourceWidth * 0.19),
            y: Math.round(sourceHeight * 0.19),
            width: Math.round(sourceWidth * 0.62),
            height: Math.round(sourceHeight * 0.62),
          },
          0,
          true,
          1400,
        );
        await makeVariant(
          "中心放大",
          {
            x: Math.round(sourceWidth * 0.275),
            y: Math.round(sourceHeight * 0.275),
            width: Math.round(sourceWidth * 0.45),
            height: Math.round(sourceHeight * 0.45),
          },
          0,
          "threshold",
          1400,
        );
        await makeVariant(
          "左上",
          { x: 0, y: 0, width: Math.round(sourceWidth * 0.58), height: Math.round(sourceHeight * 0.58) },
          0,
          true,
          1400,
        );
        await makeVariant(
          "右上",
          { x: Math.round(sourceWidth * 0.42), y: 0, width: Math.round(sourceWidth * 0.58), height: Math.round(sourceHeight * 0.58) },
          0,
          true,
          1400,
        );
        await makeVariant(
          "左下",
          { x: 0, y: Math.round(sourceHeight * 0.42), width: Math.round(sourceWidth * 0.58), height: Math.round(sourceHeight * 0.58) },
          0,
          true,
          1400,
        );
        await makeVariant(
          "右下",
          {
            x: Math.round(sourceWidth * 0.42),
            y: Math.round(sourceHeight * 0.42),
            width: Math.round(sourceWidth * 0.58),
            height: Math.round(sourceHeight * 0.58),
          },
          0,
          true,
          1400,
        );
        await makeVariant("旋轉90", null, 90, true);
        await makeVariant("旋轉270", null, 270, true);
        await makeVariant("旋轉180", null, 180, true);
      } catch (e) {
        console.warn("發票照片前處理失敗，改用原圖", e);
      } finally {
        if (image && image.close) image.close();
      }
      return variants;
    };

    const decodeScannerVariants = async (variants) => {
      const decoded = [];
      const remember = (text) => {
        if (text && decoded.indexOf(text) < 0) decoded.push(text);
        return isInvoiceQrText(text);
      };
      if (window.BarcodeDetector) {
        try {
          const detector = new BarcodeDetector({ formats: ["qr_code"] });
          if (variants[0] && variants[0].file) {
            try {
              const codes = await detector.detect(variants[0].file);
              for (const code of codes || []) {
                if (remember(code && code.rawValue)) return { invoice: code.rawValue, decoded: decoded };
              }
            } catch (e) {}
          }
          for (const variant of variants) {
            if (!variant.canvas) continue;
            try {
              const codes = await detector.detect(variant.canvas);
              for (const code of codes || []) {
                if (remember(code && code.rawValue)) return { invoice: code.rawValue, decoded: decoded };
              }
            } catch (e) {}
          }
        } catch (e) {}
      }
      if (!(await ensureQrLibrary())) return { invoice: "", decoded: decoded };
      for (const variant of variants) {
        const scanner = createQrScanner("qr-file-reader");
        try {
          const text = scanner.scanFileV2
            ? (await scanner.scanFileV2(variant.file, false)).decodedText
            : await scanner.scanFile(variant.file, false);
          if (remember(text)) return { invoice: text, decoded: decoded };
        } catch (e) {
          // 單一版本失敗是預期流程，繼續嘗試下一個版本。
        } finally {
          try { scanner.clear(); } catch (e) {}
        }
      }
      return { invoice: "", decoded: decoded };
    };


    // 即時掃描定期擷取完整影格當「照片」解碼：拍照上傳能成功而即時影格失敗時，
    // 差異在多尺度/多裁切版本與雙引擎，這裡把同一條管線搬到即時串流上。
    const captureScannerSnapshotFile = async (video) => {
      if (!video || !video.videoWidth || !video.videoHeight) return null;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvasToScannerFile(canvas, "invoice-snapshot.png");
    };

    const decodeScannerSnapshot = async (video, generation) => {
      if (scannerSnapshotBusy || scannerHandled || scannerBusy.value) return;
      if (!video || video.readyState < 2) return;
      scannerSnapshotBusy = true;
      try {
        const variants = [];
        const cropCanvas = document.createElement("canvas");
        if (drawScannerCrop(video, cropCanvas, 1, "raw", 1400)) {
          const cropFile = await canvasToScannerFile(cropCanvas, "invoice-frame-crop.png");
          if (cropFile) variants.push({ label: "方框裁切", file: cropFile, canvas: cropCanvas });
        }
        const snapshotFile = await captureScannerSnapshotFile(video);
        if (!snapshotFile) return;
        const quickVariants = await buildScannerImageVariants(snapshotFile, true);
        for (const variant of quickVariants) variants.push(variant);
        if (generation !== scannerGeneration || !showScannerModal.value || scannerHandled) return;
        const result = await decodeScannerVariants(variants);
        if (generation !== scannerGeneration || !showScannerModal.value || scannerHandled) return;
        if (result.invoice) handleDecodedInvoice(result.invoice);
        else if (result.decoded.length > 0) {
          const raw = String(result.decoded[0] || "");
          if (raw.indexOf("**") === 0) setScannerStatus("這是右側 QR，請改框左側 QR。", "warning");
        }
      } catch (e) {
        // 快照解碼失敗是預期流程，下一輪換影格再試。
      } finally {
        scannerSnapshotBusy = false;
      }
    };

    const startScannerSnapshotTimer = (getVideo, generation) => {
      if (scannerSnapshotTimer) clearInterval(scannerSnapshotTimer);
      let first = true;
      scannerSnapshotTimer = setInterval(() => {
        if (generation !== scannerGeneration || !showScannerModal.value || scannerHandled) return;
        decodeScannerSnapshot(getVideo(), generation);
      }, 1800);
      // 第一張快照早一點，讓使用者不用等完整週期。
      setTimeout(() => {
        if (first && generation === scannerGeneration && showScannerModal.value && !scannerHandled)
          decodeScannerSnapshot(getVideo(), generation);
        first = false;
      }, 1100);
    };

    const handleScannerPhoto = async (event) => {
      const file =
        event && event.target && event.target.files
          ? event.target.files[0]
          : null;
      if (event && event.target) event.target.value = "";
      if (!file || scannerBusy.value) return;
      if (!/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || "") && !/^image\//.test(file.type || "")) {
        setScannerStatus("請選擇 JPG、PNG、WebP 或 HEIC 圖片檔案。", "error");
        return;
      }
      scannerHandled = false;
      scannerBusy.value = true;
      const generation = ++scannerGeneration;
      setScannerStatus("正在讀取照片中的 QR，請稍候…", "info");
      clearScannerTimers();
      stopNativeScanner();
      stopFallbackScanner();
      try {
        const variants = await buildScannerImageVariants(file);
        if (generation !== scannerGeneration || !showScannerModal.value) return;
        const result = await decodeScannerVariants(variants);
        if (generation !== scannerGeneration || !showScannerModal.value) return;
        if (result.invoice && handleDecodedInvoice(result.invoice)) return;
        if (result.decoded.length > 0) {
          setScannerStatus(
            "照片不是左側 QR，請重拍左側或手動輸入。",
            "warning",
          );
        } else {
          setScannerStatus(
            "照片無法辨識，請讓左側 QR 更大、更清楚，或手動輸入。",
            "error",
          );
        }
      } catch (e) {
        console.warn("發票照片解碼失敗", e);
        setScannerStatus(
          "照片讀取失敗，可能是檔案格式不支援。請改用 JPG／PNG 照片、重新開啟相機，或手動輸入。",
          "error",
        );
      } finally {
        scannerBusy.value = false;
        // 不自動重啟相機，避免錯誤訊息被相機狀態立刻覆蓋。
      }
    };

    const replaceExactHashtag = (desc, oldTag, newTag) => String(desc || "").replace(/#([^\s#]+)/g, (m, tag) => tag === oldTag ? "#" + newTag : m);
    // 舊 bug 疊加標籤：基底 + 同一尾段重複 2 次以上。
    const stackedTagBase = (tag) => {
      const t = String(tag || "").replace(/#/g, "").trim();
      for (let tailLen = 1; tailLen <= Math.floor(t.length / 3); tailLen++) {
        const tail = t.slice(-tailLen);
        let rest = t;
        let count = 0;
        while (rest.length > tailLen && rest.endsWith(tail)) { rest = rest.slice(0, -tailLen); count++; }
        if (count >= (tailLen === 1 ? 3 : 2) && rest.length >= 2) return rest;
      }
      return "";
    };
    const cleanupLegacyStackedTags = () => {
      const projectTags = (data.project_budgets || []).map((p) => String((p && p.tag) || "").replace(/#/g, "").trim()).filter(Boolean);
      if (!projectTags.length) return 0;
      const allTags = new Set();
      (data.transactions || []).forEach((tx) => (tx && Array.isArray(tx.tags) ? tx.tags : []).forEach((t) => allTags.add(String(t).replace(/#/g, "").trim())));
      [].concat(data.quick_tags || [], data.custom_tags || []).forEach((t) => allTags.add(String(t).replace(/#/g, "").trim()));
      let merged = 0;
      allTags.forEach((tag) => {
        if (!tag || projectTags.includes(tag)) return;
        const base = stackedTagBase(tag);
        if (!base) return;
        const candidates = projectTags.filter((pt) => pt === base || pt.startsWith(base));
        if (candidates.length !== 1) return; // 候選不唯一不猜，避免合併錯專案
        const target = candidates[0];
        (data.transactions || []).forEach((tx) => {
          if (!tx) return;
          let changed = false;
          if (Array.isArray(tx.tags) && tx.tags.some((t) => String(t).replace(/#/g, "").trim() === tag)) {
            tx.tags = Array.from(new Set(tx.tags.map((t) => String(t).replace(/#/g, "").trim() === tag ? target : t)));
            changed = true;
          }
          if (tx.desc && tx.desc.includes("#" + tag)) { tx.desc = replaceExactHashtag(tx.desc, tag, target); changed = true; }
          if (changed) { tx.updated_at = Date.now(); merged++; }
        });
        const cleanList = (list) => Array.from(new Set((list || []).map((t) => String(t).replace(/#/g, "").trim() === tag ? target : t)));
        data.quick_tags = cleanList(data.quick_tags);
        data.custom_tags = cleanList(data.custom_tags);
        if (typeof trackDeletedKey === "function") { trackDeletedKey("qtag:" + tag); trackDeletedKey("ctag:" + tag); }
      });
      return merged;
    };
    const mergeTagSource = ref("");
    const mergeTagTarget = ref("");
    const allTagOptions = computed(() => {
      const counts = {};
      const add = (t) => { const c = String(t || "").replace(/#/g, "").trim(); if (c) counts[c] = (counts[c] || 0) + 1; };
      (data.transactions || []).forEach((tx) => (tx && Array.isArray(tx.tags) ? tx.tags : []).forEach(add));
      [].concat(data.quick_tags || [], data.custom_tags || []).forEach(add);
      (data.project_budgets || []).forEach((p) => add(p && p.tag));
      return Object.keys(counts).sort().map((name) => ({ name: name, count: counts[name] }));
    });
    const stackedTagSuggestions = computed(() => (allTagOptions.value || []).map((t) => {
      const base = stackedTagBase(t.name);
      if (!base) return null;
      const candidates = (allTagOptions.value || []).filter((x) => x.name !== t.name && (x.name === base || x.name.startsWith(base)));
      return { source: t.name, count: t.count, target: candidates.length === 1 ? candidates[0].name : base, needsTarget: candidates.length !== 1 };
    }).filter(Boolean));
    const applyStackedTagSuggestion = (s) => { if (!s) return; mergeTagSource.value = s.source; mergeTagTarget.value = s.needsTarget ? "" : s.target; };
    const mergeTagsManually = async () => {
      const source = String(mergeTagSource.value || "").replace(/#/g, "").trim();
      const target = String(mergeTagTarget.value || "").replace(/#/g, "").trim();
      if (!source || !target) return showAppAlert("請先選擇要合併的來源標籤與目標標籤。");
      if (source === target) return showAppAlert("來源與目標是同一個標籤，不需要合併。");
      if (!await showAppConfirm("確定把標籤「#" + source + "」全部合併到「#" + target + "」？明細、範本與快捷標籤都會一起更新，無法自動還原。")) return;
      let changed = 0;
      (data.transactions || []).forEach((tx) => {
        if (!tx) return;
        let hit = false;
        if (Array.isArray(tx.tags) && tx.tags.some((t) => String(t).replace(/#/g, "").trim() === source)) {
          tx.tags = Array.from(new Set(tx.tags.map((t) => String(t).replace(/#/g, "").trim() === source ? target : t)));
          hit = true;
        }
        if (tx.desc && tx.desc.includes("#" + source)) { tx.desc = replaceExactHashtag(tx.desc, source, target); hit = true; }
        if (hit) { tx.updated_at = Date.now(); changed++; }
      });
      const mergeList = (list) => Array.from(new Set((list || []).map((t) => String(t).replace(/#/g, "").trim() === source ? target : t)));
      data.quick_tags = mergeList(data.quick_tags);
      data.custom_tags = mergeList(data.custom_tags);
      if (data.smart_tags && data.smart_tags[source] !== undefined) {
        if (data.smart_tags[target] === undefined) data.smart_tags[target] = data.smart_tags[source];
        delete data.smart_tags[source];
        data.smart_tags_updated_at = Date.now();
      }
      (data.quick_entries || []).forEach((q) => {
        if (q && q.desc && q.desc.includes("#" + source)) { q.desc = replaceExactHashtag(q.desc, source, target); q.updated_at = Date.now(); }
      });
      (data.project_budgets || []).forEach((p) => {
        if (p && String(p.tag || "").replace(/#/g, "").trim() === source) { p.tag = target; p.updated_at = Date.now(); }
      });
      if (newTx.desc && newTx.desc.includes("#" + source)) newTx.desc = replaceExactHashtag(newTx.desc, source, target);
      if (Array.isArray(newTx.tags)) newTx.tags = Array.from(new Set(newTx.tags.map((t) => String(t).replace(/#/g, "").trim() === source ? target : t)));
      if (typeof trackDeletedKey === "function") { trackDeletedKey("qtag:" + source); trackDeletedKey("ctag:" + source); }
      if (typeof clearDeletedKey === "function") { clearDeletedKey("qtag:" + target); clearDeletedKey("ctag:" + target); }
      mergeTagSource.value = ""; mergeTagTarget.value = "";
      autoBackup(true, true);
      showSaveToast("已把 #" + source + " 合併到 #" + target + "（更新 " + changed + " 筆明細）");
    };
    const submitProjectBudget = () => {
      // 1. 寬鬆驗證：只強制要求名稱與金額上限
      projectBudgetForm.name = String(projectBudgetForm.name || "").trim();
      if (!projectBudgetForm.name || !isFinite(Number(projectBudgetForm.limit)) || Number(projectBudgetForm.limit) <= 0) {
        return showAppAlert("請填妥專案名稱與大於 0 的預算總額上限！");
      }
      if ((projectBudgetForm.startDate && !isValidDateString(projectBudgetForm.startDate)) || (projectBudgetForm.endDate && !isValidDateString(projectBudgetForm.endDate)))
        return showAppAlert("專案日期無效，請重新選擇日期");
      if (projectBudgetForm.startDate && projectBudgetForm.endDate && projectBudgetForm.startDate > projectBudgetForm.endDate)
        return showAppAlert("專案結束日期不可早於開始日期！");

      // 2. 絕對防呆：確保陣列結構存在
      if (!data.project_budgets) data.project_budgets = [];

      // 3. 智慧補全：未填標籤自動用名稱替代；未填日期則給予預設涵蓋極大範圍的日期
      let tagClean = (projectBudgetForm.tag || projectBudgetForm.name)
        .replace(/#/g, "")
        .trim();
      if (!tagClean) return showAppAlert("請填寫專案標籤");
      if ((data.project_budgets || []).some((p) => p && p.id !== editingProjectId.value && String(p.name || "").trim().toLowerCase() === projectBudgetForm.name.toLowerCase()))
        return showAppAlert("已有相同名稱的專案，請改用不同名稱");
      if ((data.project_budgets || []).some((p) => p && p.id !== editingProjectId.value && String(p.tag || "").replace(/#/g, "").trim() === tagClean))
        return showAppAlert("已有相同標籤的專案，請改用不同標籤，避免同一筆支出重複計算");
      let sDate = projectBudgetForm.startDate || getLocalISODate();
      let eDate = projectBudgetForm.endDate || "2099-12-31";

      if (editingProjectId.value) {
        // 編輯覆蓋模式
        let p = data.project_budgets.find(
          (x) => x.id === editingProjectId.value,
        );
        if (p) {
          const oldTag = String(p.tag || "").replace(/#/g, "").trim();
          if (oldTag && oldTag !== tagClean) {
            (data.transactions || []).forEach((tx) => {
              if (!tx) return;
              let changed = false;
              if (Array.isArray(tx.tags)) tx.tags = Array.from(new Set(tx.tags.map((t) => { const c = String(t).replace(/#/g, "").trim(); if (c === oldTag || (c.startsWith(oldTag) && stackedTagBase(c) === oldTag)) { changed = true; return tagClean; } return t; })));
              if (tx.desc && tx.desc.includes("#" + oldTag)) { tx.desc = replaceExactHashtag(tx.desc, oldTag, tagClean); changed = true; }
              if (changed) tx.updated_at = Date.now();
            });
            const renameTagList = (list) => Array.from(new Set((list || []).map((t)=>String(t).replace(/#/g,"").trim()===oldTag ? tagClean : t)));
            data.quick_tags = renameTagList(data.quick_tags);
            data.custom_tags = renameTagList(data.custom_tags);
            if (data.smart_tags && data.smart_tags[oldTag] !== undefined) {
              data.smart_tags[tagClean] = data.smart_tags[oldTag];
              delete data.smart_tags[oldTag];
              data.smart_tags_updated_at = Date.now();
            }
            (data.quick_entries || []).forEach((q) => {
              if (!q) return;
              let changed = false;
              if (q.desc && q.desc.includes("#" + oldTag)) { q.desc = replaceExactHashtag(q.desc, oldTag, tagClean); changed = true; }
              if (changed) q.updated_at = Date.now();
            });
            if (newTx.desc && newTx.desc.includes("#" + oldTag)) newTx.desc = replaceExactHashtag(newTx.desc, oldTag, tagClean);
            if (Array.isArray(newTx.tags)) newTx.tags = newTx.tags.map((t)=>String(t).replace(/#/g,"").trim()===oldTag ? tagClean : t);
            if (typeof trackDeletedKey === "function") { trackDeletedKey("qtag:" + oldTag); trackDeletedKey("ctag:" + oldTag); }
            if (typeof clearDeletedKey === "function") { clearDeletedKey("qtag:" + tagClean); clearDeletedKey("ctag:" + tagClean); }
          }
          p.name = projectBudgetForm.name;
          p.tag = tagClean;
          p.updated_at = Date.now();
          p.limit = projectBudgetForm.limit;
          p.startDate = sDate;
          p.endDate = eDate;
          if (eDate >= getLocalISODate()) p.archived_at = null;
        }
      } else {
        // 4. 寫入資料庫 (新增)
        data.project_budgets.push({
          updated_at: Date.now(),
          id: makeUniqueId("proj_"),
          name: projectBudgetForm.name,
          tag: tagClean,
          limit: projectBudgetForm.limit,
          startDate: sDate,
          endDate: eDate,
          archived_at: null,
        });
      }

      // 5. 關閉彈窗並清空表單
      closeProjectBudgetModal();
      autoBackup(true, true);
    };

    const archiveProjectBudget = async (id) => {
      const p = (data.project_budgets || []).find((x) => x && x.id === id);
      if (!p) return;
      if (p.archived_at) { p.archived_at = null; p.updated_at = Date.now(); showSaveToast("已恢復為進行中專案"); }
      else { if (!await showAppConfirm("確定封存此個人專案？封存後移到「已結束」，明細與標籤不會刪除。")) return; p.archived_at = Date.now(); p.updated_at = Date.now(); showSaveToast("已封存個人專案"); }
      autoBackup(true, true);
    };
    const deleteProjectBudget = async (id) => {
      if (await showAppConfirm("確定刪除此專案預算？")) {
        trackDeletion(id);
        data.project_budgets = data.project_budgets.filter(
          (p) => p && p.id !== id,
        );
        autoBackup(true, true);
      }
    };

    const projectBudgetStats = computed(() => {
      const txById = {};
      (data.transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
      const exactTag = (tx, tag) => {
        if (!tx || !tag) return false;
        if (Array.isArray(tx.tags) && tx.tags.map((t) => String(t).replace(/#/g, "").trim()).includes(tag)) return true;
        let tokens = String(tx.desc || tx.description || "").match(/#[^\s#，。,.!?;；:：]+/g) || [];
        return tokens.map((t) => t.substring(1)).includes(tag);
      };
      return (data.project_budgets || [])
        .map((proj) => {
          if (!proj) return null;
          let spent = 0;
          let tag = String(proj.tag || "").replace(/#/g, "").trim();
          (data.transactions || []).forEach((tx) => {
            if (!tx) return;
            if (dashboardScope.value !== "all" && tx.scope !== dashboardScope.value) return;
            const original = tx.is_refund && tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
            if (tx.is_refund && tx.ref_tx_id && !original) return;
            const inPeriod = tx.date >= proj.startDate && tx.date <= proj.endDate;
            const originalInPeriod = original && original.date >= proj.startDate && original.date <= proj.endDate;
            if (!inPeriod && !originalInPeriod) return;
            if (!exactTag(tx, tag) && !exactTag(original, tag)) return;
            (tx.debits || []).forEach((d) => {
              let a = (data.accounts || []).find((ac) => ac && ac.id === d.account_id);
              if (a && (a.type === "Expense" || a.type === "Income")) spent += Number(d.amount) || 0;
            });
            (tx.credits || []).forEach((c) => {
              let a = (data.accounts || []).find((ac) => ac && ac.id === c.account_id);
              if (a && (a.type === "Expense" || a.type === "Income")) spent -= Number(c.amount) || 0;
            });
          });
          return {
            ...proj,
            spent,
            remaining: proj.limit - spent,
            pct: Math.max(0, Math.min(Math.round((spent / proj.limit) * 100), 100)),
            isEnded: !!(proj.archived_at || (proj.endDate && proj.endDate !== "2099-12-31" && proj.endDate < getLocalISODate())),
          };
        })
        .filter(Boolean);
    });

    const filteredPersonalProjects = computed(() => {
      let rows = (projectBudgetStats.value || []).filter((p) => p && (projectCenterTab.value === "all" || (projectCenterTab.value === "ended" ? p.isEnded : !p.isEnded)));
      rows = rows.filter((p) => projectSearchHit([p.name, p.tag]));
      rows = rows.slice();
      if (projectCenterSort.value === "amount") rows.sort((a,b) => (Number(b.spent) || 0) - (Number(a.spent) || 0));
      else if (projectCenterSort.value === "endDate") rows.sort((a,b) => String(a.endDate || "9999-12-31").localeCompare(String(b.endDate || "9999-12-31")));
      else rows.sort((a,b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0));
      return rows;
    });
    const visiblePersonalProjects = computed(() => filteredPersonalProjects.value.slice(0, personalVisibleCount.value));

    const submitInitialStock = () => {
      initStock.symbol = normalizeStockSymbol(initStock.symbol);
      initStock.name = String(initStock.name || "").trim();
      if (initStock.date && !isValidDateString(initStock.date)) return showAppAlert("日期無效，請重新選擇日期");
      let s = Number(initStock.shares) || 0;
      if (initStock.unitType === "lot") s *= 1000;
      if (
        !initStock.symbol ||
        s <= 0 ||
        !(initStock.cost > 0 || initStock.price > 0)
      )
        return showAppAlert(!initStock.symbol ? "請輸入股票代號" : s <= 0 ? "請輸入股數（必須大於 0）" : "請輸入單價或總成本（擇一，必須大於 0）");
      let p = Number(initStock.price) || 0;
      let c = Number(initStock.cost) || 0;
      if (c <= 0 && p > 0) c = Math.round(s * p);
      if (p <= 0 && c > 0) p = Number((c / s).toFixed(2));
      let existingInv = data.investments.find(
        (i) => i && i.symbol === initStock.symbol,
      );
      let initCurrency = existingInv && existingInv.currency
        ? existingInv.currency
        : initStock.currency && initStock.currency !== "TWD"
          ? initStock.currency
          : /^[A-Za-z]/.test(String(initStock.symbol || "")) ? "USD" : "TWD";
      if (!requireCurrencyRates([initCurrency])) return;
      let initBaseCost = Math.round(c * investRate(initCurrency) * 100) / 100;
      if (existingInv) {
        existingInv.shares += s;
        existingInv.total_cost += initBaseCost;
        existingInv.currency = initCurrency;
        if (p > 0 && (!existingInv.last_price_at || (initStock.date || getLocalISODate()) >= new Date(existingInv.last_price_at).toISOString().substring(0, 10))) {
          existingInv.last_price = p;
          existingInv.last_price_at = Date.parse(initStock.date || getLocalISODate()) || Date.now();
        }
        existingInv.updated_at = Date.now();
      } else {
        data.investments.push({
          id: makeUniqueId("inv_"),
          symbol: initStock.symbol,
          name: initStock.name || initStock.symbol,
          shares: s,
          total_cost: initBaseCost,
          last_price: p || c / s,
          currency: initCurrency,
          updated_at: Date.now(),
        });
      }
      c = initBaseCost;
      let finalDate =
        initStock.date ||
        (typeof getLocalISODate === "function"
          ? getLocalISODate()
          : new Date().toISOString().split("T")[0]);
      data.transactions.unshift({
        id: makeUniqueId("tx_init_"),
        date: finalDate,
        scope: "personal",
        desc: `期初建倉 ${initStock.name || initStock.symbol} ${s}股`,
        debits: [{ account_id: "1103", amount: c }],
        credits: [{ account_id: "3101", amount: c }],
        invest_action: "init",
        invest_symbol: initStock.symbol,
        invest_shares: s,
        invest_cost_value: c,
      });
      showInitialStockModal.value = false;
      initStock.date =
        typeof getLocalISODate === "function"
          ? getLocalISODate()
          : new Date().toISOString().split("T")[0];
      initStock.symbol = "";
      initStock.name = "";
      initStock.shares = null;
      initStock.price = null;
      initStock.cost = null;
      initStock.unitType = "share";
      initStock.currency = "TWD";
      autoBackup(true, true);
      updateCharts();
    };

    const submitFixedAsset = () => {
      initFA.name = String(initFA.name || "").trim();
      if (!initFA.name || !(Number(initFA.cost) > 0) || !(Number(initFA.months) > 0) || !Number.isInteger(Number(initFA.months)) || (initFA.date && !isValidDateString(initFA.date)))
        return showAppAlert(!initFA.name ? "請輸入固定資產名稱" : !(Number(initFA.cost) > 0) ? "請輸入成本（必須大於 0）" : !(Number(initFA.months) > 0) || !Number.isInteger(Number(initFA.months)) ? "請輸入折舊月數（必須是大於 0 的整數）" : "請選擇有效日期");
      let monthlyDep = Math.round(initFA.cost / initFA.months);
      let newFaId = makeUniqueId("fa_");
      data.fixed_assets.push({
        id: newFaId,
        name: initFA.name,
        purchase_date: initFA.date,
        original_cost: initFA.cost,
        monthly_depreciation: monthlyDep,
        asset_account_id: "1201",
        accumulated_dep_account_id: "1201-DEP",
        expense_account_id: "5102",
        last_depreciation_date: null,
        is_disposed: false,
        scope: initFA.scope || "personal",
      });
      data.transactions.unshift({
        id: makeUniqueId("tx_fa_"),
        date: initFA.date,
        scope: initFA.scope,
        desc: `購入固定資產 ${initFA.name}`,
        debits: [{ account_id: "1201", amount: initFA.cost }],
        credits: [{ account_id: "3101", amount: initFA.cost }],
        fa_init_id: newFaId,
      });
      showAddFixedAssetModal.value = false;
      initFA.name = "";
      initFA.cost = null;
      initFA.months = 60;
      initFA.scope = "personal";
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 固定資產登錄成功！");
    };

    // --- 更新：支援政府補助金的處分/報廢邏輯 ---
    const openDisposalModal = (fa) => {
      disposalAsset.value = fa;
      disposalForm.type = "scrap";
      disposalForm.price = null;
      disposalForm.account = "";
      disposalForm.subsidyAmount = null;
      showDisposalModal.value = true;
    };

    const submitDisposal = () => {
      if (disposalForm.type === "sell" && (!isFinite(Number(disposalForm.price)) || Number(disposalForm.price) < 0))
        return showAppAlert("出售價格不可為負數");
      if (disposalForm.subsidyAmount !== null && disposalForm.subsidyAmount !== "" && disposalForm.subsidyAmount !== undefined && (!isFinite(Number(disposalForm.subsidyAmount)) || Number(disposalForm.subsidyAmount) < 0))
        return showAppAlert("補助金額不可為負數");
      if (
        disposalForm.type === "sell" &&
        (disposalForm.price === null || !disposalForm.account)
      )
        return showAppAlert("請填寫出售金額與入帳帳戶");
      if (
        disposalForm.type === "scrap" &&
        disposalForm.subsidyAmount > 0 &&
        !disposalForm.account
      )
        return showAppAlert("請選擇政府補助金的入帳帳戶");

      let fa = disposalAsset.value;
      if (!fa) return;
      let bookValue = getFABookValue(fa);
      let accDep = getFAAccDep(fa);
      let txObj = {
        id: makeUniqueId("tx_disp_"),
        date: getLocalISODate(),
        scope: fa.scope || "personal",
        desc: `處分資產: ${fa.name}`,
        debits: [{ account_id: "1201-DEP", amount: accDep }],
        credits: [{ account_id: "1201", amount: fa.original_cost }],
      };

      if (disposalForm.type === "scrap") {
        txObj.desc = `報廢資產: ${fa.name}`;
        if (disposalForm.subsidyAmount > 0) txObj.desc += ` (含政府補助款)`;

        let netLossGain = (disposalForm.subsidyAmount || 0) - bookValue;

        // 認列補助金入帳
        if (disposalForm.subsidyAmount > 0) {
          txObj.debits.push({
            account_id: disposalForm.account,
            amount: amountForAccount(disposalForm.account, disposalForm.subsidyAmount),
          });
        }

        // 結算淨損益
        if (netLossGain < 0) {
          txObj.debits.push({
            account_id: "4201",
            amount: Math.abs(netLossGain),
          });
        } else if (netLossGain > 0) {
          txObj.credits.push({ account_id: "4201", amount: netLossGain });
        }
      } else {
        txObj.debits.push({
          account_id: disposalForm.account,
          amount: amountForAccount(disposalForm.account, disposalForm.price),
        });
        let gain = disposalForm.price - bookValue;
        if (gain > 0) txObj.credits.push({ account_id: "4201", amount: gain });
        else if (gain < 0)
          txObj.debits.push({ account_id: "4201", amount: Math.abs(gain) });
      }
      data.transactions.unshift(txObj);
      fa.is_disposed = true;
      showDisposalModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 處分/報廢完成！");
    };

    const submitAddLoan = () => {
      initLoan.name = String(initLoan.name || "").trim();
      const effectivePrincipal = initLoan.unknownPrincipal ? estimatedLoanPrincipal.value : Number(initLoan.principal);
      if (!initLoan.name || !isFinite(effectivePrincipal) || effectivePrincipal <= 0 || !isFinite(Number(initLoan.payment)) || Number(initLoan.payment) <= 0)
        return showAppAlert(initLoan.unknownPrincipal ? "不知道剩餘本金時，請填每月還款與剩餘期數（或總期數＋已還期數）" : "請填妥貸款名稱、剩餘本金與每月還款");
      if (initLoan.unknownPrincipal && initLoan.repayType === "grace_interest")
        return showAppAlert("寬限期貸款無法用月付估算剩餘本金，請查銀行剩餘本金後再建立。");
      if (!initLoan.unknownRate && (!isFinite(Number(initLoan.rate)) || Number(initLoan.rate) < 0))
        return showAppAlert("請填寫年利率，或勾選不知道利率（估算）");
      if (!editingLoanId.value && initLoan.loanKind === "new" && !initLoan.disbursementAccountId)
        return showAppAlert("新貸款請選擇撥款入帳帳戶");
      let estimatedRate = Number(initLoan.rate) || 0;
      if (initLoan.unknownRate) {
        const periods = Number(initLoan.remainingPeriods) || ((Number(initLoan.totalPeriods) || 0) - (Number(initLoan.paidPeriods) || 0));
        if (!initLoan.unknownPrincipal && (!(periods > 0) || Number(initLoan.payment) * periods <= effectivePrincipal))
          return showAppAlert("不知道利率時，請填正確剩餘期數，且月付乘期數需大於剩餘本金，才能反推利率。");
        if (periods > 0 && Number(initLoan.payment) * periods > effectivePrincipal) {
          let lo = 0, hi = 0.05;
          for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; const pay = mid === 0 ? effectivePrincipal / periods : effectivePrincipal * mid / (1 - Math.pow(1 + mid, -periods)); if (pay < Number(initLoan.payment)) lo = mid; else hi = mid; }
          estimatedRate = Math.round(((lo + hi) / 2) * 12 * 10000) / 100;
        } else estimatedRate = 0;
      }
      if (
        initLoan.autoDeduct &&
        (!initLoan.deductDay || !initLoan.deductAccountId)
      )
        return showAppAlert("請填寫自動扣款日與扣繳帳戶");
      if (initLoan.repayType === "grace_interest" && (!isFinite(Number(initLoan.graceMonths)) || Number(initLoan.graceMonths) < 1))
        return showAppAlert("請填寫寬限期月數");
      if (editingLoanId.value) {
        const loan = (data.loans || []).find((l) => l && l.id === editingLoanId.value);
        if (!loan) return showAppAlert("找不到要編輯的貸款");
        const currentBalance = Math.abs(calculateBalance(loan.liability_acc_id || "", "all"));
        const diff = Math.round((effectivePrincipal - currentBalance) * 100) / 100;
        loan.name = initLoan.name;
        loan.interest_rate = estimatedRate;
        loan.rate_estimated = !!initLoan.unknownRate;
        loan.principal_estimated = !!initLoan.unknownPrincipal;
        loan.original_principal = Number(initLoan.originalPrincipal) || loan.original_principal || null;
        loan.remaining_periods = Number(initLoan.remainingPeriods) || loan.remaining_periods || 0;
        loan.monthly_payment = initLoan.payment;
        loan.auto_deduct = initLoan.autoDeduct;
        loan.deduct_day = initLoan.deductDay;
        loan.deduct_account_id = initLoan.deductAccountId;
        loan.repay_type = initLoan.repayType;
        loan.grace_months = initLoan.repayType === "grace_interest" ? Math.floor(Number(initLoan.graceMonths)) : 0;
        if (initLoan.repayType === "grace_interest" && !loan.grace_start_month) loan.grace_start_month = getLocalISODate().substring(0, 7);
        loan.updated_at = Date.now();
        const liabAcc = (data.accounts || []).find((a) => a && a.id === loan.liability_acc_id);
        if (liabAcc) liabAcc.name = initLoan.name;
        if (Math.abs(diff) >= 0.01) {
          data.transactions.unshift({
            id: makeUniqueId("tx_loan_adj_"),
            date: getLocalISODate(),
            scope: "personal",
            desc: "貸款本金修正: " + initLoan.name,
            debits: [{ account_id: diff > 0 ? "3101" : loan.liability_acc_id, amount: Math.abs(diff) }],
            credits: [{ account_id: diff > 0 ? loan.liability_acc_id : "3101", amount: Math.abs(diff) }],
            loan_adj_id: loan.id,
          });
        }
        resetInitLoan();
        showAddLoanModal.value = false;
        autoBackup(true, true);
        updateCharts();
        showAppAlert("✅ 貸款已更新");
        return;
      }

      let accId = makeUniqueId("loan_liab_");
      let loanId = makeUniqueId("loan_");
      data.accounts.push({
        id: accId,
        name: initLoan.name,
        type: "Liability",
        currency: "TWD",
        is_hidden: false,
      });

      data.loans.push({
        id: loanId,
        name: initLoan.name,
        liability_acc_id: accId,
        interest_rate: estimatedRate,
        rate_estimated: !!initLoan.unknownRate,
        principal_estimated: !!initLoan.unknownPrincipal,
        original_principal: Number(initLoan.originalPrincipal) || null,
        loan_kind: initLoan.loanKind || "existing",
        remaining_periods: Number(initLoan.remainingPeriods) || Math.max(0, (Number(initLoan.totalPeriods) || 0) - (Number(initLoan.paidPeriods) || 0)),
        unpaid_interest: 0,
        created_date: getLocalISODate(),
        start_month: getLocalISODate().substring(0,7),
        monthly_payment: initLoan.payment,
        auto_deduct: initLoan.autoDeduct,
        deduct_day: initLoan.deductDay,
        deduct_account_id: initLoan.deductAccountId,
        last_exec_month: "",
        repay_type: initLoan.repayType,
        grace_months: initLoan.repayType === "grace_interest" ? Math.floor(Number(initLoan.graceMonths)) : 0,
        grace_start_month: initLoan.repayType === "grace_interest" ? getLocalISODate().substring(0, 7) : "",
      });

      data.transactions.unshift({
        id: makeUniqueId("tx_loan_init_"),
        date: getLocalISODate(),
        scope: "personal",
        desc: initLoan.loanKind === "new" ? `貸款撥款: ${initLoan.name}` : `期初貸款本金: ${initLoan.name}`,
        debits: [{ account_id: initLoan.loanKind === "new" ? initLoan.disbursementAccountId : "3101", amount: initLoan.loanKind === "new" ? amountForAccount(initLoan.disbursementAccountId, effectivePrincipal) : effectivePrincipal }],
        credits: [{ account_id: accId, amount: effectivePrincipal }],
        loan_init_id: loanId,
        loan_account_id: accId,
      });
      newTx.loanId = loanId;
      initLoan.name = "";
      initLoan.principal = null;
      initLoan.rate = null;
      initLoan.payment = null;
      initLoan.autoDeduct = false;
      initLoan.deductDay = 1;
      initLoan.deductAccountId = "";
      initLoan.repayType = "principal_interest";
      initLoan.graceMonths = null;
      initLoan.loanKind = "existing"; initLoan.disbursementAccountId = ""; initLoan.remainingPeriods = null; initLoan.unknownRate = false; initLoan.unknownPrincipal = false; initLoan.originalPrincipal = null; initLoan.totalPeriods = null; initLoan.paidPeriods = null;
      showAddLoanModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 貸款建立成功！");
    };


    const resetInitLoan = () => {
      initLoan.name = ""; initLoan.principal = null; initLoan.rate = null; initLoan.payment = null;
      initLoan.autoDeduct = false; initLoan.deductDay = 1; initLoan.deductAccountId = "";
      initLoan.repayType = "principal_interest"; initLoan.graceMonths = null;
      initLoan.loanKind = "existing"; initLoan.disbursementAccountId = ""; initLoan.remainingPeriods = null;
      initLoan.unknownRate = false; initLoan.unknownPrincipal = false; initLoan.originalPrincipal = null;
      initLoan.totalPeriods = null; initLoan.paidPeriods = null; editingLoanId.value = "";
    };
    const openAddLoan = () => { resetInitLoan(); showAddLoanModal.value = true; };
    const openEditLoan = (loan) => {
      if (!loan) return;
      editingLoanId.value = loan.id;
      initLoan.name = loan.name || "";
      initLoan.principal = Math.abs(calculateBalance(loan.liability_acc_id || "", "all"));
      initLoan.rate = Number(loan.interest_rate) || 0;
      initLoan.payment = Number(loan.monthly_payment) || null;
      initLoan.autoDeduct = !!loan.auto_deduct;
      initLoan.deductDay = Number(loan.deduct_day) || 1;
      initLoan.deductAccountId = loan.deduct_account_id || "";
      initLoan.repayType = loan.repay_type || "principal_interest";
      initLoan.graceMonths = Number(loan.grace_months) || null;
      initLoan.loanKind = loan.loan_kind || "existing";
      initLoan.disbursementAccountId = "";
      initLoan.remainingPeriods = Number(loan.remaining_periods) || null;
      initLoan.unknownRate = !!loan.rate_estimated;
      initLoan.unknownPrincipal = false;
      initLoan.originalPrincipal = Number(loan.original_principal) || null;
      initLoan.totalPeriods = null; initLoan.paidPeriods = null;
      showAddLoanModal.value = true;
    };
    const deleteLoan = async (loan) => {
      if (!loan) return;
      const repayCount = (data.transactions || []).filter((tx) => tx && tx.loan_id === loan.id).length;
      const balance = Math.abs(calculateBalance(loan.liability_acc_id || "", "all"));
      if (repayCount > 0 || balance > 0) {
        if (!await showAppConfirm("此貸款已有 " + repayCount + " 筆還款紀錄、剩餘本金 $" + Math.round(balance).toLocaleString() + "。\n\n確定結案？結案後不再顯示於貸款清單、停止自動扣款，歷史明細保留。")) return;
        loan.closed = true; loan.auto_deduct = false; loan.closed_at = Date.now(); loan.updated_at = Date.now();
        autoBackup(true, true); updateCharts();
        showAppAlert("✅ 貸款已結案");
        return;
      }
      if (!await showAppConfirm("確定刪除此貸款？建立明細與負債科目會一併移除。")) return;
      (data.transactions || []).filter((tx) => tx && tx.loan_init_id === loan.id).forEach((tx) => trackDeletion(tx.id));
      data.transactions = (data.transactions || []).filter((tx) => !(tx && tx.loan_init_id === loan.id));
      if (loan.liability_acc_id) trackDeletion(loan.liability_acc_id);
      data.accounts = (data.accounts || []).filter((a) => !(a && a.id === loan.liability_acc_id));
      trackDeletion(loan.id);
      data.loans = (data.loans || []).filter((l) => l && l.id !== loan.id);
      autoBackup(true, true); updateCharts();
    };
    const openRateModal = (loan) => {
      activeLoan.value = loan;
      rateData.rate = loan.interest_rate;
      showRateModal.value = true;
    };
    const submitRateAdjust = () => {
      if (!isFinite(Number(rateData.rate)) || Number(rateData.rate) < 0) return showAppAlert("請輸入不小於 0 的利率");
      activeLoan.value.interest_rate = Number(rateData.rate);
      activeLoan.value.rate_estimated = false;
      showRateModal.value = false;
      autoBackup(true, true);
      showAppAlert("✅ 利率修改成功！修正後從下一期開始計算，不會回溯修改過去明細。");
    };

    const submitAddGoal = () => {
      if (initGoal.deadline && !isValidDateString(initGoal.deadline)) return showAppAlert("截止日期無效，請重新選擇日期");
      initGoal.name = String(initGoal.name || "").trim();
      if (!initGoal.name || !isFinite(Number(initGoal.target)) || Number(initGoal.target) <= 0)
        return showAppAlert("請填寫目標名稱與大於 0 的金額");
      let tagClean = initGoal.tag
        ? initGoal.tag.replace("#", "").trim()
        : initGoal.name.replace(/\s+/g, "");
      let duplicateGoal = (data.savings_goals || []).some((g) =>
        g && g.id !== initGoal.id && (g.tag === tagClean || String(g.name || "").trim().toLowerCase() === initGoal.name.toLowerCase()),
      );
      if (duplicateGoal) return showAppAlert("已有相同名稱或標籤的儲蓄目標，請改用不同標籤");

      if (initGoal.id) {
        // 編輯模式
        let g = data.savings_goals.find((x) => x && x.id === initGoal.id);
        if (g) {
          g.name = initGoal.name;
          g.tag = tagClean;
          g.target = initGoal.target;
          g.deadline = initGoal.deadline;
        }
      } else {
        // 新增模式
        data.savings_goals.push({
          id: makeUniqueId("goal_"),
          name: initGoal.name,
          tag: tagClean,
          target: initGoal.target,
          deadline: initGoal.deadline,
          saved: 0,
        });
      }
      showAddGoalModal.value = false;
      initGoal.name = "";
      initGoal.tag = "";
      initGoal.target = null;
      initGoal.deadline = "";
      autoBackup(true, true);
      showAppAlert("✅ 目標儲存成功！");
    };
    const openUpdateGoalModal = (goal) => {
      activeGoal.value = goal;
      updateGoalData.amount = null;
      updateGoalData.type = "add";
      showUpdateGoalModal.value = true;
    };
    const submitUpdateGoal = () => {
      if (!activeGoal.value || !isFinite(Number(updateGoalData.amount))) return showAppAlert("請輸入有效金額");
      if (updateGoalData.type === "add" && Number(updateGoalData.amount) <= 0) return showAppAlert("新增金額必須大於 0");
      if (updateGoalData.type !== "add" && Number(updateGoalData.amount) < 0) return showAppAlert("進度不可為負數");
      if (updateGoalData.type === "add") {
        activeGoal.value.saved = (Number(activeGoal.value.saved) || 0) + Number(updateGoalData.amount);
      } else {
        activeGoal.value.saved = Number(updateGoalData.amount);
      }
      if (activeGoal.value.saved < 0) activeGoal.value.saved = 0;
      showUpdateGoalModal.value = false;
      autoBackup(true, true);
      showAppAlert("✅ 進度已更新！");
    };
    const deleteGoal = async (id) => {
      if (!await showAppConfirm("確定刪除此儲蓄目標？")) return;
      trackDeletion(id);
      data.savings_goals = data.savings_goals.filter((g) => g && g.id !== id);
      autoBackup(true, true);
    };

    const openEditRecurring = (rec) => {
      if (!rec) return;
      editingRecurringId.value = rec.id;
      newRecurring.type = rec.type || "expense";
      newRecurring.desc = rec.desc || "";
      newRecurring.amount = Number(rec.amount) || null;
      newRecurring.day = Number(rec.day) || 1;
      newRecurring.account = rec.account || "";
      newRecurring.toAccount = rec.to_account || "";
      newRecurring.categoryAcc = rec.category_acc || "";
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    const cancelEditRecurring = () => {
      editingRecurringId.value = "";
      newRecurring.desc = ""; newRecurring.amount = null; newRecurring.day = 1;
      newRecurring.categoryAcc = ""; newRecurring.toAccount = "";
    };
    const toggleRecurringPaused = (rec) => {
      if (!rec) return;
      rec.paused = !rec.paused;
      rec.updated_at = Date.now();
      if (!rec.paused) rec.last_exec_month = getLocalISODate().substring(0, 7);
      autoBackup(true, true);
    };
    const addRecurring = () => {
      newRecurring.desc = String(newRecurring.desc || "").trim();
      if (!newRecurring.desc || !isFinite(Number(newRecurring.amount)) || Number(newRecurring.amount) <= 0 || !newRecurring.account)
        return showAppAlert("請填妥排程資訊，金額必須大於 0");
      if (newRecurring.type === "transfer" && (!newRecurring.toAccount || newRecurring.toAccount === newRecurring.account))
        return showAppAlert("轉帳排程請選擇不同的轉出與轉入帳戶");
      if (!Number.isInteger(Number(newRecurring.day)) || Number(newRecurring.day) < 1 || Number(newRecurring.day) > 31)
        return showAppAlert("每月執行日必須是 1 到 31 的整數");
      let categoryAcc = (data.accounts || []).find((a) => a && a.id === newRecurring.categoryAcc);
      if (newRecurring.type !== "transfer" && newRecurring.categoryAcc && (!categoryAcc || categoryAcc.type !== (newRecurring.type === "income" ? "Income" : "Expense")))
        return showAppAlert("排程分類與收支類型不符，請重新選擇");
      if (editingRecurringId.value) {
        const rec = (data.recurring || []).find((r) => r && r.id === editingRecurringId.value);
        if (!rec) return showAppAlert("找不到要編輯的排程");
        rec.type = newRecurring.type; rec.desc = newRecurring.desc;
        rec.amount = newRecurring.amount; rec.day = newRecurring.day;
        rec.account = newRecurring.account;
        rec.category_acc = newRecurring.type === "transfer" ? "" : (newRecurring.categoryAcc || "");
        rec.to_account = newRecurring.type === "transfer" ? newRecurring.toAccount : "";
        rec.updated_at = Date.now();
        cancelEditRecurring();
        autoBackup(true, true);
        showAppAlert("✅ 排程已更新");
        return;
      }
      data.recurring.push({
        id: makeUniqueId("rec_"),
        type: newRecurring.type,
        desc: newRecurring.desc,
        amount: newRecurring.amount,
        day: newRecurring.day,
        account: newRecurring.account,
        category_acc: newRecurring.type === "transfer" ? "" : (newRecurring.categoryAcc || ""),
        to_account: newRecurring.type === "transfer" ? newRecurring.toAccount : "",
        start_date: getLocalISODate(),
        created_at: Date.now(),
        start_month: getLocalISODate().substring(0, 7),
      });
      newRecurring.desc = "";
      newRecurring.amount = null;
      newRecurring.day = 1;
      newRecurring.categoryAcc = "";
      newRecurring.toAccount = "";
      autoBackup(true, true);
      showAppAlert("✅ 排程建立成功！");
    };
    const deleteRecurring = (id) => {
      trackDeletion(id);
      data.recurring = data.recurring.filter((r) => r && r.id !== id);
      autoBackup(true, true);
    };

    const addMainCategory = () => {
      let list = data.main_categories[settingCategoryMode.value] || [];
      const categoryName = String(newMainCat.value || "").trim();
      if (!categoryName) return showAppAlert("請輸入主分類名稱");
      if (list.some((name) => String(name || "").trim().toLowerCase() === categoryName.toLowerCase()))
        return showAppAlert("已有相同名稱的主分類");
      if (categoryName) {
        clearDeletedKey("mcat:" + settingCategoryMode.value + ":" + categoryName);
        data.main_categories[settingCategoryMode.value].push(categoryName);
        newMainCat.value = "";
        autoBackup(true, true);
      }
    };

    const renameMainCategory = async (type, oldName) => {
      const input = await showAppPrompt("主分類改名", oldName);
      if (input === null) return;
      const name = String(input || "").trim();
      if (!name || name === oldName) return;
      const list = (data.main_categories && data.main_categories[type]) || [];
      if (list.some((c) => String(c || "").trim().toLowerCase() === name.toLowerCase()))
        return showAppAlert("已有相同名稱的主分類");
      data.main_categories[type] = list.map((c) => c === oldName ? name : c);
      (data.accounts || []).forEach((a) => { if (a && a.type === type && a.category === oldName) { a.category = name; a.updated_at = Date.now(); } });
      if (data.budgets && data.budgets[oldName] !== undefined) {
        data.budgets[name] = data.budgets[oldName];
        delete data.budgets[oldName];
        trackDeletedKey("budget:" + oldName); clearDeletedKey("budget:" + name);
        markObjectUpdated("budgets");
      }
      trackDeletedKey("mcat:" + type + ":" + oldName);
      clearDeletedKey("mcat:" + type + ":" + name);
      autoBackup(true, true); updateCharts();
    };
    const renameSubCategory = async (acc) => {
      if (!acc) return;
      const input = await showAppPrompt("子分類改名", acc.name || "");
      if (input === null) return;
      const name = String(input || "").trim();
      if (!name) return showAppAlert("名稱不可空白");
      if ((data.accounts || []).some((a) => a && a.id !== acc.id && String(a.name || "").trim().toLowerCase() === name.toLowerCase()))
        return showAppAlert("已有相同名稱的帳戶或科目，請改用不同名稱");
      const iconInput = await showAppPrompt("子分類圖示（emoji）", acc.icon || "🏷️");
      if (iconInput === null) return;
      acc.name = name;
      if (String(iconInput || "").trim()) acc.icon = String(iconInput).trim();
      acc.updated_at = Date.now();
      (data.quick_entries || []).forEach((q) => { if (q && q.subAccount === acc.id) { q.subAccountName = name; q.updated_at = Date.now(); } });
      autoBackup(true, true); refreshIcons(); updateCharts();
    };
    const renameQuickTag = async (idx) => {
      const oldTag = (data.quick_tags || [])[idx];
      if (!oldTag) return;
      const input = await showAppPrompt("標籤改名（無須加 #）", oldTag);
      if (input === null) return;
      const name = String(input || "").replace(/#/g, "").trim();
      if (!name || name === oldTag) return;
      if ((data.quick_tags || []).includes(name) || (data.custom_tags || []).includes(name))
        return showAppAlert("已有相同標籤，請改用下方「標籤合併清理」合併。");
      mergeTagSource.value = oldTag; mergeTagTarget.value = name;
      await mergeTagsManually();
    };
    const deleteMainCategory = (type, name) => {
      if (getSubAccounts(type, name, true).length > 0)
        return showAppAlert("請先清空子類別");
      trackDeletedKey("mcat:" + type + ":" + name);
      data.main_categories[type] = (data.main_categories[type] || []).filter(
        (c) => c !== name,
      );
      autoBackup(true, true);
    };
    const addSubCategory = () => {
      const subCategoryName = String(newSubCat.name || "").trim();
      if (!subCategoryName || !newSubCat.main) return showAppAlert("請填寫子分類名稱並選擇主分類");
      if ((data.accounts || []).some((a) => a && String(a.name || "").trim().toLowerCase() === subCategoryName.toLowerCase()))
        return showAppAlert("已有相同名稱的帳戶或科目，請改用不同名稱");
      if (subCategoryName && newSubCat.main) {
        data.accounts.push({
          id: makeUniqueId("acc_"),
          name: subCategoryName,
          type: settingCategoryMode.value,
          category: newSubCat.main,
          currency: "TWD",
          is_hidden: false,
          icon: newSubCat.icon || "🏷️",
        });
        newSubCat.name = "";
        newSubCat.icon = "";
        autoBackup();
        refreshIcons();
      }
    };
        const addPreset = () => {
      const tag = String(newPreset.value || "").replace(/#/g, "").trim();
      if (!tag) return;
      if (!Array.isArray(data.quick_tags)) data.quick_tags = [];
      if (!Array.isArray(data.custom_tags)) data.custom_tags = [];
      clearDeletedKey("qtag:" + tag);
      clearDeletedKey("ctag:" + tag);
      if (!data.quick_tags.includes(tag)) data.quick_tags.push(tag);
      if (!data.custom_tags.includes(tag)) data.custom_tags.push(tag);
      newPreset.value = "";
      autoBackup(true, true);
    };
        const removePreset = (idx) => {
      let removed = data.quick_tags[idx];
      if (removed) {
        trackDeletedKey("qtag:" + removed);
        trackDeletedKey("ctag:" + removed);
        data.custom_tags = (data.custom_tags || []).filter((tag) => tag !== removed);
      }
      data.quick_tags.splice(idx, 1);
      autoBackup(true, true);
    };
    const toggleAccountVisibility = (id) => {
      let a = data.accounts.find((a) => a && a.id === id);
      if (a) {
        a.is_hidden = !a.is_hidden;
        autoBackup();
        refreshIcons();
      }
    };
    const deleteAccount = async (id) => {
      // 【新增】系統核心帳戶防刪保護
      const systemReservedIds = [
        "1101",
        "1103",
        "1104",
        "1201",
        "1201-DEP",
        "3101",
        "4201",
        "4202",
        "5102",
        "5103",
      ];
      if (systemReservedIds.includes(id)) {
        return showAppAlert(
          "⚠️ 此為系統核心保留科目，無法刪除！\n若不想使用，請點選左側「眼睛」圖示將其隱藏。",
        );
      }

      const linkedTxCount = (data.transactions || []).filter((tx) => tx && [].concat(tx.debits || [], tx.credits || []).some((e) => e && e.account_id === id)).length;
      const linkedRefCount = (data.quick_entries || []).filter((q) => q && [q.subAccount,q.paymentAcc,q.fromAcc,q.toAcc].includes(id)).length + (data.loans || []).filter((l) => l && [l.liability_acc_id,l.deduct_account_id].includes(id)).length + (data.installments || []).filter((i) => i && [i.debit_acc,i.credit_acc].includes(id)).length;
      if (linkedTxCount) return showAppAlert("已有 " + linkedTxCount + " 筆紀錄" + (linkedRefCount ? "，另有 " + linkedRefCount + " 個範本／貸款／分期連動" : "") + "，請改用隱藏");
      if (await showAppConfirm((linkedRefCount ? "⚠️ 仍被 " + linkedRefCount + " 個範本／貸款／分期使用，刪除後那些設定會失效。\n\n" : "") + "確定刪除?")) {
        trackDeletion(id);
        data.accounts = data.accounts.filter((a) => a && a.id !== id);
        autoBackup(true, true);
        if (typeof refreshIcons === "function") refreshIcons();
      }
    };

    // ==========================================
    // [Phase 4] PWA 本機推播提醒核心邏輯
    // ==========================================
    const isStandalonePwa = () =>
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
    let dailyNotificationAttemptAt = 0;
    const showDailyNotificationSafely = () => {
      // Android Chrome/PWA 禁止直接建構 Notification（Illegal constructor），
      // 必須經 ServiceWorkerRegistration.showNotification；所有錯誤在此隔離，
      // 絕不冒泡到同步、儲存或自動任務流程。
      try {
        if (!("Notification" in window) || Notification.permission !== "granted") return;
        if (Date.now() - dailyNotificationAttemptAt < 10 * 60 * 1000) return;
        dailyNotificationAttemptAt = Date.now();
        const todayStr = typeof getLocalISODate === "function" ? getLocalISODate() : new Date().toISOString().split("T")[0];
        if (localStorage.getItem("ledger_last_notified") === todayStr) return;
        const options = { body: "您今天還沒記帳喔！花個 10 秒鐘記錄一下吧 💰", icon: "./logo.png", tag: "kadu-daily-reminder-" + todayStr };
        const markNotified = () => { try { localStorage.setItem("ledger_last_notified", todayStr); } catch (e) {} };
        if ("serviceWorker" in navigator && navigator.serviceWorker.ready) {
          navigator.serviceWorker.ready
            .then((registration) => registration.showNotification("Kadu｜卡度記帳", options))
            .then(markNotified)
            .catch((e) => console.warn("每日提醒通知顯示失敗，已隔離不影響同步", e));
        } else {
          console.warn("Service Worker 尚未就緒，略過每日提醒通知");
        }
      } catch (e) {
        console.warn("每日提醒通知失敗，已隔離不影響同步", e);
      }
    };
    const toggleNotifications = async () => {
      if (!settings.notificationTime) settings.notificationTime = "20:00";
      if (!("Notification" in window)) {
        const isIosSafari = /iPad|iPhone|iPod/.test(navigator.userAgent || "") && /Safari/.test(navigator.userAgent || "");
        showAppAlert(isIosSafari && !isStandalonePwa()
          ? "⚠️ Safari 分頁不支援系統推播。請點分享按鈕 →「加入主畫面」，再從主畫面圖示打開 Kadu 後開啟提醒。"
          : "⚠️ 您的設備或瀏覽器不支援系統推播通知。請改用已加入主畫面的 App 開啟。");
        settings.notificationsEnabled = false;
        return;
      }
      if (settings.notificationsEnabled) {
        const permission = await Notification.requestPermission();
        if (permission === "granted") {
          showAppAlert("✅ 每日記帳提醒已開啟：每天 " + settings.notificationTime + " 後，若今天還沒記帳且 App 在背景開啟中，會跳出提醒。App 完全關閉時瀏覽器無法保證推播。");
          saveSettings(false);
          runAutoTasks();
        } else {
          showAppAlert("⚠️ 推播權限遭拒，請至瀏覽器／系統設定中手動允許通知。");
          settings.notificationsEnabled = false;
        }
      } else {
        saveSettings(false);
      }
    };
    const saveNotificationTime = () => {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.notificationTime || "")) settings.notificationTime = "20:00";
      saveSettings(false);
      if (settings.notificationsEnabled) showSaveToast("提醒時間已改為每天 " + settings.notificationTime);
    };

    const runAutoTasks = () => {
      let curM = getLocalISODate().substring(0, 7);
      let today = new Date().getDate();

      // 固定資產折舊 (支援補齊歷史未折舊月份)
      (data.fixed_assets || []).forEach((fa) => {
        if (!fa || fa.is_disposed) return;
        let ld = fa.last_depreciation_date || fa.purchase_date || "";
        if (ld && ld.length >= 7) {
          let startY = parseInt(ld.substring(0, 4));
          let startM = parseInt(ld.substring(5, 7));
          let loopY = startY;
          let loopM = startM;
          let processCount = 0;

          while (true) {
            loopM++;
            if (loopM > 12) {
              loopM = 1;
              loopY++;
            }
            let targetM = `${loopY}-${String(loopM).padStart(2, "0")}`;

            if (targetM > curM) break;

            let depId = "tx_dep_" + fa.id + "_" + targetM;
            let deletedMonths = Array.isArray(fa.deleted_depreciation_months)
              ? fa.deleted_depreciation_months
              : [];
            let alreadyExists = (data.transactions || []).some(
              (tx) => tx && tx.asset_id === fa.id && String(tx.date || "").substring(0, 7) === targetM,
            );
            if (
              deletedMonths.includes(targetM) ||
              (data.deleted_ids || []).includes(depId) ||
              alreadyExists
            ) {
              fa.last_depreciation_date = targetM + "-01";
              continue;
            }
            let currentAccDep = getFAAccDep(fa);
            let depAmount = Math.min(
              Number(fa.monthly_depreciation) || 0,
              Math.max(0, (Number(fa.original_cost) || 0) - currentAccDep),
            );
            if (depAmount <= 0) {
              fa.last_depreciation_date = targetM + "-01";
              continue;
            }

            data.transactions.unshift({
              id: depId,
              date: `${targetM}-01`,
              desc: `${fa.name} 自動折舊`,
              scope: fa.scope || "personal",
              auto_generated: true,
              asset_id: fa.id,
              debits: [
                {
                  account_id: fa.expense_account_id,
                  amount: depAmount,
                },
              ],
              credits: [
                {
                  account_id: fa.accumulated_dep_account_id,
                  amount: depAmount,
                },
              ],
            });
            fa.last_depreciation_date = `${targetM}-01`;
            processCount++;

            if (processCount > 600) break;
          }
        }
      });

      // 分期付款排程
      (data.installments || []).forEach((inst) => {
        if (!inst || !inst.next_month) return;
        while (inst.paid_periods < inst.periods && inst.next_month <= curM) {
          let dueDayNum = Math.min(Number(inst.date_day) || 1, new Date(Number(inst.next_month.substring(0, 4)), Number(inst.next_month.substring(5, 7)), 0).getDate());
          if (inst.next_month === curM && today < dueDayNum) break;
          let existingInstTx = (data.transactions || []).some((tx) =>
            tx && tx.inst_id === inst.id && String(tx.date || "").substring(0, 7) === inst.next_month,
          );
          if (existingInstTx || (Array.isArray(inst.deleted_months) && inst.deleted_months.includes(inst.next_month))) {
            inst.paid_periods++;
            inst.updated_at = Date.now();
            let dp = inst.next_month.split("-");
            let dy = Number(dp[0]), dm = Number(dp[1]) + 1;
            if (dm > 12) { dm = 1; dy++; }
            inst.next_month = `${dy}-${String(dm).padStart(2, "0")}`;
            continue;
          }
          let dayNum = Math.min(Number(inst.date_day) || 1, new Date(Number(inst.next_month.substring(0, 4)), Number(inst.next_month.substring(5, 7)), 0).getDate());
          let day = String(dayNum).padStart(2, "0");
          let amt =
            inst.paid_periods === 0 && inst.first_amount
              ? inst.first_amount
              : inst.amount_per_period;
          data.transactions.unshift({
            id: "tx_inst_" + inst.id + "_" + inst.next_month,
            date: `${inst.next_month}-${day}`,
            desc: `${inst.desc} (${inst.paid_periods + 1}/${inst.periods}期)`,
            scope: inst.scope,
            auto_generated: true,
            inst_id: inst.id,
            debits: [{ account_id: inst.debit_acc, amount: amt }],
            credits: [{ account_id: inst.credit_acc, amount: amountForAccount(inst.credit_acc, amt) }],
            savings_goal_contributions: (inst.savings_goal_ids || []).map((id) => ({ id, amount: amt })),
          });
          (inst.savings_goal_ids || []).forEach((id) => {
            let goal = (data.savings_goals || []).find((g) => g && g.id === id);
            if (goal) goal.saved = Math.max(0, (Number(goal.saved) || 0) + amt);
          });
          inst.paid_periods++;
          let p = inst.next_month.split("-");
          let y = Number(p[0]);
          let m = Number(p[1]) + 1;
          if (m > 12) {
            m = 1;
            y++;
          }
          inst.next_month = `${y}-${String(m).padStart(2, "0")}`;
        }
      });

      // 週期性收支排程：補齊漏跑月份，deterministic ID 防重複。
      (data.recurring || []).forEach((rec) => {
        if (!rec) return;
        if (rec.paused) { rec.last_exec_month = curM; return; }
        if (!(Number(rec.amount) > 0) || !rec.account) return;
        if (rec.type !== "expense" && rec.type !== "income" && rec.type !== "transfer") return;
        let recPayAcc = (data.accounts || []).find((a) => a && a.id === rec.account);
        if (!recPayAcc || (recPayAcc.type !== "Asset" && recPayAcc.type !== "Liability")) return;
        let day = Math.min(31, Math.max(1, Number(rec.day) || 1));
        let startMonth = rec.start_month || curM;
        if (rec.last_exec_month) {
          let lp = rec.last_exec_month.split("-");
          let ly = Number(lp[0]), lm = Number(lp[1]) + 1;
          if (lm > 12) { lm = 1; ly++; }
          startMonth = `${ly}-${String(lm).padStart(2, "0")}`;
        } else if (rec.created_at) {
          let created = new Date(rec.created_at);
          if (!isNaN(created.getTime()))
            startMonth = created.getFullYear() + "-" + String(created.getMonth() + 1).padStart(2, "0");
        }
        let cursor = startMonth;
        let guard = 0;
        while (cursor <= curM && guard++ < 600) {
          let isCurrent = cursor === curM;
          let clampedDay = Math.min(day, new Date(Number(cursor.substring(0, 4)), Number(cursor.substring(5, 7)), 0).getDate());
          let occurrenceDate = cursor + "-" + String(clampedDay).padStart(2, "0");
          if ((!isCurrent || today >= clampedDay) && (!rec.start_date || occurrenceDate >= rec.start_date)) {
            let txId = "tx_rec_" + rec.id + "_" + cursor;
            let exists = (data.transactions || []).some((tx) => tx && (tx.id === txId || (tx.recurring_id === rec.id && String(tx.date || "").substring(0, 7) === cursor)));
            if (!exists && !(data.deleted_ids || []).includes(txId)) {
              let txObj = {
                id: txId,
                date: `${cursor}-${String(clampedDay).padStart(2, "0")}`,
                scope: rec.scope || "personal",
                desc: `[定期] ${rec.desc}`,
                debits: [],
                credits: [],
                auto_generated: true,
                recurring_id: rec.id,
              };
              if (rec.type === "transfer") {
                const toAcc = (data.accounts || []).find((a) => a && a.id === rec.to_account && (a.type === "Asset" || a.type === "Liability"));
                if (!toAcc || toAcc.id === rec.account) return;
                txObj.debits.push({ account_id: toAcc.id, amount: amountForAccount(toAcc.id, rec.amount) });
                txObj.credits.push({ account_id: rec.account, amount: amountForAccount(rec.account, rec.amount) });
              } else if (rec.type === "expense") {
                let sub = data.accounts.find((a) => a && a.id === rec.category_acc && a.type === "Expense")
                  || data.accounts.find((a) => a && a.type === "Expense" && a.name === rec.desc)
                  || data.accounts.find((a) => a && a.type === "Expense" && /房租|租金|住房/.test(rec.desc || "") && /房租|租金|住房|居住/.test((a.name || "") + (a.category || "")))
                  || data.accounts.find((a) => a && a.type === "Expense" && a.id !== "5102" && a.id !== "5103" && /其他|雜項|未分類/.test(a.name || ""));
                if (!sub) {
                  sub = { id: "exp_recurring_other", name: "其他支出", type: "Expense", category: "未分類", currency: "TWD", is_hidden: false, icon: "🏷️" };
                  if (!data.accounts.some((a) => a && a.id === sub.id)) data.accounts.push(sub);
                  if (!data.main_categories) data.main_categories = { Expense: [], Income: [] };
                  if (!data.main_categories.Expense.includes("未分類")) data.main_categories.Expense.push("未分類");
                }
                txObj.debits.push({ account_id: sub.id, amount: rec.amount });
                txObj.credits.push({ account_id: rec.account, amount: amountForAccount(rec.account, rec.amount) });
              } else {
                let sub = data.accounts.find((a) => a && a.id === rec.category_acc && a.type === "Income")
                  || data.accounts.find((a) => a && a.type === "Income" && a.name === rec.desc)
                  || data.accounts.find((a) => a && a.type === "Income" && a.id !== "4201" && a.id !== "4202" && /其他|雜項|未分類/.test(a.name || ""));
                if (!sub) {
                  sub = { id: "inc_recurring_other", name: "其他收入", type: "Income", category: "未分類", currency: "TWD", is_hidden: false, icon: "💰" };
                  if (!data.accounts.some((a) => a && a.id === sub.id)) data.accounts.push(sub);
                  if (!data.main_categories) data.main_categories = { Expense: [], Income: [] };
                  if (!data.main_categories.Income.includes("未分類")) data.main_categories.Income.push("未分類");
                }
                txObj.debits.push({ account_id: rec.account, amount: amountForAccount(rec.account, rec.amount) });
                txObj.credits.push({ account_id: sub.id, amount: rec.amount });
              }
              data.transactions.unshift(txObj);
            }
            rec.last_exec_month = cursor;
          }
          let parts = cursor.split("-");
          let y = Number(parts[0]), m = Number(parts[1]) + 1;
          if (m > 12) { m = 1; y++; }
          cursor = `${y}-${String(m).padStart(2, "0")}`;
        }
      });

      // 獨立的貸款自動扣款引擎：補齊漏跑月份，逐月重算本息。
      (data.loans || []).forEach((loan) => {
        if (!loan || loan.closed || !loan.auto_deduct || !(Number(loan.monthly_payment) > 0) || !loan.deduct_account_id) return;
        let day = Math.min(31, Math.max(1, Number(loan.deduct_day) || 1));
        let cursor = loan.start_month || (loan.created_date ? String(loan.created_date).substring(0,7) : curM);
        if (loan.pending_auto_debit && loan.pending_auto_debit.month) cursor = loan.pending_auto_debit.month;
        if (loan.last_exec_month) {
          let lp = loan.last_exec_month.split("-");
          let ly = Number(lp[0]), lm = Number(lp[1]) + 1;
          if (lm > 12) { lm = 1; ly++; }
          cursor = `${ly}-${String(lm).padStart(2, "0")}`;
        }
        let guard = 0;
        while (cursor <= curM && guard++ < 600) {
          let clampedDay = Math.min(day, new Date(Number(cursor.substring(0, 4)), Number(cursor.substring(5, 7)), 0).getDate());
          const occurrenceDate = cursor + "-" + String(clampedDay).padStart(2, "0");
          if ((cursor !== curM || today >= clampedDay) && (!loan.created_date || occurrenceDate >= loan.created_date)) {
            let cp = Math.abs(calculateBalance(loan.liability_acc_id, "all"));
            if (cp > 0) {
              let interest = Math.round(cp * ((Number(loan.interest_rate) || 0) / 100 / 12));
              let graceElapsed = loan.grace_start_month ? (Number(cursor.substring(0,4)) - Number(String(loan.grace_start_month).substring(0,4))) * 12 + (Number(cursor.substring(5,7)) - Number(String(loan.grace_start_month).substring(5,7))) : -1;
              let inGrace = Number(loan.grace_months) > 0 && graceElapsed >= 0 && graceElapsed < Number(loan.grace_months);
              interest += Number(loan.unpaid_interest) || 0;
              interest = Math.min(loan.monthly_payment, interest);
              let principal = inGrace ? 0 : Math.min(Math.max(loan.monthly_payment - interest, 0), cp);
              let totalDeduct = principal + interest;
              const deductAcc = (data.accounts || []).find((a) => a && a.id === loan.deduct_account_id);
              if (deductAcc && deductAcc.type === "Asset" && calculateBalance(deductAcc.id, "all") < amountForAccount(deductAcc.id, totalDeduct)) {
                loan.pending_auto_debit = { month: cursor, amount: totalDeduct, account_id: deductAcc.id };
                break;
              }
              loan.unpaid_interest = Math.max(0, (Math.round(cp * ((Number(loan.interest_rate) || 0) / 100 / 12)) + (Number(loan.unpaid_interest) || 0)) - interest);
              if (loan.pending_auto_debit && loan.pending_auto_debit.month === cursor) delete loan.pending_auto_debit;
              let txId = "tx_loan_auto_" + loan.id + "_" + cursor;
              if (totalDeduct > 0 && !(data.transactions || []).some((tx) => tx && tx.id === txId) && !(data.deleted_ids || []).includes(txId)) {
                data.transactions.unshift({
                  id: txId,
                  date: `${cursor}-${String(clampedDay).padStart(2, "0")}`,
                  scope: loan.scope || "personal",
                  desc: `[自動扣款] 貸款還款: ${loan.name}`,
                  debits: [
                    { account_id: loan.liability_acc_id, amount: principal },
                    { account_id: "5103", amount: interest },
                  ].filter((entry) => entry.amount > 0),
                  credits: [{ account_id: loan.deduct_account_id, amount: amountForAccount(loan.deduct_account_id, totalDeduct) }],
                  auto_generated: true,
                  loan_id: loan.id,
                  loan_repay_type: inGrace ? "grace_interest" : "principal_interest",
                });
              }
            }
            loan.last_exec_month = cursor;
          }
          let parts = cursor.split("-");
          let y = Number(parts[0]), m = Number(parts[1]) + 1;
          if (m > 12) { m = 1; y++; }
          cursor = `${y}-${String(m).padStart(2, "0")}`;
        }
      });

      scheduleDailyFxAutoUpdate();

      // [新增] 每日收盤後背景自動更新股價機制
      let d_now = new Date();
      let isAfterClose = d_now.getHours() >= 14;
      let periodStr = isAfterClose ? "after_close" : "before_close";
      let currentStamp =
        (typeof getLocalISODate === "function"
          ? getLocalISODate()
          : d_now.toISOString().split("T")[0]) +
        "_" +
        periodStr;
      let lastStamp = localStorage.getItem("ledger_stock_auto_update_stamp");

      if (isAfterClose && lastStamp !== currentStamp) {
        setTimeout(() => {
          updateStockPrices(true);
        }, 5000);
      } // <== 這就是上一版遺漏的關鍵大括號！

      // [Phase 4] 每日未記帳推播提醒
            const notifTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.notificationTime || "") ? settings.notificationTime : "20:00";
            const nowTime = String(new Date().getHours()).padStart(2,"0") + ":" + String(new Date().getMinutes()).padStart(2,"0");
            if (settings.notificationsEnabled && nowTime >= notifTime && showDailyReminder.value) {
              try { showDailyNotificationSafely(); } catch (e) { console.warn("每日提醒已隔離", e); }
            }
    };

    let backupTimeout = null; // 防抖計時器

    const autoBackup = (syncCloud = true, immediate = false) => {
      const scheduledBookId = settings.currentBookId;
      const coreTask = async () => {
        if (encryptedBackupLocked.value || !dataLoaded.value || settings.currentBookId !== scheduledBookId) {
          clearTimeout(backupTimeout);
          syncStatus.value = "warning";
          console.warn("本機加密備份未解鎖或帳本已切換，略過備份以避免覆寫");
          return false;
        }
        if (!hasPinSession()) {
          syncStatus.value = "warning";
          console.warn("PIN 未解鎖，略過本機與雲端備份以避免明文覆寫");
          return false;
        }
        isProcessingLocal.value = true; // [新增] 開啟非同步處理中狀態
        data.last_modified = Date.now(); // 寫入最新時間戳記，供防覆蓋比對用
        try {
          let serializedData = JSON.stringify(data, (key, value) =>
            value === null ? undefined : value,
          );

          // 只有進階加密模式才加密本機備份；一般模式 PIN 僅為 App 鎖。
          if (isAdvancedEncryption()) {
            serializedData = await encryptBookData(serializedData);
          }

          const SAFE_LIMIT = 50000000; // [修改] IndexedDB 容量大，警戒值提升至 50MB
          if (serializedData.length > SAFE_LIMIT && !hasShownStorageWarning) {
            hasShownStorageWarning = true;
            setTimeout(async () => {
              if (
                await showAppConfirm(
                  "⚠️ 系統偵測到您的帳本資料量已達龐大級別！\n建議您使用「封存舊資料」，是否立即前往？",
                )
              ) {
                activeTab.value = "settings";
                openRolloverModal();
              }
            }, 150);
          }
          await StorageDB.set(
            "ledger_backup_" + scheduledBookId,
            serializedData,
          );
        } catch (e) {
          // 資料安全：空間滿或寫入失敗時絕不自動刪除舊明細、不覆寫原備份、不同步雲端。
          syncStatus.value = "warning";
          console.warn("本機備份寫入失敗，原備份未覆寫", e);
          if (e && (e.name === "QuotaExceededError" || e.name === "ConstraintError") && !suppressQuotaAlert && Date.now() - lastQuotaAlertAt > 60000) {
            lastQuotaAlertAt = Date.now();
            showAppAlert(
              "⚠️ 本機空間已滿，這次變更尚未寫入，原有資料未被刪除。\n請先匯出 JSON 備份，再封存舊資料或刪除不需要的收據圖片，之後重新儲存。",
            );
          }
          return false;
        } finally {
          isProcessingLocal.value = false; // [新增] 關閉非同步處理中狀態
        }
        if (syncCloud && settings.googleToken) syncWithGoogleDrive(false);
        return true;
      };

      if (immediate) {
        clearTimeout(backupTimeout);
        return coreTask();
      }
      clearTimeout(backupTimeout);
      return new Promise((resolve) => {
        backupTimeout = setTimeout(() => { coreTask().then(resolve, () => resolve(false)); }, 800);
      });
    };

    // 儲存回饋：只有本機持久化成功才顯示已儲存；失敗提示重試寫入（不重複新增）。
    const persistWithFeedback = async () => {
      // 本流程已有重試對話框，抑制 autoBackup 的空間已滿 alert，避免雙彈窗。
      suppressQuotaAlert = true;
      let saved;
      try { saved = await autoBackup(true, true); } finally { suppressQuotaAlert = false; }
      while (!saved) {
        if (!await showAppConfirm("⚠️ 尚未成功寫入本機，資料仍保留在畫面中。\n請確認空間後按確定重試寫入；按取消則先不儲存，請勿關閉 App 並先匯出 JSON 備份。")) return false;
        suppressQuotaAlert = true;
        try { saved = await autoBackup(true, true); } finally { suppressQuotaAlert = false; }
      }
      updateCharts();
      showSaveToast("已儲存");
      return true;
    };

        let googleSilentLastTry = 0; let googleSilentInFlight = false; let googleSilentPendingGestureAt = 0;
    // Google access token 保存在本機至到期（約 1 小時，drive.file 範圍），
    // 更新重載/關閉重開都不用重新登入；到期、登出或 401 立即清除。
    const GOOGLE_TOKEN_SESSION_KEY = "kadu_google_token";
    const restoreGoogleTokenFromSession = () => {
      try {
        const raw = localStorage.getItem(GOOGLE_TOKEN_SESSION_KEY) || sessionStorage.getItem(GOOGLE_TOKEN_SESSION_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.token || !parsed.expiresAt || Date.now() > Number(parsed.expiresAt) - 60000) {
          localStorage.removeItem(GOOGLE_TOKEN_SESSION_KEY);
          sessionStorage.removeItem(GOOGLE_TOKEN_SESSION_KEY);
          return false;
        }
        settings.googleToken = parsed.token;
        settings.googleLinked = true;
        return true;
      } catch (e) { return false; }
    };
    const persistGoogleTokenToSession = (token, expiresInSec) => {
      try {
        const ttl = Math.max(60, Number(expiresInSec) || 3600) * 1000;
        localStorage.setItem(GOOGLE_TOKEN_SESSION_KEY, JSON.stringify({ token: token, expiresAt: Date.now() + ttl }));
      } catch (e) {}
    };
    let googleAuthCancelledOnce = false;
    const ensureDeviceId = () => {
      if (!settings.deviceId) {
        settings.deviceId = "dev_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
        saveSettings(false);
      }
      return settings.deviceId;
    };
    const initGoogleAuth = async () => {
      ensureDeviceId();
      settings.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;
      // 舊使用者遷移：曾同步/有雲端檔綁定即視為已連結，不因 token 不保存而變未連結。
      if (!settings.googleLinked && (settings.lastGoogleSyncAt || settings.fileId || (settings.fileIds && Object.keys(settings.fileIds).length))) {
        settings.googleLinked = true;
        saveSettings(false);
      }
      if (!settings.googleToken) restoreGoogleTokenFromSession();
      if (SyncService.tokenClient) return;
      if (typeof google !== "undefined" && google.accounts && !SyncService.tokenClient) {
        // GIS 已載入時同步建立，保留使用者手勢給後續 requestAccessToken。
      } else {
        const ready = await SyncService.ready();
        if (!ready) return;
      }
      const ready = true;
      if (!ready) return;
      SyncService.init(settings.googleClientId, (res) => {
        googleSilentInFlight = false;
        if (!res || res.error) {
          // 靜默失敗不跳警告、不清 googleLinked；只在設定頁說明瀏覽器限制。
          if (res && res.silent) {
            googleRestoreHint.value = "瀏覽器阻擋了自動恢復登入（常見於更新或重新開啟後），請點「使用 Google 登入」完成一次授權。";
            return;
          }
          const code = res && res.error ? String(res.error) : "";
          if (code === "popup_closed" || code === "popup_failed_to_open" || code === "popup_failed") {
            // 取消/返回後舊授權狀態可能卡住：重建 token client，下次重試才乾淨。
            googleAuthCancelledOnce = true;
            SyncService.tokenClient = null;
            return showAppAlert("⚠️ 登入未完成。請重新整理畫面後再試一次；若是 App，請完全關閉後重新開啟再登入。");
          }
          return showAppAlert(
            code === "access_denied"
              ? "⚠️ Google 授權未完成。若此 App 仍在測試模式，只有已加入測試使用者的 Google 帳號可以登入；請改用受邀帳號，或請管理者將你加入測試使用者／發布 App。"
              : "⚠️ Google 登入失敗，請確認網路後再試一次；若剛取消過登入，請重新整理畫面（App 請完全關閉後重新開啟）再試。",
          );
        }
        googleAuthCancelledOnce = false;
        googleRestoreHint.value = "";
        window.__kaduSilentTried = 0;
        settings.googleToken = res.access_token;
        settings.googleLinked = true;
        persistGoogleTokenToSession(res.access_token, res.expires_in);
        saveSettings(false);
        syncWithGoogleDrive(false);
      });
    };

    const handleGoogleAuth = async () => {
      if (!navigator.onLine) return showAppAlert("⚠️ 目前離線，無法登入 Google。資料會先存在這台裝置，連上網路後再點登入同步。");
      settings.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;
      // token client 已存在時在點擊手勢當下同步呼叫，避免 await 後 popup 被擋；
      // 僅在尚未建立時才 await 初始化（取消後 callback 已會清除殘留 client）。
      if (!SyncService.tokenClient) await initGoogleAuth();
      if (!SyncService.login()) {
        showAppAlert("⚠️ Google 登入元件尚未載入，請稍候幾秒再試；若持續失敗，請重新整理畫面（App 請完全關閉後重新開啟）。");
      }
    };
    const handleGoogleSignout = () => {
      googleRestoreHint.value = ""; window.__kaduSilentTried = 0;
      SyncService.logout({ settings, saveSettings });
    };

    const prepareCloudRecovery = async () => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，已取消雲端救援同步，避免覆寫原備份。請先用 PIN 或救援碼解鎖本機帳本。");
      if (!CryptoUtils.isValidSecret(cloudRecovery.newPin))
        return showAppAlert("請先設定新的 4 位數字 PIN，或 10 字以上長密碼（建議 12 字以上）。");
      if (CryptoUtils.normalizeRecoveryCode(cloudRecovery.code).length !== 26)
        return showAppAlert("請輸入完整救援碼。舊版加密備份已不支援，請改用 JSON 匯入或重置測試資料。");
      cloudRecovery.prepared = true;
      showAppAlert("已準備加密備份還原。請登入 Google 或按立即同步，系統會用救援碼解密並設定新 PIN。");
      if (settings.googleToken) await syncWithGoogleDrive(true);
    };

    const recoverCloudEncryption = async (raw) => {
      const newPin = String(cloudRecovery.newPin || "").trim();
      const recoveryCode = String(cloudRecovery.code || "").trim();
      if (!CryptoUtils.isValidSecret(newPin)) return null;
      if (CryptoUtils.normalizeRecoveryCode(recoveryCode).length !== 26) return null;
      let parsed = null;
      try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return null; }
      if (!CryptoUtils.isCurrentEncryptedPayload(parsed) || !parsed.kadu_encrypted || !parsed.keyring)
        return null;
      const dataKeyBytes = await CryptoUtils.unwrapWithRecovery(parsed.keyring, recoveryCode);
      if (!dataKeyBytes) return null;
      const plaintext = await CryptoUtils.decryptEnvelope(raw, "", { dataKeyBytes: dataKeyBytes });
      if (!plaintext) return null;
      const nextKeyring = await CryptoUtils.rewrapPin(parsed.keyring, dataKeyBytes, newPin);
      settings.securityMode = "advanced";
      settings.pendingDrivePlainMigrationBooks = {};
      settings.pinEnabled = true;
      settings.pinKeyring = nextKeyring;
      settings.pinVerifier = await CryptoUtils.createPinVerifier(newPin);
      sessionPin = newPin;
      sessionDataKeyBytes = dataKeyBytes;
      isUnlocked.value = true;
      cloudRecovery.code = "";
      cloudRecovery.newPin = "";
      cloudRecovery.prepared = false;
      saveSettings(false);
      showAppAlert("✅ 已還原加密雲端備份，並設定新 PIN。建議之後重新產生救援碼。");
      return {
        plaintext: plaintext,
        pin: newPin,
        dataKeyBytes: dataKeyBytes,
        keyring: nextKeyring,
      };
    };

    let lastAllBooksSyncAt = 0;
    let allBooksSyncBusy = false;
    const buildSyncContext = (bookId, bookData, suppressAlerts) => ({
      settings,
      data: bookData,
      currentBookId: { value: bookId },
      syncStatus,
      isSyncing,
      saveSettings,
      setupDefaultData,
      runAutoTasks: bookId === currentBookId.value ? runAutoTasks : () => {},
      updateCharts: bookId === currentBookId.value ? updateCharts : () => {},
      StorageDB,
      CryptoUtils,
      pin: sessionPin,
      getPin: () => sessionPin,
      suppressAlerts: !!suppressAlerts,
      getEncryptionState: () => ({
        pin: sessionPin,
        dataKeyBytes: sessionDataKeyBytes,
        keyring: settings.pinKeyring,
        prepared: bookId === currentBookId.value ? !!cloudRecovery.prepared : false,
        recoveryCode: bookId === currentBookId.value ? cloudRecovery.code : "",
        newPin: bookId === currentBookId.value ? cloudRecovery.newPin : "",
        securityMode: settings.securityMode,
        allowPlainDriveMigration: !!(
          settings.pendingDrivePlainMigrationBooks &&
          settings.pendingDrivePlainMigrationBooks[bookId]
        ),
      }),
      onPlainDriveMigrationComplete: () => {
        if (!hasPendingDrivePlainMigration()) {
          settings.pinKeyring = null;
          sessionDataKeyBytes = null;
        }
        saveSettings(false);
      },
      recoverCloudEncryption: recoverCloudEncryption,
      onSyncQueued: () => showSaveToast("同步進行中，完成後會再同步一次"),
    });
    // 採用同步帶回的帳本名稱：佔位名直接採用；已有名稱時只接受較新的改名，
    // 避免雲端舊名稱蓋掉本機尚未上傳的改名。
    const adoptSyncedBookName = (bookId, bookData) => {
      if (!bookData || !bookData._kaduBookName) return;
      const meta = (settings.booksIndex || []).find((b) => b && b.id === bookId);
      if (!meta) return;
      const cloudNameAt = Number(bookData._kaduBookNameAt) || 0;
      const metaNameAt = Number(meta.name_updated_at) || 0;
      if (meta.name === "同步帳本" || !meta.name || cloudNameAt > metaNameAt) {
        meta.name = bookData._kaduBookName;
        if (cloudNameAt > metaNameAt) meta.name_updated_at = cloudNameAt;
      }
    };
    const loadBookDataForSync = async (bookId) => {
      const raw = await readLocalBookBackup(bookId);
      if (!raw) return null;
      let plaintext = raw;
      if (CryptoUtils.isEncryptedPayload(raw)) {
        if (!sessionDataKeyBytes) return null;
        plaintext = await CryptoUtils.decryptEnvelope(raw, "", {
          dataKeyBytes: sessionDataKeyBytes,
          keyring: settings.pinKeyring,
        });
        if (!plaintext) return null;
      }
      return parseDecryptedBook(plaintext);
    };
    const saveBookDataAfterSync = async (bookId, bookData) => {
      const clean = Object.assign({}, bookData);
      delete clean._kaduBookId; delete clean._kaduBookName; delete clean.receipt_images; delete clean._kaduHeartbeat; delete clean._kaduRemoteHeartbeat;
      let serialized = JSON.stringify(clean, (k, v) => (v === null ? undefined : v));
      if (isAdvancedEncryption()) serialized = await encryptBookData(serialized);
      try {
        await StorageDB.set("ledger_backup_" + bookId, serialized);
      } catch (e) {
        const quota = e && (e.name === "QuotaExceededError" || /quota|空間已滿/i.test(String(e.message || e)));
        showAppDialog(quota ? "⚠️ 本機儲存空間已滿，同步後的帳本尚未寫入本機。請先匯出 JSON 備份並釋放空間。" : "⚠️ 同步後的帳本寫入本機失敗，請先匯出 JSON 備份後再試。");
        throw e;
      }
    };
    // 同步全部帳本：目前帳本以外的本機帳本（含測試帳本、範本）也上傳，
    // 並探索雲端 ledger_data_*.json，把其他裝置建立的帳本加入索引後下載。
    const syncOtherBooks = async (isManual) => {
      if (allBooksSyncBusy || !settings.googleToken) return;
      if (!isManual && Date.now() - lastAllBooksSyncAt < 5 * 60 * 1000) return;
      allBooksSyncBusy = true;
      try {
        const discovered = {};
        try {
          const q = encodeURIComponent("name contains 'ledger_data_' and trashed=false");
          const res = await fetch("https://www.googleapis.com/drive/v3/files?q=" + q + "&pageSize=50&fields=files(id,name,appProperties)", {
            headers: { Authorization: "Bearer " + settings.googleToken },
          });
          if (res.ok) {
            const json = await res.json();
            (json.files || []).forEach((f) => {
              const m = String(f.name || "").match(/^ledger_data_(.+)\.json$/);
              const id = (f.appProperties && f.appProperties.kaduBookId) || (m ? m[1] : "");
              if (id) discovered[id] = f.id;
            });
          }
        } catch (e) {}
        Object.keys(discovered).forEach((id) => {
          if (!(settings.booksIndex || []).some((b) => b && b.id === id)) {
            settings.booksIndex.push({ id: id, name: id === "default" ? "日常帳本" : "同步帳本" });
          }
          if (!settings.fileIds) settings.fileIds = {};
          if (!settings.fileIds[id]) settings.fileIds[id] = discovered[id];
        });
        const others = (settings.booksIndex || []).map((b) => b && b.id).filter((id) => id && id !== currentBookId.value);
        for (const bookId of others) {
          let bookData = await loadBookDataForSync(bookId);
          if (!bookData && !discovered[bookId]) continue;
          if (!bookData) bookData = { version: "6.4.0", accounts: [], transactions: [], quick_entries: [] };
          await SyncService.syncWithDrive(buildSyncContext(bookId, bookData, true), false);
          adoptSyncedBookName(bookId, bookData);
          await saveBookDataAfterSync(bookId, bookData);
        }
        lastAllBooksSyncAt = Date.now();
        saveSettings(false);
      } catch (e) {
        console.warn("其他帳本同步失敗，目前帳本不受影響", e);
      } finally {
        allBooksSyncBusy = false;
      }
    };
    const doSyncWithGoogleDrive = async (isManual = false) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) {
        syncStatus.value = "warning";
        if (isManual) showAppAlert("⚠️ 本機加密備份尚未解鎖，已取消同步，避免空白資料覆寫雲端或本機備份。");
        return;
      }
      ensureDeviceId();
      await SyncService.syncWithDrive(buildSyncContext(currentBookId.value, data, false), isManual);
      if (syncStatus.value === "ok") {
        adoptSyncedBookName(currentBookId.value, data);
        settings.lastGoogleSyncAt = new Date().toISOString();
        saveSettings(false);
        await syncOtherBooks(isManual);
        if (isManual) showSaveToast("全部帳本已同步");
      }
    };
    let googleSyncInFlight = null;
    let googleSyncQueuedManual = false;
    const syncWithGoogleDrive = async (isManual = false) => {
      if (googleSyncInFlight) {
        if (isManual) { googleSyncQueuedManual = true; showSaveToast("同步進行中，完成後會再同步一次"); }
        return googleSyncInFlight;
      }
      googleSyncInFlight = doSyncWithGoogleDrive(isManual);
      try { await googleSyncInFlight; } finally {
        googleSyncInFlight = null;
        if (googleSyncQueuedManual) { googleSyncQueuedManual = false; syncWithGoogleDrive(true); }
      }
    };

    const executeFactoryReset = async () => {
      if (resetConfirmText.value !== "RESET") {
        return showAppAlert("請輸入大寫 RESET 才能執行系統重置；資料未刪除。");
      }
      if (encryptedBackupLocked.value || !dataLoaded.value)
        return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能執行系統重置。現行加密請先用 PIN 或救援碼解鎖；舊版格式請在鎖定畫面匯入 JSON 或重置測試資料。");
      const bookIds = Array.from(new Set(
        (settings.booksIndex || []).map((book) => book && book.id).filter(Boolean)
          .concat([currentBookId.value, "default"]),
      ));
      const knownFileIds = Object.assign({}, settings.fileIds || {});
      if (settings.fileId && settings.fileIdBookId)
        knownFileIds[settings.fileIdBookId] = settings.fileId;
      resetData();
      if (typeof setupDefaultData === "function")
        setupDefaultData(data, typeof DEFAULT_CATEGORIES !== "undefined" ? DEFAULT_CATEGORIES : {});
      const cloudFailures = [];
      if (settings.googleToken && typeof gapi !== "undefined") {
        for (const bookId of bookIds) {
          const fileId = knownFileIds[bookId];
          if (!fileId) continue;
          try {
            if (!hasPinSession()) throw new Error("PIN locked");
            const resetBody = isAdvancedEncryption()
              ? await encryptDriveEnvelope(JSON.stringify(data))
              : JSON.stringify(data);
            const resetRes = await fetch(
              "https://www.googleapis.com/upload/drive/v3/files/" + fileId + "?uploadType=media",
              { method: "PATCH", headers: { Authorization: "Bearer " + settings.googleToken, "Content-Type": "application/json" }, body: resetBody },
            );
            if (!resetRes.ok) throw new Error("Drive reset sync failed: " + resetRes.status);
          } catch (e) {
            cloudFailures.push(bookId);
          }
        }
      }
      if (cloudFailures.length)
        showAppAlert("⚠️ 本機將重置，但 " + cloudFailures.length + " 本已知雲端備份清空失敗，雲端舊資料可能仍存在。");
      try {
        if (typeof StorageDB !== "undefined" && StorageDB.clearAll) await StorageDB.clearAll();
        else if (typeof StorageDB !== "undefined" && StorageDB.remove) {
          for (const bookId of bookIds) await StorageDB.remove("ledger_backup_" + bookId);
        }
      } catch (e) {}
      bookIds.forEach((bookId) => localStorage.removeItem("ledger_backup_" + bookId));
      ["ledger_settings", "ledger_stock_last_update", "ledger_stock_auto_update_stamp", "ledger_last_notified", "kadu_appearance_theme", "kadu_font_scale"].forEach((key) => localStorage.removeItem(key));
      try { sessionStorage.clear(); } catch (e) {}
      settings.appName = "Kadu｜卡度記帳";
      settings.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;
      settings.googleToken = "";
      settings.fileId = "";
      settings.fileIds = {};
      settings.fileIdBookId = "";
      settings.securityMode = "simple";
      settings.pendingDrivePlainMigrationBooks = {};
      settings.pinEnabled = false;
      settings.pinVerifier = null;
      settings.pinKeyring = null;
      settings.pinHint = "";
      settings.notificationsEnabled = false;
      settings.booksIndex = [{ id: "default", name: "日常帳本" }];
      settings.billingStartDay = 1;
      settings.lastJsonExportAt = null;
      settings.theme = "system";
      settings.appearanceTheme = "c";
      settings.fontScale = "standard";
      settings.hasSeenOnboarding = false;
      currentBookId.value = "default";
      settings.currentBookId = "default";
      sessionPin = "";
      sessionDataKeyBytes = null;
      saveSettings(false);
      window.location.reload();
    };
    const clearAppCache = async () => {
      if (!await showAppConfirm("清除 App 快取並重新啟動？\n帳本資料、PIN 與設定都會保留，只會清除程式快取。")) return;
      if (typeof window !== "undefined" && window.clearLedgerPwaCache) {
        await window.clearLedgerPwaCache(false);
      } else {
        showAppAlert("目前瀏覽器不支援清除快取，請完全關閉 App 後重新開啟。");
      }
    };
    const updateStockPrices = async (isSilent = false) => {
      let updatedCount = 0;
      let twdInvestments = (data.investments || []).filter(
        (i) => i && i.currency !== "USD" && i.shares > 0,
      );
      if (twdInvestments.length === 0) {
        let hasHoldings = (data.investments || []).some((i) => i && Number(i.shares) > 0);
        if (!isSilent && hasHoldings) openManualStockModal();
        else if (!isSilent) showAppDialog("目前無持股需要更新");
        return;
      }
      // 30 分鐘快取逐檔計算：只有成功更新的標的被快取擋下；
      // 失敗或尚無報價日期的標的（如 4979）不被整體時間戳擋住，可立即重試。
      const allHoldingSymbols = Array.from(new Set(twdInvestments.map((inv) => rawStockSymbol(inv.symbol)).filter(Boolean)));
      let stockSuccessAt = {};
      const rawStockSuccessAt = localStorage.getItem("ledger_stock_success_at");
      try { stockSuccessAt = JSON.parse(rawStockSuccessAt || "{}") || {}; } catch (e) { stockSuccessAt = {}; }
      const failedSymbolSet = new Set((stockQuoteFailures.value || []).map((item) => String(item && item.symbol || "").trim().toUpperCase()).filter(Boolean));
      const legacyLastUpdate = Number(localStorage.getItem("ledger_stock_last_update") || 0);
      if (rawStockSuccessAt === null && legacyLastUpdate && Date.now() - legacyLastUpdate < 30 * 60 * 1000) {
        // 舊版整體時間戳遷移：只把已有報價日期且不在失敗清單的標的視為成功快取。
        allHoldingSymbols.forEach((symbol) => {
          const inv = twdInvestments.find((item) => rawStockSymbol(item.symbol) === symbol);
          if (!stockSuccessAt[symbol] && inv && inv.last_price_date && !failedSymbolSet.has(symbol)) stockSuccessAt[symbol] = legacyLastUpdate;
        });
      }
      const freshSymbols = allHoldingSymbols.filter((symbol) => {
        const inv = twdInvestments.find((item) => rawStockSymbol(item.symbol) === symbol);
        return Number(stockSuccessAt[symbol] || 0) && Date.now() - Number(stockSuccessAt[symbol]) < 30 * 60 * 1000 && !failedSymbolSet.has(symbol) && !!(inv && inv.last_price_date);
      });
      const targetSymbols = allHoldingSymbols.filter((symbol) => freshSymbols.indexOf(symbol) < 0);
      if (targetSymbols.length === 0 && allHoldingSymbols.length > 0) {
        if (isSilent) return;
        const oldestFresh = Math.min.apply(null, freshSymbols.map((symbol) => Number(stockSuccessAt[symbol])));
        let mins = Math.max(1, Math.ceil((30 * 60 * 1000 - (Date.now() - oldestFresh)) / 60000));
        if (!(await showAppDialog(`⏱️ FinMind 報價 30 分鐘內已更新，使用快取即可。\n距離下次自動更新還需約 ${mins} 分鐘。\n\n要跳過自動連線，直接進入「手動更新模式」嗎？`, { showCancel: true }))) return;
        openManualStockModal();
        return;
      }
      const loadingScreen = document.getElementById("native-loading");
      if (!isSilent && loadingScreen) {
        if (window.hideLedgerLoadingRecovery) window.hideLedgerLoadingRecovery();
        loadingScreen.classList.remove("is-hidden");
        loadingScreen.style.display = "flex";
        const title = document.getElementById("native-loading-title");
        if (title) { title.hidden = false; title.innerText = "FinMind 股價連線中..."; }
      }
      const parseQuoteDate = (value) => {
        const raw = String(value || "").trim().replace(/\//g, "-");
        let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (match) return match[1] + "-" + match[2].padStart(2, "0") + "-" + match[3].padStart(2, "0");
        match = raw.match(/^(\d{3})(\d{2})(\d{2})$/);
        if (match) return String(Number(match[1]) + 1911) + "-" + match[2] + "-" + match[3];
        match = raw.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (match) return match[1] + "-" + match[2] + "-" + match[3];
        return "";
      };
      try {
        const priceMap = {};
        const sourceResults = [];
        const holdingSymbols = targetSymbols.slice();
        const fetchPriceSource = async (scope, url, codeKey, priceKey, sourceName) => {
          const result = await StockApiUtils.fetchJson(url, {
            scope: scope,
            ttlMs: 30 * 60 * 1000,
            timeout: 15000,
            negativeTtlMs: 0,
            cooldownOnUnavailable: false,
            // 官方來源未提供可靠瀏覽器 CORS；只嘗試兩條有限代理路線，不直連硬打或無限換路線。
            routes: StockApiUtils.proxyRoutes(url).slice(0, 3),
            authoritativeRouteCount: 0,
            transform: (rows) => {
              if (!Array.isArray(rows)) return null;
              const map = {};
              rows.forEach((item) => {
                if (!item || !item[codeKey]) return;
                const price = parseFloat(String(item[priceKey] || "").replace(/,/g, ""));
                if (isFinite(price) && price > 0) {
                  map[String(item[codeKey]).trim().toUpperCase()] = {
                    price: price,
                    date: parseQuoteDate(item.Date || item.date),
                    source: sourceName,
                  };
                }
              });
              return map;
            },
            validate: (map) => map && typeof map === "object" && Object.keys(map).length > 0,
          });
          sourceResults.push(result);
          const map = result.data;
          if (map && typeof map === "object") {
            Object.keys(map).forEach((code) => {
              if (priceMap[code]) return;
              const quote = map[code];
              if (quote && typeof quote === "object" && Number(quote.price) > 0) priceMap[code] = quote;
              else if (Number(quote) > 0) priceMap[code] = { price: Number(quote), date: "", source: sourceName };
            });
          }
          return result;
        };

        // FinMind 為台股主要來源：免費額度逐檔查詢，依序、去重並使用快取；
        // 402/429 立即停止後續標的與備援來源，避免繼續消耗額度。
        const finmindSymbols = holdingSymbols.filter((symbol) => /^[0-9]{4,6}[A-Z]?$/.test(symbol));
        const quoteEndDate = getLocalISODate();
        const quoteStart = new Date();
        quoteStart.setDate(quoteStart.getDate() - 14);
        const quoteStartDate = getLocalISODate(quoteStart);
        let finmindRateLimited = false;
        const finmindResults = {};
        const yahooResults = {};
        if (StockApiUtils.clearNegativeCache) {
          StockApiUtils.clearNegativeCache("TaiwanStockPrice");
          StockApiUtils.clearNegativeCache("tpex.org.tw");
          StockApiUtils.clearNegativeCache("finance.yahoo.com");
        }
        for (const symbol of finmindSymbols) {
          const finmindUrl = "https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice" +
            "&data_id=" + encodeURIComponent(symbol) +
            "&start_date=" + encodeURIComponent(quoteStartDate) +
            "&end_date=" + encodeURIComponent(quoteEndDate);
          const result = await StockApiUtils.fetchJson(finmindUrl, {
            scope: "finmind-price",
            ttlMs: 30 * 60 * 1000,
            timeout: 15000,
            // 直連失敗（瀏覽器 CORS／連線）才走有限代理備援；402/429 在任一條即停止，不再換路線。
            routes: [finmindUrl].concat(StockApiUtils.proxyRoutes(finmindUrl).slice(0, 2)),
            authoritativeRouteCount: 1,
            rateLimitStatuses: [402, 429],
            negativeTtlMs: 0,
            cooldownOnUnavailable: false,
            transform: (payload) => {
              if (!payload || Number(payload.status) !== 200 || !Array.isArray(payload.data)) return null;
              let latest = null;
              payload.data.forEach((item) => {
                if (!item || String(item.stock_id || "").trim().toUpperCase() !== symbol) return;
                const date = parseQuoteDate(item.date);
                const price = Number(item.close);
                if (!date || date > quoteEndDate || !isFinite(price) || price <= 0) return;
                if (!latest || date > latest.date) latest = { price: price, date: date, source: "FinMind" };
              });
              return latest;
            },
            validate: (quote) => !!(quote && Number(quote.price) > 0 && quote.date),
          });
          sourceResults.push(result);
          finmindResults[symbol] = result;
          if (result.data && Number(result.data.price) > 0) priceMap[symbol] = result.data;
          if (result.error === "rate_limited") {
            finmindRateLimited = true;
            break;
          }
        }

        let missingSymbols = holdingSymbols.filter((symbol) => !priceMap[symbol]);
        // 上市／上櫃分流：已知上櫃（如 4979）不打 TWSE、已知上市不打 TPEx；未知市場兩邊都查。
        const marketOf = (symbol) => {
          const item = (stockDirectory.value.items || []).find((x) => x && String(x.symbol).trim().toUpperCase() === symbol);
          const market = item ? String(item.market || "").toLowerCase() : "";
          return market.indexOf("tpex") >= 0 || market.indexOf("otc") >= 0 ? "tpex" : (market.indexOf("twse") >= 0 ? "twse" : "");
        };
        const officialResults = [];
        if (missingSymbols.length && !finmindRateLimited) {
          for (const symbol of missingSymbols.slice()) {
            const market = marketOf(symbol);
            const suffixes = market === "tpex" ? ["TWO"] : market === "twse" ? ["TW"] : ["TWO", "TW"];
            for (const suffix of suffixes) {
              const yahooSymbol = symbol + "." + suffix;
              const yahooUrl = "https://query2.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(yahooSymbol) + "?interval=1d&range=14d";
              const result = await StockApiUtils.fetchJson(yahooUrl, {
                scope: "yahoo-price-" + yahooSymbol,
                ttlMs: 30 * 60 * 1000,
                timeout: 12000,
                routes: StockApiUtils.proxyRoutes(yahooUrl).slice(0, 3), // Yahoo 無 CORS header，直連必失敗，只走代理
                authoritativeRouteCount: 0,
                rateLimitStatuses: [429],
                negativeTtlMs: 0,
                cooldownOnUnavailable: false,
                transform: (payload) => {
                  const chart = payload && payload.chart ? payload.chart : null;
                  const first = chart && Array.isArray(chart.result) ? chart.result[0] : null;
                  if (!first) return null;
                  const meta = first.meta || {};
                  let price = Number(meta.regularMarketPrice);
                  let ts = Number(meta.regularMarketTime);
                  const stamps = Array.isArray(first.timestamp) ? first.timestamp : [];
                  const closes = first.indicators && Array.isArray(first.indicators.quote) && first.indicators.quote[0] && Array.isArray(first.indicators.quote[0].close) ? first.indicators.quote[0].close : [];
                  for (let i = closes.length - 1; i >= 0; i--) {
                    if (Number(closes[i]) > 0) { price = Number(closes[i]); ts = Number(stamps[i]) || ts; break; }
                  }
                  if (!(price > 0) || !(ts > 0)) return null;
                  const d = new Date(ts * 1000);
                  const date = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
                  if (date > quoteEndDate) return null;
                  return { price: price, date: date, source: "Yahoo Finance" };
                },
                validate: (quote) => !!(quote && Number(quote.price) > 0 && quote.date),
              });
              sourceResults.push(result);
              yahooResults[symbol] = result;
              if (result.data && Number(result.data.price) > 0) { priceMap[symbol] = result.data; break; }
              if (result.error === "rate_limited") break;
            }
          }
          missingSymbols = holdingSymbols.filter((symbol) => !priceMap[symbol]);
        }
        if (missingSymbols.length && !finmindRateLimited) {
          const needTwse = missingSymbols.some((s) => marketOf(s) !== "tpex");
          const twseResult = needTwse ? await fetchPriceSource(
            "twse-price",
            "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
            "Code",
            "ClosingPrice",
            "TWSE",
          ) : { ok: false, error: "skipped", data: null };
          if (needTwse) officialResults.push(twseResult);
          missingSymbols = holdingSymbols.filter((symbol) => !priceMap[symbol]);
          // TPEx 全市場檔約 5.3MB 且代理不穩定，不再作為手機備援；
          // 上櫃標的由 FinMind/Yahoo .TWO 處理，避免逾時污染其他標的分類。
        }
        const seenSymbols = new Set(freshSymbols);
        const alreadyNewerSymbols = new Set();
        const alreadyNewerDates = {};
        const quoteDates = new Set();
        for (let inv of twdInvestments) {
          let rawSym = rawStockSymbol(inv.symbol);
          const quote = rawSym ? priceMap[rawSym] : null;
          if (!quote) continue;
          // existingDate 只認真正的報價日期；last_price_at 可能是買進／建倉交易時間，
          // 不可拿交易日擋下較早的收盤報價（4979 週末買進、週五收盤的形狀）。
          const existingDate = inv.last_price_date || "";
          if (quote.date && existingDate && quote.date < existingDate) {
            // 已抓到報價，但本機已有較新報價日期（例如手動更新）：保留原價、不誤報失敗；
            // 但這不是本次成功套用，不寫入 30 分鐘成功快取，下次仍可重試。
            alreadyNewerSymbols.add(rawSym);
            alreadyNewerDates[rawSym] = existingDate;
            continue;
          }
          inv.last_price = quote.price;
          inv.last_price_date = quote.date || getLocalISODate();
          inv.last_price_source = quote.source || "公開報價";
          inv.last_price_at = Date.parse(inv.last_price_date + "T00:00:00") || Date.now();
          inv.updated_at = Date.now();
          if (quote.date) quoteDates.add(quote.date);
          if (!seenSymbols.has(rawSym)) {
            seenSymbols.add(rawSym);
            updatedCount++;
          }
        }
        updatedCount = new Set(Array.from(seenSymbols).concat(Array.from(alreadyNewerSymbols))).size;
        const uniqueHoldingCount = allHoldingSymbols.length;
        const rateLimitedResult = sourceResults.find((r) => r && r.error === "rate_limited");
        const usedStale = sourceResults.some((r) => r && r.stale && r.data);
        const alreadyNewerText = alreadyNewerSymbols.size ? Array.from(alreadyNewerSymbols).map((symbol) => symbol + " 本機已有較新報價日期（" + alreadyNewerDates[symbol] + "），保留原股價。").join("") : "";
        const quoteDateText = (quoteDates.size ? "報價日期：" + Array.from(quoteDates).sort().join("、") + "。" : "") + alreadyNewerText + (!quoteDates.size && !alreadyNewerSymbols.size ? "來源未提供報價日期，已以今日標示。" : "");
        const usedSources = Array.from(new Set(twdInvestments.filter((inv) => inv && seenSymbols.has(rawStockSymbol(inv.symbol)) && !alreadyNewerSymbols.has(rawStockSymbol(inv.symbol))).map((inv) => inv.last_price_source).filter(Boolean)));
        const attributionText = usedSources.length ? "資料來源：" + usedSources.join("／") + "。" : "";
        const missingSymbolsAfterUpdate = allHoldingSymbols.filter((symbol) => !seenSymbols.has(symbol) && !alreadyNewerSymbols.has(symbol));
        const quoteFailureReason = (symbol) => {
          if (alreadyNewerSymbols.has(symbol)) return "本機已有較新報價日期（" + alreadyNewerDates[symbol] + "），保留原股價";
          if (rateLimitedResult) return "資料來源限流 HTTP " + (rateLimitedResult.status || 429);
          const fm = finmindResults[symbol];
          const yh = yahooResults[symbol];
          const all = [fm, yh].concat(officialResults).filter(Boolean);
          const describe = (label, result) => {
            if (!result) return label + "未查詢";
            if (result.error === "timeout") return label + "逾時";
            if (result.error === "not_found") return label + "無資料";
            if (result.error === "rate_limited") return label + "限流 HTTP " + (result.status || 429);
            return label + "連線失敗" + (result.status ? " HTTP " + result.status : "");
          };
          const official = officialResults.length ? officialResults[officialResults.length - 1] : null;
          const detail = [describe("FinMind", fm), describe("Yahoo", yh), describe("官方備援", official)].join("、");
          if (all.some((r) => r.error === "timeout")) return "連線逾時（" + detail + "），稍後再更新";
          if (fm && fm.error === "not_found" && yh && yh.error === "not_found") return "FinMind 與 Yahoo 均無此標的報價資料（" + detail + "）";
          return "連線失敗（" + detail + "），稍後再更新";
        };
        holdingSymbols.forEach((symbol) => {
          if (seenSymbols.has(symbol) && !alreadyNewerSymbols.has(symbol)) stockSuccessAt[symbol] = Date.now();
          else delete stockSuccessAt[symbol];
        });
        try { localStorage.setItem("ledger_stock_success_at", JSON.stringify(stockSuccessAt)); } catch (e) {}
        saveStockQuoteFailures(missingSymbolsAfterUpdate.map((symbol) => ({
          symbol: symbol,
          reason: quoteFailureReason(symbol),
          at: Date.now(),
        })));
        const missingText = missingSymbolsAfterUpdate.join("、");

        if (updatedCount > 0) {
          if (updatedCount === uniqueHoldingCount && !rateLimitedResult && alreadyNewerSymbols.size === 0) {
            localStorage.setItem("ledger_stock_last_update", Date.now().toString());
            let d = new Date();
            let period = d.getHours() >= 14 ? "after_close" : "before_close";
            localStorage.setItem("ledger_stock_auto_update_stamp", getLocalISODate() + "_" + period);
          } else {
            localStorage.removeItem("ledger_stock_last_update");
            localStorage.removeItem("ledger_stock_auto_update_stamp");
          }
          autoBackup(true, true);
          updateCharts();
          if (!isSilent) {
            if (updatedCount === uniqueHoldingCount && !rateLimitedResult) {
              showAppDialog(`✅ 股價自動更新完成！(成功 ${updatedCount}/${uniqueHoldingCount} 檔)\n${quoteDateText}${attributionText}`);
            } else {
              showAppDialog(
                `⚠️ 股價部分更新完成（成功 ${updatedCount}/${uniqueHoldingCount} 檔）。${quoteDateText}${attributionText}` +
                (missingText ? "\n未更新：" + missingText + "。" : "") +
                (missingSymbolsAfterUpdate.length ? "原因：" + missingSymbolsAfterUpdate.map((symbol) => symbol + " " + quoteFailureReason(symbol)).join("；") + "。已保留原股價。" : "") +
                (usedStale ? "本次有使用快取報價。" : "") +
                "\n未更新標的可稍後再試，或使用手動更新／貼上匯入。",
              );
            }
          }
        } else if (!isSilent) {
          const message = rateLimitedResult
            ? "⚠️ 股價資料來源已限流（HTTP " + (rateLimitedResult.status || 429) + "），系統已停止後續查詢並進入冷卻，請" + stockCooldownText(rateLimitedResult) + "。\n要先進入手動更新模式嗎？"
            : "⚠️ 目前無法取得報價（" + (missingSymbolsAfterUpdate.map(quoteFailureReason)[0] || "連線失敗") + "）；系統已保留原股價。\n要先進入手動更新／貼上匯入模式嗎？";
          if (await showAppDialog(message, { showCancel: true })) openManualStockModal();
        }
      } catch (e) {
        console.warn("股價更新失敗", e);
        if (!isSilent && await showAppDialog("⚠️ 股價資料格式異常或連線失敗，已保留原股價。\n要先進入手動更新／貼上匯入模式嗎？", { showCancel: true })) openManualStockModal();
      } finally {
        if (!isSilent && loadingScreen) {
          const title = document.getElementById("native-loading-title");
          if (title) { title.hidden = true; title.innerText = ""; }
          loadingScreen.style.display = "none";
        }
      }
    };

    const submitManualStockUpdate = () => {
      if (!isValidDateString(manualStockQuoteDate.value)) return showAppAlert("請選擇有效報價日期");
      let updatedCount = 0;
      for (let draft of manualStockDrafts.value) {
        if (draft.price === null || draft.price === "" || draft.price === undefined) continue;
        if (!isFinite(Number(draft.price)) || Number(draft.price) <= 0)
          return showAppAlert("股價必須大於 0，請檢查 " + (draft.name || draft.symbol || ""));
        if (draft.quoteDate && !isValidDateString(draft.quoteDate))
          return showAppAlert("報價日期無效，請檢查 " + (draft.name || draft.symbol || ""));
      }
      manualStockDrafts.value.forEach((draft) => {
        if (draft.price === null || draft.price === "" || draft.price === undefined) return;
        let inv = (data.investments || []).find((i) => i && i.id === draft.id);
        if (inv) {
          inv.last_price = Number(draft.price);
          inv.last_price_date = draft.quoteDate || manualStockQuoteDate.value;
          inv.last_price_source = "手動／貼上匯入";
          inv.last_price_at = Date.parse(inv.last_price_date + "T00:00:00") || Date.now();
          inv.updated_at = Date.now();
          updatedCount++;
        }
      });
      if (!updatedCount) return showAppAlert("請至少輸入一檔股價");
      saveStockQuoteFailures((stockQuoteFailures.value || []).filter((item) =>
        !manualStockDrafts.value.some((draft) => draft.price !== null && draft.price !== "" && rawStockSymbol(draft.symbol) === rawStockSymbol(item && item.symbol))
      ));
      showManualStockModal.value = false;
      autoBackup(true, true);
      updateCharts();
      showAppAlert("✅ 手動股價更新完成（" + updatedCount + " 檔，報價日期 " + manualStockQuoteDate.value + "）");
    };

    const setHistoryToCurrentMonth = () => {
      const now = new Date();
      const y = now.getFullYear();
      const mStr = String(now.getMonth() + 1).padStart(2, "0");
      historyFilter.dateFrom = `${y}-${mStr}-01`;
      historyFilter.dateTo = `${y}-${mStr}-${new Date(y, now.getMonth() + 1, 0).getDate()}`;
    };

    // 【新增】快速切換上/下個月的邏輯
    const shiftHistoryMonth = (offset) => {
      let baseDate = new Date();
      // 如果當前已有過濾起始日，以該起始日的月份作為基準
      if (historyFilter.dateFrom) {
        let parts = historyFilter.dateFrom.split("-");
        if (parts.length >= 2) {
          baseDate = new Date(parts[0], parts[1] - 1, 1);
        }
      }

      // 進行月份加減運算
      baseDate.setMonth(baseDate.getMonth() + offset);
      const y = baseDate.getFullYear();
      const mStr = String(baseDate.getMonth() + 1).padStart(2, "0");

      // 動態算出該月最後一天，並寫回過濾器
      historyFilter.dateFrom = `${y}-${mStr}-01`;
      historyFilter.dateTo = `${y}-${mStr}-${new Date(y, baseDate.getMonth() + 1, 0).getDate()}`;
    };

    const fetchExchangeRate = async () => {
      try {
        const res = await fetchWithTimeout(
          "https://api.exchangerate-api.com/v4/latest/USD",
          {},
          8000,
        );
        if (!res || !res.ok) return;
        const fx = await res.json();
        if (fx && fx.base === "USD" && fx.rates && Number(fx.rates.TWD) > 0) fxRate.value = Number(fx.rates.TWD);
      } catch (e) {}
    };


    const hasPinSession = () =>
      !encryptedBackupLocked.value && dataLoaded.value &&
      (!isAdvancedEncryption() ||
        (!!sessionDataKeyBytes && hasValidPinKeyring(settings.pinKeyring)));
    const encryptBookData = async (plaintext, override) => {
      const opts = override || {};
      const dataKeyBytes = opts.dataKeyBytes || sessionDataKeyBytes;
      if (!dataKeyBytes)
        throw new Error("進階加密尚未解鎖，已停止寫入備份");
      return CryptoUtils.encryptWithDataKey(plaintext, dataKeyBytes);
    };
    const parseBackupEnvelope = (backup) => {
      try {
        const parsed = typeof backup === "string" ? JSON.parse(backup) : backup;
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch (e) { return null; }
    };
    const currentPinKeyring = (envelope) => {
      if (envelope && hasValidPinKeyring(envelope.keyring)) return envelope.keyring;
      return hasValidPinKeyring(settings.pinKeyring) ? settings.pinKeyring : null;
    };
    const decryptBookData = async (value, override) => {
      const opts = override || {};
      if (CryptoUtils.isUnsupportedEncryptedPayload(value)) return null;
      const envelope = parseBackupEnvelope(value);
      return CryptoUtils.decryptEnvelope(value, opts.pin || sessionPin, {
        dataKeyBytes: opts.dataKeyBytes || sessionDataKeyBytes,
        keyring: opts.keyring || currentPinKeyring(envelope),
        recoveryCode: opts.recoveryCode || "",
      });
    };
    const encryptDriveEnvelope = async (plaintext) =>
      CryptoUtils.encryptEnvelope(plaintext, sessionPin, {
        dataKeyBytes: sessionDataKeyBytes,
        keyring: settings.pinKeyring,
      });

    const readLocalBookBackups = async (bookId) => {
      const key = "ledger_backup_" + (bookId || currentBookId.value || "default");
      const candidates = [];
      const idbValue = await StorageDB.get(key);
      if (idbValue) candidates.push({ storage: "idb", value: idbValue });
      const localValue = localStorage.getItem(key);
      if (localValue && localValue !== idbValue)
        candidates.push({ storage: "local", value: localValue });
      return candidates;
    };
    const readLocalBookBackup = async (bookId) => {
      const candidates = await readLocalBookBackups(bookId);
      return candidates.length ? candidates[0].value : null;
    };
    const parseDecryptedBook = (plaintext) => {
      try {
        const parsed = JSON.parse(plaintext);
        return parsed && typeof parsed === "object" &&
          (Array.isArray(parsed.transactions) || Array.isArray(parsed.accounts))
          ? parsed : null;
      } catch (e) { return null; }
    };
    const tryDecryptLocalBackupWithPin = async (entered) => {
      const candidates = await readLocalBookBackups(currentBookId.value);
      for (const candidate of candidates) {
        const backup = candidate.value;
        if (!CryptoUtils.isCurrentEncryptedPayload(backup)) continue;
        const envelope = parseBackupEnvelope(backup);
        const keyring = currentPinKeyring(envelope);
        if (!keyring) continue;
        const dataKeyBytes = await CryptoUtils.unwrapWithPin(keyring, entered);
        if (!dataKeyBytes) continue;
        const plaintext = await CryptoUtils.decryptEnvelope(backup, "", {
          dataKeyBytes: dataKeyBytes,
          keyring: keyring,
        });
        const parsed = plaintext ? parseDecryptedBook(plaintext) : null;
        if (!parsed) continue;
        return { backup: backup, storage: candidate.storage, envelope: envelope, keyring: keyring, dataKeyBytes: dataKeyBytes, parsed: parsed };
      }
      return null;
    };
    const establishEncryptedBackupSession = async (entered, recovered) => {
      sessionPin = entered;
      sessionDataKeyBytes = recovered.dataKeyBytes;
      settings.securityMode = "advanced";
      settings.pinEnabled = true;
      settings.pinKeyring = recovered.keyring;
      settings.pinVerifier = await CryptoUtils.createPinVerifier(entered);
      encryptedBackupLocked.value = false;
      unsupportedBackupLocked.value = false;
      pinError.value = "";
      pinInput.value = "";
      try { clearPinFailures(); } catch (e) {}
      saveSettings(false);
      isUnlocked.value = true;
    };

    const loadSettings = () => {
      let settingsCorrupt = false;
      try {
        const rawSettings = localStorage.getItem("ledger_settings");
        const s = JSON.parse(rawSettings || "{}");
        if (s && typeof s === "object" && !Array.isArray(s)) {
          if (s.googleClientId && s.googleClientId !== DEFAULT_GOOGLE_CLIENT_ID) delete s.googleToken;
          s.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;
          delete s.googleToken;
          delete s.pinCode;
          delete s.legacyPinKeyrings;
          Object.assign(settings, s);
        } else if (rawSettings) settingsCorrupt = true;
      } catch (e) { settingsCorrupt = true; }
      // 設定損壞不繞過一般 PIN 鎖：saveSettings 另存一份小型 guard，
      // 主設定壞掉時由此還原鎖定狀態與驗證資料（verifier 為雜湊，非 PIN 明文）。
      try {
        const pinGuard = JSON.parse(localStorage.getItem("kadu_pin_lock_guard") || "null");
        if (pinGuard && pinGuard.pinEnabled) {
          if (!settings.pinEnabled) settings.pinEnabled = true;
          if (!settings.pinVerifier && pinGuard.pinVerifier) settings.pinVerifier = pinGuard.pinVerifier;
          if (settingsCorrupt && settings.securityMode !== "advanced") settings.securityMode = "simple";
        }
      } catch (e) {}
      delete settings.pinCode;
      delete settings.legacyPinKeyrings;
      if (!hasValidPinKeyring(settings.pinKeyring)) settings.pinKeyring = null;
      if (settings.securityMode !== "simple" && settings.securityMode !== "advanced")
        settings.securityMode = settings.pinKeyring ? "advanced" : "simple";
      if (settings.securityMode === "advanced" && settings.pinKeyring)
        settings.pinEnabled = true;
      // pinEnabled 但 verifier 遺失時維持鎖定（解鎖畫面可重設 PIN 鎖），
      // 不自動關閉鎖定，避免設定損壞等於繞過防窺鎖。
      if (
        !settings.pendingDrivePlainMigrationBooks ||
        typeof settings.pendingDrivePlainMigrationBooks !== "object"
      )
        settings.pendingDrivePlainMigrationBooks = {};
      settings.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;
      if (!settings.appName) settings.appName = "Kadu｜卡度記帳";
      if (!settings.currentBookId) settings.currentBookId = "default";
      if (!Array.isArray(settings.booksIndex) || settings.booksIndex.length === 0)
        settings.booksIndex = [{ id: settings.currentBookId, name: "日常帳本" }];
      // currentBookId 不在索引時保留原 ID 並補回索引，避免誤載另一本帳本。
      if (!settings.booksIndex.some((b) => b && b.id === settings.currentBookId))
        settings.booksIndex.push({ id: settings.currentBookId, name: "日常帳本" });
      if (settings.billingStartDay === undefined) settings.billingStartDay = 1;
      if (!settings.theme) settings.theme = "system";
      applyAppearanceTheme(settings.appearanceTheme || "c");
      applyFontScale(settings.fontScale || "standard");
      currentBookId.value = settings.currentBookId || "default";
      // 更新重載後同步還原 session token，避免畫面先閃「被登出」才恢復。
      try { restoreGoogleTokenFromSession(); } catch (e) {}
      // 既有使用者補寫 guard，之後設定損壞仍能還原鎖定狀態。
      if (settings.pinEnabled) {
        try { localStorage.setItem("kadu_pin_lock_guard", JSON.stringify({ pinEnabled: true, pinVerifier: settings.pinVerifier || null })); } catch (e) {}
      }
      if (!settings.pinEnabled) isUnlocked.value = true;
    };
    let pinFailCount = 0;
    let pinLockUntil = 0;
    // 失敗次數與鎖定時間持久化，重新整理不能重置 PIN 猜測限制。
    try {
      const savedPinFail = JSON.parse(localStorage.getItem("kadu_pin_fail_state") || "null");
      if (savedPinFail) {
        pinFailCount = Math.max(0, Number(savedPinFail.count) || 0);
        pinLockUntil = Math.max(0, Number(savedPinFail.lockUntil) || 0);
      }
    } catch (e) {}
    const persistPinFailState = () => {
      try { localStorage.setItem("kadu_pin_fail_state", JSON.stringify({ count: pinFailCount, lockUntil: pinLockUntil })); } catch (e) {}
    };
    const recordPinFailure = () => {
      pinFailCount += 1;
      if (pinFailCount >= 5) pinLockUntil = Date.now() + Math.min(300, 30 * (pinFailCount - 4)) * 1000;
      persistPinFailState();
    };
    const clearPinFailures = () => { pinFailCount = 0; pinLockUntil = 0; persistPinFailState(); };
    const unlockApp = async () => {
      if (Date.now() < pinLockUntil) {
        pinError.value = "PIN 錯誤次數過多，請稍候 " + Math.ceil((pinLockUntil - Date.now()) / 1000) + " 秒再試。";
        return;
      }
      if (unsupportedBackupLocked.value) {
        pinError.value = "這是本版不支援的舊版加密備份，原備份未覆寫。請匯入 JSON 取代，或重置本機測試資料。";
        return;
      }
      const entered = String(pinInput.value || "").trim();
      if (!CryptoUtils.isValidSecret(entered)) {
        pinError.value = "請輸入 4 位數字 PIN，或進階加密的長密碼。";
        return;
      }
      if (encryptedBackupLocked.value) {
        const recovered = await tryDecryptLocalBackupWithPin(entered);
        if (!recovered) {
          recordPinFailure();
          pinError.value = "PIN 無法解密本機進階加密備份，原備份未覆寫。請確認 PIN，或使用救援碼。";
          pinInput.value = "";
          return;
        }
        await establishEncryptedBackupSession(entered, recovered);
        await initData();
        return;
      }
      let ok = false;
      let unlockedDataKey = null;
      try {
        if (isAdvancedEncryption()) {
          unlockedDataKey = await CryptoUtils.unwrapWithPin(settings.pinKeyring, entered);
          ok = !!unlockedDataKey;
        } else {
          ok = await CryptoUtils.verifyPin(entered, settings.pinVerifier);
          if (ok && hasValidPinKeyring(settings.pinKeyring))
            unlockedDataKey = await CryptoUtils.unwrapWithPin(settings.pinKeyring, entered);
        }
      } catch (e) { ok = false; }
      if (!ok) {
        // 設定與現行 v2 備份不一致時，再以 PIN 直接驗證備份；舊格式不嘗試解密。
        const recovered = await tryDecryptLocalBackupWithPin(entered);
        if (recovered) {
          await establishEncryptedBackupSession(entered, recovered);
          await initData();
          return;
        }
        recordPinFailure();
        pinError.value = settings.pinKeyring || settings.pinVerifier
          ? "PIN錯誤"
          : settings.securityMode === "advanced"
            ? "找不到現行進階加密金鑰資料，請使用救援碼，或匯入 JSON／重置測試資料"
            : "找不到 PIN 驗證資料，可重設 PIN 鎖，帳本不會刪除";
        return;
      }
      clearPinFailures();
      sessionPin = entered;
      sessionDataKeyBytes = unlockedDataKey;
      pinError.value = "";
      pinInput.value = "";
      if (!settings.pinVerifier) {
        try { settings.pinVerifier = await CryptoUtils.createPinVerifier(entered); } catch (e) {}
      }
      saveSettings(false);
      isUnlocked.value = true;
      await initData();
      if (isAdvancedEncryption()) encryptExistingReceiptImages().catch(() => {});
    };

    const unlockWithRecoveryCode = async () => {
      if (unsupportedBackupLocked.value) {
        pinError.value = "這是本版不支援的舊版加密備份，救援碼無法還原。原備份未覆寫，請匯入 JSON 取代，或重置本機測試資料。";
        return;
      }
      const newPin = String(recoveryNewPin.value || "").trim();
      if (!CryptoUtils.isValidSecret(newPin)) {
        pinError.value = "請設定新的 4 位數字 PIN，或 10 字以上長密碼（建議 12 字以上）。";
        return;
      }
      if (CryptoUtils.normalizeRecoveryCode(recoveryCodeInput.value).length !== 26) {
        pinError.value = "救援碼格式不正確，請確認完整輸入。";
        return;
      }
      const candidates = await readLocalBookBackups(currentBookId.value);
      const currentCandidates = candidates.filter((candidate) =>
        CryptoUtils.isCurrentEncryptedPayload(candidate.value),
      );
      const keyringCandidates = [];
      currentCandidates.forEach((candidate) => {
        const keyring = currentPinKeyring(parseBackupEnvelope(candidate.value));
        if (keyring && !keyringCandidates.some((x) => JSON.stringify(x) === JSON.stringify(keyring)))
          keyringCandidates.push(keyring);
      });
      if (hasValidPinKeyring(settings.pinKeyring) &&
          !keyringCandidates.some((x) => JSON.stringify(x) === JSON.stringify(settings.pinKeyring)))
        keyringCandidates.push(settings.pinKeyring);
      if (!keyringCandidates.length) {
        pinError.value = "找不到現行進階加密金鑰資料，原備份未覆寫。請匯入 JSON 取代，或重置本機測試資料。";
        return;
      }
      let keyring = null;
      let dataKeyBytes = null;
      for (const candidateKeyring of keyringCandidates) {
        const unwrapped = await CryptoUtils.unwrapWithRecovery(candidateKeyring, recoveryCodeInput.value);
        if (!unwrapped) continue;
        if (!currentCandidates.length && isAdvancedEncryption()) {
          keyring = candidateKeyring;
          dataKeyBytes = unwrapped;
          break;
        }
        for (const candidate of currentCandidates) {
          const plaintext = await CryptoUtils.decryptEnvelope(candidate.value, "", {
            dataKeyBytes: unwrapped,
            keyring: candidateKeyring,
          });
          if (plaintext && parseDecryptedBook(plaintext)) {
            keyring = candidateKeyring;
            dataKeyBytes = unwrapped;
            break;
          }
        }
        if (dataKeyBytes) break;
      }
      if (!dataKeyBytes) {
        pinError.value = "救援碼無法解密目前本機備份，原設定與原備份未變更。";
        return;
      }
      const oldKeyring = settings.pinKeyring;
      const oldVerifier = settings.pinVerifier;
      const oldMode = settings.securityMode;
      const oldPinEnabled = settings.pinEnabled;
      try {
        settings.pinKeyring = await CryptoUtils.rewrapPin(keyring, dataKeyBytes, newPin);
        settings.pinVerifier = await CryptoUtils.createPinVerifier(newPin);
        settings.securityMode = "advanced";
        settings.pinEnabled = true;
        saveSettings(false);
      } catch (e) {
        settings.pinKeyring = oldKeyring;
        settings.pinVerifier = oldVerifier;
        settings.securityMode = oldMode;
        settings.pinEnabled = oldPinEnabled;
        pinError.value = "PIN 重設失敗，原設定未變更。";
        return;
      }
      sessionPin = newPin;
      sessionDataKeyBytes = dataKeyBytes;
      try { clearPinFailures(); } catch (e) {}
      encryptedBackupLocked.value = false;
      unsupportedBackupLocked.value = false;
      pinError.value = "";
      recoveryCodeInput.value = "";
      recoveryNewPin.value = "";
      showRecoveryUnlock.value = false;
      isUnlocked.value = true;
      await initData();
      if (!encryptedBackupLocked.value)
        showAppAlert("✅ 已用救援碼解鎖並設定新 PIN。建議到設定重新產生救援碼，讓舊救援碼失效。");
    };

    const saveSettings = (showAlert = true) => {
      settings.currentBookId = currentBookId.value;
      settings.googleClientId = DEFAULT_GOOGLE_CLIENT_ID;

      // 只保存包裝後金鑰；Token、PIN 與救援碼明文永遠不寫入本機設定。
      const safeSettings = JSON.parse(JSON.stringify(settings));
      delete safeSettings.googleToken;
      delete safeSettings.pinCode;
      delete safeSettings.legacyPinKeyrings;
      delete safeSettings.recoveryCode;

      // 先寫 PIN 鎖 guard（小量），主設定之後損壞或寫入失敗時仍維持鎖定。
      try {
        if (settings.pinEnabled)
          localStorage.setItem("kadu_pin_lock_guard", JSON.stringify({ pinEnabled: true, pinVerifier: settings.pinVerifier || null }));
        else localStorage.removeItem("kadu_pin_lock_guard");
      } catch (e) {}
      try {
        localStorage.setItem("ledger_settings", JSON.stringify(safeSettings));
      } catch (e) {
        // 空間已滿等寫入失敗：提示但不讓呼叫端整串中斷；回傳 false 供
        // 安全模式遷移等關鍵流程判斷並回復原設定。
        console.warn("設定儲存失敗", e);
        if (showAlert || Date.now() - lastSettingsSaveAlertAt > 60000) {
          lastSettingsSaveAlertAt = Date.now();
          showAppAlert("⚠️ 設定儲存失敗（本機空間可能已滿），這次設定變更可能不會保留。請先匯出 JSON 備份並清理空間後再試。");
        }
        return false;
      }
      if (showAlert) showAppAlert("設定已儲存");
      if (settings.googleClientId) initGoogleAuth();
      return true;
    };

    // PIN 遷移：先準備所有帳本，寫入失敗或設定儲存失敗時回復原備份。
    let pinMigrationBusy = false;
    const isEncryptedBackup = (value) => CryptoUtils.isEncryptedPayload(value);
    const migratePinBackups = async (options) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) throw new Error("本機加密備份尚未解鎖");
      const opts = options || {};
      const bookIds = Array.from(
        new Set(
          [currentBookId.value]
            .concat(
              (settings.booksIndex || []).map((book) =>
                book && book.id ? book.id : "",
              ),
            )
            .filter(Boolean),
        ),
      );
      const prepared = [];
      for (const bookId of bookIds) {
        const key = "ledger_backup_" + bookId;
        const sources = [];
        const idbValue = await StorageDB.get(key);
        if (idbValue) sources.push({ storage: "idb", value: idbValue });
        const localValue = localStorage.getItem(key);
        if (localValue) sources.push({ storage: "local", value: localValue });
        if (bookId === currentBookId.value && sources.length === 0) {
          sources.push({ storage: "idb", value: JSON.stringify(data) });
        }
        for (const source of sources) {
          let plaintext =
            bookId === currentBookId.value && source.storage === "idb"
              ? JSON.stringify(data)
              : source.value;
          if (CryptoUtils.isUnsupportedEncryptedPayload(plaintext))
            throw new Error("含舊版加密備份，已取消變更且未覆寫；請先匯入 JSON 取代或刪除該測試帳本");
          if (isEncryptedBackup(plaintext)) {
            plaintext = await CryptoUtils.decryptEnvelope(
              plaintext, opts.oldPin || "", {
                dataKeyBytes: opts.oldDataKeyBytes || null,
                keyring: opts.oldKeyring || currentPinKeyring(parseBackupEnvelope(plaintext)),
              },
            );
            if (!plaintext) throw new Error("既有備份無法解密");
          }
          const parsed = JSON.parse(plaintext);
          if (!parsed || typeof parsed !== "object") {
            throw new Error("帳本備份格式異常");
          }
          let nextValue = plaintext;
          if (opts.target === "v2") {
            if (!opts.newDataKeyBytes) throw new Error("缺少新資料金鑰");
            nextValue = await CryptoUtils.encryptWithDataKey(
              plaintext, opts.newDataKeyBytes,
            );
          }
          prepared.push({
            key: key,
            storage: source.storage,
            original: source.value,
            nextValue: nextValue,
          });
        }
      }
      const written = [];
      const rollback = async () => {
        for (const item of written.slice().reverse()) {
          try {
            if (item.storage === "idb")
              await StorageDB.set(item.key, item.original);
            else localStorage.setItem(item.key, item.original);
          } catch (rollbackError) {}
        }
      };
      try {
        for (const item of prepared) {
          if (item.storage === "idb") await StorageDB.set(item.key, item.nextValue);
          else localStorage.setItem(item.key, item.nextValue);
          written.push(item);
        }
      } catch (e) {
        await rollback();
        throw e;
      }
      return rollback;
    };

    const startPinRecoverySetup = async (mode) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能變更安全模式。");
      if (pinMigrationBusy || pendingPinRecovery) return;
      if (!CryptoUtils.isValidSecret(sessionPin)) {
        isPinSettingOpen.value = true;
        return showAppAlert("啟用進階加密前，請先設定 4 位數字 PIN，或 10 字以上長密碼（建議 12 字以上）。");
      }
      if (mode === "rotate" && (!settings.pinKeyring || !sessionDataKeyBytes)) {
        return showAppAlert("請先解鎖 App，才能重新產生救援碼。");
      }
      pinMigrationBusy = true;
      try {
        let created;
        if (mode === "rotate") {
          created = await CryptoUtils.rotateRecovery(
            settings.pinKeyring, sessionDataKeyBytes,
          );
          pendingPinRecovery = {
            mode: mode,
            metadata: created.metadata,
            dataKeyBytes: sessionDataKeyBytes,
            recoveryCode: created.recoveryCode,
          };
        } else {
          created = await CryptoUtils.createKeyring(sessionPin);
          pendingPinRecovery = {
            mode: mode,
            metadata: created.metadata,
            dataKeyBytes: created.dataKeyBytes,
            recoveryCode: created.recoveryCode,
          };
        }
        pinRecoverySetup.mode = mode;
        pinRecoverySetup.recoveryCode = pendingPinRecovery.recoveryCode;
        pinRecoverySetup.exported = mode === "rotate";
        pinRecoverySetup.savedConfirmed = false;
        pinRecoverySetup.busy = false;
        showPinRecoverySetup.value = true;
      } catch (e) {
        pendingPinRecovery = null;
        showAppAlert("⚠️ 救援碼產生失敗，原設定未變更。");
      } finally {
        pinMigrationBusy = false;
      }
    };

    const cancelPinRecoverySetup = () => {
      if (pinRecoverySetup.busy) return;
      pendingPinRecovery = null;
      pinRecoverySetup.recoveryCode = "";
      pinRecoverySetup.savedConfirmed = false;
      showPinRecoverySetup.value = false;
    };

    const copyPinRecoveryCode = async () => {
      if (!pinRecoverySetup.recoveryCode) return;
      try {
        await navigator.clipboard.writeText(pinRecoverySetup.recoveryCode);
        showAppAlert("救援碼已複製，請存到安全的地方，不要只留在剪貼簿。");
      } catch (e) {
        showAppAlert("無法自動複製，請手動抄下救援碼。");
      }
    };

    const downloadPinRecoveryCode = () => {
      if (!pinRecoverySetup.recoveryCode) return;
      const text =
        "Kadu｜卡度記帳 PIN 救援碼\n" +
        pinRecoverySetup.recoveryCode +
        "\n\n忘記 PIN 時可用此救援碼解鎖並重設 PIN。請離線安全保管，不要分享。\n";
      const url = URL.createObjectURL(
        new Blob([text], { type: "text/plain;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "Kadu_PIN_Recovery_Code.txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const exportForPinRecovery = async () => {
      pinRecoverySetup.exported = !!(await exportData());
    };

    const confirmPinRecoverySetup = async () => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能變更安全模式。");
      if (!pendingPinRecovery || pinRecoverySetup.busy) return;
      if (!pinRecoverySetup.exported) {
        return showAppAlert("請先匯出 JSON 備份，再繼續。");
      }
      if (!pinRecoverySetup.savedConfirmed) {
        return showAppAlert("請確認已安全保存救援碼。");
      }
      pinRecoverySetup.busy = true;
      pinMigrationBusy = true;
      const pending = pendingPinRecovery;
      const oldSettings = {
        securityMode: settings.securityMode,
        pinEnabled: settings.pinEnabled,
        pinKeyring: settings.pinKeyring,
        pinVerifier: settings.pinVerifier,
      };
      let rollback = null;
      try {
        if (pending.mode !== "rotate") {
          rollback = await migratePinBackups({
            oldPin: sessionPin,
            oldDataKeyBytes: sessionDataKeyBytes,
            oldKeyring: settings.pinKeyring,
            target: "v2",
            newDataKeyBytes: pending.dataKeyBytes,
          });
        }
        settings.securityMode = "advanced";
        settings.pendingDrivePlainMigrationBooks = {};
        settings.pinEnabled = true;
        settings.pinKeyring = pending.metadata;
        if (!settings.pinVerifier)
          settings.pinVerifier = await CryptoUtils.createPinVerifier(sessionPin);
        if (saveSettings(false) === false) throw new Error("設定儲存失敗");
        sessionDataKeyBytes = pending.dataKeyBytes;
        await encryptExistingReceiptImages();
        pendingPinRecovery = null;
        pinRecoverySetup.recoveryCode = "";
        showPinRecoverySetup.value = false;
        showAppAlert(
          pending.mode === "rotate"
            ? "✅ 新救援碼已啟用，舊救援碼已失效。"
            : "✅ 進階加密已啟用，所有帳本已加密；Drive 之後上傳也會加密。請安全保管救援碼。",
        );
      } catch (e) {
        console.warn("PIN 救援設定失敗", e);
        settings.securityMode = oldSettings.securityMode;
        settings.pinEnabled = oldSettings.pinEnabled;
        settings.pinKeyring = oldSettings.pinKeyring;
        settings.pinVerifier = oldSettings.pinVerifier;
        if (rollback) await rollback();
        showAppAlert("⚠️ 設定失敗，原設定與備份未變更。" + (e && e.message && e.message.includes("舊版") ? "\n" + e.message : ""));
      } finally {
        pinRecoverySetup.busy = false;
        pinMigrationBusy = false;
      }
    };

    const migrateToSimpleMode = async (options) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能變更安全模式。");
      const opts = options || {};
      if (!isAdvancedEncryption() || pinMigrationBusy) return false;
      if (!hasPinSession()) {
        showAppAlert("請先用 PIN 或救援碼解鎖，才能改用一般模式。");
        return false;
      }
      if (settings.googleToken) {
        await syncWithGoogleDrive(true);
        if (syncStatus.value !== "ok") {
          showAppAlert("⚠️ 尚未完成加密 Drive 同步，已取消改用一般模式，避免遺漏雲端資料。");
          return false;
        }
      }
      if (!(await exportData())) return false;
      const driveText = settings.googleToken
        ? "完成後會立即把目前帳本的 Drive 備份改寫為一般（未加密）格式；其他帳本會在各自下次同步時明確改寫。"
        : "目前未登入 Google；本機先改為一般模式，下次同步各帳本時才會把 Drive 加密備份改寫為一般格式。";
      if (!await showAppConfirm("改用一般模式？\n\nPIN 只保留為 App 防窺鎖，本機與 Drive 備份不再加密，忘記 PIN 可重設且不刪資料。拿到已解鎖裝置或 Google 帳號的人可能看到資料。\n\n" + driveText + "\n\n確定繼續嗎？")) return false;
      pinMigrationBusy = true;
      const oldMode = settings.securityMode;
      const oldEnabled = settings.pinEnabled;
      const oldPending = Object.assign({}, settings.pendingDrivePlainMigrationBooks || {});
      let rollback = null;
      try {
        rollback = await migratePinBackups({
          oldPin: sessionPin,
          oldDataKeyBytes: sessionDataKeyBytes,
          oldKeyring: settings.pinKeyring,
          target: "plain",
        });
        const pending = {};
        (settings.booksIndex || []).forEach((book) => {
          if (book && book.id) pending[book.id] = true;
        });
        pending[currentBookId.value] = true;
        settings.pendingDrivePlainMigrationBooks = pending;
        settings.securityMode = "simple";
        settings.pinEnabled = opts.keepLock === false ? false : true;
        if (saveSettings(false) === false) throw new Error("設定儲存失敗");
      } catch (e) {
        console.warn("改用一般模式失敗", e);
        settings.securityMode = oldMode;
        settings.pinEnabled = oldEnabled;
        settings.pendingDrivePlainMigrationBooks = oldPending;
        if (rollback) await rollback();
        showAppAlert("⚠️ 改用一般模式失敗，原加密設定與備份未變更。" + (e && e.message && e.message.includes("舊版") ? "\n" + e.message : ""));
        pinMigrationBusy = false;
        return false;
      }
      pinMigrationBusy = false;
      if (settings.googleToken) await syncWithGoogleDrive(true);
      showAppAlert(
        hasPendingDrivePlainMigration()
          ? "✅ 本機已改用一般模式。尚有帳本的 Drive 備份待下次同步時改寫為一般格式；在此之前不會靜默降級其他帳本。"
          : "✅ 已改用一般模式，PIN 只作為 App 防窺鎖，救援碼不再需要。",
      );
      return true;
    };

    const handlePinEnabledChange = async (event) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) { if (event && event.target) event.target.checked = !!settings.pinEnabled; return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能變更 PIN 設定。"); }
      const desired = !!(event && event.target && event.target.checked);
      const oldEnabled = settings.pinEnabled;
      if (pinMigrationBusy || desired === oldEnabled) return;
      if (desired) {
        if (!CryptoUtils.isValidSecret(sessionPin) && !settings.pinVerifier) {
          settings.pinEnabled = oldEnabled;
          if (event && event.target) event.target.checked = oldEnabled;
          isPinSettingOpen.value = true;
          return showAppAlert("請先在下方設定 4 位數字 PIN 或長密碼，再開啟 App 防窺鎖。");
        }
        settings.securityMode = settings.securityMode === "advanced" ? "advanced" : "simple";
        settings.pinEnabled = true;
        saveSettings(false);
        showAppAlert("✅ App PIN 防窺鎖已開啟。一般模式不加密資料，忘記 PIN 可重設且不刪帳本。");
        return;
      }
      if (isAdvancedEncryption()) {
        if (event && event.target) event.target.checked = true;
        const migrated = await migrateToSimpleMode({ keepLock: false });
        if (event && event.target) event.target.checked = settings.pinEnabled;
        return migrated;
      }
      settings.pinEnabled = false;
      saveSettings(false);
      showAppAlert("✅ App PIN 防窺鎖已關閉，帳本資料未變更。");
    };

    const handlePinCodeChange = async (event) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) return showAppAlert("⚠️ 本機加密備份尚未解鎖，不能變更 PIN。");
      const oldPin = sessionPin;
      const newPin = String(event && event.target ? event.target.value : "").trim();
      if (pinMigrationBusy || !newPin) return;
      if (!CryptoUtils.isValidSecret(newPin)) {
        if (event && event.target) event.target.value = "";
        return showAppAlert("請設定 4 位數字 PIN，或 10 字以上長密碼（進階加密建議 12 字以上、含英數）。原 PIN 未變更。");
      }
      if (isAdvancedEncryption() && (!CryptoUtils.isValidSecret(oldPin) || !sessionDataKeyBytes)) {
        if (event && event.target) event.target.value = "";
        return showAppAlert("請先用 PIN 或救援碼解鎖 App，才能變更進階加密 PIN。");
      }
      pinMigrationBusy = true;
      const oldKeyring = settings.pinKeyring;
      const oldVerifier = settings.pinVerifier;
      let rollback = null;
      try {
        if (
          isAdvancedEncryption() && newPin !== oldPin &&
          settings.pinKeyring && sessionDataKeyBytes
        ) {
          settings.pinKeyring = await CryptoUtils.rewrapPin(
            settings.pinKeyring, sessionDataKeyBytes, newPin,
          );
        }
        settings.pinVerifier = await CryptoUtils.createPinVerifier(newPin);
        if (saveSettings(false) === false) throw new Error("設定儲存失敗");
        sessionPin = newPin;
          if (event && event.target) event.target.value = "";
        showAppAlert(
          isAdvancedEncryption()
            ? "✅ PIN 碼已更新，救援碼仍可使用。"
            : settings.pinEnabled
              ? "✅ App PIN 防窺鎖已更新。忘記時可重設，不會刪除帳本。"
              : "✅ PIN 碼已設定，可再開啟 App 防窺鎖。",
        );
      } catch (e) {
        console.warn("PIN 碼更新失敗", e);
        settings.pinKeyring = oldKeyring;
        settings.pinVerifier = oldVerifier;
        if (rollback) await rollback();
        if (event && event.target) event.target.value = "";
        showAppAlert("⚠️ PIN 碼更新失敗，原 PIN 與備份未變更。");
      } finally {
        pinMigrationBusy = false;
      }
    };

    const exportData = async () => {
      if (isAdvancedEncryption() && !await showAppConfirm("⚠️ JSON 匯出的帳本內容是未加密明文（進階模式收據圖片維持加密），拿到檔案的人可直接讀取帳本。請只保存在安全位置。確定匯出？"))
        return false;
      // 收據圖片納入 JSON 備份，避免換機／還原後圖片遺失。
      const receiptImages = {};
      try {
        const ids = [...new Set((data.transactions || []).map((tx) => tx && tx.receipt_image_id).filter(Boolean))];
        for (const id of ids) {
          let img = await StorageDB.getImg(id);
          if (img && isAdvancedEncryption() && sessionDataKeyBytes &&
              typeof img === "string" && img.startsWith("data:image"))
            img = await CryptoUtils.encryptImageValue(img, sessionDataKeyBytes);
          if (img) receiptImages[id] = img;
        }
      } catch (e) { console.warn("收據圖片匯出失敗", e); }
      const exportPayload = Object.assign({}, data, { receipt_images: receiptImages });
      const a = document.createElement("a");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(exportPayload, null, 2)], { type: "application/json" }),
      );
      a.href = url;
      a.download = `Ledger_${currentBookId.value}_${getLocalISODate()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      settings.lastJsonExportAt = new Date().toISOString();
      if (showPinRecoverySetup.value) pinRecoverySetup.exported = true;
      saveSettings(false);
      return true;
    };

    // --- CSV 匯出：人讀欄位（借貸明細與投資資訊不用 JSON），匯入仍相容舊版 JSON 格式。 ---
        const exportCSV = async () => {
      if (isAdvancedEncryption() && !await showAppConfirm("⚠️ CSV 匯出是未加密明文，拿到檔案的人可直接讀取帳本。請只保存在安全位置。確定匯出？"))
        return false;
      const escape = typeof escapeCsvCell === "function"
        ? escapeCsvCell
        : (value) => '"' + String(value || "").replace(/"/g, '""') + '"';
      const typeLabel = { Asset: "資產", Liability: "負債", Expense: "支出", Income: "收入", Equity: "權益" };
      const fmtAmt = (v) => {
        const n = Number(v) || 0;
        return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
      };
      const entryText = (entries) => (entries || []).map((entry) => {
        const acc = (data.accounts || []).find((a) => a && entry && a.id === entry.account_id);
        const name = acc ? acc.name : (entry ? entry.account_id : "");
        const meta = acc ? (acc.category ? acc.category + "／" + (typeLabel[acc.type] || acc.type || "") : (typeLabel[acc.type] || acc.type || "")) : "";
        const cur = acc && acc.currency && acc.currency !== "TWD" ? " " + acc.currency : "";
        return name + (meta ? "（" + meta + "）" : "") + " $" + fmtAmt(entry && entry.amount) + cur;
      }).join("；");
      const investText = (tx) => {
        if (!tx || !tx.invest_action) return "";
        const actionLabel = { buy: "買進", sell: "賣出", dividend: "領配息", stock_dividend: "領配股", init: "建倉" };
        const parts = [actionLabel[tx.invest_action] || tx.invest_action, tx.invest_symbol || "", tx.invest_name || ""];
        if (Number(tx.invest_shares) > 0) parts.push(fmtAmt(tx.invest_shares) + "股");
        if (Number(tx.invest_cost_value) > 0) parts.push("成本 $" + fmtAmt(tx.invest_cost_value));
        return parts.filter(Boolean).join(" ");
      };
      let csvContent =
        "日期,歸屬,摘要,借方科目(資產/費用增加),貸方科目(資產減少/收入),金額,自訂標籤,借方明細,貸方明細,投資資訊,交易編號\r\n";
      let txs = [...(data.transactions || [])].sort((a, b) => {
        let d1 = a && a.date ? a.date : "";
        let d2 = b && b.date ? b.date : "";
        return d2.localeCompare(d1);
      });
      txs.forEach((tx) => {
        if (!tx) return;
        csvContent += [
          escape(tx.date || ""),
          escape(tx.scope === "family" ? "家庭" : "個人"),
          escape(getTxDesc(tx)),
          escape(getDebitAccName(tx)),
          escape(getCreditAccName(tx)),
          fmtAmt(getDebitAmount(tx)),
          escape((tx.tags || []).join(";")),
          escape(entryText(tx.debits)),
          escape(entryText(tx.credits)),
          escape(investText(tx)),
          escape(tx.id || ""),
        ].join(",") + "\r\n";
      });
      const bom = "\uFEFF";
      const blob = new Blob([bom + csvContent], { type: "text/csv;charset=utf-8;" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `Ledger_Export_${currentBookId.value}_${getLocalISODate()}.csv`;
      link.style.visibility = "hidden";
            document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    };

    const importData = (e) => {
      const replacingUnsupportedBackup =
        encryptedBackupLocked.value && unsupportedBackupLocked.value;
      if ((encryptedBackupLocked.value || !dataLoaded.value) && !replacingUnsupportedBackup) {
        if (e && e.target) e.target.value = "";
        return showAppAlert("⚠️ 本機進階加密備份尚未解鎖，已取消匯入，避免覆寫原備份。請先用 PIN 或救援碼解鎖。");
      }
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = async (ev) => {
        try {
          let importText = ev.target.result;
          if (CryptoUtils.isUnsupportedEncryptedPayload(importText)) {
            return showAppAlert("⚠️ 此檔案是本版不支援的舊版加密備份，未匯入且本機原備份未覆寫。請改匯入未加密 JSON。");
          }
          if (CryptoUtils.isEncryptedPayload(importText)) {
            const recoveryCode = await showAppPrompt("此檔案為現行進階加密備份。請輸入救援碼（若目前已解鎖同一進階加密帳本，可留空）：", "", { inputType: "password" });
            if (recoveryCode === null) return showAppAlert("已取消匯入。");
            importText = await CryptoUtils.decryptEnvelope(importText, sessionPin, {
              recoveryCode: String(recoveryCode || "").trim(),
              keyring: settings.pinKeyring || null,
              dataKeyBytes: sessionDataKeyBytes || null,
            });
            if (!importText) return showAppAlert("⚠️ 無法解密此備份，請確認救援碼。");
          }
          const p = sanitizePrototypeKeys(JSON.parse(importText));
          // 入口驗證（任何 mutation 之前）：null／陣列／非物件或已知欄位
          // 型別錯誤一律明確提示並整包拒絕，不靜默無反應、不變更本機資料。
          const isPlainImportObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
          if (!isPlainImportObject(p))
            return showAppAlert("⚠️ 無效的帳本備份檔！檔案內容不是帳本資料，未匯入且本機資料未變更。");
          const badImportArrayField = ["transactions","accounts","fixed_assets","installments","loans","savings_goals","recurring","project_budgets","split_projects","split_records","quick_entries","investments","quick_tags","custom_tags","deleted_ids","deleted_keys"].find(
            (field) => p[field] !== undefined && !Array.isArray(p[field]),
          );
          if (badImportArrayField)
            return showAppAlert("⚠️ 無效的帳本備份檔！欄位「" + badImportArrayField + "」格式錯誤，未匯入且本機資料未變更。");
          {
            // 1. 基本防呆：確認是否為有效的帳本備份檔
            if (!p.transactions && !p.accounts) {
              return showAppAlert("⚠️ 無效的帳本備份檔！");
            }
            if (p.receipt_images && typeof p.receipt_images === "object") {
              for (const [imgId, imgData] of Object.entries(p.receipt_images)) {
                if (typeof imgData === "string" && imgData.startsWith("data:image"))
                  await StorageDB.setImg(imgId, imgData).catch(() => {});
              }
              delete p.receipt_images;
            }

            // ==========================================
            // 【第一道防線】JSON 檔案自我修復與孤兒帳戶防呆
            // ==========================================
            const ensureJSONAccountExists = (accId, fallbackType) => {
              if (!accId) return null;
              let existsInP = (p.accounts || []).find(
                (a) => a && a.id === accId,
              );
              let existsInLocal = (data.accounts || []).find(
                (a) => a && a.id === accId,
              );
              if (existsInP || existsInLocal) return accId;

              // 依 ID 慣例推斷類型，避免把信用卡/資產誤建成費用/收入。
              if (/^(loan_liab_|liab_)/.test(accId)) fallbackType = "Liability";
              else if (/^asset_/.test(accId)) fallbackType = "Asset";
              else if (/^exp_/.test(accId)) fallbackType = "Expense";
              else if (/^inc_/.test(accId)) fallbackType = "Income";
              else if (/^1\d{3}/.test(accId)) fallbackType = "Asset";
              else if (/^2\d{3}/.test(accId)) fallbackType = "Liability";
              else if (/^3\d{3}/.test(accId)) fallbackType = "Equity";
              else if (/^4\d{3}/.test(accId)) fallbackType = "Income";
              else if (/^5\d{3}/.test(accId)) fallbackType = "Expense";
              let fallbackName =
                "未知帳戶_" + accId.substring(accId.length - 4);
              let icon =
                fallbackType === "Expense"
                  ? "🏷️"
                  : fallbackType === "Income"
                    ? "💰"
                    : "🏦";

              let newAcc = {
                id: accId,
                name: fallbackName,
                type: fallbackType,
                currency: "TWD",
                is_hidden: false,
                icon: icon,
                category: "JSON救援建立",
              };
              if (!p.accounts) p.accounts = [];
              p.accounts.push(newAcc);

              if (fallbackType === "Expense" || fallbackType === "Income") {
                if (!p.main_categories)
                  p.main_categories = { Expense: [], Income: [] };
                if (!p.main_categories[fallbackType])
                  p.main_categories[fallbackType] = [];
                if (!p.main_categories[fallbackType].includes("JSON救援建立")) {
                  p.main_categories[fallbackType].push("JSON救援建立");
                }
              }
              return accId;
            };

            let validTransactions = [];
            let invalidDateCount = 0;
            let invalidTxCount = 0;
            let missingIdCount = 0;
            let zeroTxCount = 0;
            ["loans","investments","split_projects","split_records","project_budgets","savings_goals","fixed_assets","installments","recurring"].forEach((field) => {
              if (Array.isArray(p[field])) p[field] = p[field].filter((item) => item && typeof item === "object" && item.id && (field !== "loans" || item.liability_acc_id) && (field !== "investments" || item.symbol));
            });
            for (const tx of (p.transactions || [])) {
              if (!tx || typeof tx !== "object") { invalidTxCount++; continue; }
              if (Array.isArray(tx.debits)) tx.debits = tx.debits.filter((entry) => entry && typeof entry === "object" && entry.account_id && isFinite(Number(entry.amount)));
              if (Array.isArray(tx.credits)) tx.credits = tx.credits.filter((entry) => entry && typeof entry === "object" && entry.account_id && isFinite(Number(entry.amount)));
              if (!isValidDateString(tx.date)) { invalidDateCount++; continue; }
              if (!tx.id) {
                tx.id = makeUniqueId("tx_import_");
                missingIdCount++;
              }

              if (
                tx.invest_action &&
                ["buy", "sell", "init", "stock_dividend"].includes(
                  tx.invest_action,
                )
              ) {
                let s = Number(tx.invest_shares);
                if (!s || isNaN(s) || s <= 0) {
                  let userInput = await showAppPrompt(
                    `系統偵測到 JSON 內的股票明細缺少股數：\n「${tx.desc}」\n請輸入實際股數 (若按取消則略過此筆)：`,
                    "",
                  );
                  s = parseInt(userInput);
                  if (!s || isNaN(s) || s <= 0) {
                    console.warn(
                      `⚠️ 未輸入有效股數，明細 ${tx.id} 已略過。`,
                    );
                    invalidTxCount++;
                    continue;
                  }
                  tx.invest_shares = s;
                }
              }

              let isInvalid = false;
              const isStockDividend =
                tx.invest_action === "stock_dividend" &&
                tx.invest_symbol &&
                Number(tx.invest_shares) > 0;
              if (isStockDividend) {
                if (!Array.isArray(tx.debits)) tx.debits = [];
                if (!Array.isArray(tx.credits)) tx.credits = [];
                if (tx.invest_cost_value === undefined)
                  tx.invest_cost_value = 0;
                validTransactions.push(tx);
                continue;
              }
              if (tx.debits && tx.debits.length > 0) {
                tx.debits.forEach((d) => {
                  if (d && d.account_id)
                    ensureJSONAccountExists(d.account_id, "Expense");
                });
              } else {
                isInvalid = true;
              }

              if (tx.credits && tx.credits.length > 0) {
                tx.credits.forEach((c) => {
                  if (c && c.account_id)
                    ensureJSONAccountExists(c.account_id, "Income");
                });
              } else {
                isInvalid = true;
              }

              if (isInvalid) invalidTxCount++;
              if (!isInvalid) {
                const accountMap = {};
                (data.accounts || []).concat(p.accounts || []).forEach((a) => { if (a && a.id) accountMap[a.id] = a; });
                const rates = Object.assign({}, data.currencyRates || {}, p.currencyRates || {});
                const entryBase = (entry) => {
                  const acc = accountMap[entry.account_id];
                  const amount = Number(entry.amount);
                  if (!isFinite(amount) || amount < 0) return NaN;
                  return acc && (acc.type === "Asset" || acc.type === "Liability")
                    ? amount * (rates[acc.currency || "TWD"] || 1)
                    : amount;
                };
                const debitBase = (tx.debits || []).reduce((sum, entry) => sum + entryBase(entry), 0);
                const creditBase = (tx.credits || []).reduce((sum, entry) => sum + entryBase(entry), 0);
                if (!isFinite(debitBase) || !isFinite(creditBase) || Math.abs(debitBase - creditBase) > 0.02) {
                  console.warn("略過借貸不平衡的匯入明細", tx.id, debitBase, creditBase);
                  invalidTxCount++;
                  continue;
                }
                if (debitBase <= 0 && creditBase <= 0) { zeroTxCount++; continue; }
                validTransactions.push(tx);
              }
            }
p.transactions = validTransactions;

            if (replacingUnsupportedBackup) {
              if (!await showAppConfirm("已驗證這是有效的 JSON 帳本備份。\n\n確定用它取代本機不支援的舊版加密測試備份嗎？舊備份會被刪除，並切換為一般模式。取消則保留舊備份不覆寫。"))
                return showAppAlert("已取消匯入，舊備份仍未覆寫。");
              resetData();
              Object.assign(data, p);
              settings.securityMode = "simple";
              settings.pendingDrivePlainMigrationBooks = {};
              settings.pinEnabled = false;
              settings.pinVerifier = null;
              settings.pinKeyring = null;
              settings.pinHint = "";
              sessionPin = "";
              sessionDataKeyBytes = null;
              encryptedBackupLocked.value = false;
              unsupportedBackupLocked.value = false;
              dataLoaded.value = true;
              isUnlocked.value = true;
              pinError.value = "";
              if (typeof setupDefaultData === "function")
                setupDefaultData(data, typeof DEFAULT_CATEGORIES !== "undefined" ? DEFAULT_CATEGORIES : {});
              saveSettings(false);
              autoBackup(false, true);
              updateCharts();
              return showAppAlert("✅ 已匯入 JSON 並取代舊版加密測試備份，現在是一般模式。");
            }

            // ==========================================
            // 【核心升級】基礎資料 (帳戶、類別、標籤) 永遠保留並合併
            // ==========================================
            const importDeletedIds = new Set([
              ...(data.deleted_ids || []),
              ...(p.deleted_ids || []),
            ]);
            const mergeArray = (localArr, importedArr) => {
              let localMap = new Map();
              (localArr || []).forEach((item) => {
                if (item && item.id) localMap.set(item.id, item);
              });
              (importedArr || []).forEach((item) => {
                if (!item || !item.id || importDeletedIds.has(item.id)) return;
                const existing = localMap.get(item.id);
                if (!existing) {
                  localArr.push(item);
                  localMap.set(item.id, item);
                  return;
                }
                // 合併瘦身後備份時，基期股利／累計折舊取較大值，避免明細已結轉但基期遺失。
                if (item.base_dividend !== undefined)
                  existing.base_dividend = Math.max(Number(existing.base_dividend) || 0, Number(item.base_dividend) || 0);
                if (item.archived_dividend_total !== undefined)
                  existing.archived_dividend_total = Math.max(Number(existing.archived_dividend_total) || 0, Number(item.archived_dividend_total) || 0);
                if (item.dividend_start_date && (!existing.dividend_start_date || item.dividend_start_date < existing.dividend_start_date))
                  existing.dividend_start_date = item.dividend_start_date;
                if (item.base_accumulated_depreciation !== undefined)
                  existing.base_accumulated_depreciation = Math.max(Number(existing.base_accumulated_depreciation) || 0, Number(item.base_accumulated_depreciation) || 0);
                if (item.last_depreciation_date && (!existing.last_depreciation_date || item.last_depreciation_date > existing.last_depreciation_date))
                  existing.last_depreciation_date = item.last_depreciation_date;
                if (item.is_disposed) existing.is_disposed = true;
                if (existing.billing_day === undefined || existing.billing_day === null) existing.billing_day = item.billing_day;
                if (existing.payment_due_day === undefined || existing.payment_due_day === null) existing.payment_due_day = item.payment_due_day;
              });
            };
            const mergeArchivedDividends = () => {
              if (!data.archived_dividends_by_symbol) data.archived_dividends_by_symbol = {};
              if (!data.archived_dividend_meta_by_symbol) data.archived_dividend_meta_by_symbol = {};
              Object.keys(p.archived_dividends_by_symbol || {}).forEach((key) => {
                data.archived_dividends_by_symbol[key] = Math.max(
                  Number(data.archived_dividends_by_symbol[key]) || 0,
                  Number(p.archived_dividends_by_symbol[key]) || 0,
                );
              });
              Object.keys(p.archived_dividend_meta_by_symbol || {}).forEach((key) => {
                const incoming = p.archived_dividend_meta_by_symbol[key] || {};
                const current = data.archived_dividend_meta_by_symbol[key] || (data.archived_dividend_meta_by_symbol[key] = { start_date: "", total: 0 });
                if (incoming.start_date && (!current.start_date || incoming.start_date < current.start_date)) current.start_date = incoming.start_date;
                current.total = Math.max(Number(current.total) || 0, Number(incoming.total) || 0, Number(data.archived_dividends_by_symbol[key]) || 0);
              });
            };

            const mergeStrArray = (localArr, importedArr) =>
              Array.from(
                new Set([...(localArr || []), ...(importedArr || [])]),
              );

            const mergeBaseData = () => {
            // 無論你後續選擇合併還是覆蓋明細，你的自訂帳戶與分類都絕對不會被刪除！
            mergeArray(data.accounts, p.accounts);
            mergeArray(data.fixed_assets, p.fixed_assets);
            mergeArray(data.investments, p.investments);
            mergeArray(data.loans, p.loans);
            mergeArray(data.installments, p.installments);
            mergeArray(data.savings_goals, p.savings_goals);
            mergeArray(data.recurring, p.recurring);
            mergeArray(data.quick_entries, p.quick_entries);
            data.quick_entries = dedupeQuickEntries(data.quick_entries);
            mergeArray(data.project_budgets, p.project_budgets);
            mergeArray(data.split_projects, p.split_projects);

            data.quick_tags = mergeStrArray(data.quick_tags, p.quick_tags);
            if (p.main_categories) {
              if (!data.main_categories)
                data.main_categories = { Expense: [], Income: [] };
              data.main_categories.Expense = mergeStrArray(
                data.main_categories.Expense,
                p.main_categories.Expense,
              );
              data.main_categories.Income = mergeStrArray(
                data.main_categories.Income,
                p.main_categories.Income,
              );
            }

            // 最底線防呆：確保系統至少有一個現金錢包，不再強硬塞回所有預設分類
            // 【修正】同時檢查 id "1101" 與名稱 "現金錢包"，避免重複建立雙胞胎帳戶
            let hasCashWallet = (data.accounts || []).find(
              (a) => a && (a.id === "1101" || a.name === "現金錢包"),
            );
            if (!hasCashWallet) {
              data.accounts.push({
                id: "1101",
                name: "現金錢包",
                type: "Asset",
                is_hidden: false,
                icon: "👛",
                currency: "TWD",
              });
            }

            };

            // ==========================================
            // 【第二道防線】明細匯入模式選擇 (雙軌安全確認)
            // ==========================================
            // 匯入前自動快照目前帳本（IndexedDB），誤操作可由支援流程還原
            try { await StorageDB.set("ledger_preimport_snapshot_" + currentBookId.value, JSON.stringify({ savedAt: new Date().toISOString(), data: data })); } catch (e) {}
            const importMode = await askImportMode();
            if (importMode === "cancel") return showAppAlert("已取消匯入，您的資料未受影響。");
            const doMerge = importMode === "merge";

            let successCount = 0;
            let duplicateCount = 0;

            if (doMerge) {
              data.deleted_ids = Array.from(importDeletedIds);
              ["deleted_key_times", "deleted_key_readded_at"].forEach((key) => {
                if (!data[key] || typeof data[key] !== "object") data[key] = {};
                Object.keys(p[key] || {}).forEach((k) => {
                  data[key][k] = Math.max(Number(data[key][k]) || 0, Number(p[key][k]) || 0);
                });
              });
              data.deleted_keys = Array.from(new Set([...(data.deleted_keys || []), ...(p.deleted_keys || [])]))
                .filter((k) => (Number(data.deleted_key_readded_at[k]) || 0) <= (Number(data.deleted_key_times[k]) || 0));
              // 本機既有明細若已被墓碑標記（例如瘦身刪除）也一併移除防重複。
              data.transactions = (data.transactions || []).filter((tx) => tx && !importDeletedIds.has(tx.id));
              mergeBaseData();
              mergeArchivedDividends();
              // --- 智慧合併明細 ---
              mergeArray(data.split_records, p.split_records); // 分帳紀錄也採合併

              const localTxs = data.transactions || [];
              const contentSig = (tx) => {
                const sig = (entries) => (entries || [])
                  .map((e) => (e ? e.account_id : "") + ":" + (Number(e && e.amount) || 0))
                  .sort().join("|");
                return [tx.date, tx.scope, tx.desc, sig(tx.debits), sig(tx.credits)].join("||");
              };
              const existingContentCounts = {};
              localTxs.forEach((localTx) => {
                if (!localTx) return;
                let sig = contentSig(localTx);
                existingContentCounts[sig] = (existingContentCounts[sig] || 0) + 1;
              });
              const seenImportIds = new Set();
              (p.transactions || []).forEach((tx) => {
                if (!tx) return;
                if (tx.id && importDeletedIds.has(tx.id)) { duplicateCount++; return; }
                if (tx.id && seenImportIds.has(tx.id)) { duplicateCount++; return; }
                if (tx.id) seenImportIds.add(tx.id);
                let isDuplicateById = !!(tx.id && localTxs.some(
                  (localTx) => localTx && localTx.id === tx.id,
                ));
                let sig = contentSig(tx);
                let isDuplicateByContent = !isDuplicateById && (existingContentCounts[sig] || 0) > 0;
                if (isDuplicateByContent) existingContentCounts[sig]--;
                if (isDuplicateById || isDuplicateByContent) {
                  duplicateCount++;
                } else {
                  localTxs.unshift(tx);
                  successCount++;
                }
              });
              data.transactions = localTxs;
            } else {
              // --- 完全覆蓋明細 ---
              const doOverwrite = true; // 已在匯入對話框第二步確認完全覆蓋

              if (doOverwrite) {
                mergeBaseData();
                // 完全覆蓋還原：連結物件與帳本層級資料以備份為準，避免瘦身基期與還原明細重複計算。
                [
                  "investments", "fixed_assets", "loans", "installments", "recurring",
                  "savings_goals", "project_budgets", "split_projects", "quick_entries",
                ].forEach((key) => {
                  if (Array.isArray(p[key])) data[key] = JSON.parse(JSON.stringify(p[key]));
                });
                ["budgets", "currencyRates", "smart_tags", "archived_dividends_by_symbol", "archived_dividend_meta_by_symbol"].forEach((key) => {
                  if (p[key] && typeof p[key] === "object") data[key] = JSON.parse(JSON.stringify(p[key]));
                  else if (key === "archived_dividends_by_symbol" || key === "archived_dividend_meta_by_symbol") data[key] = {};
                });
                if (Array.isArray(p.quick_tags)) data.quick_tags = [...p.quick_tags];
                if (p.main_categories) data.main_categories = JSON.parse(JSON.stringify(p.main_categories));
                data.defaults_initialized = typeof p.defaults_initialized === "boolean" ? p.defaults_initialized : true;
                // 覆蓋還原使用備份本身的墓碑，不與目前帳本墓碑聯集。
                data.deleted_ids = Array.isArray(p.deleted_ids) ? [...p.deleted_ids] : [];
                data.deleted_keys = Array.isArray(p.deleted_keys) ? [...p.deleted_keys] : [];
                data.deleted_key_times = p.deleted_key_times && typeof p.deleted_key_times === "object" ? { ...p.deleted_key_times } : {};
                data.deleted_key_readded_at = p.deleted_key_readded_at && typeof p.deleted_key_readded_at === "object" ? { ...p.deleted_key_readded_at } : {};
                data.transactions = p.transactions || [];
                data.split_records = p.split_records || []; // 分帳明細一併覆蓋
                successCount = data.transactions.length;
              } else {
                return showAppAlert("已安全取消匯入作業，您的歷史明細未受影響。");
              }
            }

            // 重新依照日期遞減排序
            data.transactions.sort((a, b) => {
              let d1 = a && a.date ? a.date : "";
              let d2 = b && b.date ? b.date : "";
              if (d1 !== d2) return d1 < d2 ? 1 : -1;
              let id1 = a && a.id ? a.id : "";
              let id2 = b && b.id ? b.id : "";
              return id2.localeCompare(id1);
            });

            autoBackup(true, true);
            updateCharts();
            if (typeof refreshIcons === "function") refreshIcons();

            let importWarnings = "";
            if (missingIdCount > 0) importWarnings += `\n⚠️ 有 ${missingIdCount} 筆明細缺少 ID，已自動產生新 ID。`;
            if (invalidDateCount > 0) importWarnings += `\n⚠️ 已略過 ${invalidDateCount} 筆日期無效明細。`;
            if (invalidTxCount > 0) importWarnings += `\n⚠️ 已略過 ${invalidTxCount} 筆格式／借貸不平衡明細。`;
            if (zeroTxCount > 0) importWarnings += `\n⚠️ 已略過 ${zeroTxCount} 筆零金額明細。`;
            if (successCount > 0) {
              let msg = doMerge
                ? `✅ 成功合併匯入 ${successCount} 筆新明細！`
                : `✅ 成功覆蓋並匯入 ${successCount} 筆明細！`;
              msg += `\n(您原有的自訂帳戶與科目皆已安全保留)`;
              if (duplicateCount > 0)
                msg += `\n\n⚠️ 已自動攔截並略過 ${duplicateCount} 筆「已存在系統中」的重複明細。`;
              showAppAlert(msg + importWarnings);
            } else if (duplicateCount > 0) {
              showAppAlert(
                `🛡️ 檔案內的所有明細 (${duplicateCount}筆) 系統中皆已存在，已自動略過以防止重複記帳。` + importWarnings,
              );
            } else {
              showAppAlert("⚠️ 找不到可新增的有效明細。" + importWarnings);
            }
          }
        } catch (err) {
          showAppAlert("匯入失敗: " + err.message);
        }
      };
      r.readAsText(f);
      e.target.value = "";
    };

    const importCSV = (e) => {
      if (encryptedBackupLocked.value || !dataLoaded.value) { if (e && e.target) e.target.value = ""; return showAppAlert("⚠️ 本機加密備份尚未解鎖，已取消 CSV 匯入，避免覆寫原備份。"); }
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = async (ev) => {
        try {
          const rows = typeof parseCsvText === "function" ? parseCsvText(ev.target.result) : [];
          if (rows.length < 2) return showAppAlert("檔案無有效資料");
          const header = rows[0].map((value) => String(value || "").trim());
          const findCol = (names, fallback) => {
            const idx = header.findIndex((value) => names.some((name) => value.includes(name)));
            return idx >= 0 ? idx : fallback;
          };
          const col = {
            date: findCol(["日期"], 0),
            scope: findCol(["歸屬"], 1),
            desc: findCol(["摘要"], 2),
            debit: findCol(["借方科目"], 3),
            credit: findCol(["貸方科目"], 4),
            amount: findCol(["金額"], 5),
            tags: findCol(["標籤"], 6),
            debitEntries: findCol(["借方明細"], -1),
            creditEntries: findCol(["貸方明細"], -1),
            id: findCol(["交易編號", "交易ID"], -1),
            txInfo: findCol(["投資資訊", "交易資訊"], -1),
          };
          const cell = (cols, idx) => idx >= 0 && cols[idx] !== undefined ? String(cols[idx]) : "";
          const clean = (value) => typeof unescapeCsvCell === "function" ? unescapeCsvCell(value) : value;
          let successCount = 0;
          let duplicateCount = 0;
          let invalidCount = 0;
          let damagedDetailRows = new Set();
          let invalidMetadataCount = 0;

          const getOrCreateAccount = (accName, isDebit, preferredId, meta) => {
            if (preferredId) {
              const byId = (data.accounts || []).find((a) => a && a.id === preferredId);
              if (byId) return byId.id;
            }
            if (!accName) return null;
            let cleanInput = clean(accName).trim();
            // 匯出科目名稱可能帶圖示，匯入時先剝除圖示再比對。
            let nameOnly = cleanInput.replace(/^[^\w\u4e00-\u9fa5]+/u, "").trim() || cleanInput;
            let target = preferredId ? null : (data.accounts || []).find((a) => {
              if (!a) return false;
              let rawName = String(a.name || "").trim();
              let iconName = a.icon ? a.icon + " " + rawName : rawName;
              return rawName === cleanInput || rawName === nameOnly || iconName === cleanInput;
            });
            if (target) return target.id;
            let type = isDebit ? "Expense" : "Income";
            let icon = isDebit ? "🏷️" : "💰";
            const metaType = meta && ["Asset", "Liability", "Expense", "Income", "Equity"].includes(meta.account_type) ? meta.account_type : "";
            if (metaType) {
              type = metaType;
              icon = meta.account_icon || icon;
            } else if (/^(loan_liab_|liab_)/.test(preferredId || "")) {
              type = "Liability"; icon = "💳";
            } else if (/^asset_/.test(preferredId || "")) {
              type = "Asset"; icon = "🏦";
            } else if (/銀行|錢包|Richart|卡|帳戶|現金|郵局|Pay|Line|街口/i.test(nameOnly)) {
              type = "Asset"; icon = "🏦";
            } else if (/薪|獎金|收入|利息/i.test(nameOnly)) {
              type = "Income"; icon = "💰";
            } else if (/餐|吃|喝|交通|娛樂|日用|費|買|網購|保險/i.test(nameOnly)) {
              type = "Expense"; icon = "🛍️";
            }
            let newId = preferredId || makeUniqueId(type === "Asset" ? "asset_" : "acc_");
            let newAcc = {
              id: newId, name: nameOnly, type: type,
              currency: meta && meta.account_currency ? meta.account_currency : "TWD",
              is_hidden: meta ? !!meta.account_hidden : false,
              icon: meta && meta.account_icon ? meta.account_icon : icon,
            };
            if (meta && meta.account_contra) newAcc.is_contra = true;
            const validDay = (value) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 31 ? Number(value) : null;
            if (meta && meta.account_billing_day) {
              newAcc.billing_day = validDay(meta.account_billing_day);
              if (!newAcc.billing_day) invalidMetadataCount++;
            }
            if (meta && meta.account_payment_due_day) {
              newAcc.payment_due_day = validDay(meta.account_payment_due_day);
              if (!newAcc.payment_due_day) invalidMetadataCount++;
            }
            if (meta && meta.account_category) newAcc.category = meta.account_category;
            if (meta && meta.account_currency && meta.account_currency !== "TWD" && Number(meta.account_rate) > 0 &&
                !(Number(data.currencyRates[meta.account_currency]) > 0))
              data.currencyRates[meta.account_currency] = Number(meta.account_rate);
            if (type === "Expense" || type === "Income") {
              if (!newAcc.category) newAcc.category = "CSV自動建立";
              if (!data.main_categories) data.main_categories = { Expense: [], Income: [] };
              if (!data.main_categories[type]) data.main_categories[type] = [];
              if (!data.main_categories[type].includes(newAcc.category)) data.main_categories[type].push(newAcc.category);
            }
            data.accounts.push(newAcc);
            return newId;
          };
          const parseEntries = (jsonText, isDebit, rowIndex) => {
            if (!jsonText) return null;
            const textValue = String(jsonText).trim();
            if (textValue && textValue[0] !== "[") {
              // 人讀格式：午餐（飲食／支出） $120；現金錢包（資產） $120
              const typeByLabel = { "資產": "Asset", "負債": "Liability", "支出": "Expense", "收入": "Income", "權益": "Equity" };
              const entries = [];
              for (const part of textValue.split(/[；;]/).map((x)=>x.trim()).filter(Boolean)) {
                const m = part.match(/^(.+?)(?:（([^）]*)）)?\s*\$?\s*([\d,]+(?:\.\d+)?)\s*([A-Za-z]{3})?$/);
                if (!m) return null;
                const metaParts = String(m[2] || "").split("／").map((x)=>x.trim()).filter(Boolean);
                const typeLabelFound = metaParts.find((x)=>typeByLabel[x]);
                const meta = {
                  account_type: typeLabelFound ? typeByLabel[typeLabelFound] : "",
                  account_category: metaParts.find((x)=>!typeByLabel[x]) || "",
                  account_currency: m[4] || "TWD",
                };
                const accountId = getOrCreateAccount(m[1].trim(), isDebit, "", meta);
                const amount = Number(String(m[3]).replace(/,/g, ""));
                if (!accountId || !isFinite(amount)) return null;
                entries.push({ account_id: accountId, amount: amount });
              }
              return entries.length ? entries : null;
            }
            try {
              const parsed = JSON.parse(jsonText);
              if (!Array.isArray(parsed) || parsed.length === 0) return null;
              const entries = [];
              for (const item of parsed) {
                const amount = typeof parseCsvAmount === "function" ? parseCsvAmount(item && item.amount) : Number(item && item.amount);
                if (!item || !isFinite(amount)) return null;
                const accountId = getOrCreateAccount(item.account_name || item.account_id, isDebit, item.account_id, item);
                if (!accountId) return null;
                entries.push({ account_id: accountId, amount: amount });
              }
              return entries;
            } catch (err) {
              damagedDetailRows.add(rowIndex);
              return null;
            }
          };
          const entrySignature = (entries) => (entries || [])
            .map((entry) => entry.account_id + ":" + (Number(entry.amount) || 0))
            .sort().join("|");
          const csvTxSignature = (date, scope, desc, debits, credits, tags, investAction, investSymbol, investShares, investCost) => [
            date, scope, desc, entrySignature(debits), entrySignature(credits),
            (tags || []).slice().sort().join(";"), investAction || "",
            normalizeStockSymbol(investSymbol), Number(investShares) || 0, Number(investCost) || 0,
          ].join("||");
          const existingCsvCounts = {};
          (data.transactions || []).forEach((tx) => {
            if (!tx) return;
            const key = csvTxSignature(tx.date, tx.scope || "personal", tx.desc || tx.description || "", tx.debits, tx.credits, tx.tags, tx.invest_action, tx.invest_symbol, tx.invest_shares, tx.invest_cost_value);
            existingCsvCounts[key] = (existingCsvCounts[key] || 0) + 1;
          });
          const importedCsvCounts = {};
          const isCsvDuplicate = (key, importedId) => {
            if (importedId && (data.transactions || []).some((tx) => tx && tx.id === importedId)) return true;
            importedCsvCounts[key] = (importedCsvCounts[key] || 0) + 1;
            return importedCsvCounts[key] <= (existingCsvCounts[key] || 0);
          };

          for (let i = 1; i < rows.length; i++) {
            const cols = rows[i];
            const dateStr = cell(cols, col.date).trim();
            const scopeStr = cell(cols, col.scope).trim();
            const desc = clean(cell(cols, col.desc));
            const debitStr = clean(cell(cols, col.debit));
            const creditStr = clean(cell(cols, col.credit));
            const amount = typeof parseCsvAmount === "function" ? parseCsvAmount(cell(cols, col.amount)) : Number(cell(cols, col.amount));
            const tagsStr = clean(cell(cols, col.tags));
            const importedId = clean(cell(cols, col.id)).trim();
            if (typeof isValidDateString === "function" && !isValidDateString(dateStr)) { invalidCount++; continue; }
            let debits = parseEntries(cell(cols, col.debitEntries), true, i);
            let credits = parseEntries(cell(cols, col.creditEntries), false, i);
            let txInfo = null;
            const txInfoText = cell(cols, col.txInfo).trim();
            if (txInfoText) {
              if (txInfoText[0] === "{") {
                try { txInfo = JSON.parse(txInfoText); } catch (err) { damagedDetailRows.add(i); }
              } else {
                const actionByLabel = { "買進": "buy", "賣出": "sell", "領配息": "dividend", "領配股": "stock_dividend", "建倉": "init" };
                const im = txInfoText.match(/^(買進|賣出|領配息|領配股|建倉)\s+([A-Za-z0-9]+)?\s*(.*)$/);
                if (im) {
                  const rest = im[3] || "";
                  const sharesMatch = rest.match(/([\d,]+(?:\.\d+)?)\s*股/);
                  const costMatch = rest.match(/成本\s*\$?\s*([\d,]+(?:\.\d+)?)/);
                  txInfo = {
                    invest_action: actionByLabel[im[1]],
                    invest_symbol: im[2] || "",
                    invest_name: rest.replace(/([\d,]+(?:\.\d+)?)\s*股/, "").replace(/成本\s*\$?\s*([\d,]+(?:\.\d+)?)/, "").trim(),
                    invest_shares: sharesMatch ? Number(sharesMatch[1].replace(/,/g, "")) : 0,
                    invest_cost_value: costMatch ? Number(costMatch[1].replace(/,/g, "")) : 0,
                  };
                }
              }
            }
            const isStockDividend = !!(txInfo && txInfo.invest_action === "stock_dividend" && txInfo.invest_symbol && Number(txInfo.invest_shares) > 0);
            const detailedAmount = debits ? debits.reduce((sum, entry) => sum + entry.amount, 0) : amount;
            if (!isStockDividend && (!isFinite(detailedAmount) || detailedAmount <= 0)) { invalidCount++; continue; }
            let scope = scopeStr === "家庭" || scopeStr === "family" ? "family" : "personal";
            let tags = tagsStr ? tagsStr.split(";").map((t) => t.trim()).filter((t) => t) : [];
            let targetDesc = desc || "CSV匯入";

            // 舊版 CSV 無借貸明細時，保留股票摘要辨識；新版明細直接完整還原分錄。
            let investAction = null, investSymbol = "", investName = "", investShares = 0, isInvestment = false;
            if (!debits || !credits) {
              const stockMatch = targetDesc.match(/^(買進|買|賣出|賣)\s+([A-Za-z0-9]+)\s+([^\s\(]+)(?:\s*[\(]?\s*([0-9]+)\s*股[\)]?)?/);
              if (stockMatch) {
                isInvestment = true;
                investAction = stockMatch[1] === "買" || stockMatch[1] === "買進" ? "buy" : "sell";
                investSymbol = normalizeStockSymbol(stockMatch[2]);
                investName = stockMatch[3];
                investShares = parseInt(stockMatch[4]);
                if (!investShares || isNaN(investShares) || investShares <= 0) {
                  investShares = parseInt(await showAppPrompt(`系統偵測到股票交易：\n「${targetDesc}」\n\n但摘要中未標明股數，請輸入實際成交股數：`, ""));
                  if (!investShares || isNaN(investShares) || investShares <= 0) { invalidCount++; continue; }
                }
              }
            }

            if (isInvestment) {
              let paymentAccId = getOrCreateAccount(creditStr, false);
              if (!paymentAccId) { invalidCount++; continue; }
              let inv = (data.investments || []).find((item) => item && normalizeStockSymbol(item.symbol) === investSymbol);
              let txObj = {
                id: importedId || makeUniqueId("tx_csv_inv_"),
                date: dateStr, scope: scope, desc: targetDesc, debits: [], credits: [], tags: tags,
                invest_action: investAction, invest_symbol: investSymbol, invest_shares: investShares, invest_cost_value: amount,
              };
              let costProp = amount;
              if (investAction === "buy") {
                txObj.debits.push({ account_id: "1103", amount: amount });
                txObj.credits.push({ account_id: paymentAccId, amount: amount });
              } else {
                if (inv && inv.shares > 0) costProp = Math.round(inv.total_cost * (Math.min(investShares, inv.shares) / inv.shares));
                let gain = amount - costProp;
                txObj.invest_cost_value = costProp;
                txObj.debits.push({ account_id: paymentAccId, amount: amount });
                if (costProp > 0) txObj.credits.push({ account_id: "1103", amount: costProp });
                if (gain > 0) txObj.credits.push({ account_id: "4201", amount: gain });
                else if (gain < 0) txObj.debits.push({ account_id: "4201", amount: Math.abs(gain) });
              }
              const duplicateKey = csvTxSignature(dateStr, scope, targetDesc, txObj.debits, txObj.credits, tags, investAction, investSymbol, investShares, txObj.invest_cost_value);
              if (isCsvDuplicate(duplicateKey, importedId)) { duplicateCount++; continue; }
              if (investAction === "buy") {
                if (inv) {
                  inv.shares += investShares; inv.total_cost += amount;
                  if (!(Number(inv.last_price) > 0) && inv.shares > 0) inv.last_price = inv.total_cost / inv.shares;
                } else {
                  data.investments.push({ id: makeUniqueId("inv_"), symbol: investSymbol, name: investName, shares: investShares, total_cost: amount, last_price: amount / investShares, currency: "TWD" });
                }
              } else if (inv) {
                inv.shares = Math.max(0, inv.shares - investShares);
                inv.total_cost = Math.max(0, inv.total_cost - costProp);
                if (!(Number(inv.last_price) > 0) && inv.shares > 0) inv.last_price = inv.total_cost / inv.shares;
                else if (inv.shares <= 0) inv.total_cost = 0;
              }
              data.transactions.unshift(txObj);
              successCount++;
              continue;
            }

            if (isStockDividend) { debits = []; credits = []; }
            if (!isStockDividend && (!debits || !credits)) {
              const debitId = getOrCreateAccount(debitStr, true);
              const creditId = getOrCreateAccount(creditStr, false);
              if (!debitId || !creditId || !isFinite(amount) || amount <= 0) { invalidCount++; continue; }
              debits = [{ account_id: debitId, amount: amount }];
              credits = [{ account_id: creditId, amount: amount }];
            }
            if (!isStockDividend) {
              const entryBase = (entry) => {
                const acc = (data.accounts || []).find((a) => a && a.id === entry.account_id);
                const amount = Number(entry.amount);
                if (!isFinite(amount) || amount < 0) return NaN;
                if (acc && (acc.type === "Asset" || acc.type === "Liability")) {
                  const rate = currencyRateValue(acc.currency || "TWD");
                  return rate ? amount * rate : NaN;
                }
                return amount;
              };
              const debitBase = debits.reduce((sum, entry) => sum + entryBase(entry), 0);
              const creditBase = credits.reduce((sum, entry) => sum + entryBase(entry), 0);
              if (!isFinite(debitBase) || !isFinite(creditBase) || Math.abs(debitBase - creditBase) > 0.02) {
                invalidCount++;
                continue;
              }
            }
            const duplicateKey = csvTxSignature(dateStr, scope, targetDesc, debits, credits, tags,
              txInfo && txInfo.invest_action, txInfo && txInfo.invest_symbol,
              txInfo && txInfo.invest_shares, txInfo && txInfo.invest_cost_value);
            const isDuplicate = isCsvDuplicate(duplicateKey, importedId);
            if (isDuplicate) { duplicateCount++; continue; }
            const newTxObj = {
              id: importedId || makeUniqueId("tx_csv_"),
              date: dateStr, scope: scope, desc: targetDesc,
              debits: isStockDividend ? [] : debits, credits: isStockDividend ? [] : credits, tags: tags,
            };
            if (txInfo && txInfo.invest_action && txInfo.invest_symbol) {
              txInfo.invest_symbol = normalizeStockSymbol(txInfo.invest_symbol);
              newTxObj.invest_action = txInfo.invest_action;
              newTxObj.invest_symbol = txInfo.invest_symbol;
              newTxObj.invest_shares = Number(txInfo.invest_shares) || 0;
              newTxObj.invest_cost_value = Number(txInfo.invest_cost_value) || 0;
              let inv = (data.investments || []).find((item) => item && item.symbol === txInfo.invest_symbol);
              if (!inv) {
                inv = { id: makeUniqueId("inv_"), symbol: txInfo.invest_symbol, name: txInfo.invest_name || txInfo.invest_symbol, shares: 0, total_cost: 0, last_price: 0, currency: /^[A-Za-z]/.test(txInfo.invest_symbol) ? "USD" : "TWD" };
                data.investments.push(inv);
              }
              if (txInfo.invest_action === "buy" || txInfo.invest_action === "init") {
                inv.shares += newTxObj.invest_shares;
                inv.total_cost += newTxObj.invest_cost_value;
              } else if (txInfo.invest_action === "sell") {
                inv.shares = Math.max(0, inv.shares - newTxObj.invest_shares);
                inv.total_cost = Math.max(0, inv.total_cost - newTxObj.invest_cost_value);
                if (inv.shares <= 0) inv.total_cost = 0;
              } else if (txInfo.invest_action === "stock_dividend") {
                inv.shares += newTxObj.invest_shares;
              }
              if (inv.shares > 0 && !(Number(inv.last_price) > 0)) inv.last_price = inv.total_cost / inv.shares;
            }
            data.transactions.unshift(newTxObj);
            successCount++;
          }

          if (successCount > 0) {
            data.transactions.sort((a, b) => {
              let d1 = a && a.date ? a.date : "";
              let d2 = b && b.date ? b.date : "";
              if (d1 !== d2) return d1 < d2 ? 1 : -1;
              return String(b && b.id ? b.id : "").localeCompare(String(a && a.id ? a.id : ""));
            });
            autoBackup(true, true);
            updateCharts();
            if (typeof refreshIcons === "function") refreshIcons();
          }
          let msg = successCount > 0 ? `✅ 成功匯入 ${successCount} 筆明細！` : "⚠️ 找不到可匯入的有效明細。";
          if (duplicateCount > 0) msg += `\n🛡️ 已略過 ${duplicateCount} 筆重複明細。`;
          if (invalidCount > 0) msg += `\n⚠️ 已略過 ${invalidCount} 筆日期／金額／格式無效明細。`;
          if (damagedDetailRows.size > 0) msg += `\n⚠️ 有 ${damagedDetailRows.size} 列借貸明細 JSON 已損壞，已改用摘要欄位還原，請檢查該幾列。`;
          if (invalidMetadataCount > 0) msg += `\n⚠️ 有 ${invalidMetadataCount} 個信用卡結帳／繳款日無效，已忽略該設定。`;
          showAppAlert(msg);
        } catch (err) {
          showAppAlert("匯入失敗: " + err.message);
        }
      };
      r.readAsText(f);
      e.target.value = "";
    };
    let chartLoadQueued = false;
    const updateCharts = () => {
      if (
        !["dashboard", "budget", "reports", "group_split"].includes(
          activeTab.value,
        )
      )
        return;
      // Chart.js 首次繪圖才載入；載好後重繪一次（destroy-before-redraw 不變）。
      if (typeof Chart === "undefined" && typeof ensureChartLibrary === "function") {
        if (!chartLoadQueued) {
          chartLoadQueued = true;
          ensureChartLibrary().then((ok) => {
            chartLoadQueued = false;
            if (ok) updateCharts();
          });
        }
        return;
      }
      nextTick(() => {
        try {
          if (typeof renderExpenseChart === "function") {
            let p = activeBillingPeriod.value;
            expenseChartInstance.value = renderExpenseChart(
              expenseChartInstance.value,
              "expenseChart",
              data.transactions,
              data.accounts,
              dashboardScope.value,
              dashboardMonth.value,
              p,
              maskData.value,
              openExpenseCategory,
            );
          }
          let scope = dashboardScope.value;
          let cTot = 0,
            sTot = 0;
          (data.accounts || []).forEach((a) => {
            if (
              a &&
              a.type === "Asset" &&
              !a.is_contra &&
              a.id !== "1103" &&
              a.id !== "1201" &&
              a.id !== "1104"
            )
              cTot += getBaseBalance(a.id, calculateBalance(a.id, scope, getLocalISODate()));
          });
          (data.investments || []).forEach((inv) => {
            if (inv)
              sTot +=
                invAsOf(inv, getLocalISODate()).shares *
                invEffectivePrice(inv) *
                (data.currencyRates[inv.currency || "TWD"] || 1);
          });
          // 股票市值依 1103 成本的 scope 比例分配，與總資產口徑一致。
          {
            let allCost = calculateBalance("1103", "all", getLocalISODate());
            let scopeCost = calculateBalance("1103", scope, getLocalISODate());
            sTot = allCost ? sTot * (scopeCost / allCost) : 0;
          }
          let fTot =
            calculateBalance("1201", scope, getLocalISODate()) +
            calculateBalance("1201-DEP", scope, getLocalISODate());
          // 應收款項獨立顯示，並與總資產使用相同 Scope 口徑。
          let rTot = getBaseBalance(
            "1104",
            calculateBalance("1104", scope, getLocalISODate()),
          );
          if (typeof renderAssetChart === "function") {
            assetChartInstance.value = renderAssetChart(
              assetChartInstance.value,
              "assetChart",
              cTot,
              sTot,
              fTot,
              rTot,
              maskData.value,
            );
          }

          let histLabels = [];
          let histData = [];
          let d = new Date();
          let allStockCost = calculateBalance("1103", "all", getLocalISODate());
          let scopeStockCost = calculateBalance("1103", scope, getLocalISODate());
          let scopeRatio = allStockCost ? scopeStockCost / allStockCost : 0;
          let totalInvMV = 0;
          let totalInvCost = 0;
          (data.investments || []).forEach((inv) => {
            const asOf = invAsOf(inv, getLocalISODate());
            totalInvMV +=
              asOf.shares *
              invEffectivePrice(inv) *
              (data.currencyRates[inv.currency || "TWD"] || 1);
            totalInvCost += asOf.cost;
          });
          let scopeUnrealizedGain = (totalInvMV - totalInvCost) * scopeRatio;

          // ▼ 替換此段迴圈，動態讀取 trendRange
          let rangeMonths = trendRange.value || 6;
          for (let i = rangeMonths - 1; i >= 0; i--) {
            let tempDate = new Date(d.getFullYear(), d.getMonth() - i, 1);
            let mStr =
              tempDate.getFullYear() +
              "-" +
              String(tempDate.getMonth() + 1).padStart(2, "0");
                        histLabels.push(mStr);
            let endOfMonth = i === 0 && getLocalISODate() < mStr + "-31" ? getLocalISODate() : mStr + "-31";
            let aSum = 0,
              lSum = 0;
            (data.accounts || []).forEach((a) => {
              if (!a) return;
              let bal = 0;
              (data.transactions || []).forEach((tx) => {
                if (!tx || tx.date > endOfMonth) return;
                if (scope !== "all" && tx.scope !== scope) return;
                if (tx.debits)
                  tx.debits.forEach((db) => {
                    if (db.account_id === a.id) bal += Number(db.amount) || 0;
                  });
                if (tx.credits)
                  tx.credits.forEach((cr) => {
                    if (cr.account_id === a.id) bal -= Number(cr.amount) || 0;
                  });
              });
              if (a.type === "Asset") aSum += getBaseBalance(a.id, bal);
              else if (a.type === "Liability")
                lSum += getBaseBalance(a.id, -bal);
            });
            // 今日未實現損益只加在最新月份，不回填到每個歷史月份。
            if (i === 0) aSum += scopeUnrealizedGain;
            histData.push(aSum - lSum);
          }
          if (typeof renderNetWorthChart === "function") {
            netWorthChartInstance.value = renderNetWorthChart(
              netWorthChartInstance.value,
              "netWorthChart",
              histLabels,
              histData,
              maskData.value,
            );
          }
        } catch (err) {
          console.warn("Chart Render Error:", err);
        }
      });
    };

    const toggleMaskData = () => {
      maskData.value = !maskData.value;
      updateCharts();
    };
    const refreshIcons = () => {
      // 已全面改用原生 SVG，無須再依賴 Lucide CDN 實例化
    };
    watch(activeTab, () => {
      if (
        ["dashboard", "reports", "budget", "group_split"].includes(
          activeTab.value,
        )
      )
        updateCharts();
      refreshIcons();
    });
    watch(dashboardScope, () => updateCharts());
    watch(
      () => settings.billingStartDay,
      () => {
        autoBackup(false);
        updateCharts();
      },
    );

    const initData = async () => {
      dataLoaded.value = false;
      unsupportedBackupLocked.value = false;
      let backup = null;
      let candidates = [];
      try {
        candidates = await readLocalBookBackups(currentBookId.value);
        backup = candidates.length ? candidates[0].value : null;
        if (backup) {
          let parsed = null;
          let successfulCandidate = null;
          for (const candidate of candidates) {
            if (CryptoUtils.isUnsupportedEncryptedPayload(candidate.value)) continue;
            let decryptedData = candidate.value;
            if (isAdvancedEncryption() || isEncryptedBackup(candidate.value))
              decryptedData = await decryptBookData(candidate.value);
            parsed = decryptedData ? parseDecryptedBook(decryptedData) : null;
            if (parsed) { successfulCandidate = candidate; break; }
          }
          if (parsed && successfulCandidate) {
            if (successfulCandidate.storage === "local") {
              await StorageDB.set("ledger_backup_" + currentBookId.value, successfulCandidate.value);
              localStorage.removeItem("ledger_backup_" + currentBookId.value);
            } else if (candidates.some((candidate) =>
              candidate.storage === "local" &&
              CryptoUtils.isUnsupportedEncryptedPayload(candidate.value))) {
              // 已有可讀的現行／明文主備份時，移除過時的舊格式本機副本，避免日後誤鎖。
              localStorage.removeItem("ledger_backup_" + currentBookId.value);
            }
            if (settings.securityMode === "advanced" && !hasValidPinKeyring(settings.pinKeyring)) {
              settings.securityMode = "simple";
              settings.pinKeyring = null;
              if (!settings.pinVerifier) settings.pinEnabled = false;
              saveSettings(false);
            }
            resetData();
            Object.assign(data, sanitizePrototypeKeys(parsed));
          } else {
            const currentCandidates = candidates.filter((candidate) =>
              CryptoUtils.isCurrentEncryptedPayload(candidate.value),
            );
            const currentUnlockable = currentCandidates.some((candidate) => {
              const envelope = parseBackupEnvelope(candidate.value);
              return !!currentPinKeyring(envelope);
            });
            unsupportedBackupLocked.value = !currentUnlockable;
            encryptedBackupLocked.value = true;
            isUnlocked.value = false;
            pinInput.value = "";
            pinError.value = unsupportedBackupLocked.value
              ? "這是本版不支援的舊版加密備份，或缺少現行金鑰資料。原備份未覆寫；請匯入 JSON 取代，或重置本機測試資料。"
              : "本機進階加密備份無法解密，原備份未覆寫。請輸入 PIN，或使用救援碼。";
            isAppReady.value = true; window.__ledgerAppReady = true; var __ka=document.getElementById('app'); if(__ka)__ka.classList.add('kadu-ready');
            if (window.hideLedgerSkeleton) window.hideLedgerSkeleton();
            if (window.hideLedgerSplash) window.hideLedgerSplash();
            return;
          }
        } else {
          if (settings.securityMode === "advanced" && !hasValidPinKeyring(settings.pinKeyring)) {
            settings.securityMode = "simple";
            settings.pinKeyring = null;
            if (!settings.pinVerifier) settings.pinEnabled = false;
            saveSettings(false);
          }
          resetData();
        }
      } catch (e) {
        console.error("資料解析失敗", e);
        const currentUnlockable = candidates.some((candidate) =>
          CryptoUtils.isCurrentEncryptedPayload(candidate.value) &&
          !!currentPinKeyring(parseBackupEnvelope(candidate.value)),
        );
        unsupportedBackupLocked.value = !!backup && !currentUnlockable;
        encryptedBackupLocked.value = !!backup;
        isUnlocked.value = false;
        pinError.value = unsupportedBackupLocked.value
          ? "本機舊版／異常備份無法讀取，原備份未覆寫。請匯入 JSON 取代，或重置本機測試資料。"
          : "本機進階加密備份讀取失敗，原備份未覆寫。請輸入 PIN，或使用救援碼。";
        isAppReady.value = true; window.__ledgerAppReady = true; var __ka=document.getElementById('app'); if(__ka)__ka.classList.add('kadu-ready');
        if (window.hideLedgerSkeleton) window.hideLedgerSkeleton();
        if (window.hideLedgerSplash) window.hideLedgerSplash();
        return;
      }
      encryptedBackupLocked.value = false;
      unsupportedBackupLocked.value = false;
      dataLoaded.value = true;
      if (typeof setupDefaultData === "function")
        setupDefaultData(data, typeof DEFAULT_CATEGORIES !== "undefined" ? DEFAULT_CATEGORIES : {});
      setHistoryToCurrentMonth();
      // 匯率改背景更新，不擋總覽顯示；失敗保留原匯率（fetchExchangeRate 內部已 catch）。
      fetchExchangeRate();
      isAppReady.value = true; window.__ledgerAppReady = true; var __ka=document.getElementById('app'); if(__ka)__ka.classList.add('kadu-ready');
      if (window.hideLedgerSkeleton) window.hideLedgerSkeleton();
      if (window.hideLedgerSplash) window.hideLedgerSplash();
      initGoogleAuth();
      migrateLegacyData();
      try { if (cleanupLegacyStackedTags() > 0) autoBackup(true, true); } catch (e) {}
      runAutoTasks();
      if (["dashboard", "reports", "budget", "group_split"].includes(activeTab.value)) updateCharts();
      refreshIcons();
      if (settings.hasSeenOnboarding === undefined) settings.hasSeenOnboarding = false;
      if (data.transactions && data.transactions.length > 0 && !settings.hasSeenOnboarding) {
        settings.hasSeenOnboarding = true;
        saveSettings(false);
      } else if (!settings.hasSeenOnboarding && !window.__kaduSharedParam && !showSharedSettlementModal.value && !(function(){try{return !!sessionStorage.getItem("kadu_shared_param_pending")}catch(e){return false}})()) {
        // 分享連結開啟時直接看分帳明細，不跳歡迎視窗。
        openOnboarding();
      }
    };

    const safeFormatNumber =
      typeof formatNumber === "function"
        ? formatNumber
        : (n) => Math.round(n).toLocaleString();

    // 加入以下初始化邏輯：
    onMounted(() => {
      // 啟動強制關閉殘留 modal，避免還原頁面卡白畫面
      try{showAddAccountModal.value=false}catch(e){}; try{showAddFixedAssetModal.value=false}catch(e){}; try{showAddGoalModal.value=false}catch(e){}; try{showAddLoanModal.value=false}catch(e){}; try{showDeleteTxModal.value=false}catch(e){}; try{showDisposalModal.value=false}catch(e){}; try{showDividendSyncModal.value=false}catch(e){}; try{showEditAccountModal.value=false}catch(e){}; try{showEditBookModal.value=false}catch(e){}; try{showEditFAModal.value=false}catch(e){}; try{showGroupSettleLedgerModal.value=false}catch(e){}; try{showGroupSplitProjectModal.value=false}catch(e){}; try{showGroupSplitRecordModal.value=false}catch(e){}; try{showHistoryFilterPanel.value=false}catch(e){}; try{showImportModeModal.value=false}catch(e){}; try{showInitialStockModal.value=false}catch(e){}; try{showInstallBanner.value=false}catch(e){}; try{showNotificationCenter.value=false}catch(e){}; try{showInstallmentModal.value=false}catch(e){}; try{showManualStockModal.value=false}catch(e){}; try{showNewBookModal.value=false}catch(e){}; try{showOnboardingModal.value=false}catch(e){}; try{showPinRecoverySetup.value=false}catch(e){}; try{showProjectBudgetModal.value=false}catch(e){}; try{showQAModal.value=false}catch(e){}; try{showRateModal.value=false}catch(e){}; try{showRecoveryUnlock.value=false}catch(e){}; try{showRefundModal.value=false}catch(e){}; try{showReimburseModal.value=false}catch(e){}; try{showResetModal.value=false}catch(e){}; try{showRolloverModal.value=false}catch(e){}; try{showScannerModal.value=false}catch(e){}; try{showShareOptionsModal.value=false}catch(e){}; try{showSharedSettlementModal.value=false}catch(e){}; try{showUpdateGoalModal.value=false}catch(e){};
      // 分享連結在 hash（#s=）：先記下再 replaceState，否則參數被抹掉只剩歡迎視窗。
      try {
        const __hp = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
        const __qp = new URLSearchParams(window.location.search || "");
        const __sharedParam = __hp.get("s") || __qp.get("s") || sessionStorage.getItem("kadu_shared_param_pending");
        if (__sharedParam) { window.__kaduSharedParam = __sharedParam; sessionStorage.setItem("kadu_shared_param_pending", __sharedParam); }
      } catch (e) {}
      try { window.history.replaceState({ kaduTab: activeTab.value }, "", window.location.pathname + window.location.search); } catch (e) {}
      forceRemoveReceiptPreview();
      window.addEventListener("pageshow", () => { forceRemoveReceiptPreview(); resetAllSwipeRowsSoon(); restoreGoogleTokenFromSession(); });
      document.addEventListener("visibilitychange", () => { if (document.hidden) stopVoiceRecognition(true); else { resetAllSwipeRowsSoon(); restoreGoogleTokenFromSession(); } });
      window.addEventListener("pagehide", () => stopVoiceRecognition(true));
      window.addEventListener("beforeunload", () => stopVoiceRecognition(true));
      window.addEventListener("blur", () => stopVoiceRecognition(true));
      // 不在一般功能點擊時啟動 Google 授權視窗，避免更新後第一次點選單/功能區閃爍。
      window.addEventListener("online", () => restoreGoogleTokenFromSession());
      window.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && previewImageUrl.value) closeImagePreview();
      });
      window.addEventListener("popstate", (event) => {
        if (previewImageUrl.value) { closeImagePreview(); try { window.history.pushState({ kaduTab: activeTab.value }, "", window.location.pathname + window.location.search); } catch (e) {} return; }
        if (isDrawerOpen.value) { isDrawerOpen.value = false; try { window.history.pushState({ kaduTab: activeTab.value }, "", window.location.pathname + window.location.search); } catch (e) {} return; }
        if (activeSplitProjectId.value) { activeSplitProjectId.value = ""; try { window.history.pushState({ kaduTab: activeTab.value }, "", window.location.pathname + window.location.search); } catch (e) {} return; }
        const tab = event.state && event.state.kaduTab;
        if (tab && tab !== activeTab.value) { activeTab.value = tab; isDrawerOpen.value = false; }
        else if (activeTab.value !== "dashboard") { activeTab.value = "dashboard"; try { window.history.pushState({ kaduTab: "dashboard" }, "", window.location.pathname + window.location.search); } catch (e) {} }
      });
      window.addEventListener("touchstart", handleEdgeSwipeStart, { passive: true });
      window.addEventListener("touchmove", handleEdgeSwipeMove, { passive: true });
      window.addEventListener("touchend", handleEdgeSwipeEnd, { passive: true });
      window.addEventListener("touchcancel", handleEdgeSwipeCancel, { passive: true });
      isOnline.value = navigator.onLine !== false;
      window.addEventListener("offline", () => { isOnline.value = false; });
      window.addEventListener("online", () => {
        isOnline.value = true;
        if (settings.googleToken && dataLoaded.value && !encryptedBackupLocked.value) autoBackup(true, true);
      });
      window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferredPrompt.value = e;
        let dismissed = false;
        try { dismissed = localStorage.getItem("kadu_install_dismissed") === "1"; } catch (err) {}
        showInstallBanner.value = !dismissed;
      });

      // 1. 先載入本機設定檔 (確認是否有開啟 PIN 碼)
      loadSettings();
      if (!settings.pinEnabled) initGoogleAuth();
      setInterval(() => { if (dataLoaded.value && !encryptedBackupLocked.value) runAutoTasks(); }, 60000);

      // 初始化套用主題
      applyTheme(settings.theme);

      // 註冊系統深淺色模式切換監聽器
      if (window.matchMedia) {
        window
          .matchMedia("(prefers-color-scheme: dark)")
          .addEventListener("change", () => {
            if (settings.theme === "system") applyTheme("system");
          });
      }

      // [完善功能] 執行網址列攔截，若有分享參數則自動跳出群組結算報告
      checkSharedUrl();

      // ====================================================================
      // [資安與穩定性升級 Phase 2] 資料持久化鎖定 (StorageManager API)
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage
          .persist()
          .then((granted) => {
            if (granted) {
              console.log("🔒 PWA 儲存空間已獲准持久化 (Persisted)");
            } else {
              console.warn(
                "⚠️ 無法取得持久化儲存權限，資料仍受瀏覽器空間管理策略影響 (建議使用者將網頁加入主畫面以提高權重)",
              );
            }
          })
          .catch((err) => {
            console.error("請求持久化儲存失敗:", err);
          });
      }

      // 2. 依據 PIN 碼狀態決定啟動流程
      if (settings.pinEnabled) {
        // PIN 鎖定畫面直接接 splash，不顯示骨架、不露出總覽。
        isAppReady.value = true; window.__ledgerAppReady = true; var __ka=document.getElementById('app'); if(__ka)__ka.classList.add('kadu-ready');
        if (window.hideLedgerSplash) window.hideLedgerSplash();
      } else {
        if (window.__kaduUpdateReload) {
          // 更新重載只保留單層 splash 到資料就緒，避免 splash→骨架→總覽連續閃爍。
          if (window.hideLedgerSkeleton) window.hideLedgerSkeleton();
        } else {
          if (window.showLedgerSkeleton) window.showLedgerSkeleton();
          if (window.hideLedgerSplash) window.hideLedgerSplash();
        }
        initData();
      }
    });

    // --- 嚴格確保所有新增狀態與方法 100% 匯出 ---
    return {
      isAppReady,
      swVersion,
      updateReady,
      updateChecking,
      updateCheckStatus,
      checkForAppUpdate,
      applyAppUpdate,
      activeTab,
      isReportCalculating,
      isDrawerOpen,
      entryMode,
      switchEntryMode,
      openCreditCardPayment,
      openLoanRepayment,
      openStockShortcut,
      openSplitSettle,
      openBudgetCategoryDetail,
      openRecurringEntry,
      openImmediateSync,
      dashboardScope,
      isUnlocked,
      encryptedBackupLocked,
      unsupportedBackupLocked,
      dataLoaded,
      pinInput,
      pinError,
      showRecoveryUnlock,
      recoveryCodeInput,
      recoveryNewPin,
      cloudRecovery,
      prepareCloudRecovery,
      showPinRecoverySetup,
      pinRecoverySetup,
      resetPin,
      syncStatus,
      syncStatusText,
      googleRestoreHint,
      isOnline,
      saveToast,
      showSaveToast,
      appDialog,
      showAppDialog,
      showAppAlert,
      showAppConfirm,
      showAppPrompt,
      closeAppDialog,
      setEntryDateOffset,
      isEntryDateOffset,
      clearHistoryFilters,
      isSyncing,
      isProcessingLocal,
       maskData,
       toggleMaskData,
displayAmount,
      highlightedTxId,
      showDoubleEntrySchool,
      schoolStage,
      openDoubleEntrySchool,
      startSchoolQuiz,
      schoolQuizIndex,
      schoolQuizAnswer,
      schoolQuizQuestions,
      currentSchoolQuestion,
      answerSchoolQuiz,
      nextSchoolQuestion,
      restartSchoolQuiz,
      getSignedTxAmountText,
      stockSuggestions,
getGoalStatus,
      dashboardMonth,
      trendRange,
      fxRate,
      isCalcOpen,
      calcExpression,
      isListening,
      reportView,
      reportPeriod,
      reportStartDate,
      reportEndDate,
      showAddAccountModal,
      showInitialStockModal,
      showAddFixedAssetModal,
      showDisposalModal,
      showEditFAModal,
      editFAForm,
      openEditFAModal,
      saveEditFA,
      executeDeleteFAFromModal,
      showAddLoanModal,
      showRateModal,
      showResetModal,
      resetConfirmText,
      openResetModal,
      cancelResetModal,
      showNewBookModal,
      showEditBookModal,
      openEditBookModal,
      saveEditBookName,
      showOnboardingModal,
      dismissSplitSteps,
      showSplitSteps,
      showInvestmentIntro,
      dismissInvestmentIntro,
      showReportsIntro,
      dismissReportsIntro,
      showEntryLoanIntro,
      dismissEntryLoanIntro,
      showEntryInvestIntro,
      dismissEntryInvestIntro,
      startOnboardingEntry,
      prevOnboardingStep,
      nextOnboardingStep,
      onOnboardingTouchStart,
      onOnboardingTouchEnd,
      openOnboarding,
      isLastOnboardingStep,
      currentOnboardingStep,
      appIntroTour,
      onboardingStep,
      completeOnboarding,
      dismissOnboarding,
      editBookForm,
      showAddGoalModal,
      showUpdateGoalModal,
      showManualStockModal,
      showEditHoldingModal,
      editingHolding,
      openEditHolding,
      submitEditHolding,
      deleteHolding,
      manualStockDrafts,
      manualStockQuoteDate,
      manualStockImportText,
      applyManualStockImportText,
      openManualStockModal,
      showDividendSyncModal,
      divSyncTarget,
      divSyncLoading,
      divSyncResult,
      divSyncLogs,
      divSyncError,
      divSyncSource,
      openDividendSyncModal,
      fetchAndCalculateDividends,
      confirmDividendSync,
      isBatchSyncing,
      batchSyncProgress,
      runBatchDividendSync,
      showRefundModal,
      showReimburseModal,
      editTxModal,
      showInstallmentModal,
      showProjectBudgetModal,
      isActionSheetOpen,
      activeActionTx,
      showDeleteTxModal,
      showImportModeModal,
      importOverwriteConfirm,
      chooseImportMode,
      pendingDeleteTx,
      isPinSettingOpen,
      openActionSheet,
      closeActionSheet,
      resetSwipeRows,
      handleSwipeScroll,
      markSwipeTouched,
      toggleSwipeRow,
      openDeleteTxModal,
      cancelDeleteTx,
      confirmDeleteTx,
      showGroupSplitProjectModal,
      showGroupSplitRecordModal,
      showGroupSettleLedgerModal,
      showRolloverModal,
      showQAModal,
      activeQaIndex,
      toggleQa,
      qaList,
      showDailyReminder,
      rolloverDate,
      rolloverPreview,
      hasDownloadedBackup,
      previewImageUrl,
      previewImageError,
      openImagePreview,
      openReceiptPreview,
      closeImagePreview,
      onPreviewImageError,
      forceRemoveReceiptPreview,
      openRolloverModal,
      downloadBackupForRollover,
      executeRollover,
      showSharedSettlementModal,
      shareFirstVisitor,
      sharedData,
      closeSharedSettlementModal,
      activeSplitProjectId,
      groupSplitProjectForm,
      groupSplitRecordForm,
      groupSettleLedgerForm,
      activeSplitProject,
      hasGroupSettlementTx,
      activeSplitRecords,
      activeSplitBalances,
      activeSplitMemberSummaries,
      splitProjectMemberSummaries,
      activeSplitProjects,
      settledSplitProjects,
      showSettledSplitHistory,
      projectCenterTab, projectCenterSearch, projectCenterSort, splitVisibleCount, personalVisibleCount, resetProjectCenterVisible, filteredSplitProjects, visibleSplitProjects, splitProjectYear, isFirstSplitYear,
      splitProjectTotal,
      mySplitProjectBalance,
      cleanupLegacyStackedTags,
      mySplitCategorySummary,
      activeSplitSettlements,
      openGroupSplitCenter,
      viewGroupSplitProject,
      backToSplitProjects,
      addSplitMemberField,
      removeSplitMemberField,
      editGroupSplitProject,
      saveGroupSplitProject,
      deleteGroupSplitProject,
      initGroupSplitRecordForm,
      editGroupSplitRecord,
      calculateGroupSplitRecord,
      saveGroupSplitRecord,
      deleteGroupSplitRecord,
      showShareOptionsModal,
      openShareOptions,
      closeShareOptions,
      shareGroupSettlement,
      writeGroupSettlementToLedger,
      unlockGroupSettlement,
      netWorthChartInstance,
      activeRefundTx,
      refundData,
      activeReimburseTx,
      reimburseData,
      settings,
      appearanceOptions,
      applyAppearanceTheme,
      selectAppearanceTheme,
      applyFontScale,
      selectFontScale,
      currentBookId,
      newBookName,
      data,
      toggleNotifications,
      saveNotificationTime,
      applyQuickEntry,
      quickEntryCategoryAccounts,
      newTx,
      isUploadingImage,
      handleReceiptUpload,
      handleEditReceiptUpload,
      removeEditReceipt,
      txError,
      newTxBaseAmount,
      historyFilter,
      showHistoryFilterPanel,
      settingCategoryMode,
      newPreset,
      newMainCat,
      newSubCat,
      newAssetAcc,
      initStock,
      initFA,
      disposalAsset,
      disposalForm,
      initLoan,
      syncLoanRemainingPeriods,
      estimatedLoanPrincipal,
      activeLoan,
      rateData,
      newRecurring,
      recurringCategoryAccounts,
      newQuickEntry,
      currentModeQuickEntries,
      addQuickEntry,
      deleteQuickEntry,
      editingQuickEntryId,
      openEditQuickEntry,
      cancelEditQuickEntry,
      initGoal,
      editGoal,
      activeGoal,
      updateGoalData,
      editingTx,
      selectedInstallment,
      projectBudgetForm,
      calcAppend,
      calcClear,
      calcBackspace,
      calcConfirm,
      startVoiceRecognition,
      editingProjectId,
      openEditProjectBudgetModal,
      closeProjectBudgetModal,
      submitProjectBudget,
      deleteProjectBudget,
      projectBudgetStats, filteredPersonalProjects, visiblePersonalProjects, archiveProjectBudget,
      viewProjectDetails,
      changeTab,
      handleEdgeSwipeStart,
      handleEdgeSwipeMove,
      handleEdgeSwipeEnd,
      handleEdgeSwipeCancel,
      unlockApp,
      unlockWithRecoveryCode,
      startPinRecoverySetup,
      cancelPinRecoverySetup,
      copyPinRecoveryCode,
      downloadPinRecoveryCode,
      exportForPinRecovery,
      confirmPinRecoverySetup,
      saveSettings,
      handlePinEnabledChange,
      handlePinCodeChange,
      migrateToSimpleMode,
      isAdvancedEncryption,
      exportData,
      exportCSV,
      importData,
      importCSV,
      onSymbolInput,
      onStockNameInput,
      estimateStockFee,
      applyEstimatedStockFee,
      estimateStockTax,
      latestDividendInfo,
      onDividendSymbolChange,
      applySettlementTotal,
      onInvestSelectedSymbolChange,
      filterByAccount,
      historyPreviousTab,
      clearHistoryFilterAndBack,
      showEditAccountModal,
      editingAccount,
      openEditAccountModal,
      saveEditAccount,
      executeDeleteAccountFromModal,
      newCurrencyCode,
      addCustomCurrency,
      deleteCustomCurrency,
      updateFxRates,
      missingCurrencyRates,
      scheduleDailyFxAutoUpdate,
      activeBookName,
      availableBooks,
      assetAccounts,
      paymentAccounts,
      liabilityAccounts,
      activeInstallments,
      getSubAccounts,
      safeQuickTags,
      mergeTagSource,
      mergeTagTarget,
      allTagOptions,
      mergeTagsManually, stackedTagSuggestions, applyStackedTagSuggestion,
      renameMainCategory,
      renameSubCategory,
      renameQuickTag,
      safeInvestments,
      safeFixedAssets,
      safeLoans,
      safeRecurring,
      safeSavingsGoals,
      enrichedInvestments,
      currentHoldings,
      historicalHoldings,
      calculateBalance,
      getBaseBalance,
      accountsWithBalance,
      paymentAccountsWithBalance,
      assetAccountsWithBalance,
      liquidAccountsWithBalance,
      liabilityAccountsWithBalance,
      totalLiquidAssets,
      assetAllocationHasData,
      expenseChartHasData,
      openExpenseCategory,
      portfolioStats,
      upcomingBillsTotal,
      upcomingBillItems,
      showUpcomingBills,
      openUpcomingBillAction,
      receivableItems,
      receivableTotal,
      openReceivables,
      openUpcomingBills,
      receivableOriginalAmount,
      receivableRemainingAmount,
      dedupeQuickEntries,
      recurringGroups,
      depreciationPresets,
      applyDepreciationPreset,
      undoState,
      performUndo,
      dismissUndo,
      cashflowWarning,
      noAssetsYet,
      cashflowStatusText,
      syncRemindersReady,
      ensureEntryAccountPreselect,
      totalAssets,
      totalLiabilities,
      netWorth,
      activeBillingPeriod,
      currentMonthIncome,
      currentMonthExpense,
      sortedTransactions,
      filteredTransactions,
      historyDisplayLimit,
       paginatedTransactions,
groupedPaginatedTransactions,
      loadMoreHistory,
      ytdDividend,
      dashboardBudgets,
      budgetStats,
      financialSummary,
      financialSummaryAdvice,
      dashboardInsights,
      isDashboardEmpty,
      entryProjectTagHint,
      googleSyncAgeDays,
      showNotificationCenter,
      notificationItems,
      notificationCount,
      openNotificationCenter,
      unreadNotificationCount,
      dashboardReminderItems,
      dismissDashboardReminder,
      openNotificationItem,
      investmentInsights,
      stockQuoteFailures,
      touchBudget,
      getAccName,
      getSplitRecordCategory,
      getSettlementBreakdown,
      formatCurrencyRate,
      updateCurrencyRate,
      showInstallBanner,
      installPWA,
      formatNumber: safeFormatNumber,
      getTxDesc,
      getDebitAccName,
      getCreditAccName,
      getDebitAmount,
      getDebitAccType,
      getInvestTotalAmount,
      getInvCurrentValue,
      getUnrealizedGain,
      getFAAccDep,
      getFABookValue,
      getAccumulatedInterest,
      loanRepayPreview,
      getLoanBalanceInfo,
      selectedLoanInfo,
      onLoanSelect,
      getTxColorBand,
      getTxAmountColor,
      applyQuickTag,
      onDividendSymbolChange,
      activeProjectTags,
      combinedQuickTags,
      recentExpenses,
      lastExpenseTx,
      recentCommonExpenses,
      getRecentTxLabel,
      creditCardCycles,
      creditCardReminders,
      getCreditCycleForAccount,
      backupReminder,
      backupReminderText,
      lastJsonExportLabel,
      lastGoogleSyncLabel,
      googleWeeklySyncDue,
      googleWeeklySyncText,
      backupStatusStale,
      applyRecentTx,
      bsData,
      isData,
      cfData,
      switchBook,
      createNewBook,
      submitNewBook,
      deleteBook,
      submitNewAssetAccount,
      submitTransaction,
      openRefundModal,
      closeRefundModal,
      submitRefund,
      openReimburseModal,
      closeReimburseModal,
      submitReimburse,
      reimburseTx,
      openEditModal,
      saveEditTx,
      viewInstallmentDetails,
      deleteTransaction,
      duplicateTransaction,
      smartPredictEntry,
      showScannerModal,
      scannerStatus,
      scannerStatusType,
      scannerBusy,
      scannerZoom,
      scannerZoomMin,
      scannerZoomMax,
      scannerZoomStep,
      scannerZoomSupported,
      scannerTorchSupported,
      scannerTorchOn,
      scannerNativeActive,
      scannerEngine,
      switchScannerEngine,
      applyScannerZoom,
      toggleScannerTorch,
      startScanner,
      restartScannerCamera,
      stopScanner,
      handleScannerPhoto,
      submitInitialStock,
      calculateInitStockCost,
      submitFixedAsset,
      openDisposalModal,
      submitDisposal,
      submitAddLoan,
      editingLoanId,
      openAddLoan,
      openEditLoan,
      deleteLoan,
      openRateModal,
      submitRateAdjust,
      submitAddGoal,
      openUpdateGoalModal,
      submitUpdateGoal,
      deleteGoal,
      addRecurring,
      deleteRecurring,
      editingRecurringId,
      openEditRecurring,
      cancelEditRecurring,
      toggleRecurringPaused,
      addMainCategory,
      deleteMainCategory,
      addSubCategory,
      addPreset,
      removePreset,
      toggleAccountVisibility,
      deleteAccount,
      runAutoTasks,
      autoBackup,
      markObjectUpdated,
      initGoogleAuth,
      handleGoogleAuth,
      handleGoogleSignout,
      syncWithGoogleDrive,
      executeFactoryReset,
      clearAppCache,
      updateStockPrices,
      submitManualStockUpdate,
      setHistoryToCurrentMonth,
      shiftHistoryMonth,
      fetchExchangeRate,
      loadSettings,
      updateCharts,
      refreshIcons,
      initData,
      expenseCategories,
      incomeCategories,
      filteredIncomeSubAccounts,
      currentSettingCategories,
      migrateLegacyData,
    };
  },
});

app.config.errorHandler = function (err, vm, info) {
  console.warn("Vue Global Error:", err, info);
  if (window.__ledgerAppReady) return;
  var loading = document.getElementById("native-loading");
  var errorScreen = document.getElementById("fallback-error");
  var errorMsg = document.getElementById("fallback-error-msg");
  if (window.__ledgerLoadingRecoveryTimer) window.clearTimeout(window.__ledgerLoadingRecoveryTimer);
  if (window.hideLedgerLoadingRecovery) window.hideLedgerLoadingRecovery();
  if (loading) loading.style.display = "none";
  if (window.hideLedgerSkeleton) window.hideLedgerSkeleton();
  if (errorScreen) errorScreen.style.display = "flex";
  if (errorMsg) errorMsg.innerText = err.message + "\n(" + info + ")";
};

// --- 註冊模組化子元件 ---
app.component("modal-new-book", {
  template: "#tpl-modal-new-book",
  props: ["show", "modelValue"],
  emits: ["close", "confirm", "update:modelValue"],
});


// ==========================================
// [升級] Base64 圖片延遲載入指令
// ==========================================
app.directive("lazy-base64", {
  mounted(el, binding) {
    const tx = binding.value;
    if (!tx) return;
    const observer = new IntersectionObserver(
      async (entries) => {
        if (entries[0].isIntersecting) {
          if (tx.receipt_image && tx.receipt_image.startsWith("data:image")) {
            el.onload = () => { if (el.naturalWidth) { el.dataset.receiptReady = "1"; el.style.display = ""; el.style.pointerEvents = "auto"; el.style.cursor = "zoom-in"; } };
            el.onerror = () => { el.dataset.receiptBroken = "1"; el.style.display = "none"; el.style.pointerEvents = "none"; };
            el.src = tx.receipt_image;
          } else if (tx.receipt_image_id) {
            try {
              let stored = await StorageDB.getImg(tx.receipt_image_id);
              let dataSrc = window.__kaduDecryptReceiptImage
                ? await window.__kaduDecryptReceiptImage(stored)
                : stored;
              if (dataSrc && typeof dataSrc === "string" && dataSrc.startsWith("data:image")) {
                el.onload = () => { if (el.naturalWidth) { el.dataset.receiptReady = "1"; el.style.display = ""; el.style.pointerEvents = "auto"; el.style.cursor = "zoom-in"; } };
                el.onerror = () => { el.dataset.receiptBroken = "1"; el.style.display = "none"; el.style.pointerEvents = "none"; };
                el.src = dataSrc;
              } else { el.removeAttribute("src"); el.style.display = "none"; el.style.pointerEvents = "none"; el.dataset.receiptBroken = "1"; }
            } catch (e) {
              el.removeAttribute("src"); el.style.display = "none"; el.style.pointerEvents = "none"; el.dataset.receiptBroken = "1";
              console.warn("圖片載入失敗", e);
            }
          } else { el.removeAttribute("src"); el.style.display = "none"; el.style.pointerEvents = "none"; el.dataset.receiptBroken = "1"; }
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
  },
});

// ==========================================
// [Phase 4] 無限滾動觸發指令 (Intersection Observer)
// ==========================================
app.directive("intersect", {
  mounted(el, binding) {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          binding.value();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    el._observe = observer;
  },
  unmounted(el) {
    if (el._observe) el._observe.disconnect();
  },
});

app.mount("#app");
