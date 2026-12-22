// Netlify Function: live prices for up to 60 symbols, used for auto-refresh and the screener.
import { fetchQuotes, jsonResponse, normalizeSymbol } from "../lib/market.mjs";

export default async (request) => {
  const raw = new URL(request.url).searchParams.get("symbols") || "";
  const symbols = [...new Set(raw.split(",").map(normalizeSymbol).filter(Boolean))].slice(0, 60);
  if (symbols.length === 0) return jsonResponse({ error: "Missing 'symbols' query parameter" }, 400);
  const { quotes, errors } = await fetchQuotes(symbols);
  if (Object.keys(quotes).length === 0) {
    return jsonResponse({ error: "Live prices unavailable", message: Object.values(errors)[0] || "" }, 502);
  }
  return jsonResponse({ quotes, errors, fetchedAt: new Date().toISOString() }, 200, 15);
};
