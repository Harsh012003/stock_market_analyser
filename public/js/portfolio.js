// The user's holdings: kept only in this browser. Pure sums plus load and save.
import { loadJson, saveJson, todayIst } from "./util.js";

const KEY = "iea_portfolio_v1";

/** Returns a clean holding, or null when a field makes no sense. Also guards loaded backups. */
export function cleanHolding(h) {
  const symbol = String(h?.symbol || "").toUpperCase();
  const qty = Number(h?.qty);
  const avgPrice = Number(h?.avgPrice);
  const pct = Number(h?.goal?.pct);
  const months = Math.round(Number(h?.goal?.months));
  const kind = h?.goal?.kind === "cagr" ? "cagr" : "total";
  const buyDate = String(h?.buyDate || "");
  if (!/^[A-Z0-9&.\-]{1,24}\.(NS|BO)$/.test(symbol)) return null;
  if (!(qty > 0) || !(avgPrice > 0) || !(pct > 0 && pct <= 1000) || !(months >= 1 && months <= 480)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(buyDate) || Number.isNaN(Date.parse(buyDate)) || buyDate > todayIst()) return null;
  return {
    id: /^[\w-]{1,40}$/.test(h.id || "") ? h.id : `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    symbol, name: String(h.name || symbol).slice(0, 120), qty, avgPrice, buyDate, goal: { pct, months, kind },
  };
}

export const loadHoldings = () => loadJson(KEY, []).map(cleanHolding).filter(Boolean);
export const saveHoldings = (list) => saveJson(KEY, list);

export function totals(holdings, stocks) {
  const t = { invested: 0, value: 0, today: 0, priced: 0, missing: [] };
  for (const h of holdings) {
    const s = stocks[h.symbol];
    if (!s?.price) {
      t.missing.push(h.name);
      continue;
    }
    t.priced += 1;
    t.invested += h.qty * h.avgPrice;
    t.value += h.qty * s.price;
    if (s.previousClose) t.today += h.qty * (s.price - s.previousClose);
  }
  t.profit = t.value - t.invested;
  t.profitPct = t.invested > 0 ? (t.profit / t.invested) * 100 : null;
  return t;
}

/** Share of the portfolio in one stock, counting every purchase of it. */
export function weightOf(symbol, holdings, stocks, total) {
  if (!total) return 0;
  const own = holdings.filter((h) => h.symbol === symbol).reduce((s, h) => s + h.qty * (stocks[symbol]?.price || 0), 0);
  return (own / total) * 100;
}
