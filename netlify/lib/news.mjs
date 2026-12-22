// Recent headlines about one company, from Google News.
import { HEADERS } from "./market.mjs";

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

const RETRY_WAIT_MS = 600;
const NEWS_TTL_MS = 15 * 60 * 1000;
const newsCache = new Map();

/** Google returns loosely related stories; keep those that really name the company. */
export function namesCompany(title, companyName, aliases = []) {
  const plain = (s) => ` ${s.toLowerCase().replace(/[^a-z0-9& ]/g, " ").replace(/\s+/g, " ").trim()} `;
// The first two words of the name: "page industries", "coal india". Short names come from the aliases.
  const words = plain(companyName).trim().split(" ").filter((w) => !/^(the|limited|ltd)$/.test(w));
  const names = [words.slice(0, 2).join(" "), ...aliases].filter((n) => n.length > 1);
  return names.some((n) => plain(title).includes(plain(n)));
}

export function resetNewsCache() {
  newsCache.clear();
}

/** Google briefly refuses requests (429) when many arrive together, so one more try is made. */
async function fetchRss(query) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
  let last = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(3000) });
      if (res.ok) return await res.text();
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err.name === "TimeoutError" ? "timed out" : err.message;
    }
  }
  throw new Error(`Google News: ${last}`);
}

/**
 * { score, articles, failed }. `failed` means the news could not be loaded, which is not the
 * same as there being none. Headlines fetched earlier are used when a new request fails.
 */
export async function fetchNews(symbol, companyName, aliases = []) {
  const cached = newsCache.get(symbol);
  if (cached && Date.now() - cached.savedAt < NEWS_TTL_MS) return cached.data;
  const base = symbol.replace(/\.(NS|BO)$/, "");
  const name = companyName || base;
  const otherNames = [base, ...aliases.filter((a) => !/^\d+$/.test(a))];
  const cleanName = name.replace(/\b(Limited|Ltd)\b\.?/gi, "").trim();
  try {
    const xml = await fetchRss(`${[...new Set([cleanName, ...otherNames])].filter(Boolean).map((n) => `"${n}"`).join(" OR ")} share when:30d`);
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

    const articles = all.filter((a) => namesCompany(a.title, name, otherNames)).slice(0, 10);
    const scored = articles.filter((a) => a.sentiment !== 0);
    const avg =
      scored.length > 0
        ? scored.reduce((acc, a) => acc + a.sentiment, 0) / scored.length
        : 0;

    const data = { score: Number(avg.toFixed(2)), articles: articles.slice(0, 6), failed: false };
    newsCache.set(symbol, { savedAt: Date.now(), data });
    return data;
  } catch (err) {
    console.error(`news ${symbol}:`, err.message);
    return cached?.data || { score: 0, articles: [], failed: true };
  }
}
