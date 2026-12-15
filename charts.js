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

const doughnutTooltipLabel = (context) => {
  const values =
    context.dataset && context.dataset.data ? context.dataset.data : [];
  const total = values.reduce((sum, value) => sum + (Number(value) || 0), 0);
  const value = Number(context.parsed) || 0;
  const percent = total > 0 ? ((value / total) * 100).toFixed(1) : "0.0";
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

  instanceRef = new Chart(prepared.ctx, {
    type: "doughnut",
    data: {
      labels: Object.keys(exp),
      datasets: [
        {
          data: Object.values(exp),
          backgroundColor: [
            getThemeChartColor("--primary-600-hex", "#8A7163"),
            getThemeChartColor("--accent-500-hex", "#A67C5E"),
            "#8FA89A",
            "#C2A878",
            "#A26769",
            "#6D6875",
            "#9B9B7A",
            "#BC8A6A",
          ],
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
        tooltip: { callbacks: { label: doughnutTooltipLabel } },
      },
    },
  });
  return instanceRef;
};

const renderAssetChart = (instanceRef, canvasId, cTot, sTot, fTot, rTot) => {
  const prepared = prepareChartCanvas(instanceRef, canvasId);
  instanceRef = prepared.instanceRef;
  if (!prepared.canvas) return instanceRef;

  // 資產配置只放正值；應收款項獨立顯示，不混入流動資金。
  const entries = [
    { label: "流動資金總額", value: Number(cTot) || 0, color: getThemeChartColor("--primary-600-hex", "#8A7163") },
    { label: "應收款項", value: Number(rTot) || 0, color: getThemeChartColor("--accent-500-hex", "#C2A878") },
    { label: "股票現值", value: Number(sTot) || 0, color: "#9B9B7A" },
    { label: "固定資產", value: Number(fTot) || 0, color: "#8A6D4B" },
  ].filter((entry) => entry.value > 0);

  if (entries.length === 0) {
    drawChartEmptyState(
      prepared.canvas,
      prepared.ctx,
      "目前沒有可顯示的資產配置",
    );
    return instanceRef;
  }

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
            generateLabels: doughnutLegendLabels,
          },
        },
        tooltip: { callbacks: { label: doughnutTooltipLabel } },
      },
    },
  });
  return instanceRef;
};

const renderNetWorthChart = (instanceRef, canvasId, histLabels, histData) => {
  const prepared = prepareChartCanvas(instanceRef, canvasId);
  instanceRef = prepared.instanceRef;
  if (!prepared.canvas) return instanceRef;

  const values = (histData || []).map((value) => Number(value) || 0);
  const minValue = values.length ? Math.min.apply(null, values) : 0;
  instanceRef = new Chart(prepared.ctx, {
    type: "line",
    data: {
      labels: histLabels || [],
      datasets: [
        {
          label: "淨資產",
          data: values,
          borderColor: getThemeChartColor("--primary-600-hex", "#8A7163"),
          backgroundColor: "rgba(138,113,99,0.16)",
          fill: true,
          tension: 0.4,
          pointRadius: 2,
          pointBackgroundColor: getThemeChartColor("--primary-600-hex", "#8A7163"),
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
              " 淨資產：$" +
              Math.round(Number(context.parsed.y) || 0).toLocaleString(),
          },
        },
      },
      scales: {
        y: {
          suggestedMin: minValue < 0 ? minValue * 1.15 : undefined,
          ticks: {
            color: "#62625C",
            maxTicksLimit: 6,
            callback: (value) => {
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

const renderProjectChart = (chartInstance, canvasId, projectStats) => {
  const prepared = prepareChartCanvas(chartInstance, canvasId);
  chartInstance = prepared.instanceRef;
  if (!prepared.canvas) return chartInstance;
  if (!projectStats || projectStats.length === 0) {
    drawChartEmptyState(prepared.canvas, prepared.ctx, "目前沒有專案支出");
    return chartInstance;
  }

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
        tooltip: { callbacks: { label: doughnutTooltipLabel } },
      },
      cutout: "65%",
    },
  });
};
