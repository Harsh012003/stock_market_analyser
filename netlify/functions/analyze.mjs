// Netlify Function: Live NSE/BSE Stock Fundamentals, Price History & 30-Day News Sentiment
// Zero external dependencies — uses Node 20+ native fetch.

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
  "Accept-Language": "en-IN,en;q=0.9",
};

const POSITIVE_WORDS = new Set([
  "surge", "surges", "surged", "rally", "rallies", "rallied", "gain", "gains",
  "profit", "profits", "growth", "beat", "beats", "outperform", "upgrade",
  "upgraded", "bullish", "strong", "record", "high", "expansion", "dividend",
  "order", "orders", "win", "wins", "won", "approval", "approved", "boost",
  "positive", "recovery", "upside", "buy", "accumulate", "robust", "margin",
  "ebitda", "breakout", "momentum", "partnership", "launch", "launches",
]);

const NEGATIVE_WORDS = new Set([
  "fall", "falls", "fell", "drop", "drops", "dropped", "decline", "declines",
  "loss", "losses", "miss", "misses", "missed", "downgrade", "downgraded",
  "bearish", "weak", "slump", "plunge", "plunges", "crash", "probe", "fraud",
  "penalty", "fine", "fined", "lawsuit", "debt", "default", "warning", "risk",
  "cut", "cuts", "layoff", "layoffs", "delay", "delayed", "sell", "underperform",
  "headwind", "headwinds", "concern", "concerns", "regulatory", "recall",
]);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=180, s-maxage=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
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

function scoreHeadline(title) {
  const words = title.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
  let pos = 0;
  let neg = 0;
  for (const w of words) {
    if (POSITIVE_WORDS.has(w)) pos += 1;
    if (NEGATIVE_WORDS.has(w)) neg += 1;
  }
  if (pos === 0 && neg === 0) return 0;
  return (pos - neg) / Math.max(pos + neg, 1);
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function fetchNewsSentiment(companyName, symbol) {
  const cleanName = companyName
    .replace(/\b(Limited|Ltd\.?|Corporation|Corp\.?|Industries)\b/gi, "")
    .trim();
  const query = encodeURIComponent(`${cleanName || symbol} NSE stock when:30d`);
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
        source: sourceMatch ? decodeXmlEntities(sourceMatch[1].trim()) : "Google News",
        publishedAt: pubMatch ? pubMatch[1].trim() : "",
        url: linkMatch ? linkMatch[1].trim() : "",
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

export default async (request) => {
  const url = new URL(request.url);
  let symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();

  if (!symbol) {
    return jsonResponse({ error: "Missing 'symbol' query parameter" }, 400);
  }
  if (!symbol.includes(".")) {
    symbol = `${symbol}.NS`;
  }

  try {
    const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      symbol
    )}?range=5y&interval=1mo`;

    const [chartRes, auth] = await Promise.all([
      fetch(chartUrl, { headers: HEADERS }),
      getYahooCrumb(),
    ]);

    if (!chartRes.ok) {
      return jsonResponse(
        { error: `Yahoo chart fetch failed (${chartRes.status})`, symbol },
        502
      );
    }

    const chartJson = await chartRes.json();
    const chartResult = chartJson?.chart?.result?.[0];
    if (!chartResult) {
      return jsonResponse({ error: `Symbol not found: ${symbol}`, symbol }, 404);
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
      priceMod.longName || priceMod.shortName || meta.longName || meta.shortName || symbol;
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

    const latestBs = summary?.balanceSheetHistory?.balanceSheetStatements?.[0] || {};
    const latestCf = summary?.cashflowStatementHistory?.cashflowStatements?.[0] || {};

    const totalDebt = rawVal(finMod.totalDebt, rawVal(latestBs.longTermDebt, 0));
    const totalCash = rawVal(finMod.totalCash, rawVal(latestBs.cash, 0));
    const equity = rawVal(latestBs.totalStockholderEquity);
    const sharesOut = rawVal(statsMod.sharesOutstanding);
    const fcfRaw = rawVal(
      finMod.freeCashflow,
      rawVal(latestCf.totalCashFromOperatingActivities, 0) +
        rawVal(latestCf.capitalExpenditures, 0)
    );

    const newsSentiment = await fetchNewsSentiment(companyName, symbol);

    const payload = {
      meta: {
        source: "live",
        provider: "Yahoo Finance + Google News RSS",
        fetchedAt: new Date().toISOString(),
        currency: meta.currency || "INR",
        exchange: meta.exchangeName || (symbol.endsWith(".BO") ? "BSE" : "NSE"),
      },
      symbol,
      name: companyName,
      sector: profileMod.sector || "Equities",
      industry: profileMod.industry || "",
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
        : null,
      fundamentals: {
        eps: rawVal(statsMod.trailingEps),
        bvps: rawVal(statsMod.bookValue),
        pe: rawVal(detailMod.trailingPE),
        pb: rawVal(statsMod.priceToBook),
        roePct: rawVal(finMod.returnOnEquity) !== null ? Number((rawVal(finMod.returnOnEquity) * 100).toFixed(2)) : null,
        rocePct: null,
        debtToEquity: rawVal(finMod.debtToEquity) !== null ? Number((rawVal(finMod.debtToEquity) / 100).toFixed(2)) : (equity && totalDebt !== null ? Number((totalDebt / equity).toFixed(2)) : null),
        dividendYieldPct: rawVal(detailMod.dividendYield) !== null ? Number((rawVal(detailMod.dividendYield) * 100).toFixed(2)) : 0,
        revenueGrowthPct: rawVal(finMod.revenueGrowth) !== null ? Number((rawVal(finMod.revenueGrowth) * 100).toFixed(2)) : null,
        earningsGrowthPct: rawVal(finMod.earningsGrowth) !== null ? Number((rawVal(finMod.earningsGrowth) * 100).toFixed(2)) : null,
        beta: rawVal(statsMod.beta, 1.0),
        fcfCr: fcfRaw !== null ? Number((fcfRaw / 1e7).toFixed(1)) : null,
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

    return jsonResponse(payload, 200);
  } catch (err) {
    return jsonResponse(
      { error: "Live fetch error", message: err?.message || String(err), symbol },
      502
    );
  }
};
