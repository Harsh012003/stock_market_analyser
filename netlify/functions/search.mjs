// Netlify Function: ISIN-Linked NSE/BSE Search + Live Yahoo Finance Fallback
import { HEADERS, jsonResponse, loadMasterIndex } from "../lib/market.mjs";

export default async (request) => {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();

  if (!q || q.length < 2) {
    return jsonResponse({ results: [] });
  }

  const qLower = q.toLowerCase();
  const forceBse = qLower.endsWith(".bo") || /^\d{6}$/.test(qLower);
  const cleanQ = qLower.replace(/\.(ns|bo)$/i, "");

  const master = await loadMasterIndex();
  const masterHits = master
    .filter((m) => {
      if (forceBse && !m.bseCode) return false;
      const nse = (m.nseSymbol || "").toLowerCase();
      const bse = String(m.bseCode || "").toLowerCase();
      const isin = (m.isin || "").toLowerCase();
      const name = (m.name || "").toLowerCase();
      const aliases = (m.aliases || []).map((a) => a.toLowerCase());
      return (
        nse.includes(cleanQ) ||
        bse === cleanQ ||
        isin === cleanQ ||
        name.includes(cleanQ) ||
        aliases.some((a) => a.includes(cleanQ))
      );
    })
    .slice(0, 8)
    .map((m) => ({
      symbol: forceBse && m.bseTicker ? m.bseTicker : m.primaryTicker,
      name: m.name,
      exchange: forceBse ? "BSE" : "NSE",
      basicIndustry: m.basicIndustry,
      type: "EQUITY",
    }));

  try {
    const searchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
      q
    )}&quotesCount=12&newsCount=0`;
    const res = await fetch(searchUrl, {
      headers: HEADERS,
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = await res.json();
      const seen = new Set(masterHits.map((x) => x.symbol));
      for (const item of data.quotes || []) {
        if (
          item.symbol &&
          (item.quoteType || "EQUITY") === "EQUITY" &&
          !item.symbol.startsWith("0P") && // mutual funds
          (item.symbol.endsWith(".NS") ||
            item.symbol.endsWith(".BO") ||
            ["NSI", "NSE", "BSE", "BOM"].includes(item.exchange)) &&
          !seen.has(item.symbol)
        ) {
          masterHits.push({
            symbol: item.symbol,
            name: item.longname || item.shortname || item.symbol,
            exchange: item.symbol.endsWith(".BO") ? "BSE" : "NSE",
            type: item.quoteType || "EQUITY",
          });
          seen.add(item.symbol);
        }
      }
    }
  } catch (err) {
    console.error("Yahoo search failed:", err.message); // index hits are still returned
  }

  return jsonResponse({ results: masterHits.slice(0, 10) }, 200, 300);
};
