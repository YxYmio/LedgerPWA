// syncService.js - Google Drive 雲端同步模組
const SyncService = {
  tokenClient: null,

  init(clientId, onSuccessCallback) {
    if (!clientId || typeof google === "undefined") return;
    this.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: onSuccessCallback,
    });
    if (typeof gapi !== "undefined") {
      gapi.load("client", () => {
        gapi.client.init({}).then(() => {
          // Token 會在取得後再 setToken
        });
      });
    }
  },

  login() {
    if (!this.tokenClient) return false;
    this.tokenClient.requestAccessToken({ prompt: "consent" });
    return true;
  },

  logout(context) {
    context.settings.googleToken = "";
    context.settings.fileId = "";
    context.saveSettings(false);
  },

  async syncWithDrive(context, isManual = false) {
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
    } = context;
    const encryptionState =
      typeof getEncryptionState === "function"
        ? getEncryptionState()
        : { pin: typeof getPin === "function" ? getPin() : pin || "" };
    const activePin = encryptionState.pin || "";
    const hasEncryptionSession =
      !!encryptionState.dataKeyBytes || String(activePin).length === 4;
    const buildUploadBody = async () => {
      if (!settings.pinEnabled) return JSON.stringify(data);
      if (!hasEncryptionSession) {
        const locked = new Error("PIN 尚未解鎖，已停止上傳以避免明文外洩");
        locked.isPinLocked = true;
        throw locked;
      }
      return CryptoUtils.encryptEnvelope(JSON.stringify(data), activePin, {
        dataKeyBytes: encryptionState.dataKeyBytes || null,
        keyring: encryptionState.keyring || settings.pinKeyring || null,
      });
    };
    const decodeCloudData = async (raw) => {
      let value = raw;
      if (CryptoUtils.isEncryptedPayload(value)) {
        if (!hasEncryptionSession) {
          const locked = new Error("雲端備份已加密，請先解鎖 PIN");
          locked.isPinLocked = true;
          throw locked;
        }
        value = await CryptoUtils.decryptEnvelope(value, activePin, {
          dataKeyBytes: encryptionState.dataKeyBytes || null,
          keyring: encryptionState.keyring || settings.pinKeyring || null,
        });
        if (!value) return null;
      }
      if (typeof value === "string") {
        try { return JSON.parse(value); } catch (e) { return null; }
      }
      return value;
    };

    if (!settings.googleToken || typeof gapi === "undefined" || !gapi.client)
      return;
    isSyncing.value = true;
    const assertFetchOk = async (res, action) => {
      if (!res || !res.ok) {
        const error = new Error(
          action + "失敗" + (res ? "（HTTP " + res.status + "）" : ""),
        );
        error.status = res ? res.status : 0;
        throw error;
      }
      return res;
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
      gapi.client.setToken({ access_token: settings.googleToken });
      let fileId = settings.fileId;
      let currentFileName = `ledger_data_${currentBookId.value}.json`;

      if (!fileId) {
        let query = await gapi.client.request({
          path: "https://www.googleapis.com/drive/v3/files",
          method: "GET",
          params: { q: `name='${currentFileName}' and trashed=false` },
        });
        const queryResult = assertGapiResult(query, "查詢雲端備份");
        if (queryResult.files && queryResult.files.length > 0) {
          fileId = queryResult.files[0].id;
        }
      }

      if (fileId) {
        settings.fileId = fileId;
        saveSettings(false);
        if (isManual) {
          let fileRes = await gapi.client.request({
            path: `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
            method: "GET",
          });
          let cloudRaw = assertGapiResult(fileRes, "下載雲端備份");
          let cloudData = await decodeCloudData(cloudRaw);

          if (
            cloudData &&
            typeof cloudData === "object" &&
            (cloudData.accounts || cloudData.transactions)
          ) {
            // [無縫智慧合併 (Smart Merge) 機制]
            const mergeArrayById = (localArr, cloudArr) => {
              let map = new Map();
              (cloudArr || []).forEach((item) => {
                if (
                  item &&
                  item.id &&
                  !(data.deleted_ids || []).includes(item.id)
                ) {
                  map.set(item.id, item);
                }
              });
              (localArr || []).forEach((item) => {
                if (item && item.id) {
                  if (map.has(item.id)) {
                    map.set(item.id, Object.assign({}, map.get(item.id), item));
                  } else {
                    map.set(item.id, item);
                  }
                }
              });
              return Array.from(map.values());
            };

            const mergeStrArray = (localArr, cloudArr) =>
              Array.from(new Set([...(localArr || []), ...(cloudArr || [])]));

            data.deleted_ids = mergeStrArray(
              data.deleted_ids,
              cloudData.deleted_ids,
            );
            data.transactions = mergeArrayById(
              data.transactions,
              cloudData.transactions,
            );
            data.accounts = mergeArrayById(data.accounts, cloudData.accounts);
            data.fixed_assets = mergeArrayById(
              data.fixed_assets,
              cloudData.fixed_assets,
            );
            data.investments = mergeArrayById(
              data.investments,
              cloudData.investments,
            );
            data.installments = mergeArrayById(
              data.installments,
              cloudData.installments,
            );
            data.loans = mergeArrayById(data.loans, cloudData.loans);
            data.savings_goals = mergeArrayById(
              data.savings_goals,
              cloudData.savings_goals,
            );
            data.recurring = mergeArrayById(
              data.recurring,
              cloudData.recurring,
            );
            data.project_budgets = mergeArrayById(
              data.project_budgets,
              cloudData.project_budgets,
            );
            data.split_projects = mergeArrayById(
              data.split_projects,
              cloudData.split_projects,
            );
            data.split_records = mergeArrayById(
              data.split_records,
              cloudData.split_records,
            );
            if (cloudData.quick_entries)
              data.quick_entries = mergeArrayById(
                data.quick_entries,
                cloudData.quick_entries,
              );

            data.quick_tags = mergeStrArray(
              data.quick_tags,
              cloudData.quick_tags,
            );
            if (!data.main_categories)
              data.main_categories = { Expense: [], Income: [] };
            if (cloudData.main_categories) {
              data.main_categories.Expense = mergeStrArray(
                data.main_categories.Expense,
                cloudData.main_categories.Expense,
              );
              data.main_categories.Income = mergeStrArray(
                data.main_categories.Income,
                cloudData.main_categories.Income,
              );
            }

            data.budgets = Object.assign(
              {},
              cloudData.budgets || {},
              data.budgets || {},
            );
            data.smart_tags = Object.assign(
              {},
              cloudData.smart_tags || {},
              data.smart_tags || {},
            );
            data.currencyRates = Object.assign(
              {},
              cloudData.currencyRates || {},
              data.currencyRates || {},
            );

            data.transactions.sort((a, b) => {
              let d1 = a && a.date ? a.date : "";
              let d2 = b && b.date ? b.date : "";
              if (d1 !== d2) return d1 < d2 ? 1 : -1;
              let id1 = a && a.id ? a.id : "";
              let id2 = b && b.id ? b.id : "";
              return id2.localeCompare(id1);
            });

            if (typeof setupDefaultData === "function")
              setupDefaultData(
                data,
                typeof DEFAULT_CATEGORIES !== "undefined"
                  ? DEFAULT_CATEGORIES
                  : {},
              );
            runAutoTasks();

            let mergedDataStr = JSON.stringify(data);
            if (settings.pinEnabled) {
              mergedDataStr = encryptionState.dataKeyBytes
                ? await CryptoUtils.encryptWithDataKey(
                    mergedDataStr, encryptionState.dataKeyBytes,
                  )
                : await CryptoUtils.encrypt(mergedDataStr, activePin);
            }
            await StorageDB.set(
              "ledger_backup_" + currentBookId.value,
              mergedDataStr,
            );

            await assertFetchOk(
              await fetch(
                `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
              {
                method: "PATCH",
                headers: {
                  Authorization: `Bearer ${settings.googleToken}`,
                  "Content-Type": "application/json",
                },
                  body: await buildUploadBody(),
                },
              ),
              "上傳合併資料",
            );

            updateCharts();
            if (isManual)
              alert("✅ 多裝置資料已自動智慧合併，並同步至最新狀態！");
          } else {
            const invalidError = new Error("雲端資料無效，已保留本機資料防止覆蓋");
            invalidError.isInvalidCloudData = true;
            throw invalidError;
          }
        } else {
          await assertFetchOk(
            await fetch(
              `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
              {
                method: "PATCH",
                headers: {
                  Authorization: `Bearer ${settings.googleToken}`,
                  "Content-Type": "application/json",
                },
                body: await buildUploadBody(),
              },
            ),
            "上傳雲端備份",
          );
        }
        syncStatus.value = "ok";
      } else {
        let form = new FormData();
        form.append(
          "metadata",
          new Blob(
            [
              JSON.stringify({
                name: currentFileName,
                mimeType: "application/json",
              }),
            ],
            { type: "application/json" },
          ),
        );
        form.append(
          "file",
          new Blob([await buildUploadBody()], { type: "application/json" }),
        );
        let res = await fetch(
          "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
          {
            method: "POST",
            headers: { Authorization: `Bearer ${settings.googleToken}` },
            body: form,
          },
        );
        await assertFetchOk(res, "建立雲端備份");
        let result = await res.json();
        if (!result || !result.id) {
          throw new Error("建立雲端備份失敗：回應缺少檔案 ID");
        }
        settings.fileId = result.id;
        saveSettings(false);
        syncStatus.value = "ok";
        if (isManual) alert("雲端備份已建立");
      }
    } catch (e) {
      syncStatus.value = e && (e.isInvalidCloudData || e.isPinLocked) ? "warning" : "error";
      console.warn("GDrive Sync Error", e);
      if (e.status === 401) {
        settings.googleToken = "";
        saveSettings(false);
        if (isManual) alert("權限過期，請重新登入");
      } else if (isManual) {
        alert(
          e && e.isInvalidCloudData
            ? "⚠️ 雲端資料無效，已保留本機資料防止覆蓋！"
            : e && e.isPinLocked
              ? "⚠️ PIN 尚未解鎖，已停止同步，未上傳明文資料。"
              : "⚠️ Google Drive 同步失敗，本機資料已保留，請稍後再試。",
        );
      }
    } finally {
      isSyncing.value = false;
    }
  },
};
