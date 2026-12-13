import { REFERENCE_STOCKS, getSnapshotStock } from "./data.js";
import {
  DEFAULT_WEIGHTS,
  DEFAULT_SETTINGS,
  fuzzyMatchStocks,
  analyzeStock,
} from "./engine.js";
import { renderSentimentGauge, renderAnnualChart, renderQuarterlyChart } from "./charts.js";
import { exportCsv, exportHtmlReport, triggerPdfReport } from "./exports.js";

const STORAGE_KEYS = {
  WEIGHTS: "iea_weights_v1",
  SETTINGS: "iea_settings_v1",
  HISTORY: "iea_history_v1",
  CACHE: "iea_live_cache_v1",
};

const state = {
  activeSymbol: "TATAMOTORS.NS",
  activeTab: "dashboard",
  viewMode: "full",
  chartRange: "5",
  chartType: "combo",
  weights: loadJson(STORAGE_KEYS.WEIGHTS, { ...DEFAULT_WEIGHTS }),
  settings: loadJson(STORAGE_KEYS.SETTINGS, { ...DEFAULT_SETTINGS }),
  modules: {
    sentiment: true,
    valuation: true,
    quality: true,
    history: true,
    dividends: true,
    peers: true,
  },
  currentStock: null,
  currentAnalysis: null,
  currentPeers: [],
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
    // ignore storage quota errors
  }
}

function fmtInr(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return "N/A";
  return `₹${Number(val).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Fetch live data from Netlify Function with TTL cache, falling back cleanly to verified snapshot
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
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(`/.netlify/functions/analyze?symbol=${encodeURIComponent(sym)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const liveData = await res.json();
      if (liveData && liveData.price) {
        // Merge peer list from reference universe if available
        if (REFERENCE_STOCKS[sym]) {
          liveData.peers = REFERENCE_STOCKS[sym].peers;
          liveData.isFinancial = REFERENCE_STOCKS[sym].isFinancial;
          if (!liveData.fundamentals.rocePct) {
            liveData.fundamentals.rocePct = REFERENCE_STOCKS[sym].fundamentals.rocePct;
          }
        }
        cacheMap[sym] = { savedAt: Date.now(), data: liveData };
        saveJson(STORAGE_KEYS.CACHE, cacheMap);
        return liveData;
      }
    }
  } catch {
    // Live Netlify endpoint unavailable (e.g. offline static preview) -> fallback below
  }

  const snap = getSnapshotStock(sym);
  if (snap) return snap;
  throw new Error(`No data found for ${sym}`);
}

async function loadAndRenderSymbol(symbol, matchNote = "") {
  const badge = document.getElementById("dataSourceBadge");
  const badgeText = document.getElementById("dataSourceText");
  badgeText.textContent = "Fetching...";
  badge.classList.remove("live");

  try {
    const stock = await fetchStockData(symbol);
    state.activeSymbol = stock.symbol;
    state.currentStock = stock;

    const isLive = stock.meta?.source === "live";
    badge.classList.toggle("live", isLive);
    badgeText.textContent = isLive ? "Live: Yahoo Finance (NSE/BSE)" : "Snapshot Mode (FY25)";
    document.getElementById("drawerConnTitle").textContent = isLive
      ? "Connected: Netlify Live API"
      : "Offline / Reference Snapshot Mode";
    document.getElementById("drawerConnSub").textContent = isLive
      ? `Last fetched: ${new Date(stock.meta.fetchedAt).toLocaleTimeString("en-IN")}`
      : "Deploy to Netlify to enable live Yahoo Finance & Google News RSS feeds.";

    if (matchNote) {
      document.getElementById("matchBannerText").textContent = matchNote;
    } else {
      document.getElementById("matchBannerText").textContent = `Showing ${stock.name} (${stock.symbol})`;
    }

    recomputeAndRender();
    recordHistory(state.currentAnalysis);
  } catch (err) {
    document.getElementById("matchBannerText").textContent = `Error: ${err.message}`;
    badgeText.textContent = "Error";
  }
}

function recomputeAndRender() {
  if (!state.currentStock) return;
  const stock = state.currentStock;
  const analysis = analyzeStock(stock, REFERENCE_STOCKS, state.weights, state.settings);
  state.currentAnalysis = analysis;

  // Compute peers
  const peerSymbols = stock.peers || Object.keys(REFERENCE_STOCKS).filter((s) => s !== stock.symbol).slice(0, 3);
  const peerList = [stock, ...peerSymbols.map((s) => getSnapshotStock(s)).filter(Boolean)];
  state.currentPeers = peerList.map((p) =>
    p.symbol === stock.symbol ? analysis : analyzeStock(p, REFERENCE_STOCKS, state.weights, state.settings)
  );

  renderDashboard(analysis, state.currentPeers);
  renderPeersTab(state.currentPeers);
  document.getElementById("reportActiveSym").textContent = stock.symbol;
}

function renderDashboard(analysis, peerRows) {
  const s = analysis.stock;
  const f = s.fundamentals || {};

  // Header
  document.getElementById("stockTitle").textContent = s.name;
  document.getElementById("stockSymbolBadge").textContent = s.symbol;
  document.getElementById("stockSectorBadge").textContent = s.sector || "Equities";
  const mcapText = s.marketCapCr ? `₹${s.marketCapCr.toLocaleString("en-IN")} Cr` : "N/A";
  const rangeText = s.low52W && s.high52W ? `${fmtInr(s.low52W)} – ${fmtInr(s.high52W)}` : "N/A";
  document.getElementById("stockMetaLine").textContent = `${s.meta?.exchange || "NSE"} • Market Cap: ${mcapText} • 52W Range: ${rangeText}`;

  document.getElementById("stockPriceHero").textContent = fmtInr(s.price);
  const chgEl = document.getElementById("stockChangeHero");
  const chg = s.changePct ?? 0;
  chgEl.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
  chgEl.className = `price-change mono ${chg >= 0 ? "positive" : "negative"}`;

  // Recommendation
  const badge = document.getElementById("recBadge");
  badge.textContent = analysis.rating;
  badge.className = `rec-badge ${analysis.rating.toLowerCase().replace(/\s+/g, "-")}`;
  document.getElementById("recScore").textContent = `Score: ${analysis.totalScore}/100`;

  document.getElementById("recStrengths").innerHTML = analysis.strengths
    .map((t) => `<li>${t}</li>`)
    .join("");
  document.getElementById("recRisks").innerHTML = analysis.risks
    .map((t) => `<li>${t}</li>`)
    .join("");

  document.getElementById("subScoresBar").innerHTML = Object.entries(analysis.subScores)
    .map(
      ([k, v]) => `<div class="subscore-chip"><span>${k}</span><strong class="mono">${v}</strong></div>`
    )
    .join("");

  // Sentiment
  renderSentimentGauge(
    document.getElementById("sentimentGaugeWrap"),
    s.sentiment?.score ?? 0,
    state.settings.bullishThreshold,
    state.settings.bearishThreshold
  );
  const articles = s.sentiment?.articles || [];
  document.getElementById("sentimentHeadlines").innerHTML =
    articles.length > 0
      ? articles
          .slice(0, 3)
          .map(
            (a) => `<div class="headline-item">
            <span>${a.url ? `<a href="${a.url}" target="_blank" rel="noopener">${a.title}</a>` : a.title}</span>
            <span class="muted-xs mono">${a.source}</span>
          </div>`
          )
          .join("")
      : `<div class="muted-xs">No recent 30-day headlines available.</div>`;

  // Valuation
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

  // Quality
  document.getElementById("qualityScoreVal").textContent = `${analysis.quality.score}/10`;
  document.getElementById("qualityTierBadge").textContent = analysis.quality.tier;
  document.getElementById("qualityChecklist").innerHTML = analysis.quality.checks
    .map(
      (c) => `<li>
      <span><span class="${c.passed ? "check-ok" : "check-warn"}">${c.passed ? "✓" : "!"}</span>${c.label}</span>
      <span class="muted-xs">${c.note}</span>
    </li>`
    )
    .join("");

  // Financial History Charts
  let ann = s.annualHistory || [];
  if (state.chartRange === "3") ann = ann.slice(-3);
  else if (state.chartRange === "5") ann = ann.slice(-5);

  renderAnnualChart(
    document.getElementById("annualChartBox"),
    ann,
    state.chartType === "line" ? "line" : "bar"
  );
  renderQuarterlyChart(
    document.getElementById("quarterlyChartBox"),
    s.quarterlyHistory || [],
    state.chartType
  );

  // Dividends & Outlook
  document.getElementById("dividendsOutlookBody").innerHTML = `
    <div class="outlook-stat"><span>Dividend Yield</span><strong class="mono">${(f.dividendYieldPct ?? 0).toFixed(2)}%</strong></div>
    <div class="outlook-stat"><span>Revenue Growth (YoY)</span><strong class="mono">${f.revenueGrowthPct !== null ? f.revenueGrowthPct.toFixed(1) + "%" : "N/A"}</strong></div>
    <div class="outlook-stat"><span>Earnings Growth (YoY)</span><strong class="mono">${f.earningsGrowthPct !== null ? f.earningsGrowthPct.toFixed(1) + "%" : "N/A"}</strong></div>
    <div class="outlook-stat"><span>Beta (Volatility)</span><strong class="mono">${(f.beta ?? 1.0).toFixed(2)}</strong></div>
  `;

  // Peers Table
  document.getElementById("peerTableBody").innerHTML = peerRows
    .map((p) => {
      const isSelf = p.stock.symbol === s.symbol;
      const mos = p.mosBlended;
      return `<tr class="${isSelf ? "active-row" : ""}" data-symbol="${p.stock.symbol}">
        <td><strong>${p.stock.symbol}</strong> <span class="muted-xs">${p.stock.name}</span></td>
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

function renderScreener() {
  const sectorFilter = document.getElementById("scrSector").value;
  const ratingFilter = document.getElementById("scrRating").value;
  const minQ = parseFloat(document.getElementById("scrMinQuality").value) || 0;
  const minMos = parseFloat(document.getElementById("scrMinMos").value) ?? -100;

  const allAnalyses = Object.values(REFERENCE_STOCKS).map((st) =>
    analyzeStock(st, REFERENCE_STOCKS, state.weights, state.settings)
  );

  const filtered = allAnalyses
    .filter((a) => {
      if (sectorFilter !== "ALL" && a.stock.sector !== sectorFilter) return false;
      if (ratingFilter !== "ALL" && a.rating !== ratingFilter) return false;
      if (a.quality.score < minQ) return false;
      if (a.mosBlended !== null && a.mosBlended < minMos) return false;
      return true;
    })
    .sort((a, b) => b.totalScore - a.totalScore);

  document.getElementById("screenerCount").textContent = `${filtered.length} of ${allAnalyses.length} equities`;
  document.getElementById("screenerTableBody").innerHTML = filtered
    .map((a) => {
      const f = a.stock.fundamentals;
      return `<tr data-symbol="${a.stock.symbol}">
        <td class="mono"><strong>${a.stock.symbol}</strong></td>
        <td>${a.stock.name}</td>
        <td>${a.stock.sector}</td>
        <td class="num">${fmtInr(a.stock.price)}</td>
        <td class="num">${f.pe ? f.pe.toFixed(1) + "x" : "N/A"}</td>
        <td class="num">${f.roePct ? f.roePct.toFixed(1) + "%" : "N/A"}</td>
        <td class="num ${a.mosBlended >= 0 ? "positive" : "negative"}">${a.mosBlended !== null ? a.mosBlended + "%" : "N/A"}</td>
        <td class="num">${a.quality.score}/10</td>
        <td class="num"><strong>${a.totalScore}</strong></td>
        <td><span class="tier-pill">${a.rating}</span></td>
      </tr>`;
    })
    .join("");
}

function renderPeersTab(peerRows) {
  document.getElementById("peersTabSubtitle").textContent = `${state.currentStock?.sector || ""} Sector Comparison`;
  document.getElementById("peersDeepDiveContainer").innerHTML = peerRows
    .map(
      (p) => `<div class="peer-card" data-symbol="${p.stock.symbol}">
      <div class="card-header">
        <strong>${p.stock.symbol}</strong>
        <span class="tier-pill">${p.rating} (${p.totalScore})</span>
      </div>
      <div class="muted-xs" style="margin-bottom:10px;">${p.stock.name}</div>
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
      (item) => `<div class="history-row" data-symbol="${item.symbol}">
      <div>
        <strong class="mono">${item.symbol}</strong> — ${item.name}
        <div class="muted-xs">${new Date(item.at).toLocaleString("en-IN")}</div>
      </div>
      <div style="text-align:right;">
        <span class="mono">${fmtInr(item.price)}</span> •
        <span class="tier-pill">${item.rating} (${item.score}/100)</span>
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

  container.addEventListener("change", (e) => {
    const k = e.target.dataset.mod;
    if (!k) return;
    state.modules[k] = e.target.checked;
    const meta = modulesMeta.find((m) => m.key === k);
    if (meta) {
      document.getElementById(meta.elId).classList.toggle("hidden", !e.target.checked);
    }
  });
}

function initSearch() {
  const input = document.getElementById("stockSearchInput");
  const dropdown = document.getElementById("searchDropdown");

  const runSearch = async () => {
    const q = input.value.trim();
    if (!q) return;
    dropdown.classList.add("hidden");

    const localMatches = fuzzyMatchStocks(q, REFERENCE_STOCKS, state.settings.fuzzyTolerancePct);
    if (localMatches.length > 0 && localMatches[0].score >= 0.65) {
      const top = localMatches[0];
      const note =
        top.matchType === "fuzzy"
          ? `✓ Fuzzy search match found: ${top.stock.name} (${top.stock.symbol})`
          : `✓ Matched ${top.stock.name} (${top.stock.symbol})`;
      loadAndRenderSymbol(top.stock.symbol, note);
      return;
    }

    // Try direct ticker (e.g., WIPRO.NS or HCLTECH)
    const normalized = q.toUpperCase().includes(".") ? q.toUpperCase() : `${q.toUpperCase()}.NS`;
    loadAndRenderSymbol(normalized, `Searching live NSE/BSE for ${normalized}...`);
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
      const localMatches = fuzzyMatchStocks(q, REFERENCE_STOCKS, state.settings.fuzzyTolerancePct).slice(0, 6);
      let items = localMatches.map((m) => ({
        symbol: m.stock.symbol,
        name: m.stock.name,
        exchange: m.stock.symbol.endsWith(".BO") ? "BSE" : "NSE",
      }));

      if (items.length < 3) {
        try {
          const res = await fetch(`/.netlify/functions/search?q=${encodeURIComponent(q)}`);
          if (res.ok) {
            const json = await res.json();
            const seen = new Set(items.map((x) => x.symbol));
            for (const r of json.results || []) {
              if (!seen.has(r.symbol)) items.push(r);
            }
          }
        } catch {
          // ignore when offline
        }
      }

      if (items.length === 0) {
        dropdown.classList.add("hidden");
        return;
      }

      dropdown.innerHTML = items
        .slice(0, 8)
        .map(
          (it) => `<div class="search-item" data-symbol="${it.symbol}">
          <span><strong>${it.name}</strong></span>
          <span class="mono muted-xs">${it.symbol} • ${it.exchange}</span>
        </div>`
        )
        .join("");
      dropdown.classList.remove("hidden");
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
  const openDrawer = () => {
    drawer.classList.remove("hidden");
    backdrop.classList.remove("hidden");
  };
  const closeDrawer = () => {
    drawer.classList.add("hidden");
    backdrop.classList.add("hidden");
  };
  document.getElementById("openOptionsBtn").addEventListener("click", openDrawer);
  document.getElementById("closeOptionsBtn").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);

  // Settings sliders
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
    loadAndRenderSymbol(state.activeSymbol, "Cache cleared — refreshed data.");
  });

  // Info modal
  const modal = document.getElementById("infoModal");
  const modalTitle = document.getElementById("modalTitle");
  const modalBody = document.getElementById("modalBody");
  const docs = {
    faq: {
      title: "FAQ & Methodology",
      html: `<p><strong>How is data sourced?</strong><br/>When deployed on Netlify, serverless functions query Yahoo Finance (NSE/BSE quotes &amp; financial statements) and Google News RSS (30-day headlines). If offline or rate-limited, the app transparently switches to the verified FY25 Snapshot.</p>
             <p><strong>Are weights normalized?</strong><br/>Yes. Whatever values you set on the 6 sliders, the engine divides by their sum so your composite score always stays on a 0–100 scale.</p>`,
    },
    formulas: {
      title: "Valuation Formulas",
      html: `<p><strong>Graham Number:</strong> <code>sqrt(22.5 × EPS × BVPS)</code>. Only computed when both EPS and BVPS are positive.</p>
             <p><strong>2-Stage FCFF DCF:</strong> Uses 5-year projected Free Cash Flow discounted at WACC (<code>7.0% Rf + Beta × 5.5% ERP</code>) plus a 4.5% terminal growth perpetuity, minus Net Debt.</p>
             <p><strong>Banks &amp; NBFCs:</strong> Uses Justified P/B Excess Return (<code>BVPS × (ROE - g) / (CoE - g)</code>) since traditional FCF is not meaningful for deposit-taking institutions.</p>`,
    },
    api: {
      title: "Netlify Deployment & API Setup",
      html: `<p>This project uses zero-dependency Node 20+ Netlify Functions in <code>netlify/functions/</code>:</p>
             <ul><li><code>/.netlify/functions/analyze?symbol=TATAMOTORS.NS</code></li><li><code>/.netlify/functions/search?q=tata</code></li></ul>
             <p>Deploy directly via Git or <code>netlify deploy --prod</code> with no build step required.</p>`,
    },
  };

  document.querySelectorAll(".doc-link-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const d = docs[btn.dataset.modal];
      if (!d) return;
      modalTitle.textContent = d.title;
      modalBody.innerHTML = d.html;
      modal.classList.remove("hidden");
    });
  });
  document.getElementById("closeModalBtn").addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });
}

function initEventDelegation() {
  // Top nav
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // View segmented toggle
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.viewMode = btn.dataset.view;
      document.body.classList.toggle("summary-view", state.viewMode === "summary");
    });
  });

  // Chart controls
  document.getElementById("timeframeBtns").addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-btn");
    if (!btn) return;
    document.querySelectorAll("#timeframeBtns .pill-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.chartRange = btn.dataset.range;
    recomputeAndRender();
  });
  document.getElementById("chartTypeBtns").addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-btn");
    if (!btn) return;
    document.querySelectorAll("#chartTypeBtns .pill-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.chartType = btn.dataset.ctype;
    recomputeAndRender();
  });

  // Click any row with data-symbol (Peers, Screener, History)
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-symbol]");
    if (!target || target.classList.contains("search-item")) return;
    const sym = target.dataset.symbol;
    if (!sym) return;
    switchTab("dashboard");
    loadAndRenderSymbol(sym);
  });

  // Screener filters
  const sectorSel = document.getElementById("scrSector");
  const sectors = [...new Set(Object.values(REFERENCE_STOCKS).map((s) => s.sector))].sort();
  sectors.forEach((sec) => {
    const opt = document.createElement("option");
    opt.value = sec;
    opt.textContent = sec;
    sectorSel.appendChild(opt);
  });
  ["scrSector", "scrRating", "scrMinQuality", "scrMinMos"].forEach((id) => {
    document.getElementById(id).addEventListener("change", renderScreener);
  });

  // History clear
  document.getElementById("clearHistoryBtn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEYS.HISTORY);
    renderHistoryTab();
  });

  // Exports
  const doCsv = () => state.currentAnalysis && exportCsv(state.currentAnalysis, state.currentPeers);
  const doHtml = () => state.currentAnalysis && exportHtmlReport(state.currentAnalysis, state.currentPeers);
  document.getElementById("sideCsvBtn").addEventListener("click", doCsv);
  document.getElementById("repCsvBtn").addEventListener("click", doCsv);
  document.getElementById("sideHtmlBtn").addEventListener("click", doHtml);
  document.getElementById("repHtmlBtn").addEventListener("click", doHtml);
  document.getElementById("sidePdfBtn").addEventListener("click", triggerPdfReport);
  document.getElementById("repPdfBtn").addEventListener("click", triggerPdfReport);
}

// Bootstrap
document.addEventListener("DOMContentLoaded", () => {
  initWeightSliders();
  initModuleToggles();
  initSearch();
  initModalsAndDrawer();
  initEventDelegation();
  renderHistoryTab();
  loadAndRenderSymbol(state.activeSymbol);
});
