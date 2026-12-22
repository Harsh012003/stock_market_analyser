// Netlify Function: company search. NSE's own list first; Yahoo adds BSE-only and newly listed companies.
import fs from "node:fs/promises";
import path from "node:path";
import { HEADERS, jsonResponse, loadMasterIndex } from "../lib/market.mjs";
import { buildIndex, searchCompanies } from "../lib/company-search.mjs";

let index = null;
async function loadCompanies() {
  if (index) return index;
  try {
    index = buildIndex(JSON.parse(await fs.readFile(path.resolve(process.cwd(), "public/data/nse_companies.json"), "utf-8")));
    return index;
  } catch (err) {
    console.error("company list unavailable:", err.message);
    return [];
  }
}

async function searchYahoo(q) {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`;
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(4500) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return ((await res.json()).quotes || [])
      .filter((x) => /\.(NS|BO)$/.test(x.symbol || "") && (x.quoteType || "EQUITY") === "EQUITY" && !x.symbol.startsWith("0P")) // 0P = mutual funds
      .map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol }));
  } catch (err) {
    console.error("Yahoo search failed:", err.message); // NSE's list still answers
    return [];
  }
}

export default async (request) => {
  const q = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 60);
  if (q.length < 2) return jsonResponse({ results: [] });

  const wantBse = /\.bo$/i.test(q) || /^\d{6}$/.test(q);
  const [companies, master, yahoo] = await Promise.all([loadCompanies(), loadMasterIndex(), searchYahoo(q)]);
  const { exact, close } = searchCompanies(companies, q);
  // BSE codes and ISINs are only in the small index
  const byCode = master
    .filter((m) => String(m.bseCode) === q || (m.isin || "").toLowerCase() === q.toLowerCase())
    .map((m) => ({ symbol: wantBse && m.bseTicker ? m.bseTicker : m.primaryTicker, name: m.name, exact: true }));

  // The same company on both exchanges is one choice: NSE, unless BSE was asked for
  const base = (s) => s.replace(/\.(NS|BO)$/, "");
  const results = [];
  for (const x of wantBse ? [...byCode, ...yahoo.filter((y) => y.symbol.endsWith(".BO")), ...exact] : [...byCode, ...exact, ...yahoo, ...close]) {
    const same = results.findIndex((r) => base(r.symbol) === base(x.symbol));
    if (same < 0) results.push(x);
    else if (!wantBse && results[same].symbol.endsWith(".BO") && x.symbol.endsWith(".NS")) results[same] = { ...x, exact: results[same].exact || x.exact };
  }
  return jsonResponse({ results: results.slice(0, 8).map((r) => ({ ...r, exchange: r.symbol.endsWith(".BO") ? "BSE" : "NSE" })) }, 200, 300);
};
