// Live market data shared by the analyze, quotes and search functions.
// Nothing here ever invents a number: a value the source doesn't give is null.
import fs from "node:fs/promises";
import path from "node:path";

export const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
  "Accept-Language": "en-IN,en;q=0.9",
};

const QUOTE_TTL_MS = 20 * 1000;
const FUNDAMENTALS_TTL_MS = 6 * 60 * 60 * 1000;
const CRUMB_TTL_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 4500; // Netlify stops a function at 10 s by default
const YAHOO_HOSTS = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];

const quoteCache = new Map();
const fundamentalsCache = new Map();
let crumbCache = null; // { savedAt, promise }
let masterCache = null;

export function resetCaches() {
  quoteCache.clear();
  fundamentalsCache.clear();
  crumbCache = null;
}

/** Search index only (symbols, codes, industry). netlify.toml ships it with the functions. */
export async function loadMasterIndex() {
  if (masterCache) return masterCache;
  try {
    const p = path.resolve(process.cwd(), "public/data/nse_bse_master.json");
    masterCache = JSON.parse(await fs.readFile(p, "utf-8"));
    return masterCache;
  } catch (err) {
    console.error("master index unavailable:", err.message);
    return [];
  }
}

export function findMaster(master, symbol) {
  return master.find((m) => m.primaryTicker === symbol || m.bseTicker === symbol) || null;
}

export function normalizeSymbol(raw) {
  const s = (raw || "").trim().toUpperCase();
  if (!s || !/^[A-Z0-9&.\-]{1,24}$/.test(s)) return null;
  return s.includes(".") ? s : `${s}.NS`;
}

const num = (v) => {
  const raw = v !== null && typeof v === "object" ? v.raw : v;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
};
const round = (v, d = 2) => (v === null || v === undefined ? null : Number(v.toFixed(d)));
const pct = (v) => (num(v) === null ? null : round(num(v) * 100));
const crore = (v, d = 1) => (v === null || v === undefined ? null : round(v / 1e7, d));

/** GET from Yahoo, trying the second host when the first is rate-limited or down. */
async function yahooJson(pathAndQuery, cookie, body) {
  let last = "";
  for (const host of YAHOO_HOSTS) {
    try {
      const res = await fetch(host + pathAndQuery, {
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          ...HEADERS,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      last = `HTTP ${res.status}`;
      if (res.status === 401) crumbCache = null; // expired session: next call gets a new one
      if (res.status === 404) throw new Error("not listed");
      if (res.status === 401) break;
    } catch (err) {
      if (err.message === "not listed") throw new Error("Yahoo Finance does not list this symbol.");
      last = err.name === "TimeoutError" ? "timed out" : err.message;
    }
  }
  throw new Error(`Yahoo Finance: ${last}`);
}

async function requestCrumb() {
  const cookieRes = await fetch("https://fc.yahoo.com", {
    headers: HEADERS,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const cookie = (cookieRes.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  if (!cookie) throw new Error("no session cookie");
  const res = await fetch(`${YAHOO_HOSTS[0]}/v1/test/getcrumb`, {
    headers: { ...HEADERS, Cookie: cookie },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const crumb = res.ok ? (await res.text()).trim() : "";
  if (!crumb || crumb.includes("<") || crumb.includes(" ")) throw new Error(`crumb HTTP ${res.status}`);
  return { cookie, crumb };
}

/** One Yahoo session shared by every request on this instance. */
async function getSession() {
  if (!crumbCache || Date.now() - crumbCache.savedAt > CRUMB_TTL_MS) {
    crumbCache = { savedAt: Date.now(), promise: requestCrumb() };
  }
  const mine = crumbCache;
  try {
    return await mine.promise;
  } catch (err) {
    if (crumbCache === mine) crumbCache = null;
    console.error("Yahoo session failed:", err.message);
    return null;
  }
}

function fromQuote(q) {
  const price = num(q.regularMarketPrice);
  if (price === null) return null;
  const previousClose = num(q.regularMarketPreviousClose);
  return {
    symbol: q.symbol,
    name: q.longName || q.shortName || q.symbol,
    price: round(price),
    previousClose: round(previousClose),
    changePct: previousClose ? round(((price - previousClose) / previousClose) * 100) : null,
    high52W: round(num(q.fiftyTwoWeekHigh)),
    low52W: round(num(q.fiftyTwoWeekLow)),
    marketCapCr: crore(num(q.marketCap), 0),
    eps: round(num(q.epsTrailingTwelveMonths)),
    pe: round(num(q.trailingPE)),
    dividendYieldPct: pct(q.trailingAnnualDividendYield),
    currency: q.currency || "INR",
    marketState: q.marketState || null,
    quoteTime: num(q.regularMarketTime) ? new Date(num(q.regularMarketTime) * 1000).toISOString() : null,
  };
}

// The chart endpoint needs no session. A one-day range makes chartPreviousClose yesterday's close.
async function quoteFromChart(symbol) {
  const json = await yahooJson(
    `/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`
  );
  const m = json?.chart?.result?.[0]?.meta;
  if (!m) return null;
  return fromQuote({ ...m, symbol, regularMarketPreviousClose: m.chartPreviousClose ?? m.previousClose });
}

/** Live quotes for many symbols. Returns { quotes: {symbol: quote}, errors: {symbol: reason} }. */
export async function fetchQuotes(symbols) {
  const quotes = {};
  const errors = {};
  const need = [];
  for (const s of new Set(symbols)) {
    const c = quoteCache.get(s);
    if (c && Date.now() - c.savedAt < QUOTE_TTL_MS) quotes[s] = c.data;
    else need.push(s);
  }
  const keep = (q) => {
    if (!q) return;
    quotes[q.symbol] = q;
    quoteCache.set(q.symbol, { savedAt: Date.now(), data: q });
  };
  if (need.length > 0) {
    const session = await getSession();
    if (session) {
      try {
        const json = await yahooJson(
          `/v7/finance/quote?symbols=${encodeURIComponent(need.join(","))}&crumb=${encodeURIComponent(session.crumb)}`,
          session.cookie
        );
        for (const q of json?.quoteResponse?.result || []) keep(fromQuote(q));
      } catch (err) {
        console.error("batch quote failed:", err.message);
      }
    }
    const left = need.filter((s) => !quotes[s]);
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        for (let s = left.shift(); s; s = left.shift()) {
          try {
            const q = await quoteFromChart(s);
            if (q) keep(q);
            else errors[s] = "no price returned";
          } catch (err) {
            errors[s] = err.message;
          }
        }
      })
    );
  }
  return { quotes, errors };
}

const SERIES = [
  "annualTotalRevenue", "annualNetIncome", "annualEBIT", "annualTotalAssets",
  "annualCurrentLiabilities", "annualFreeCashFlow", "annualOperatingRevenue",
  "quarterlyTotalRevenue", "quarterlyOperatingRevenue", "quarterlyNetIncome",
  "annualOrdinarySharesNumber", "quarterlyOrdinarySharesNumber",
  // For the accounts check: what is one-time, what turned into cash, what is only owed
  ...["NormalizedIncome", "PretaxIncome", "TaxProvision", "InterestExpense", "OtherNonOperatingIncomeExpenses",
    "DepreciationAndAmortizationInIncomeStatement"].flatMap((k) => [`annual${k}`, `quarterly${k}`]),
  "annualNetIncomeDiscontinuousOperations", "annualOperatingCashFlow", "annualAccountsReceivable",
  "annualInventory", "annualTotalDebt", "annualStockholdersEquity",
];

/** Yahoo stopped filling the old statement modules, so statements come from this endpoint. */
async function fetchStatements(symbol) {
  const now = Math.floor(Date.now() / 1000);
  const json = await yahooJson(
    `/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}` +
      `?symbol=${encodeURIComponent(symbol)}&type=${SERIES.join(",")}&period1=${now - 6 * 366 * 86400}&period2=${now}`
  );
  const out = {};
  for (const r of json?.timeseries?.result || []) {
    const type = r.meta?.type?.[0];
    if (!type) continue;
    out[type] = (r[type] || [])
      .filter((x) => x && num(x.reportedValue) !== null)
      .map((x) => ({ date: x.asOfDate, value: num(x.reportedValue), currency: x.currencyCode || null }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  if (!Object.values(out).some((rows) => rows.length)) throw new Error("no statements returned");
  return out;
}

async function fetchSummary(symbol) {
  const session = await getSession();
  if (!session) throw new Error("no Yahoo session");
  const json = await yahooJson(
    `/v10/finance/quoteSummary/${encodeURIComponent(symbol)}` +
      `?modules=summaryDetail,defaultKeyStatistics,financialData,assetProfile&crumb=${encodeURIComponent(session.crumb)}`,
    session.cookie
  );
  const r = json?.quoteSummary?.result?.[0];
  if (!r) throw new Error("no fundamentals returned");
  return r;
}

/** Statements in a foreign currency (Infosys reports in USD) are converted to rupees. */
async function rateToInr(currency) {
  if (!currency || currency === "INR") return 1;
  const pair = `${currency}INR=X`;
  return (await fetchQuotes([pair])).quotes[pair]?.price ?? null;
}

/** First year-end after a demerger or similar, when older years describe a different company. */
export function comparableFrom(rows) {
  let from = rows[0]?.endDate ?? null;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i - 1].revenueCr > 0 && rows[i].revenueCr < rows[i - 1].revenueCr * 0.4) from = rows[i].endDate;
  }
  return from;
}

const fyLabel = (d) => {
  const [y, m] = d.split("-").map(Number);
  return `FY${String(m > 3 ? y + 1 : y).slice(-2)}`;
};

export function buildFundamentals(summary, statements, fx) {
  const st = summary?.defaultKeyStatistics || {};
  const fin = summary?.financialData || {};
  const det = summary?.summaryDetail || {};
  const s = statements || {};
  const inr = (v) => (v === null || v === undefined || fx === null ? null : v * fx);
  const last = (type) => (s[type]?.length ? s[type][s[type].length - 1] : null);
  const at = (type, date) => s[type]?.find((x) => x.date === date)?.value ?? null;

  // For Indian companies Yahoo leaves TotalRevenue empty and fills OperatingRevenue.
  const revenue = (kind) =>
    s[`${kind}TotalRevenue`]?.length ? s[`${kind}TotalRevenue`] : s[`${kind}OperatingRevenue`] || [];
  const history = (kind, label) =>
    revenue(kind).map(({ date, value }) => {
      const profit = at(`${kind}NetIncome`, date);
      const cr = (name) => crore(inr(at(`${kind}${name}`, date)));
      return {
        period: label(date),
        endDate: date,
        revenueCr: crore(inr(value)),
        netProfitCr: crore(inr(profit)),
        netMarginPct: value && profit !== null ? round((profit / value) * 100) : null,
        coreProfitCr: cr("NormalizedIncome"), // profit without one-time items, as worked out by Yahoo
        pretaxCr: cr("PretaxIncome"),
        taxCr: cr("TaxProvision"),
        interestCr: cr("InterestExpense"),
        otherIncomeCr: cr("OtherNonOperatingIncomeExpenses"),
        depreciationCr: cr("DepreciationAndAmortizationInIncomeStatement"),
        ...(kind === "annual" && {
          discontinuedCr: cr("NetIncomeDiscontinuousOperations"),
          operatingCashCr: cr("OperatingCashFlow"),
          receivablesCr: cr("AccountsReceivable"),
          inventoryCr: cr("Inventory"),
          debtCr: cr("TotalDebt"),
          equityCr: cr("StockholdersEquity"),
          sharesCr: crore(at("annualOrdinarySharesNumber", date), 2),
        }),
      };
    });
  const annualHistory = history("annual", fyLabel);
  const usableFrom = comparableFrom(annualHistory);

  const ebit = last("annualEBIT");
  const capital =
    ebit && at("annualTotalAssets", ebit.date) !== null && at("annualCurrentLiabilities", ebit.date) !== null
      ? at("annualTotalAssets", ebit.date) - at("annualCurrentLiabilities", ebit.date)
      : null;
  // Cash flow from before a demerger belongs to the old group.
  const fcf = (s.annualFreeCashFlow || [])
    .filter((x) => {
      const sales = revenue("annual").find((r) => r.date === x.date)?.value;
      // The year of the split itself still mixes both companies' cash.
      const ownCash = usableFrom === annualHistory[0]?.endDate || x.date > usableFrom;
      return ownCash && !(sales > 0 && x.value > sales);
    })
    .slice(-3)
    .map((x) => x.value);
  const debt = inr(num(fin.totalDebt));
  const cash = inr(num(fin.totalCash));
  // Yahoo has no share count for some large companies (TCS), so use the last balance sheet.
  const reportedShares = [last("annualOrdinarySharesNumber"), last("quarterlyOrdinarySharesNumber")]
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.value;
  const shares = num(st.sharesOutstanding) ?? reportedShares ?? null;
  const lastYear = annualHistory[annualHistory.length - 1];
  const statementRoe =
    lastYear?.equityCr > 0 && lastYear.netProfitCr !== null ? round((lastYear.netProfitCr / lastYear.equityCr) * 100) : null;
  const ebitda = inr(num(fin.ebitda));
  const ev = num(st.enterpriseValue); // in rupees, unlike EBITDA

  return {
    fundamentals: {
      eps: round(num(st.trailingEps)),
      bvps: round(num(st.bookValue)), // per-share figures already come in rupees
      evToEbitda: ebitda > 0 && ev !== null ? round(ev / ebitda) : null,
      roePct: pct(fin.returnOnEquity) ?? statementRoe,
      roaPct: pct(fin.returnOnAssets),
      rocePct: capital > 0 ? round((ebit.value / capital) * 100) : null,
      debtToEquity: num(fin.debtToEquity) === null ? null : round(num(fin.debtToEquity) / 100),
      totalDebtCr: crore(debt),
      dividendYieldPct: pct(det.dividendYield),
      revenueGrowthPct: pct(fin.revenueGrowth),
      earningsGrowthPct: pct(fin.earningsGrowth),
      beta: round(num(st.beta) ?? num(det.beta)),
      fcfCr: fcf.length ? crore(inr(fcf.reduce((a, b) => a + b, 0) / fcf.length)) : null,
      netDebtCr: debt !== null && cash !== null ? crore(debt - cash) : null,
      sharesCr: crore(shares, 2),
    },
    annualHistory,
    comparableFrom: usableFrom,
    quarterlyHistory: history("quarterly", (d) => d.slice(0, 7)).slice(-6),
    analystTargets:
      num(fin.targetMeanPrice) !== null
        ? {
            low: round(num(fin.targetLowPrice)),
            mean: round(num(fin.targetMeanPrice)),
            high: round(num(fin.targetHighPrice)),
            count: num(fin.numberOfAnalystOpinions) ?? 0,
          }
        : null,
    profile: { sector: summary?.assetProfile?.sector || null, industry: summary?.assetProfile?.industry || null },
  };
}

/** How much the share moves, from weekly closes. A demerger looks like a crash, so moves are capped. */
export function buildPriceStats(closes) {
  const c = closes.filter((v) => typeof v === "number" && v > 0);
  if (c.length < 20) return null;
  const moves = c.slice(1).map((v, i) => Math.max(-0.25, Math.min(0.25, Math.log(v / c[i]))));
  const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
  const variance = moves.reduce((a, b) => a + (b - mean) ** 2, 0) / (moves.length - 1);
  const recent = c.slice(-40);
  const since = (weeks) => (c.length > weeks ? round((c[c.length - 1] / c[c.length - 1 - weeks] - 1) * 100, 1) : null);
  return {
    weeks: c.length,
    volatilityPct: round(Math.sqrt(variance * 52) * 100, 1),
    average40w: round(recent.reduce((a, b) => a + b, 0) / recent.length),
    return1yPct: since(52),
    return3yPct: since(156),
  };
}

async function fetchPriceStats(symbol) {
  // Yahoo's BSE history is often empty, so the same share's NSE history is tried first.
  const tries = symbol.endsWith(".BO") ? [symbol.replace(/\.BO$/, ".NS"), symbol] : [symbol];
  for (const s of tries) {
    const json = await yahooJson(`/v8/finance/chart/${encodeURIComponent(s)}?range=5y&interval=1wk`).catch((err) => {
      if (s === symbol) throw err;
      return null;
    });
    const stats = buildPriceStats(json?.chart?.result?.[0]?.indicators?.adjclose?.[0]?.adjclose || []);
    if (stats) return stats;
  }
  throw new Error("not enough price history");
}

/** Other NSE companies that Yahoo files under the same industry, largest first. */
export async function fetchIndustryMembers(industry) {
  const key = `industry:${industry}`;
  const c = fundamentalsCache.get(key);
  if (c && Date.now() - c.savedAt < FUNDAMENTALS_TTL_MS) return c.data;
  const session = await getSession();
  if (!session || !industry) return [];
  const json = await yahooJson(
    `/v1/finance/screener?formatted=false&lang=en-US&region=US&crumb=${encodeURIComponent(session.crumb)}`,
    session.cookie,
    {
      size: 100, offset: 0, sortField: "intradaymarketcap", sortType: "DESC", quoteType: "EQUITY",
      query: {
        operator: "AND",
        operands: [
          { operator: "EQ", operands: ["exchange", "NSI"] },
          { operator: "EQ", operands: ["industry", industry] },
        ],
      },
      userId: "", userIdType: "guid",
    }
  );
  const data = (json?.finance?.result?.[0]?.quotes || []).map((q) => ({
    symbol: q.symbol,
    marketCapCr: crore(num(q.marketCap), 0),
  }));
  if (data.length) fundamentalsCache.set(key, { savedAt: Date.now(), data });
  return data;
}

async function fetchFundamentals(symbol) {
  const c = fundamentalsCache.get(symbol);
  if (c && Date.now() - c.savedAt < FUNDAMENTALS_TTL_MS) return c.data;
  const missing = [];
  const attempt = (label, p) =>
    p.catch((err) => {
      console.error(`${symbol} ${label}:`, err.message);
      missing.push(label);
      return null;
    });
  const [summary, statements, priceStats] = await Promise.all([
    attempt("ratios", fetchSummary(symbol)),
    attempt("financial statements", fetchStatements(symbol)),
    attempt("price history", fetchPriceStats(symbol)),
  ]);
  const currency = Object.values(statements || {}).flat().find((x) => x.currency)?.currency || summary?.financialData?.financialCurrency;
  const fx = await rateToInr(currency);
  if (fx === null) missing.push(`${currency} exchange rate`);
  const data = { ...buildFundamentals(summary, statements, fx), priceStats, missing };
  if (missing.length === 0) fundamentalsCache.set(symbol, { savedAt: Date.now(), data });
  return data;
}

/** Everything about one stock except news. Throws when there is no live price. */
export async function fetchStock(symbol, master) {
  const [{ quotes, errors }, fund] = await Promise.all([fetchQuotes([symbol]), fetchFundamentals(symbol)]);
  const q = quotes[symbol];
  if (!q) throw new Error(errors[symbol] || `no live price for ${symbol}`);
  const m = findMaster(master, symbol);
  const f = { ...fund.fundamentals };
  f.eps = f.eps ?? q.eps;
  f.pe = f.eps > 0 ? round(q.price / f.eps) : null;
  f.pb = f.bvps > 0 ? round(q.price / f.bvps) : null;
  f.dividendYieldPct = f.dividendYieldPct ?? q.dividendYieldPct;
  return {
    meta: {
      source: "live",
      provider: "Yahoo Finance + Google News India",
      fetchedAt: new Date().toISOString(),
      quoteTime: q.quoteTime,
      marketState: q.marketState,
      currency: q.currency,
      exchange: symbol.endsWith(".BO") ? "BSE" : "NSE",
      missing: fund.missing,
    },
    symbol,
    name: q.name,
    isin: m?.isin || null,
    macroSector: m?.macroSector || fund.profile.sector || "",
    sector: m?.sector || fund.profile.sector || "",
    industry: m?.industry || fund.profile.industry || "",
    basicIndustry: m?.basicIndustry || fund.profile.industry || "",
    price: q.price,
    previousClose: q.previousClose,
    changePct: q.changePct,
    high52W: q.high52W,
    low52W: q.low52W,
    marketCapCr: q.marketCapCr ?? (f.sharesCr ? Math.round(q.price * f.sharesCr) : null),
    fundamentals: f,
    annualHistory: fund.annualHistory,
    quarterlyHistory: fund.quarterlyHistory,
    comparableFrom: fund.comparableFrom,
    analystTargets: fund.analystTargets,
    priceStats: fund.priceStats,
    yahooIndustry: fund.profile.industry,
    sentiment: { score: 0, articles: [] },
  };
}

/** Errors are never cached: a cached failure would keep the site broken after Yahoo recovers. */
export function jsonResponse(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": status === 200 && maxAge > 0 ? `public, max-age=${maxAge}` : "no-store",
    },
  });
}
