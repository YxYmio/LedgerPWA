// 圖表不播進場動畫：開啟與切換分頁直接呈現，避免每次重畫閃動。
if (typeof Chart !== "undefined" && Chart.defaults) Chart.defaults.animation = false;

// Chart.js 改首次繪圖才載入（不進 precache，SW runtime 快取後可離線）；載入失敗回 false，下次再試。
let chartLibraryPromise = null;
const ensureChartLibrary = () => {
  if (typeof Chart !== "undefined") return Promise.resolve(true);
  if (chartLibraryPromise) return chartLibraryPromise;
  chartLibraryPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "./lib/chart.min.js";
    script.onload = () => {
      if (typeof Chart !== "undefined" && Chart.defaults) Chart.defaults.animation = false;
      resolve(typeof Chart !== "undefined");
    };
    script.onerror = () => { chartLibraryPromise = null; resolve(false); };
    document.head.appendChild(script);
  });
  return chartLibraryPromise;
};

const getThemeChartColor = (name, fallback) => {
  try {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    return value || fallback;
  } catch (e) {
    return fallback;
  }
};

// Chart.js 共用防呆：先銷毀舊實例，再確認 Canvas 存在、寬高大於 0 且可取得 2D context。
const prepareChartCanvas = (instanceRef, canvasId) => {
  if (instanceRef) {
    instanceRef.destroy();
    instanceRef = null;
  }
  const canvas = document.getElementById(canvasId);
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
    return { instanceRef: instanceRef, canvas: null, ctx: null };
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return { instanceRef: instanceRef, canvas: null, ctx: null };
  return { instanceRef: instanceRef, canvas: canvas, ctx: ctx };
};

const drawChartEmptyState = (canvas, ctx, message) => {
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#4C4C47";
  ctx.font = "14px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(message, canvas.width / 2, canvas.height / 2);
  ctx.restore();
};

const doughnutLegendLabels = (chart) => {
  const data = chart.data || {};
  const dataset = data.datasets && data.datasets[0] ? data.datasets[0] : {};
  const values = dataset.data || [];
  const total = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
  return (data.labels || []).map((label, index) => {
    const value = Number(values[index]) || 0;
    const percent = total > 0 ? Math.round((value / total) * 100) : 0;
    return {
      text: label + " " + percent + "%",
      fillStyle:
        dataset.backgroundColor && dataset.backgroundColor[index]
          ? dataset.backgroundColor[index]
          : "#94a3b8",
      strokeStyle: "transparent",
      lineWidth: 0,
      hidden: false,
      index: index,
    };
  });
};

const doughnutTooltipLabel = (masked) => (context) => {
  const values =
    context.dataset && context.dataset.data ? context.dataset.data : [];
  const total = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
  const value = Number(context.parsed) || 0;
  const percent = total > 0 ? ((value / total) * 100).toFixed(1) : "0.0";
  if (masked) return " " + context.label + "：" + percent + "%";
  return (
    " " +
    context.label +
    "：$" +
    Math.round(value).toLocaleString() +
    "（" +
    percent +
    "%）"
  );
};

const renderExpenseChart = (
  instanceRef,
  canvasId,
  transactions,
  accounts,
  dashboardScope,
  dashboardMonth,
  billingPeriod,
  masked,
  onCategoryClick,
) => {
  const prepared = prepareChartCanvas(instanceRef, canvasId);
  instanceRef = prepared.instanceRef;
  if (!prepared.canvas) return instanceRef;

  const expMonth = dashboardMonth || "";
  const periodStart = billingPeriod && billingPeriod.startDate ? billingPeriod.startDate : "";
  const periodEnd = billingPeriod && billingPeriod.endDate ? billingPeriod.endDate : "";
  const exp = {};
  let tot = 0;
  const txById = {};
  (transactions || []).forEach((tx) => { if (tx && tx.id) txById[tx.id] = tx; });
  (transactions || []).forEach((tx) => {
    let txDate = tx && tx.date ? tx.date : "";
    const inPeriod = periodStart && periodEnd
      ? txDate >= periodStart && txDate <= periodEnd
      : txDate.length >= 7 && expMonth.length >= 7 && txDate.substring(0, 7) === expMonth.substring(0, 7);
    if (!tx || !inPeriod) return;
    if (dashboardScope !== "all" && tx.scope !== dashboardScope) return;
    if (tx.is_refund) {
      const original = tx.ref_tx_id ? txById[tx.ref_tx_id] : null;
      // 全額退款的原明細已排除，退款沖銷也排除，避免變成負支出；部分退款則扣減。
      if ((tx.ref_tx_id && !original) || (original && original.is_refunded)) return;
      (tx.credits || []).forEach((c) => {
        let a = (accounts || []).find((ac) => ac && ac.id === c.account_id);
        if (a && a.type === "Expense") {
          let cat = a.category || "未分類";
          let amt = Number(c.amount) || 0;
          if (!exp[cat]) exp[cat] = 0;
          exp[cat] -= amt;
          tot -= amt;
        }
      });
      return;
    }
    if (tx.is_refunded) return;
    (tx.debits || []).forEach((d) => {
      let a = (accounts || []).find((ac) => ac && ac.id === d.account_id);
      if (a && a.type === "Expense") {
        let cat = a.category || "未分類";
        let amt = Number(d.amount) || 0;
        if (!exp[cat]) exp[cat] = 0;
        exp[cat] += amt;
        tot += amt;
      }
    });
  });
  Object.keys(exp).forEach((cat) => { if (exp[cat] <= 0) delete exp[cat]; });
  tot = Object.values(exp).reduce((sum, value) => sum + value, 0);

  if (tot <= 0) {
    drawChartEmptyState(prepared.canvas, prepared.ctx, "本月尚無支出");
    return instanceRef;
  }

  const sorted = Object.keys(exp)
    .map((cat) => ({ cat: cat, amount: exp[cat] }))
    .sort((a, b) => b.amount - a.amount);
  const top = sorted.slice(0, 6);
  const rest = sorted.slice(6).reduce((sum, item) => sum + item.amount, 0);
  if (rest > 0) top.push({ cat: "其他", amount: rest });
  // 分類色：低飽和、彼此可辨（飲食磚紅、個人/其他鼠尾草綠）
  const categoryColors = {
    "飲食": "#B4552D",
    "交通": "#7D9DB5",
    "居住": "#C2A878",
    "住房": "#C2A878",
    "娛樂": "#B5838D",
    "醫療": "#7FA08C",
    "購物": "#9386A8",
    "教育": "#6D8EA0",
    "個人": "#93A888",
    "個人/其他": "#93A888",
    "其他": "#93A888",
  };
  const barColors = ["#B4552D", "#7D9DB5", "#93A888", "#C2A878", "#B5838D", "#9386A8", "#6D8EA0"];
  const barLabelPlugin = {
    id: "kaduBarLabels",
    afterDatasetsDraw(chart) {
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data) return;
      const ctx = chart.ctx;
      ctx.save();
      ctx.font = "bold 11px sans-serif";
      ctx.fillStyle = "#3A3A36";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      meta.data.forEach((bar, index) => {
        const item = top[index];
        if (!item || !bar) return;
        const percent = tot > 0 ? ((item.amount / tot) * 100).toFixed(1) : "0.0";
        const text = masked ? percent + "%" : "$" + Math.round(item.amount).toLocaleString() + "（" + percent + "%）";
        ctx.fillText(text, bar.x + 6, bar.y);
      });
      ctx.restore();
    },
  };
  if (typeof Chart === "undefined") return instanceRef;
  instanceRef = new Chart(prepared.ctx, {
    type: "bar",
    data: {
      labels: top.map((item) => item.cat),
      datasets: [
        {
          data: top.map((item) => item.amount),
          backgroundColor: top.map((item, index) => categoryColors[item.cat] || barColors[index % barColors.length]),
          borderWidth: 0,
          borderRadius: 6,
          barThickness: 14,
        },
      ],
    },
    plugins: [barLabelPlugin],
    options: {
      indexAxis: "y",
      layout: { padding: { right: masked ? 44 : 96 } },
      responsive: true,
      maintainAspectRatio: false,
      onClick: (event, elements, chart) => {
        if (typeof onCategoryClick !== "function") return;
        let index = elements && elements.length ? elements[0].index : -1;
        if (index < 0 && chart && chart.scales && chart.scales.y && event && typeof event.y === "number") {
          index = Math.round(chart.scales.y.getValueForPixel(event.y));
        }
        const item = top[index];
        if (item) onCategoryClick(item.cat);
      },
      onHover: (event, elements) => {
        const target = event && event.native && event.native.target;
        if (target) target.style.cursor = typeof onCategoryClick === "function" ? "pointer" : "";
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) => {
              const value = Number(context.parsed.x) || 0;
              const percent = tot > 0 ? ((value / tot) * 100).toFixed(1) : "0.0";
              return masked
                ? " " + context.label + "：" + percent + "%"
                : " " + context.label + "：$" + Math.round(value).toLocaleString() + "（" + percent + "%）";
            },
          },
        },
      },
      scales: {
        x: {
          suggestedMax: Math.max.apply(null, top.map((item) => item.amount)) * 1.02,
          ticks: {
            color: "#62625C",
            maxTicksLimit: 4,
            callback: (value) => masked ? "" : "$" + Math.round(Number(value) || 0).toLocaleString(),
          },
          grid: { color: "rgba(138,129,114,0.14)" },
        },
        y: {
          ticks: { color: "#3A3A36", font: { size: 11 } },
          grid: { display: false },
        },
      },
    },
  });
  return instanceRef;
};

const renderAssetChart = (instanceRef, canvasId, cTot, sTot, fTot, rTot, masked) => {
  const prepared = prepareChartCanvas(instanceRef, canvasId);
  instanceRef = prepared.instanceRef;
  if (!prepared.canvas) return instanceRef;

  // 資產配置只放正值；應收款項獨立顯示，不混入流動資金。
  const entries = [
    { label: "流動資金總額", value: Number(cTot) || 0, color: "#8FAEC4" },
    { label: "應收款項", value: Number(rTot) || 0, color: "#C2A878" },
    { label: "股票現值", value: Number(sTot) || 0, color: "#93A888" },
    { label: "固定資產", value: Number(fTot) || 0, color: "#9386A8" },
  ].filter((entry) => entry.value > 0);

  if (entries.length === 0) {
    drawChartEmptyState(
      prepared.canvas,
      prepared.ctx,
      "目前沒有可顯示的資產配置",
    );
    return instanceRef;
  }

  if (typeof Chart === "undefined") return instanceRef;
  instanceRef = new Chart(prepared.ctx, {
    type: "doughnut",
    data: {
      labels: entries.map((entry) => entry.label),
      datasets: [
        {
          data: entries.map((entry) => entry.value),
          backgroundColor: entries.map((entry) => entry.color),
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      cutout: "65%",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "right",
          labels: {
            color: "#3A3A36",
            usePointStyle: true,
            boxWidth: 8,
            font: { size: 11 },
            generateLabels: doughnutLegendLabels,
          },
        },
        tooltip: { callbacks: { label: doughnutTooltipLabel(masked) } },
      },
    },
  });
  return instanceRef;
};

const renderNetWorthChart = (instanceRef, canvasId, histLabels, histData, masked) => {
  const prepared = prepareChartCanvas(instanceRef, canvasId);
  instanceRef = prepared.instanceRef;
  if (!prepared.canvas) return instanceRef;

  const values = (histData || []).map((value) => Number(value) || 0);
  const minValue = values.length ? Math.min.apply(null, values) : 0;
  const allZero = values.every((value) => value === 0);
  if (typeof Chart === "undefined") return instanceRef;
  instanceRef = new Chart(prepared.ctx, {
    type: "line",
    data: {
      labels: histLabels || [],
      datasets: [
        {
          label: "淨資產",
          data: values,
          borderColor: "#7D9DB5",
          backgroundColor: "rgba(125,157,181,0.18)",
          fill: true,
          tension: 0.4,
          pointRadius: 2,
          pointBackgroundColor: "#7D9DB5",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (context) =>
              masked
                ? " 淨資產：＊＊＊"
                : " 淨資產：$" +
                  Math.round(Number(context.parsed.y) || 0).toLocaleString(),
          },
        },
      },
      scales: {
        y: {
          min: minValue < 0 ? undefined : 0,
          suggestedMin: minValue < 0 ? minValue * 1.15 : undefined,
          suggestedMax: allZero ? 1 : undefined,
          ticks: {
            color: "#62625C",
            maxTicksLimit: allZero ? 2 : 6,
            callback: (value) => {
              if (masked) return "";
              if (allZero && Number(value) !== 0) return "";
              const amount = Number(value) || 0;
              if (Math.abs(amount) >= 10000) {
                return "$" + Math.round(amount / 1000) + "k";
              }
              return "$" + amount.toLocaleString();
            },
          },
          grid: { color: "rgba(138,129,114,0.16)" },
        },
        x: {
          ticks: {
            color: "#62625C",
            autoSkip: true,
            maxTicksLimit: 6,
            maxRotation: 0,
          },
          grid: { display: false },
        },
      },
    },
  });
  return instanceRef;
};

const renderProjectChart = (chartInstance, canvasId, projectStats, masked) => {
  const prepared = prepareChartCanvas(chartInstance, canvasId);
  chartInstance = prepared.instanceRef;
  if (!prepared.canvas) return chartInstance;
  projectStats = (projectStats || []).filter((p) => p && Number(p.spent) > 0);
  if (projectStats.length === 0) {
    drawChartEmptyState(prepared.canvas, prepared.ctx, "目前沒有專案支出");
    return chartInstance;
  }

  if (typeof Chart === "undefined") return chartInstance;
  return new Chart(prepared.ctx, {
    type: "doughnut",
    data: {
      labels: projectStats.map((p) => p.name || "未命名"),
      datasets: [
        {
          data: projectStats.map((p) => Number(p.spent) || 0),
          backgroundColor: [
            getThemeChartColor("--primary-600-hex", "#8A7163"),
            getThemeChartColor("--accent-500-hex", "#A67C5E"),
            "#9B9B7A",
            "#B5838D",
            "#8A6D4B",
            "#6D6875",
          ],
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "right",
          labels: {
            color: "#3A3A36",
            font: { size: 10 },
            generateLabels: doughnutLegendLabels,
          },
        },
        tooltip: { callbacks: { label: doughnutTooltipLabel(masked) } },
      },
      cutout: "65%",
    },
  });
};
