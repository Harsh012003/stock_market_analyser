// Netlify Function: headlines for one stock, for when they failed to load with the analysis.
import { fetchQuotes, findMaster, jsonResponse, loadMasterIndex, normalizeSymbol } from "../lib/market.mjs";
import { fetchNews } from "../lib/news.mjs";

export default async (request) => {
  const symbol = normalizeSymbol(new URL(request.url).searchParams.get("symbol"));
  if (!symbol) return jsonResponse({ error: "Missing or invalid 'symbol' query parameter" }, 400);
  const [{ quotes }, master] = await Promise.all([fetchQuotes([symbol]), loadMasterIndex()]);
  const news = await fetchNews(symbol, quotes[symbol]?.name, findMaster(master, symbol)?.aliases);
  return news.failed ? jsonResponse({ error: "News unavailable", message: "Google News did not answer." }, 502) : jsonResponse(news, 200, 300);
};
