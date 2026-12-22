// "Stock list": well-known companies with their verdicts, to browse and filter.
import { judge } from "./advice.js";
import { esc, getManyStocks, loadMaster, money, percent, riskBadge, signed, times, tone, verdictBadge } from "./util.js";

let master = [];
let rows = {}; // symbol -> { stock, j } | { error }
let started = false;
let busy = false;
let filter = { industry: "", verdict: "" };
let sort = { key: "score", dir: -1 };

const COLUMNS = [
  ["name", "Company", (r) => r.name], ["industry", "Business", (r) => r.industry], ["price", "Price", (r) => r.stock?.price, true],
  ["change", "Today", (r) => r.stock?.changePct, true], ["score", "Verdict", (r) => r.j?.score], ["risk", "Risk", (r) => r.j?.risk.score],
  ["pe", "P/E", (r) => r.stock?.fundamentals.pe, true], ["roe", "Return on equity", (r) => r.stock?.fundamentals.roePct, true],
];

function draw(box) {
  const all = master.map((m) => ({ symbol: m.primaryTicker, name: m.name, industry: m.basicIndustry, ...rows[m.primaryTicker] }));
  const get = COLUMNS.find((c) => c[0] === sort.key)[2];
  const shown = all
    .filter((r) => (!filter.industry || r.industry === filter.industry) && (!filter.verdict || r.j?.verdict.key === filter.verdict))
    .sort((a, b) => {
      const [x, y] = [get(a), get(b)];
      if (x == null || y == null) return (x == null) - (y == null);
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * sort.dir;
    });
  const done = all.filter((r) => r.stock || r.error).length;
  const option = (v, name, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(name)}</option>`;
  const focus = document.activeElement?.dataset?.keep;
  box.innerHTML = `
    <div class="page-head"><div><h2>Stock list</h2><p class="soft">${master.length} well-known companies. For any other NSE or BSE company, use “Check a stock”.</p></div></div>
    <div class="fields filters">
      <label>Business <select data-keep="industry">${option("", "All", filter.industry)}${[...new Set(master.map((m) => m.basicIndustry))].sort().map((x) => option(x, x, filter.industry)).join("")}</select></label>
      <label>Verdict <select data-keep="verdict">${[["", "All"], ["buy", "Buy"], ["accumulate", "Accumulate"], ["hold", "Hold"], ["reduce", "Reduce"], ["sell", "Sell"]].map(([v, n]) => option(v, n, filter.verdict)).join("")}</select></label>
      <span class="soft" role="status">${busy ? `Loading ${done} of ${master.length}…` : `${shown.length} shown`}</span>
    </div>
    <div class="card scroll"><table class="table"><thead><tr>${COLUMNS.map(([k, name, , n]) => `<th class="${n ? "n" : ""}" aria-sort="${sort.key === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}"><button data-keep="sort-${k}" data-sort="${k}">${name}${sort.key === k ? (sort.dir > 0 ? " ↑" : " ↓") : ""}</button></th>`).join("")}</tr></thead>
    <tbody>${shown.map((r) => `<tr><td><a href="#/stock/${encodeURIComponent(r.symbol)}">${esc(r.name)}</a></td><td>${esc(r.industry)}</td>${r.stock
      ? `<td class="n">${money(r.stock.price)}${r.stock.meta.stale ? " <small>old</small>" : ""}</td><td class="n ${tone(r.stock.changePct)}">${signed(r.stock.changePct)}</td><td>${verdictBadge(r.j.verdict.key, r.j.verdict.label)}</td><td>${riskBadge(r.j.risk)}</td><td class="n">${times(r.stock.fundamentals.pe)}</td><td class="n">${percent(r.stock.fundamentals.roePct)}</td>`
      : `<td colspan="6" class="soft">${r.error ? `Not available: ${esc(r.error)}` : "Loading…"}</td>`}</tr>`).join("") || '<tr><td colspan="8" class="soft">No company matches.</td></tr>'}</tbody></table></div>`;
  box.querySelectorAll("select").forEach((s) => s.addEventListener("change", () => ((filter[s.dataset.keep] = s.value), draw(box))));
  box.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
    sort = { key: b.dataset.sort, dir: sort.key === b.dataset.sort ? -sort.dir : ["name", "industry", "pe"].includes(b.dataset.sort) ? 1 : -1 };
    draw(box);
  }));
  if (focus) box.querySelector(`[data-keep="${focus}"]`)?.focus();
}

export async function loadList(box) {
  if (busy) return;
  busy = true;
  let last = 0;
  await getManyStocks(master.map((m) => m.primaryTicker), (symbol, stock, error) => {
    if (stock) rows[symbol] = { stock, j: judge(stock) };
    else if (!rows[symbol]?.stock) rows[symbol] = { error };
    if (!box.hidden && Date.now() - last > 400 && document.activeElement?.tagName !== "SELECT") {
      last = Date.now();
      draw(box);
    }
  });
  busy = false;
  if (!box.hidden && document.activeElement?.tagName !== "SELECT") draw(box);
}

export async function showList(box) {
  master = await loadMaster();
  if (!started) {
    started = true;
    loadList(box);
  }
  draw(box);
}
