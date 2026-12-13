// Netlify Function: Dynamic, Cached NSE/BSE Stock Fundamentals, Batched Peers & Negation-Aware Sentiment
import fs from "node:fs/promises";
import path from "node:path";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
  "Accept-Language": "en-IN,en;q=0.9",
};

// Warm-instance server-side cache (15-min quote TTL, 24-hr fundamentals TTL)
const QUOTE_TTL_MS = 15 * 60 * 1000;
const serverCache = new Map();
let cachedMaster = null;

async function loadMasterIndex() {
  if (cachedMaster) return cachedMaster;
  try {
    const p = path.resolve(process.cwd(), "public/data/nse_bse_master.json");
    cachedMaster = JSON.parse(await fs.readFile(p, "utf-8"));
    return cachedMaster;
  } catch {
    return [];
  }
}

function selectSectorPeers(targetMeta, masterUniverse, limit = 4) {
  if (!targetMeta || !masterUniverse.length) return { peers: [], matchLevel: "None" };
  const candidates = masterUniverse.filter((s) => s.primaryTicker !== targetMeta.primaryTicker);

  let pool = candidates.filter(
    (s) => targetMeta.basicIndustry && s.basicIndustry === targetMeta.basicIndustry
  );
  let matchLevel = "Basic Industry";

  if (pool.length < 3 && targetMeta.industry && targetMeta.basicIndustry !== "Diversified") {
    pool = candidates.filter((s) => s.industry === targetMeta.industry);
    matchLevel = "Industry";
  }

  if (pool.length === 0) {
    return { peers: [], matchLevel: "Diversified / Sum-of-the-Parts" };
  }

  const targetMcap = Math.max(targetMeta.marketCapCr || 1, 1);
  pool.sort(
    (a, b) =>
      Math.abs(Math.log(Math.max(a.marketCapCr || 1, 1) / targetMcap)) -
      Math.abs(Math.log(Math.max(b.marketCapCr || 1, 1) / targetMcap))
  );
  return { peers: pool.slice(0, limit), matchLevel };
}

const POSITIVE_WORDS = new Set([
  "surge", "surges", "surged", "rally", "rallies", "rallied", "gain", "gains",
  "profit", "profits", "growth", "beat", "beats", "outperform", "upgrade",
  "upgraded", "bullish", "strong", "record", "high", "expansion", "dividend",
  "order", "orders", "win", "wins", "won", "approval", "approved", "boost",
  "positive", "recovery", "upside", "buy", "accumulate", "robust", "breakout",
  "momentum", "partnership", "launch", "launches", "narrows", "narrowed",
]);

const NEGATIVE_WORDS = new Set([
  "fall", "falls", "fell", "drop", "drops", "dropped", "decline", "declines",
  "declined", "loss", "losses", "miss", "misses", "missed", "downgrade",
  "downgraded", "bearish", "weak", "slump", "plunge", "plunges", "crash",
  "probe", "fraud", "penalty", "fine", "fined", "lawsuit", "debt", "default",
  "warning", "risk", "cut", "cuts", "layoff", "layoffs", "delay", "delayed",
  "sell", "underperform", "headwind", "headwinds", "concern", "concerns",
  "regulatory", "recall", "widens", "widened",
]);

// Financial negation phrases where a negative metric decreasing is positive
const POSITIVE_PHRASES = [
  /\b(npa|gnpa|nnpa|bad\s+loans?|loss|losses|debt|leverage|deficit|attrition|costs?)\s+(declines?|falls?|fell|drops?|dropped|narrows?|narrowed|eases?|eased|improves?)\b/i,
  /\b(reduces?|cuts?|slashes?)\s+(debt|losses?|costs?|npa)\b/i,
];

function scoreHeadline(title) {
  let bonus = 0;
  for (const rx of POSITIVE_PHRASES) {
    if (rx.test(title)) bonus += 0.6;
  }

  const words = title.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
  let pos = 0;
  let neg = 0;
  for (const w of words) {
    if (POSITIVE_WORDS.has(w)) pos += 1;
    if (NEGATIVE_WORDS.has(w)) neg += 1;
  }
  if (bonus > 0 && neg > 0) {
    // Neutralize the negative verb that belonged to the positive negation phrase
    neg = Math.max(0, neg - 1);
    pos += 1;
  }
  if (pos === 0 && neg === 0) return 0;
  return Math.max(-1, Math.min(1, (pos - neg) / Math.max(pos + neg, 1)));
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function sanitizeHttpUrl(rawUrl) {
  try {
    const u = new URL((rawUrl || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

async function fetchNewsSentiment(companyName, symbol) {
  const cleanName = companyName
    .replace(/\b(Limited|Ltd\.?|Corporation|Corp\.?|Industries)\b/gi, "")
    .trim();
  const query = encodeURIComponent(`${cleanName || symbol} NSE BSE stock when:30d`);
  const rssUrl = `https://news.google.com/rss/search?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;

  try {
    const res = await fetch(rssUrl, { headers: HEADERS });
    if (!res.ok) return { score: 0, articles: [] };
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10);

    const articles = items.map((m) => {
      const block = m[1];
      const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);

      const rawTitle = titleMatch ? decodeXmlEntities(titleMatch[1].trim()) : "Market Update";
      const cleanTitle = rawTitle.replace(/\s+-\s+[^-]+$/, "").trim();
      const s = scoreHeadline(cleanTitle);

      return {
        title: cleanTitle,
        source: sourceMatch ? decodeXmlEntities(sourceMatch[1].trim()) : "Google News India",
        publishedAt: pubMatch ? pubMatch[1].trim() : "",
        url: sanitizeHttpUrl(linkMatch ? linkMatch[1] : ""),
        sentiment: Number(s.toFixed(2)),
      };
    });

    const scored = articles.filter((a) => a.sentiment !== 0);
    const avg =
      scored.length > 0
        ? scored.reduce((acc, a) => acc + a.sentiment, 0) / scored.length
        : 0;

    return {
      score: Number(avg.toFixed(2)),
      articles: articles.slice(0, 6),
    };
  } catch {
    return { score: 0, articles: [] };
  }
}

async function getYahooCrumb() {
  try {
    const cookieRes = await fetch("https://fc.yahoo.com", {
      headers: HEADERS,
      redirect: "manual",
    });
    const setCookie = cookieRes.headers.get("set-cookie");
    if (!setCookie) return null;
    const cookie = setCookie.split(";")[0];

    const crumbRes = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
      headers: { ...HEADERS, Cookie: cookie },
    });
    if (!crumbRes.ok) return null;
    const crumb = await crumbRes.text();
    if (!crumb || crumb.includes("<")) return null;
    return { cookie, crumb };
  } catch {
    return null;
  }
}

function rawVal(obj, fallback = null) {
  if (obj === null || obj === undefined) return fallback;
  if (typeof obj === "number") return Number.isFinite(obj) ? obj : fallback;
  if (typeof obj === "object" && "raw" in obj) {
    return Number.isFinite(obj.raw) ? obj.raw : fallback;
  }
  return fallback;
}

async function fetchSingleStock(symbol, masterUniverse, includeNews = true) {
  const cacheKey = `${symbol}:${includeNews ? "full" : "lite"}`;
  const cached = serverCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < QUOTE_TTL_MS) {
    return cached.data;
  }

  const masterMeta = masterUniverse.find(
    (m) =>
      m.primaryTicker === symbol ||
      m.bseTicker === symbol ||
      `${m.nseSymbol}.NS` === symbol
  );

  // Optional institutional EODHD API if configured in Netlify env vars
  const eodhdKey = process.env.EODHD_API_KEY;
  if (eodhdKey) {
    try {
      const eodSym = symbol.endsWith(".BO")
        ? symbol.replace(".BO", ".BSE")
        : symbol.replace(".NS", ".NSE");
      const eodRes = await fetch(
        `https://eodhd.com/api/fundamentals/${encodeURIComponent(eodSym)}?api_token=${encodeURIComponent(eodhdKey)}&fmt=json`
      );
      if (eodRes.ok) {
        const d = await eodRes.json();
        if (d?.General?.Name && d?.Highlights) {
          const h = d.Highlights;
          const v = d.Valuation || {};
          const newsSentiment = includeNews
            ? await fetchNewsSentiment(d.General.Name, symbol)
            : { score: 0, articles: [] };
          const payload = {
            meta: {
              source: "live",
              provider: "EODHD Fundamentals + Google News India",
              fetchedAt: new Date().toISOString(),
              currency: "INR",
              exchange: symbol.endsWith(".BO") ? "BSE" : "NSE",
            },
            symbol,
            name: masterMeta?.name || d.General.Name,
            isin: masterMeta?.isin || d.General.ISIN || null,
            macroSector: masterMeta?.macroSector || d.General.Sector || "Equities",
            sector: masterMeta?.sector || d.General.Sector || "Equities",
            industry: masterMeta?.industry || d.General.Industry || "",
            basicIndustry: masterMeta?.basicIndustry || d.General.Industry || "",
            price: h.WallStreetTargetPrice ? null : undefined, // filled below from EOD quote
            marketCapCr: h.MarketCapitalization ? Math.round(h.MarketCapitalization / 1e7) : null,
            fundamentals: {
              eps: h.EarningsShare ?? null,
              bvps: h.BookValue ?? null,
              pe: v.TrailingPE ?? h.PERatio ?? null,
              pb: v.PriceBookMRQ ?? null,
              roePct: h.ReturnOnEquityTTM != null ? Number((h.ReturnOnEquityTTM * 100).toFixed(2)) : null,
              rocePct: h.ReturnOnAssetsTTM != null ? Number((h.ReturnOnAssetsTTM * 100).toFixed(2)) : null,
              dividendYieldPct: h.DividendYield != null ? Number((h.DividendYield * 100).toFixed(2)) : 0,
              revenueGrowthPct: h.QuarterlyRevenueGrowthYOY != null ? Number((h.QuarterlyRevenueGrowthYOY * 100).toFixed(2)) : null,
              earningsGrowthPct: h.QuarterlyEarningsGrowthYOY != null ? Number((h.QuarterlyEarningsGrowthYOY * 100).toFixed(2)) : null,
              beta: d.Technicals?.Beta ?? 1.0,
            },
            annualHistory: [],
            quarterlyHistory: [],
            sentiment: newsSentiment,
          };
          if (payload.fundamentals.eps && payload.fundamentals.pe) {
            payload.price = Number((payload.fundamentals.eps * payload.fundamentals.pe).toFixed(2));
          }
          if (payload.price) {
            serverCache.set(cacheKey, { savedAt: Date.now(), data: payload });
            return payload;
          }
        }
      }
    } catch {
      // Fall through to Yahoo Finance
    }
  }

  // Primary free live source: Yahoo Finance v8 + v10
  const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol
  )}?range=5y&interval=1mo`;

  const [chartRes, auth] = await Promise.all([
    fetch(chartUrl, { headers: HEADERS }),
    getYahooCrumb(),
  ]);

  if (!chartRes.ok) {
    throw new Error(`Upstream quote unavailable (${chartRes.status}) for ${symbol}`);
  }

  const chartJson = await chartRes.json();
  const chartResult = chartJson?.chart?.result?.[0];
  if (!chartResult) {
    throw new Error(`Symbol not found: ${symbol}`);
  }

  const meta = chartResult.meta || {};
  const timestamps = chartResult.timestamp || [];
  const closes = chartResult.indicators?.quote?.[0]?.close || [];
  const priceHistory = timestamps
    .map((ts, i) => ({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      close: closes[i] !== null && closes[i] !== undefined ? Number(closes[i].toFixed(2)) : null,
    }))
    .filter((p) => p.close !== null);

  let summary = null;
  if (auth) {
    const modules = [
      "price",
      "summaryDetail",
      "defaultKeyStatistics",
      "financialData",
      "incomeStatementHistory",
      "incomeStatementHistoryQuarterly",
      "balanceSheetHistory",
      "cashflowStatementHistory",
      "assetProfile",
    ].join(",");
    const summaryUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      symbol
    )}?modules=${modules}&crumb=${encodeURIComponent(auth.crumb)}`;

    const sumRes = await fetch(summaryUrl, {
      headers: { ...HEADERS, Cookie: auth.cookie },
    });
    if (sumRes.ok) {
      const sumJson = await sumRes.json();
      summary = sumJson?.quoteSummary?.result?.[0] || null;
    }
  }

  const priceMod = summary?.price || {};
  const detailMod = summary?.summaryDetail || {};
  const statsMod = summary?.defaultKeyStatistics || {};
  const finMod = summary?.financialData || {};
  const profileMod = summary?.assetProfile || {};

  const companyName =
    masterMeta?.name ||
    priceMod.longName ||
    priceMod.shortName ||
    meta.longName ||
    meta.shortName ||
    symbol;
  const currentPrice = rawVal(priceMod.regularMarketPrice, meta.regularMarketPrice);
  const previousClose = rawVal(priceMod.regularMarketPreviousClose, meta.chartPreviousClose);

  const annualIncome = (summary?.incomeStatementHistory?.incomeStatementHistory || [])
    .slice()
    .reverse()
    .map((row) => {
      const rev = rawVal(row.totalRevenue);
      const ni = rawVal(row.netIncome);
      const ebit = rawVal(row.ebit);
      return {
        period: row.endDate?.fmt ? `FY${row.endDate.fmt.slice(2, 4)}` : "FY",
        endDate: row.endDate?.fmt || "",
        revenueCr: rev !== null ? Number((rev / 1e7).toFixed(1)) : null,
        netProfitCr: ni !== null ? Number((ni / 1e7).toFixed(1)) : null,
        ebitCr: ebit !== null ? Number((ebit / 1e7).toFixed(1)) : null,
      };
    });

  const quarterlyIncome = (
    summary?.incomeStatementHistoryQuarterly?.incomeStatementHistory || []
  )
    .slice()
    .reverse()
    .map((row) => {
      const rev = rawVal(row.totalRevenue);
      const ni = rawVal(row.netIncome);
      return {
        period: row.endDate?.fmt || "Q",
        revenueCr: rev !== null ? Number((rev / 1e7).toFixed(1)) : null,
        netProfitCr: ni !== null ? Number((ni / 1e7).toFixed(1)) : null,
        netMarginPct:
          rev && ni !== null ? Number(((ni / rev) * 100).toFixed(2)) : null,
      };
    });

  const latestIs = summary?.incomeStatementHistory?.incomeStatementHistory?.[0] || {};
  const latestBs = summary?.balanceSheetHistory?.balanceSheetStatements?.[0] || {};
  const cfStatements = summary?.cashflowStatementHistory?.cashflowStatements || [];
  const latestCf = cfStatements[0] || {};

  const totalDebt = rawVal(finMod.totalDebt, rawVal(latestBs.longTermDebt, 0));
  const totalCash = rawVal(finMod.totalCash, rawVal(latestBs.cash, 0));
  const equity = rawVal(latestBs.totalStockholderEquity);
  const totalAssets = rawVal(latestBs.totalAssets);
  const totalCurrLiab = rawVal(latestBs.totalCurrentLiabilities);
  const ebitRaw = rawVal(latestIs.ebit);
  const sharesOut = rawVal(statsMod.sharesOutstanding);

  // Derive ROCE from EBIT / (Total Assets - Current Liabilities) when available
  let derivedRocePct = null;
  if (ebitRaw !== null && totalAssets !== null && totalCurrLiab !== null) {
    const capEmployed = totalAssets - totalCurrLiab;
    if (capEmployed > 0) {
      derivedRocePct = Number(((ebitRaw / capEmployed) * 100).toFixed(2));
    }
  }

  // 3-year normalized FCF (or latest FCF fallback)
  const fcfList = cfStatements
    .slice(0, 3)
    .map((cf) => {
      const ocf = rawVal(cf.totalCashFromOperatingActivities);
      const capex = rawVal(cf.capitalExpenditures, 0);
      return ocf !== null ? ocf + capex : null;
    })
    .filter((v) => v !== null);
  const fcfNormRaw =
    fcfList.length > 0
      ? fcfList.reduce((a, b) => a + b, 0) / fcfList.length
      : rawVal(finMod.freeCashflow);

  const newsSentiment = includeNews
    ? await fetchNewsSentiment(companyName, symbol)
    : { score: 0, articles: [] };

  const ebitdaRaw = rawVal(finMod.ebitda);
  const evRaw = rawVal(statsMod.enterpriseValue);

  const payload = {
    meta: {
      source: "live",
      provider: "Yahoo Finance + Google News India",
      fetchedAt: new Date().toISOString(),
      currency: meta.currency || "INR",
      exchange: meta.exchangeName || (symbol.endsWith(".BO") ? "BSE" : "NSE"),
    },
    symbol,
    name: companyName,
    isin: masterMeta?.isin || null,
    macroSector: masterMeta?.macroSector || profileMod.sector || "Equities",
    sector: masterMeta?.sector || profileMod.sector || "Equities",
    industry: masterMeta?.industry || profileMod.industry || "",
    basicIndustry: masterMeta?.basicIndustry || profileMod.industry || "",
    price: currentPrice,
    previousClose,
    changePct:
      currentPrice && previousClose
        ? Number((((currentPrice - previousClose) / previousClose) * 100).toFixed(2))
        : 0,
    high52W: rawVal(detailMod.fiftyTwoWeekHigh, meta.fiftyTwoWeekHigh),
    low52W: rawVal(detailMod.fiftyTwoWeekLow, meta.fiftyTwoWeekLow),
    marketCapCr: rawVal(priceMod.marketCap)
      ? Number((rawVal(priceMod.marketCap) / 1e7).toFixed(0))
      : masterMeta?.marketCapCr || null,
    fundamentals: {
      eps: rawVal(statsMod.trailingEps),
      bvps: rawVal(statsMod.bookValue),
      pe: rawVal(detailMod.trailingPE),
      pb: rawVal(statsMod.priceToBook),
      evToEbitda:
        evRaw && ebitdaRaw && ebitdaRaw > 0
          ? Number((evRaw / ebitdaRaw).toFixed(2))
          : null,
      roePct:
        rawVal(finMod.returnOnEquity) !== null
          ? Number((rawVal(finMod.returnOnEquity) * 100).toFixed(2))
          : null,
      rocePct: derivedRocePct,
      debtToEquity:
        rawVal(finMod.debtToEquity) !== null
          ? Number((rawVal(finMod.debtToEquity) / 100).toFixed(2))
          : equity && totalDebt !== null
          ? Number((totalDebt / equity).toFixed(2))
          : null,
      totalDebtCr: totalDebt !== null ? Number((totalDebt / 1e7).toFixed(1)) : 0,
      dividendYieldPct:
        rawVal(detailMod.dividendYield) !== null
          ? Number((rawVal(detailMod.dividendYield) * 100).toFixed(2))
          : 0,
      revenueGrowthPct:
        rawVal(finMod.revenueGrowth) !== null
          ? Number((rawVal(finMod.revenueGrowth) * 100).toFixed(2))
          : null,
      earningsGrowthPct:
        rawVal(finMod.earningsGrowth) !== null
          ? Number((rawVal(finMod.earningsGrowth) * 100).toFixed(2))
          : null,
      beta: rawVal(statsMod.beta, 1.0),
      fcfCr: fcfNormRaw !== null ? Number((fcfNormRaw / 1e7).toFixed(1)) : null,
      netDebtCr:
        totalDebt !== null && totalCash !== null
          ? Number(((totalDebt - totalCash) / 1e7).toFixed(1))
          : 0,
      sharesCr: sharesOut !== null ? Number((sharesOut / 1e7).toFixed(2)) : null,
    },
    annualHistory: annualIncome,
    quarterlyHistory: quarterlyIncome,
    priceHistory,
    sentiment: newsSentiment,
  };

  serverCache.set(cacheKey, { savedAt: Date.now(), data: payload });
  return payload;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=900",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export default async (request) => {
  const url = new URL(request.url);
  let symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
  const withPeers = url.searchParams.get("withPeers") === "1";

  if (!symbol) {
    return jsonResponse({ error: "Missing 'symbol' query parameter" }, 400);
  }
  if (!symbol.includes(".")) {
    symbol = `${symbol}.NS`;
  }

  try {
    const masterUniverse = await loadMasterIndex();
    const targetData = await fetchSingleStock(symbol, masterUniverse, true);

    if (withPeers) {
      const masterMeta = masterUniverse.find(
        (m) =>
          m.primaryTicker === symbol ||
          m.bseTicker === symbol ||
          `${m.nseSymbol}.NS` === symbol
      );
      const { peers, matchLevel } = selectSectorPeers(masterMeta, masterUniverse, 4);
      const peerPromises = peers.map((p) =>
        fetchSingleStock(
          symbol.endsWith(".BO") && p.bseTicker ? p.bseTicker : p.primaryTicker,
          masterUniverse,
          false
        )
      );
      const settled = await Promise.allSettled(peerPromises);
      targetData.peerMatchLevel = matchLevel;
      targetData.peersData = settled
        .filter((r) => r.status === "fulfilled")
        .map((r) => r.value);
    }

    return jsonResponse(targetData, 200);
  } catch (err) {
    return jsonResponse(
      { error: "Live fetch error", message: err?.message || String(err), symbol },
      502
    );
  }
};
