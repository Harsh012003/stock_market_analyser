// Netlify Function: live analysis of one NSE/BSE stock, with peers and 30-day news sentiment
import {
  fetchIndustryMembers,
  fetchQuotes,
  fetchStock,
  findMaster,
  jsonResponse,
  loadMasterIndex,
  normalizeSymbol,
} from "../lib/market.mjs";
import { fetchNews } from "../lib/news.mjs";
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
      fetchNews(symbol, quotes[symbol]?.name, findMaster(master, symbol)?.aliases),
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
