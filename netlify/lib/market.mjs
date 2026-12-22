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
async function yahooJson(pathAndQuery, cookie) {
  let last = "";
  for (const host of YAHOO_HOSTS) {
    try {
      const res = await fetch(host + pathAndQuery, {
        headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS,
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
      return {
        period: label(date),
        endDate: date,
        revenueCr: crore(inr(value)),
        netProfitCr: crore(inr(profit)),
        netMarginPct: value && profit !== null ? round((profit / value) * 100) : null,
      };
    });

  const ebit = last("annualEBIT");
  const capital =
    ebit && at("annualTotalAssets", ebit.date) !== null && at("annualCurrentLiabilities", ebit.date) !== null
      ? at("annualTotalAssets", ebit.date) - at("annualCurrentLiabilities", ebit.date)
      : null;
  const fcf = (s.annualFreeCashFlow || []).slice(-3).map((x) => x.value);
  const debt = inr(num(fin.totalDebt));
  const cash = inr(num(fin.totalCash));
  // Yahoo has no share count for some large companies (TCS), so use the last balance sheet.
  const reportedShares = [last("annualOrdinarySharesNumber"), last("quarterlyOrdinarySharesNumber")]
    .filter(Boolean)
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.value;
  const shares = num(st.sharesOutstanding) ?? reportedShares ?? null;
  const ebitda = inr(num(fin.ebitda));
  const ev = num(st.enterpriseValue); // in rupees, unlike EBITDA

  return {
    fundamentals: {
      eps: round(num(st.trailingEps)),
      bvps: round(num(st.bookValue)), // per-share figures already come in rupees
      evToEbitda: ebitda > 0 && ev !== null ? round(ev / ebitda) : null,
      roePct: pct(fin.returnOnEquity),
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
    annualHistory: history("annual", fyLabel),
    quarterlyHistory: history("quarterly", (d) => d.slice(0, 7)).slice(-5),
    profile: { sector: summary?.assetProfile?.sector || null, industry: summary?.assetProfile?.industry || null },
  };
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
  const [summary, statements] = await Promise.all([
    attempt("ratios", fetchSummary(symbol)),
    attempt("financial statements", fetchStatements(symbol)),
  ]);
  const currency = Object.values(statements || {}).flat().find((x) => x.currency)?.currency || summary?.financialData?.financialCurrency;
  const fx = await rateToInr(currency);
  if (fx === null) missing.push(`${currency} exchange rate`);
  const data = { ...buildFundamentals(summary, statements, fx), missing };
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
