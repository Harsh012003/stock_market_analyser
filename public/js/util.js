// Formatting, browser storage and live data shared by every page.
export const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function safeUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

const has = (v) => typeof v === "number" && Number.isFinite(v);
export const money = (v, d = 2) =>
  has(v) ? `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: d })}` : "–";
export const crore = (v) => (has(v) ? `${money(v, Math.abs(v) < 10 ? 1 : 0)} Cr` : "–");
export const percent = (v, d = 1) => (has(v) ? `${v.toFixed(d)}%` : "–");
export const signed = (v, d = 1) => (has(v) ? `${v > 0 ? "+" : ""}${v.toFixed(d)}%` : "–");
export const times = (v) => (has(v) ? v.toFixed(1) : "–");
export const tone = (v) => (!has(v) || v === 0 ? "" : v > 0 ? "up" : "down");
export const ticker = (symbol) => String(symbol || "").replace(/\.(NS|BO)$/i, "");
export const dateText = (iso) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "Not announced";
export const timeText = (iso) =>
  iso ? `${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} IST` : "unknown time";
export const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
/** Returns false when the browser refuses to save (private mode, storage full). */
export function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Calls a Netlify function. Throws an Error that says what actually went wrong. */
export async function callApi(pathAndQuery, timeoutMs = 12000) {
  let res;
  try {
    res = await fetch(`/.netlify/functions/${pathAndQuery}`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "The live data server took too long to reply." : "Could not reach the live data server.");
  }
  if (!(res.headers.get("content-type") || "").includes("json")) {
    throw new Error("The live data functions are not running here. Deploy the site on Netlify, or start it with `netlify dev`.");
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || json.error || `HTTP ${res.status}`);
  return json;
}

// ---------- Stocks ----------
const CACHE_KEY = "iea_stocks_v4";
const KEEP = 80;
const FRESH_MS = 6 * 3600 * 1000; // company accounts; prices are always refreshed

const readCache = () => loadJson(CACHE_KEY, {});
function remember(stocks) {
  const all = { ...readCache() };
  for (const s of stocks) all[s.symbol] = { savedAt: Date.now(), data: s };
  const newest = Object.entries(all).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, KEEP);
  saveJson(CACHE_KEY, Object.fromEntries(newest));
}

/** Puts a newer live price on a stock and updates the ratios that depend on it. */
export function applyQuote(stock, q) {
  if (!stock || !q?.price) return stock;
  const f = { ...stock.fundamentals };
  if (f.eps > 0) f.pe = Number((q.price / f.eps).toFixed(2));
  if (f.bvps > 0) f.pb = Number((q.price / f.bvps).toFixed(2));
  return {
    ...stock,
    price: q.price, previousClose: q.previousClose, changePct: q.changePct,
    high52W: q.high52W ?? stock.high52W, low52W: q.low52W ?? stock.low52W, marketCapCr: q.marketCapCr ?? stock.marketCapCr,
    fundamentals: f,
    meta: { ...stock.meta, stale: false, quoteTime: q.quoteTime, marketState: q.marketState, fetchedAt: new Date().toISOString() },
  };
}

/** One stock with news and peers. Falls back only to real data fetched earlier, marked as old. */
export async function getFullStock(symbol) {
  try {
    const live = await callApi(`analyze?symbol=${encodeURIComponent(symbol)}`);
    if (!live.price) throw new Error("No live price returned.");
    remember([live]);
    return live;
  } catch (err) {
    const old = readCache()[symbol]?.data;
    if (old?.price) return { ...old, meta: { ...old.meta, stale: true, staleReason: err.message } };
    throw err;
  }
}

/** Many stocks without news or peers. Calls onStock(symbol, stock | null, error) as each arrives. */
export async function getManyStocks(symbols, onStock) {
  const list = [...new Set(symbols)];
  const cache = readCache();
  let quotes = {};
  for (let i = 0; i < list.length; i += 60) {
    const part = list.slice(i, i + 60);
    try {
      quotes = { ...quotes, ...(await callApi(`quotes?symbols=${encodeURIComponent(part.join(","))}`)).quotes };
    } catch {
      // each stock is still tried on its own below
    }
  }
  const got = [];
  const need = [];
  for (const s of list) {
    const c = cache[s];
    if (c && Date.now() - c.savedAt < FRESH_MS && !c.data.meta?.missing?.length && quotes[s]) onStock(s, applyQuote(c.data, quotes[s]));
    else need.push(s);
  }
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let s = need.shift(); s; s = need.shift()) {
        try {
          const stock = await callApi(`analyze?symbol=${encodeURIComponent(s)}&lite=1`);
          got.push(stock);
          onStock(s, stock);
        } catch (err) {
          const old = cache[s]?.data;
          onStock(s, old?.price ? { ...old, meta: { ...old.meta, stale: true, staleReason: err.message } } : null, err.message);
        }
      }
    })
  );
  if (got.length) remember(got);
}

/** NSE hours: 09:15 to 15:30 IST on weekdays, with a few minutes either side. */
export function isMarketHours(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5 && mins >= 550 && mins <= 940;
}

// ---------- Small shared pieces ----------
let masterPromise = null;
export function loadMaster() {
  masterPromise ||= fetch("/data/nse_bse_master.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
  return masterPromise;
}

export const verdictBadge = (key, label, big = false) => `<span class="verdict v-${esc(key)}${big ? " big" : ""}">${esc(label)}</span>`;
export const riskBadge = (risk) => `<span class="risk r-${risk.level}">${esc(risk.label)}</span>`;
const FLAG_NAMES = { high: "Serious", medium: "Check this", info: "Good to know" };
export const flagList = (flags) =>
  `<ul class="flags">${flags.map((f) => `<li class="flag f-${f.severity}"><span class="flag-tag">${FLAG_NAMES[f.severity]}</span><div><strong>${esc(f.title)}</strong><p>${esc(f.detail)}</p></div></li>`).join("")}</ul>`;
export const errorBox = (title, message, retry = true) =>
  `<div class="notice bad" role="alert"><div><strong>${esc(title)}</strong><p>${esc(message)}</p></div>${retry ? '<button class="btn" data-retry>Try again</button>' : ""}</div>`;
