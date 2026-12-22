// Netlify Function: live analysis of one NSE/BSE stock, with peers and 30-day news sentiment
import {
  HEADERS,
  fetchIndustryMembers,
  fetchQuotes,
  fetchStock,
  findMaster,
  jsonResponse,
  loadMasterIndex,
  normalizeSymbol,
} from "../lib/market.mjs";
import { closestBySize, findPeerGroup } from "../lib/peers.mjs";

const PEER_LIMIT = 5;
const DEADLINE_MS = 8500; // Netlify stops a function at 10 s

/** Same business first. Yahoo's wider industry is only used when we have no group for the company. */
async function choosePeers(symbol, master, stockPromise, quoteOf) {
  const nse = findMaster(master, symbol)?.primaryTicker || symbol;
  const group = findPeerGroup(nse);
  if (group) {
    const members = group.members.map((m) => `${m}.NS`);
    const { quotes } = await fetchQuotes([symbol, ...members]);
    const listed = members.filter((m) => quotes[m]).map((m) => ({ symbol: m, marketCapCr: quotes[m].marketCapCr }));
    const picked = closestBySize(listed, quotes[symbol]?.marketCapCr, PEER_LIMIT);
    return { label: group.name, matchType: "business", symbols: picked.map((p) => p.symbol) };
  }
  const industry = (await stockPromise)?.yahooIndustry;
  if (!industry) return { label: "", matchType: "none", symbols: [] };
  const own = nse.replace(/\.(NS|BO)$/, "");
  const members = (await fetchIndustryMembers(industry)).filter((m) => m.symbol.replace(/\.NS$/, "") !== own);
  const picked = closestBySize(members, (await quoteOf())?.marketCapCr, PEER_LIMIT);
  return { label: industry, matchType: "industry", symbols: picked.map((p) => p.symbol) };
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

/** Google returns loosely related stories; keep those that really name the company. */
export function namesCompany(title, companyName, aliases = []) {
  const plain = (s) => ` ${s.toLowerCase().replace(/[^a-z0-9& ]/g, " ").replace(/\s+/g, " ").trim()} `;
  const words = plain(companyName).replace(/ (the|limited|ltd|corporation|corp|company|co|industries|india|of|\(india\)) /g, " ").trim().split(" ");
  const names = [words.slice(0, 2).join(" "), ...aliases].filter((n) => n.length > 1);
  return names.some((n) => plain(title).includes(plain(n)));
}

async function fetchNewsSentiment(companyName, symbol, aliases) {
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
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 40);

    const all = items.map((m) => {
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

    const articles = all.filter((a) => namesCompany(a.title, companyName, aliases)).slice(0, 10);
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
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), Math.max(ms, 0)))]);

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const symbol = normalizeSymbol(params.get("symbol"));
  const lite = params.get("lite") === "1"; // the screener needs neither news nor peers
  if (!symbol) return jsonResponse({ error: "Missing or invalid 'symbol' query parameter" }, 400);

  try {
    const master = await loadMasterIndex();
    if (lite) return jsonResponse(await fetchStock(symbol, master), 200, 60);

    const started = Date.now();
    const { quotes } = await fetchQuotes([symbol]);
    const stockPromise = fetchStock(symbol, master);
    stockPromise.catch(() => {}); // awaited below; this stops an early rejection crashing the function
    const peersPromise = choosePeers(symbol, master, stockPromise.catch(() => null), async () => quotes[symbol])
      .then(async (chosen) => ({
        chosen,
        data: await Promise.all(
          chosen.symbols.map((p) =>
            within(DEADLINE_MS - (Date.now() - started), fetchStock(p, master).catch(() => null))
          )
        ),
      }))
      .catch((err) => {
        console.error(`peers ${symbol}:`, err.message);
        return null;
      });
    const [stock, sentiment, peers] = await Promise.all([
      stockPromise,
      fetchNewsSentiment(quotes[symbol]?.name || symbol, symbol, [
        symbol.replace(/\.(NS|BO)$/, ""),
        ...(findMaster(master, symbol)?.aliases || []).filter((a) => !/^\d+$/.test(a)),
      ]),
      within(DEADLINE_MS, peersPromise),
    ]);
    const chosen = peers?.chosen;
    return jsonResponse(
      {
        ...stock,
        sentiment,
        peerGroup: chosen
          ? { label: chosen.label, matchType: chosen.matchType, missing: chosen.symbols.filter((_, i) => !peers.data[i]) }
          : { label: "", matchType: "failed", missing: [] },
        peersData: (peers?.data || []).filter(Boolean),
      },
      200,
      15
    );
  } catch (err) {
    console.error(`analyze ${symbol}:`, err);
    return jsonResponse({ error: "Live data unavailable", message: err?.message || String(err), symbol }, 502);
  }
};
