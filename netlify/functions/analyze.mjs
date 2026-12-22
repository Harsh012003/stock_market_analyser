// Netlify Function: live analysis of one NSE/BSE stock, with peers and 30-day news sentiment
import {
  HEADERS,
  fetchQuotes,
  fetchStock,
  findMaster,
  jsonResponse,
  loadMasterIndex,
  normalizeSymbol,
} from "../lib/market.mjs";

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

const NEWS_TTL_MS = 15 * 60 * 1000;
const newsCache = new Map();

async function fetchNewsSentiment(companyName, symbol) {
  const cached = newsCache.get(symbol);
  if (cached && Date.now() - cached.savedAt < NEWS_TTL_MS) return cached.data;
  const cleanName = companyName
    .replace(/\b(Limited|Ltd\.?|Corporation|Corp\.?|Industries)\b/gi, "")
    .trim();
  const query = encodeURIComponent(`${cleanName || symbol} NSE BSE stock when:30d`);
  const rssUrl = `https://news.google.com/rss/search?q=${query}&hl=en-IN&gl=IN&ceid=IN:en`;

  try {
    const res = await fetch(rssUrl, {
      headers: HEADERS,
      signal: AbortSignal.timeout(3500),
    });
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

    const data = { score: Number(avg.toFixed(2)), articles: articles.slice(0, 6) };
    newsCache.set(symbol, { savedAt: Date.now(), data });
    return data;
  } catch {
    return { score: 0, articles: [] };
  }
}

// Peers are a bonus: never let a slow one push the whole reply past Netlify's 10 s limit.
const within = (ms, promise) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const symbol = normalizeSymbol(params.get("symbol"));
  const lite = params.get("lite") === "1"; // the screener needs neither news nor peers
  if (!symbol) return jsonResponse({ error: "Missing or invalid 'symbol' query parameter" }, 400);

  try {
    const master = await loadMasterIndex();
    if (lite) return jsonResponse(await fetchStock(symbol, master), 200, 60);

    const { peers, matchLevel } = selectSectorPeers(findMaster(master, symbol), master, 4);
    const peerSymbols = peers.map((p) =>
      symbol.endsWith(".BO") && p.bseTicker ? p.bseTicker : p.primaryTicker
    );
    // One batched quote request up front, so the per-stock calls below hit the cache.
    const { quotes } = await fetchQuotes([symbol, ...peerSymbols]);
    const [stock, sentiment, ...peersData] = await Promise.all([
      fetchStock(symbol, master),
      fetchNewsSentiment(quotes[symbol]?.name || symbol, symbol),
      ...peerSymbols.map((p) => within(5000, fetchStock(p, master).catch(() => null))),
    ]);
    return jsonResponse(
      { ...stock, sentiment, peerMatchLevel: matchLevel, peersData: peersData.filter(Boolean) },
      200,
      15
    );
  } catch (err) {
    console.error(`analyze ${symbol}:`, err);
    return jsonResponse({ error: "Live data unavailable", message: err?.message || String(err), symbol }, 502);
  }
};
