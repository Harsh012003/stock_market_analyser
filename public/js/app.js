import { REFERENCE_STOCKS, getSnapshotStock } from "./data.js";
import {
  DEFAULT_WEIGHTS,
  DEFAULT_SETTINGS,
  searchMasterUniverse,
  resolveSearchAction,
  selectSectorPeers,
  analyzeStock,
} from "./engine.js";
import { renderSentimentGauge, renderAnnualChart, renderQuarterlyChart } from "./charts.js";
import { exportCsv, exportHtmlReport, triggerPdfReport } from "./exports.js";

const STORAGE_KEYS = {
  WEIGHTS: "iea_weights_v2",
  SETTINGS: "iea_settings_v2",
  MODULES: "iea_modules_v2",
  HISTORY: "iea_history_v2",
  CACHE: "iea_live_cache_v2",
};

const DEFAULT_MODULES = {
  sentiment: true,
  valuation: true,
  quality: true,
  history: true,
  dividends: true,
  peers: true,
};

const params = new URLSearchParams(window.location.search);

const state = {
  activeSymbol: (params.get("symbol") || "TMCV.NS").toUpperCase(),
  activeTab: params.get("tab") || "dashboard",
  viewMode: "full",
  chartRange: "5",
  chartType: "combo",
  weights: loadJson(STORAGE_KEYS.WEIGHTS, { ...DEFAULT_WEIGHTS }),
  settings: loadJson(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS }),
  modules: loadJson(STORAGE_KEYS.MODULES, { ...DEFAULT_MODULES }),
  masterUniverse: [],
  currentStock: null,
  currentAnalysis: null,
  currentPeers: [],
  screenerSort: { key: "score", dir: -1 },
  dropdownIndex: -1,
};

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHttpUrl(rawUrl) {
  try {
    const u = new URL((rawUrl || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function fmtInr(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return "N/A";
  return `₹${Number(val).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function syncUrlState() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", state.activeSymbol);
    url.searchParams.set("tab", state.activeTab);
    window.history.replaceState({}, "", url.toString());
  } catch {
    // ignore history errors
  }
}

async function loadMasterUniverse() {
  try {
    const res = await fetch("/data/nse_bse_master.json");
    if (res.ok) {
      state.masterUniverse = await res.json();
      return;
    }
  } catch {
    // fallback below
  }
  state.masterUniverse = Object.values(REFERENCE_STOCKS).map((s) => ({
    nseSymbol: s.symbol.replace(/\.(NS|BO)$/i, ""),
    primaryTicker: s.symbol,
    isin: s.isin,
    name: s.name,
    macroSector: s.macroSector,
    sector: s.sector,
    industry: s.industry,
    basicIndustry: s.basicIndustry,
    marketCapCr: s.marketCapCr,
    aliases: [],
  }));
}

async function fetchStockData(symbol) {
  const sym = symbol.toUpperCase();
  const cacheMap = loadJson(STORAGE_KEYS.CACHE, {});
  const cached = cacheMap[sym];
  const ttlMs = (state.settings.cacheTtlMinutes || 15) * 60 * 1000;

  if (cached && Date.now() - cached.savedAt < ttlMs) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(
      `/.netlify/functions/analyze?symbol=${encodeURIComponent(sym)}&withPeers=1`,
      { signal: controller.signal }
    );
    clearTimeout(timer);

    if (res.ok) {
      const liveData = await res.json();
      if (liveData && liveData.price) {
        cacheMap[sym] = { savedAt: Date.now(), data: liveData };
        saveJson(STORAGE_KEYS.CACHE, cacheMap);
        return liveData;
      }
    }
  } catch {
    // Fall through to snapshot check
  }

  const snap = getSnapshotStock(sym);
  if (snap) return snap;
  throw new Error(`Live API unavailable and no verified snapshot exists for ${sym}.`);
}

function showDashboardError(symbol, errMsg) {
  state.currentStock = null;
  state.currentAnalysis = null;
  state.currentPeers = [];

  document.getElementById("dashboardErrorCard").classList.remove("hidden");
  document.getElementById("errorTitle").textContent = `Could not load ${symbol}`;
  document.getElementById("errorMessage").textContent = errMsg;

  document.getElementById("stockTitle").textContent = symbol;
  document.getElementById("stockSymbolBadge").textContent = symbol;
  document.getElementById("stockSectorBadge").textContent = "--";
  document.getElementById("stockMetaLine").textContent = "Data unavailable";
  document.getElementById("stockPriceHero").textContent = "--";
  document.getElementById("stockChangeHero").textContent = "--";
  document.getElementById("recBadge").textContent = "--";
  document.getElementById("recBadge").className = "rec-badge hold";
  document.getElementById("recScore").textContent = "Score: --/100";
  document.getElementById("recStrengths").innerHTML = "";
  document.getElementById("recRisks").innerHTML = "";
  document.getElementById("peerTableBody").innerHTML = "";
}

async function loadAndRenderSymbol(symbol, matchNote = "") {
  const badge = document.getElementById("dataSourceBadge");
  const badgeText = document.getElementById("dataSourceText");
  document.getElementById("dashboardErrorCard").classList.add("hidden");
  badgeText.textContent = "Fetching live...";
  badge.classList.remove("live");

  try {
    const stock = await fetchStockData(symbol);
    state.activeSymbol = stock.symbol;
    state.currentStock = stock;
    syncUrlState();

    const isLive = stock.meta?.source === "live";
    badge.classList.toggle("live", isLive);
    badgeText.textContent = isLive
      ? `Live: ${stock.meta.provider?.split("+")[0]?.trim() || "NSE/BSE"}`
      : "Snapshot Mode (Post-2025)";
    document.getElementById("drawerConnTitle").textContent = isLive
      ? `Connected: ${stock.meta.provider}`
      : "Offline / Reference Snapshot Mode";
    document.getElementById("drawerConnSub").textContent = isLive
      ? `Last fetched: ${new Date(stock.meta.fetchedAt).toLocaleTimeString("en-IN")}`
      : "Deploy to Netlify for live NSE/BSE & Google News India feeds.";

    document.getElementById("matchBannerText").textContent =
      matchNote || `Showing ${stock.name} (${stock.symbol})`;

    recomputeAndRender();
    recordHistory(state.currentAnalysis);
  } catch (err) {
    document.getElementById("matchBannerText").textContent = `Error loading ${symbol}`;
    badgeText.textContent = "Unavailable";
    showDashboardError(symbol, err.message);
  }
}

function getPeerPoolForStock(stock) {
  // Prefer synchronous live batched peers returned by analyze.mjs?withPeers=1
  if (Array.isArray(stock.peersData) && stock.peersData.length > 0) {
    return stock.peersData;
  }
  // Otherwise use SEBI 4-tier Basic Industry peer selection from snapshot universe
  if (stock.meta?.source === "live") {
    return [];
  }
  const snapList = Object.keys(REFERENCE_STOCKS).map((k) => getSnapshotStock(k));
  const { peers } = selectSectorPeers(stock, snapList.map((s) => ({ ...s, primaryTicker: s.symbol })), 4);
  return peers;
}

function recomputeAndRender() {
  if (!state.currentStock) return;
  const stock = state.currentStock;
  const peersOnly = getPeerPoolForStock(stock);

  const analysis = analyzeStock(stock, peersOnly, state.weights, state.settings);
  state.currentAnalysis = analysis;

  const peerRows = [stock, ...peersOnly].map((p) =>
    p.symbol === stock.symbol ? analysis : analyzeStock(p, [stock, ...peersOnly], state.weights, state.settings)
  );
  state.currentPeers = peerRows;

  renderDashboard(analysis, peerRows);
  renderPeersTab(peerRows);
  document.getElementById("reportActiveSym").textContent = stock.symbol;
}

function renderChartsOnly() {
  if (!state.currentStock) return;
  const s = state.currentStock;
  let ann = s.annualHistory || [];
  let qtr = s.quarterlyHistory || [];

  if (state.chartRange === "3") {
    ann = ann.slice(-3);
    qtr = qtr.slice(-3);
  } else if (state.chartRange === "5") {
    ann = ann.slice(-5);
  }

  renderAnnualChart(document.getElementById("annualChartBox"), ann, state.chartType);
  renderQuarterlyChart(document.getElementById("quarterlyChartBox"), qtr, state.chartType);
}

function renderDashboard(analysis, peerRows) {
  const s = analysis.stock;
  const f = s.fundamentals || {};

  document.getElementById("stockTitle").textContent = s.name;
  document.getElementById("stockSymbolBadge").textContent = s.symbol;
  document.getElementById("stockSectorBadge").textContent = s.basicIndustry || s.sector || "Equities";
  const mcapText = s.marketCapCr ? `₹${s.marketCapCr.toLocaleString("en-IN")} Cr` : "N/A";
  const rangeText = s.low52W && s.high52W ? `${fmtInr(s.low52W)} – ${fmtInr(s.high52W)}` : "N/A";
  document.getElementById("stockMetaLine").textContent = `${s.meta?.exchange || "NSE"} • ${s.industry || s.sector} • Market Cap: ${mcapText} • 52W: ${rangeText}`;

  document.getElementById("stockPriceHero").textContent = fmtInr(s.price);
  const chgEl = document.getElementById("stockChangeHero");
  const chg = s.changePct ?? 0;
  chgEl.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
  chgEl.className = `price-change mono ${chg >= 0 ? "positive" : "negative"}`;

  const badge = document.getElementById("recBadge");
  badge.textContent = analysis.rating;
  badge.className = `rec-badge ${analysis.rating.toLowerCase().replace(/\s+/g, "-")}`;
  document.getElementById("recScore").textContent = `Score: ${analysis.totalScore}/100`;

  document.getElementById("recStrengths").innerHTML = analysis.strengths
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join("");
  document.getElementById("recRisks").innerHTML = analysis.risks
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join("");

  document.getElementById("subScoresBar").innerHTML = Object.entries(analysis.subScores)
    .map(
      ([k, v]) => `<div class="subscore-chip"><span>${escapeHtml(k)}</span><strong class="mono">${v}</strong></div>`
    )
    .join("");

  renderSentimentGauge(
    document.getElementById("sentimentGaugeWrap"),
    s.sentiment?.score ?? 0,
    state.settings.bullishThreshold,
    -state.settings.bullishThreshold
  );
  const articles = s.sentiment?.articles || [];
  document.getElementById("sentimentHeadlines").innerHTML =
    articles.length > 0
      ? articles
          .slice(0, 3)
          .map((a) => {
            const safeUrl = sanitizeHttpUrl(a.url);
            const titleHtml = safeUrl
              ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.title)}</a>`
              : escapeHtml(a.title);
            return `<div class="headline-item">
              <span>${titleHtml}</span>
              <span class="muted-xs mono">${escapeHtml(a.source)}</span>
            </div>`;
          })
          .join("")
      : `<div class="muted-xs">No recent 30-day headlines available.</div>`;

  document.getElementById("dcfMethodTag").textContent = analysis.dcf.method;
  document.getElementById("valCurrentPrice").textContent = fmtInr(s.price);
  document.getElementById("valGraham").textContent = fmtInr(analysis.grahamNumber);
  document.getElementById("valDcfLabel").textContent = `${analysis.dcf.method} Value`;
  document.getElementById("valDcf").textContent = fmtInr(analysis.dcf.value);

  const mosEl = document.getElementById("valMos");
  if (analysis.mosBlended !== null) {
    mosEl.textContent = `${analysis.mosBlended >= 0 ? "+" : ""}${analysis.mosBlended}%`;
    mosEl.className = `mono ${analysis.mosBlended >= 0 ? "positive" : "negative"}`;
  } else {
    mosEl.textContent = "N/A";
    mosEl.className = "mono";
  }

  document.getElementById("valRatiosGrid").innerHTML = `
    <div class="ratio-box"><span>P/E Ratio</span><strong class="mono">${f.pe ? f.pe.toFixed(1) + "x" : "N/A"}</strong></div>
    <div class="ratio-box"><span>P/B Ratio</span><strong class="mono">${f.pb ? f.pb.toFixed(2) + "x" : "N/A"}</strong></div>
    <div class="ratio-box"><span>WACC / CoE</span><strong class="mono">${analysis.dcf.waccPct || "11.5"}%</strong></div>
  `;

  document.getElementById("qualityScoreVal").textContent = `${analysis.quality.score}/10`;
  document.getElementById("qualityTierBadge").textContent = analysis.quality.tier;
  document.getElementById("qualityChecklist").innerHTML = analysis.quality.checks
    .map(
      (c) => `<li>
      <span><span class="${c.passed ? "check-ok" : "check-warn"}">${c.passed ? "✓" : "!"}</span>${escapeHtml(c.label)}</span>
      <span class="muted-xs">${escapeHtml(c.note)}</span>
    </li>`
    )
    .join("");

  renderChartsOnly();

  document.getElementById("dividendsOutlookBody").innerHTML = `
    <div class="outlook-stat"><span>Dividend Yield</span><strong class="mono">${(f.dividendYieldPct ?? 0).toFixed(2)}%</strong></div>
    <div class="outlook-stat"><span>Revenue Growth (YoY)</span><strong class="mono">${f.revenueGrowthPct !== null && f.revenueGrowthPct !== undefined ? f.revenueGrowthPct.toFixed(1) + "%" : "N/A"}</strong></div>
    <div class="outlook-stat"><span>Earnings Growth (YoY)</span><strong class="mono">${f.earningsGrowthPct !== null && f.earningsGrowthPct !== undefined ? f.earningsGrowthPct.toFixed(1) + "%" : "N/A"}</strong></div>
    <div class="outlook-stat"><span>Beta (Volatility)</span><strong class="mono">${(f.beta ?? 1.0).toFixed(2)}</strong></div>
  `;

  const tbody = document.getElementById("peerTableBody");
  if (peerRows.length <= 1) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted-xs">${
      s.basicIndustry === "Diversified"
        ? "Diversified conglomerate — Sum-of-the-Parts (SOTP) framing recommended over single-sector peers."
        : "No synchronous pure-play peers available in this session."
    }</td></tr>`;
  } else {
    tbody.innerHTML = peerRows
      .map((p) => {
        const isSelf = p.stock.symbol === s.symbol;
        const mos = p.mosBlended;
        return `<tr class="${isSelf ? "active-row" : ""}" data-symbol="${escapeHtml(p.stock.symbol)}">
          <td><strong>${escapeHtml(p.stock.symbol)}</strong> <span class="muted-xs">${escapeHtml(p.stock.name)}</span></td>
          <td class="num">${fmtInr(p.stock.price)}</td>
          <td class="num">${p.stock.fundamentals?.pe ? p.stock.fundamentals.pe.toFixed(1) + "x" : "N/A"}</td>
          <td class="num">${fmtInr(p.grahamNumber)}</td>
          <td class="num">${fmtInr(p.dcf.value)}</td>
          <td class="num ${mos !== null ? (mos >= 0 ? "positive" : "negative") : ""}">${mos !== null ? (mos >= 0 ? "+" : "") + mos + "%" : "N/A"}</td>
          <td class="num">${p.quality.score}/10</td>
        </tr>`;
      })
      .join("");
  }
}

function renderScreener() {
  const sectorFilter = document.getElementById("scrSector").value;
  const ratingFilter = document.getElementById("scrRating").value;
  const minQRaw = parseFloat(document.getElementById("scrMinQuality").value);
  const minQ = Number.isFinite(minQRaw) ? minQRaw : 0;
  const minMosStr = document.getElementById("scrMinMos").value.trim();
  const minMosRaw = minMosStr === "" ? NaN : parseFloat(minMosStr);
  const hasMinMos = Number.isFinite(minMosRaw);

  // Combine snapshot universe + any cached live stocks
  const combinedMap = { ...REFERENCE_STOCKS };
  const cacheMap = loadJson(STORAGE_KEYS.CACHE, {});
  for (const [sym, entry] of Object.entries(cacheMap)) {
    if (entry?.data?.price) combinedMap[sym] = entry.data;
  }

  const allStocks = Object.values(combinedMap);
  const allAnalyses = allStocks.map((st) =>
    analyzeStock(st, allStocks.filter((x) => x.basicIndustry === st.basicIndustry), state.weights, state.settings)
  );

  const filtered = allAnalyses.filter((a) => {
    const secLabel = a.stock.basicIndustry || a.stock.sector;
    if (sectorFilter !== "ALL" && a.stock.sector !== sectorFilter && secLabel !== sectorFilter) return false;
    if (ratingFilter !== "ALL" && a.rating !== ratingFilter) return false;
    if (a.quality.score < minQ) return false;
    if (hasMinMos && (a.mosBlended === null || a.mosBlended < minMosRaw)) return false;
    return true;
  });

  const { key, dir } = state.screenerSort;
  filtered.sort((a, b) => {
    const getVal = (x) => {
      switch (key) {
        case "symbol": return x.stock.symbol;
        case "name": return x.stock.name;
        case "sector": return x.stock.basicIndustry || x.stock.sector || "";
        case "price": return x.stock.price ?? -Infinity;
        case "pe": return x.stock.fundamentals?.pe ?? Infinity;
        case "roe": return x.stock.fundamentals?.roePct ?? -Infinity;
        case "mos": return x.mosBlended ?? -Infinity;
        case "quality": return x.quality.score;
        case "rating": return x.rating;
        default: return x.totalScore;
      }
    };
    const va = getVal(a);
    const vb = getVal(b);
    if (typeof va === "string") return va.localeCompare(String(vb)) * dir;
    return (va - vb) * dir;
  });

  document.getElementById("screenerCount").textContent = `${filtered.length} of ${allAnalyses.length} equities`;
  document.getElementById("screenerTableBody").innerHTML = filtered
    .map((a) => {
      const f = a.stock.fundamentals || {};
      return `<tr data-symbol="${escapeHtml(a.stock.symbol)}">
        <td class="mono"><strong>${escapeHtml(a.stock.symbol)}</strong></td>
        <td>${escapeHtml(a.stock.name)}</td>
        <td>${escapeHtml(a.stock.basicIndustry || a.stock.sector)}</td>
        <td class="num">${fmtInr(a.stock.price)}</td>
        <td class="num">${f.pe ? f.pe.toFixed(1) + "x" : "N/A"}</td>
        <td class="num">${f.roePct ? f.roePct.toFixed(1) + "%" : "N/A"}</td>
        <td class="num ${a.mosBlended !== null ? (a.mosBlended >= 0 ? "positive" : "negative") : ""}">${a.mosBlended !== null ? a.mosBlended + "%" : "N/A"}</td>
        <td class="num">${a.quality.score}/10</td>
        <td class="num"><strong>${a.totalScore}</strong></td>
        <td><span class="tier-pill">${escapeHtml(a.rating)}</span></td>
      </tr>`;
    })
    .join("");
}

function renderPeersTab(peerRows) {
  document.getElementById("peersTabSubtitle").textContent = `${state.currentStock?.basicIndustry || state.currentStock?.sector || ""} Peer Comparison`;
  document.getElementById("peersDeepDiveContainer").innerHTML = peerRows
    .map(
      (p) => `<div class="peer-card" data-symbol="${escapeHtml(p.stock.symbol)}">
      <div class="card-header">
        <strong>${escapeHtml(p.stock.symbol)}</strong>
        <span class="tier-pill">${escapeHtml(p.rating)} (${p.totalScore})</span>
      </div>
      <div class="muted-xs" style="margin-bottom:10px;">${escapeHtml(p.stock.name)}</div>
      <div class="metric-row"><span>Price</span><strong class="mono">${fmtInr(p.stock.price)}</strong></div>
      <div class="metric-row"><span>Intrinsic</span><strong class="mono">${fmtInr(p.blendedIntrinsic)}</strong></div>
      <div class="metric-row"><span>Quality</span><strong class="mono">${p.quality.score}/10</strong></div>
      <div class="metric-row"><span>ROE</span><strong class="mono">${p.stock.fundamentals?.roePct ?? "N/A"}%</strong></div>
    </div>`
    )
    .join("");
}

function recordHistory(analysis) {
  if (!analysis) return;
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY) || "[]");
  } catch {
    list = [];
  }
  const entry = {
    symbol: analysis.stock.symbol,
    name: analysis.stock.name,
    price: analysis.stock.price,
    score: analysis.totalScore,
    rating: analysis.rating,
    at: new Date().toISOString(),
  };
  list = [entry, ...list.filter((x) => x.symbol !== entry.symbol)].slice(0, 20);
  saveJson(STORAGE_KEYS.HISTORY, list);
  renderHistoryTab();
}

function renderHistoryTab() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY) || "[]");
  } catch {
    list = [];
  }
  const container = document.getElementById("historyListContainer");
  if (list.length === 0) {
    container.innerHTML = `<div class="muted-xs">No analysis history yet. Search for any NSE/BSE stock to begin.</div>`;
    return;
  }
  container.innerHTML = list
    .map(
      (item) => `<div class="history-row" data-symbol="${escapeHtml(item.symbol)}">
      <div>
        <strong class="mono">${escapeHtml(item.symbol)}</strong> — ${escapeHtml(item.name)}
        <div class="muted-xs">${escapeHtml(new Date(item.at).toLocaleString("en-IN"))}</div>
      </div>
      <div style="text-align:right;">
        <span class="mono">${fmtInr(item.price)}</span> •
        <span class="tier-pill">${escapeHtml(item.rating)} (${item.score}/100)</span>
      </div>
    </div>`
    )
    .join("");
}

function initWeightSliders() {
  const labels = {
    valuation: "Valuation",
    quality: "Quality",
    growth: "Growth",
    sentiment: "Sentiment",
    dividends: "Dividends",
    peerRank: "Peer Rank",
  };
  const wrap = document.getElementById("weightSliders");
  wrap.innerHTML = Object.entries(labels)
    .map(
      ([key, label]) => `<div class="slider-item">
      <label for="w-${key}"><span>${label}</span><span id="wval-${key}" class="mono">${state.weights[key]}%</span></label>
      <input id="w-${key}" type="range" min="0" max="60" step="1" value="${state.weights[key]}" data-wkey="${key}" />
    </div>`
    )
    .join("");

  const updateSum = () => {
    const sum = Object.values(state.weights).reduce((a, b) => a + b, 0);
    document.getElementById("weightTotalVal").textContent = `${sum}% (auto-normalized)`;
  };
  updateSum();

  wrap.addEventListener("input", (e) => {
    const key = e.target.dataset.wkey;
    if (!key) return;
    const val = parseInt(e.target.value, 10) || 0;
    state.weights[key] = val;
    document.getElementById(`wval-${key}`).textContent = `${val}%`;
    updateSum();
    saveJson(STORAGE_KEYS.WEIGHTS, state.weights);
    recomputeAndRender();
  });

  document.getElementById("resetWeightsBtn").addEventListener("click", () => {
    state.weights = { ...DEFAULT_WEIGHTS };
    saveJson(STORAGE_KEYS.WEIGHTS, state.weights);
    initWeightSliders();
    recomputeAndRender();
  });
}

function initModuleToggles() {
  const modulesMeta = [
    { key: "sentiment", label: "Market Sentiment (30D)", elId: "mod-sentiment" },
    { key: "valuation", label: "Valuation & Intrinsic Value", elId: "mod-valuation" },
    { key: "quality", label: "Quality Check", elId: "mod-quality" },
    { key: "history", label: "Financial History", elId: "mod-history" },
    { key: "dividends", label: "Dividends & Future Outlook", elId: "mod-dividends" },
    { key: "peers", label: "Peer Comparison", elId: "mod-peers" },
  ];
  const container = document.getElementById("moduleToggles");
  container.innerHTML = modulesMeta
    .map(
      (m) => `<label class="toggle-row">
      <span>${m.label}</span>
      <input type="checkbox" data-mod="${m.key}" ${state.modules[m.key] ? "checked" : ""} />
    </label>`
    )
    .join("");

  // Apply persisted visibility on boot
  for (const m of modulesMeta) {
    document.getElementById(m.elId).classList.toggle("hidden", !state.modules[m.key]);
  }

  container.addEventListener("change", (e) => {
    const k = e.target.dataset.mod;
    if (!k) return;
    state.modules[k] = e.target.checked;
    saveJson(STORAGE_KEYS.MODULES, state.modules);
    const meta = modulesMeta.find((m) => m.key === k);
    if (meta) {
      document.getElementById(meta.elId).classList.toggle("hidden", !e.target.checked);
    }
  });
}

function initSearch() {
  const input = document.getElementById("stockSearchInput");
  const dropdown = document.getElementById("searchDropdown");
  let searchAbort = null;

  const renderDropdown = (items) => {
    state.dropdownIndex = -1;
    if (!items || items.length === 0) {
      dropdown.classList.add("hidden");
      dropdown.innerHTML = "";
      return;
    }
    dropdown.innerHTML = items
      .slice(0, 8)
      .map(
        (it, idx) => `<div class="search-item" role="option" data-idx="${idx}" data-symbol="${escapeHtml(it.symbol)}">
        <span><strong>${escapeHtml(it.name)}</strong>${it.basicIndustry ? ` <small class="muted-xs">• ${escapeHtml(it.basicIndustry)}</small>` : ""}</span>
        <span class="mono muted-xs">${escapeHtml(it.symbol)} • ${escapeHtml(it.exchange)}</span>
      </div>`
      )
      .join("");
    dropdown.classList.remove("hidden");
  };

  const runSearch = async () => {
    const q = input.value.trim();
    if (!q) return;

    const localMatches = searchMasterUniverse(
      q,
      state.masterUniverse,
      state.settings.fuzzyTolerancePct
    );
    const resolution = resolveSearchAction(localMatches);

    if (resolution.action === "load") {
      dropdown.classList.add("hidden");
      const top = localMatches[0];
      const note =
        resolution.matchType === "fuzzy"
          ? `✓ Fuzzy match: ${top.item.name} (${resolution.symbol})`
          : `✓ Matched ${top.item.name} (${resolution.symbol})`;
      loadAndRenderSymbol(resolution.symbol, note);
      return;
    }

    if (resolution.action === "disambiguate") {
      document.getElementById("matchBannerText").textContent =
        `Multiple matches found for "${q}" — please select one from the list.`;
      renderDropdown(
        resolution.candidates.map((c) => ({
          symbol: c.symbol,
          name: c.item.name,
          exchange: c.symbol.endsWith(".BO") ? "BSE" : "NSE",
          basicIndustry: c.item.basicIndustry,
        }))
      );
      return;
    }

    // Not in master index -> query live search endpoint first
    dropdown.classList.add("hidden");
    try {
      const res = await fetch(`/.netlify/functions/search?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const json = await res.json();
        const hits = json.results || [];
        if (hits.length === 1) {
          loadAndRenderSymbol(hits[0].symbol, `✓ Live match: ${hits[0].name}`);
          return;
        }
        if (hits.length > 1) {
          document.getElementById("matchBannerText").textContent =
            `Multiple live matches for "${q}" — select one below.`;
          renderDropdown(hits);
          return;
        }
      }
    } catch {
      // fall through
    }

    const fallbackSym = q.toUpperCase().includes(".")
      ? q.toUpperCase()
      : `${q.toUpperCase().replace(/\s+/g, "")}.NS`;
    loadAndRenderSymbol(fallbackSym, `Querying live NSE/BSE for ${fallbackSym}...`);
  };

  let debounce;
  input.addEventListener("input", () => {
    clearTimeout(debounce);
    const q = input.value.trim();
    if (q.length < 2) {
      dropdown.classList.add("hidden");
      return;
    }
    debounce = setTimeout(async () => {
      const localMatches = searchMasterUniverse(
        q,
        state.masterUniverse,
        state.settings.fuzzyTolerancePct
      ).slice(0, 6);

      const items = localMatches.map((m) => ({
        symbol: m.symbol,
        name: m.item.name,
        exchange: m.symbol.endsWith(".BO") ? "BSE" : "NSE",
        basicIndustry: m.item.basicIndustry,
      }));
      renderDropdown(items);

      if (searchAbort) searchAbort.abort();
      searchAbort = new AbortController();
      try {
        const res = await fetch(`/.netlify/functions/search?q=${encodeURIComponent(q)}`, {
          signal: searchAbort.signal,
        });
        if (res.ok) {
          const json = await res.json();
          const seen = new Set(items.map((x) => x.symbol));
          for (const r of json.results || []) {
            if (!seen.has(r.symbol)) {
              items.push(r);
              seen.add(r.symbol);
            }
          }
          renderDropdown(items);
        }
      } catch {
        // aborted or offline
      }
    }, 180);
  });

  dropdown.addEventListener("click", (e) => {
    const row = e.target.closest(".search-item");
    if (!row) return;
    const sym = row.dataset.symbol;
    input.value = sym;
    dropdown.classList.add("hidden");
    switchTab("dashboard");
    loadAndRenderSymbol(sym);
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-box-wrap")) dropdown.classList.add("hidden");
  });

  input.addEventListener("keydown", (e) => {
    const rows = [...dropdown.querySelectorAll(".search-item")];
    if (!dropdown.classList.contains("hidden") && rows.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.dropdownIndex = (state.dropdownIndex + 1) % rows.length;
        rows.forEach((r, i) => r.classList.toggle("active", i === state.dropdownIndex));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        state.dropdownIndex = (state.dropdownIndex - 1 + rows.length) % rows.length;
        rows.forEach((r, i) => r.classList.toggle("active", i === state.dropdownIndex));
        return;
      }
      if (e.key === "Escape") {
        dropdown.classList.add("hidden");
        return;
      }
      if (e.key === "Enter" && state.dropdownIndex >= 0) {
        e.preventDefault();
        const sym = rows[state.dropdownIndex].dataset.symbol;
        input.value = sym;
        dropdown.classList.add("hidden");
        switchTab("dashboard");
        loadAndRenderSymbol(sym);
        return;
      }
    }
    if (e.key === "Enter") {
      switchTab("dashboard");
      runSearch();
    }
  });

  document.getElementById("runAnalyzeBtn").addEventListener("click", () => {
    switchTab("dashboard");
    runSearch();
  });
  document.getElementById("clearSearchBtn").addEventListener("click", () => {
    input.value = "";
    input.focus();
    dropdown.classList.add("hidden");
  });
  document.getElementById("focusSearchBtn").addEventListener("click", () => {
    switchTab("dashboard");
    input.focus();
    input.select();
  });
}

function switchTab(tabName) {
  state.activeTab = tabName;
  syncUrlState();
  document.querySelectorAll(".nav-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName === "screener") renderScreener();
}

function initModalsAndDrawer() {
  const drawer = document.getElementById("optionsDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  const modal = document.getElementById("infoModal");

  const openDrawer = () => {
    drawer.classList.remove("hidden");
    backdrop.classList.remove("hidden");
    document.getElementById("closeOptionsBtn").focus();
  };
  const closeDrawer = () => {
    drawer.classList.add("hidden");
    backdrop.classList.add("hidden");
  };
  document.getElementById("openOptionsBtn").addEventListener("click", openDrawer);
  document.getElementById("closeOptionsBtn").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!modal.classList.contains("hidden")) modal.classList.add("hidden");
      else if (!drawer.classList.contains("hidden")) closeDrawer();
    }
  });

  const fuzzySlider = document.getElementById("fuzzyTolSlider");
  const bullSlider = document.getElementById("bullThreshSlider");
  fuzzySlider.value = state.settings.fuzzyTolerancePct;
  bullSlider.value = state.settings.bullishThreshold;
  document.getElementById("fuzzyTolVal").textContent = `${state.settings.fuzzyTolerancePct}%`;
  document.getElementById("bullThreshVal").textContent = `+${state.settings.bullishThreshold.toFixed(2)}`;

  fuzzySlider.addEventListener("input", () => {
    state.settings.fuzzyTolerancePct = parseInt(fuzzySlider.value, 10);
    document.getElementById("fuzzyTolVal").textContent = `${state.settings.fuzzyTolerancePct}%`;
    saveJson(STORAGE_KEYS.SETTINGS, state.settings);
  });
  bullSlider.addEventListener("input", () => {
    const v = parseFloat(bullSlider.value);
    state.settings.bullishThreshold = v;
    state.settings.bearishThreshold = -v;
    document.getElementById("bullThreshVal").textContent = `+${v.toFixed(2)}`;
    saveJson(STORAGE_KEYS.SETTINGS, state.settings);
    recomputeAndRender();
  });

  document.getElementById("clearCacheBtn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEYS.CACHE);
    loadAndRenderSymbol(state.activeSymbol, "Cache cleared — fetching fresh data.");
  });

  const modalTitle = document.getElementById("modalTitle");
  const modalBody = document.getElementById("modalBody");
  const docs = {
    faq: {
      title: "FAQ & Methodology",
      html: `<p><strong>How is data sourced?</strong><br/>Netlify Functions query live quotes, financial statements, and Google News India RSS with a 15-minute server cache and batched SEBI 4-tier peer comparison. If offline, the app falls back to the reconciled post-2025/26 snapshot.</p>
             <p><strong>How are peers selected?</strong><br/>Peers are matched strictly by SEBI 4-tier Basic Industry (stepping up to Industry only when &lt;3 peers exist) and ranked by log market-cap proximity.</p>`,
    },
    formulas: {
      title: "Valuation Formulas",
      html: `<p><strong>Non-Financial DCF:</strong> Capital-weighted after-tax WACC (<code>7.25% G-Sec + Beta × 4.75% ERP</code>, 25.17% corporate tax shield) with 3-year normalized FCF.</p>
             <p><strong>Banks &amp; NBFCs:</strong> 2-Stage Excess Return Model compounding 5-year ROE spread above Cost of Equity before fading to terminal Justified P/B.</p>
             <p><strong>Margin of Safety:</strong> Standardized as <code>(Intrinsic - Price) / Price × 100</code> (% upside/downside).</p>`,
    },
    api: {
      title: "Netlify Deployment & API Setup",
      html: `<p>Zero-dependency Node 20+ Netlify Functions in <code>netlify/functions/</code>:</p>
             <ul><li><code>/.netlify/functions/analyze?symbol=TMCV.NS&amp;withPeers=1</code></li><li><code>/.netlify/functions/search?q=tata</code></li></ul>
             <p>Optionally set <code>EODHD_API_KEY</code> in Netlify environment variables for institutional EODHD fundamentals.</p>`,
    },
  };

  document.querySelectorAll(".doc-link-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = docs[btn.dataset.modal];
      if (!d) return;
      modalTitle.textContent = d.title;
      modalBody.innerHTML = d.html;
      modal.classList.remove("hidden");
      document.getElementById("closeModalBtn").focus();
    });
  });
  document.getElementById("closeModalBtn").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });
}

function initEventDelegation() {
  document.getElementById("brandHome").addEventListener("click", (e) => {
    e.preventDefault();
    switchTab("dashboard");
  });

  document.getElementById("retryFetchBtn").addEventListener("click", () => {
    loadAndRenderSymbol(state.activeSymbol);
  });

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.viewMode = btn.dataset.view;
      document.body.classList.toggle("summary-view", state.viewMode === "summary");
    });
  });

  document.getElementById("timeframeBtns").addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-btn");
    if (!btn) return;
    document.querySelectorAll("#timeframeBtns .pill-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.chartRange = btn.dataset.range;
    renderChartsOnly();
  });
  document.getElementById("chartTypeBtns").addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-btn");
    if (!btn) return;
    document.querySelectorAll("#chartTypeBtns .pill-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.chartType = btn.dataset.ctype;
    renderChartsOnly();
  });

  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-symbol]");
    if (!target || target.classList.contains("search-item")) return;
    const sym = target.dataset.symbol;
    if (!sym) return;
    switchTab("dashboard");
    loadAndRenderSymbol(sym);
  });

  const sectorSel = document.getElementById("scrSector");
  const sectors = [...new Set(Object.values(REFERENCE_STOCKS).map((s) => s.basicIndustry || s.sector))].sort();
  sectors.forEach((sec) => {
    const opt = document.createElement("option");
    opt.value = sec;
    opt.textContent = sec;
    sectorSel.appendChild(opt);
  });
  ["scrSector", "scrRating", "scrMinQuality", "scrMinMos"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("change", renderScreener);
    el.addEventListener("input", renderScreener);
  });

  document.querySelectorAll("#tab-screener th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      if (state.screenerSort.key === k) state.screenerSort.dir *= -1;
      else state.screenerSort = { key: k, dir: -1 };
      renderScreener();
    });
  });

  document.getElementById("clearHistoryBtn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEYS.HISTORY);
    renderHistoryTab();
  });

  const doCsv = () => state.currentAnalysis && exportCsv(state.currentAnalysis, state.currentPeers, state.modules);
  const doHtml = () => state.currentAnalysis && exportHtmlReport(state.currentAnalysis, state.currentPeers, state.modules);
  document.getElementById("sideCsvBtn").addEventListener("click", doCsv);
  document.getElementById("repCsvBtn").addEventListener("click", doCsv);
  document.getElementById("sideHtmlBtn").addEventListener("click", doHtml);
  document.getElementById("repHtmlBtn").addEventListener("click", doHtml);
  document.getElementById("sidePdfBtn").addEventListener("click", triggerPdfReport);
  document.getElementById("repPdfBtn").addEventListener("click", triggerPdfReport);
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadMasterUniverse();
  initWeightSliders();
  initModuleToggles();
  initSearch();
  initModalsAndDrawer();
  initEventDelegation();
  renderHistoryTab();
  if (state.activeTab !== "dashboard") switchTab(state.activeTab);
  loadAndRenderSymbol(state.activeSymbol);
});
