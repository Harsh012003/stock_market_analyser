// "My Portfolio": holdings, goals, and what to do with each one.
import { adviseHolding, goalComment, judge } from "./advice.js";
import { cleanHolding, loadHoldings, saveHoldings, totals, weightOf } from "./portfolio.js";
import { attachStockSearch } from "./search.js";
import { statusLine } from "./view-stock.js";
import { dateText, esc, getManyStocks, loadMaster, money, riskBadge, signed, ticker, todayIst, tone, verdictBadge } from "./util.js";

let stocks = {};
let failed = {};
let loading = false;
let run = 0;
let formFor = null; // null: closed, {}: new, holding: editing
let message = "";

const goalText = (g) => {
  const time = g.months % 12 === 0 ? `${g.months / 12} year${g.months === 12 ? "" : "s"}` : `${g.months} month${g.months === 1 ? "" : "s"}`;
  return g.kind === "cagr" ? `${g.pct}% every year for ${time}` : `${g.pct}% in ${time}`;
};
const ACTION_STYLE = { buy: "buy", hold: "hold", profit: "accumulate", reduce: "reduce", sell: "sell", unknown: "unknown" };

export function portfolioRows() {
  const holdings = loadHoldings();
  const t = totals(holdings, stocks);
  return {
    holdings, t,
    rows: holdings.map((h) => {
      const stock = stocks[h.symbol];
      if (!stock?.price) return { h, stock: null };
      const j = judge(stock);
      const weightPct = weightOf(h.symbol, holdings, stocks, t.value);
      return { h, stock, j, weightPct, advice: adviseHolding(h, j, { weightPct: holdings.length > 1 ? weightPct : 0 }), goal: goalText(h.goal) };
    }),
  };
}

function holdingCard({ h, stock, j, advice, weightPct }) {
  const buttons = `<div class="actions"><button class="btn small" data-edit="${esc(h.id)}">Edit</button><button class="btn small" data-remove="${esc(h.id)}">Remove</button></div>`;
  if (!stock) {
    return `<article class="card holding"><h3>${esc(h.name)}</h3><p class="soft">${failed[h.symbol] ? `Price not available: ${esc(failed[h.symbol])}` : "Loading price…"}</p>${buttons}</article>`;
  }
  const cost = h.qty * h.avgPrice;
  const value = h.qty * stock.price;
  const span = advice.goalPrice - h.avgPrice;
  const progress = Math.max(0, Math.min(100, ((stock.price - h.avgPrice) / span) * 100));
  return `<article class="card holding">
    <div class="holding-top">
      <div><h3><a href="#/stock/${encodeURIComponent(h.symbol)}">${esc(h.name)}</a></h3><p class="soft">${h.qty.toLocaleString("en-IN")} shares bought at ${money(h.avgPrice)} on ${dateText(h.buyDate)}${weightPct >= 1 ? ` · ${Math.round(weightPct)}% of your portfolio` : ""}</p></div>
      ${verdictBadge(ACTION_STYLE[advice.action], advice.label, true)}
    </div>
    <div class="facts">
      <div><small>Price now</small><strong>${money(stock.price)}</strong><span class="${tone(stock.changePct)}">${signed(stock.changePct, 2)} today</span></div>
      <div><small>Worth now</small><strong>${money(value, 0)}</strong><span class="soft">paid ${money(cost, 0)}</span></div>
      <div><small>Profit or loss</small><strong class="${tone(value - cost)}">${money(value - cost, 0)}</strong><span class="${tone(value - cost)}">${signed((value / cost - 1) * 100)}</span></div>
      <div><small>Risk</small>${riskBadge(j.risk)}</div>
    </div>
    <div class="goal"><div class="goal-line"><span>Goal: <strong>${goalText(h.goal)}</strong>, by ${dateText(advice.endsAt)}</span><span>${money(advice.goalPrice, 0)}</span></div>
      <div class="bar" role="progressbar" aria-label="Progress to goal" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress)}"><i style="width:${progress}%"></i></div></div>
    <ul class="points">${advice.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    ${stock.meta?.stale ? `<p>${statusLine(stock.meta)}</p>` : ""}
    ${buttons}
  </article>`;
}

function formCard(h) {
  const g = h.goal || { pct: 15, months: 36, kind: "cagr" };
  const long = g.kind === "cagr";
  const inYears = long && g.months % 12 === 0;
  return `<form class="card" id="holdingForm" novalidate>
    <h3>${h.id ? "Edit holding" : "Add a stock you own"}</h3>
    <div class="fields">
      <div class="field wide"><label for="hStock">Stock</label><div class="search-wrap"><input id="hStock" type="text" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="hStockList" placeholder="Type a company name" value="${esc(h.name || "")}" data-symbol="${esc(h.symbol || "")}" /><ul id="hStockList" class="suggest" role="listbox" hidden></ul></div></div>
      <div class="field"><label for="hQty">Number of shares</label><input id="hQty" type="number" min="0" step="any" value="${h.qty ?? ""}" /></div>
      <div class="field"><label for="hPrice">Price you paid per share (₹)</label><input id="hPrice" type="number" min="0" step="any" value="${h.avgPrice ?? ""}" /></div>
      <div class="field"><label for="hDate">Date you bought</label><input id="hDate" type="date" max="${todayIst()}" value="${esc(h.buyDate || todayIst())}" /></div>
    </div>
    <fieldset><legend>Your goal</legend>
      <div class="choice"><label><input type="radio" name="kind" value="total"${long ? "" : " checked"} /> Short term<small>for example 20% in 1 month</small></label><label><input type="radio" name="kind" value="cagr"${long ? " checked" : ""} /> Long term<small>for example 30% every year for 3 years</small></label></div>
      <div class="fields">
        <div class="field"><label for="hPct" id="hPctLabel"></label><input id="hPct" type="number" min="0" step="any" value="${g.pct}" /></div>
        <div class="field"><label for="hTime" id="hTimeLabel"></label><input id="hTime" type="number" min="0" step="any" value="${inYears ? g.months / 12 : long ? Number((g.months / 12).toFixed(2)) : g.months}" /></div>
      </div>
      <p class="soft" id="goalHint" aria-live="polite"></p>
    </fieldset>
    <p class="form-error" id="formError" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-cancel>Cancel</button></div>
  </form>`;
}

function wireForm(box) {
  const form = box.querySelector("#holdingForm");
  if (!form) return;
  const $ = (id) => form.querySelector(`#${id}`);
  const stockInput = $("hStock");
  const readGoal = () => {
    const kind = form.elements.kind.value;
    return { kind, pct: Number($("hPct").value), months: Math.round(Number($("hTime").value) * (kind === "cagr" ? 12 : 1)) };
  };
  const hint = () => {
    const g = readGoal();
    $("hPctLabel").textContent = g.kind === "cagr" ? "Return you want every year (%)" : "Return you want in total (%)";
    $("hTimeLabel").textContent = g.kind === "cagr" ? "For how many years" : "Within how many months";
    $("goalHint").textContent = g.pct > 0 && g.months > 0 ? goalComment(g) : "";
  };
  hint();
  form.addEventListener("input", hint);
  form.addEventListener("change", (e) => {
    if (e.target.name !== "kind") return;
    $("hPct").value = e.target.value === "cagr" ? 15 : 10;
    $("hTime").value = e.target.value === "cagr" ? 3 : 6;
    hint();
  });
  stockInput.addEventListener("input", () => (stockInput.dataset.symbol = ""));
  attachStockSearch(stockInput, $("hStockList"), (x) => {
    stockInput.value = x.name;
    stockInput.dataset.symbol = x.symbol;
    $("hQty").focus();
  });
  form.querySelector("[data-cancel]").addEventListener("click", () => {
    formFor = null;
    draw(box);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const goal = readGoal();
    const raw = { ...formFor, symbol: stockInput.dataset.symbol, name: stockInput.value.trim(), qty: $("hQty").value, avgPrice: $("hPrice").value, buyDate: $("hDate").value, goal };
    const problem = !raw.symbol ? "Pick the stock from the list that appears while you type."
      : !(Number(raw.qty) > 0) ? "Enter how many shares you own."
      : !(Number(raw.avgPrice) > 0) ? "Enter the price you paid per share."
      : !raw.buyDate || raw.buyDate > todayIst() ? "Enter the date you bought. It can't be in the future."
      : !(goal.pct > 0 && goal.pct <= 1000) ? "Enter a goal between 1% and 1000%."
      : !(goal.months >= 1 && goal.months <= 480) ? "Enter a time between 1 month and 40 years." : "";
    if (problem) return void ($("formError").textContent = problem);
    const holding = cleanHolding(raw);
    if (!holding) return void ($("formError").textContent = "Please check the details above.");
    const list = loadHoldings();
    const at = list.findIndex((x) => x.id === holding.id);
    if (at >= 0) list[at] = holding;
    else list.push(holding);
    if (!saveHoldings(list)) return void ($("formError").textContent = "This browser would not save it. Private browsing or full storage can cause this.");
    formFor = null;
    message = "";
    showPortfolio(box);
  });
  if (!formFor.id && !formFor.symbol) stockInput.focus();
}

function draw(box) {
  const { holdings, rows, t } = portfolioRows();
  const waiting = holdings.filter((h) => !stocks[h.symbol] && !failed[h.symbol]).length;
  const tile = (name, value, extra = "", cls = "") => `<div class="tile"><small>${name}</small><strong class="${cls}">${value}</strong>${extra}</div>`;
  box.innerHTML = `
    <div class="page-head"><div><h2>My Portfolio</h2><p class="soft">Add what you own and your goal. We tell you whether to buy more, hold or sell.</p></div>${formFor ? "" : '<button class="btn primary" data-add>Add a stock</button>'}</div>
    ${message ? `<div class="notice" role="status">${esc(message)}</div>` : ""}
    ${formFor ? formCard(formFor) : ""}
    ${holdings.length ? `<section class="tiles">
      ${tile("You paid", money(t.invested, 0))}${tile("Worth now", money(t.value, 0))}
      ${tile("Profit or loss", money(t.profit, 0), `<span class="${tone(t.profit)}">${signed(t.profitPct)}</span>`, tone(t.profit))}${tile("Change today", money(t.today, 0), "", tone(t.today))}
    </section>
    ${loading && waiting ? `<p class="soft" role="status">Loading ${waiting} of ${holdings.length}…</p>` : t.missing.length ? `<div class="notice">Not counted in the totals, because the price did not load: ${esc(t.missing.join(", "))}.</div>` : ""}
    ${rows.map(holdingCard).join("")}`
    : formFor ? "" : `<section class="card empty"><h3>No stocks yet</h3><p>Add your first stock to see your profit, how close you are to your goal, and what to do next.</p><button class="btn primary" data-add>Add a stock</button></section>`}
    <p class="soft">Your portfolio is saved only in this browser. It is not sent anywhere or shared, and clearing browser data deletes it. ${holdings.length ? '<button class="link" data-backup>Save a backup</button> · ' : ""}<button class="link" data-restore>Load a backup</button><input type="file" id="backupFile" accept="application/json,.json" hidden /></p>`;

  box.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => ((formFor = {}), draw(box))));
  box.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
    formFor = loadHoldings().find((h) => h.id === b.dataset.edit) || null;
    draw(box);
    box.querySelector("#holdingForm")?.scrollIntoView({ block: "center" });
  }));
  box.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", () => {
    const list = loadHoldings();
    const h = list.find((x) => x.id === b.dataset.remove);
    if (!h || !confirm(`Remove ${h.name} from your portfolio?`)) return;
    saveHoldings(list.filter((x) => x.id !== h.id));
    if (formFor?.id === h.id) formFor = null;
    draw(box);
  }));
  box.querySelector("[data-backup]")?.addEventListener("click", () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ portfolio: loadHoldings() }, null, 2)], { type: "application/json" }));
    a.download = `my-portfolio-${todayIst()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const file = box.querySelector("#backupFile");
  box.querySelector("[data-restore]").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    let found = [];
    try {
      const raw = JSON.parse(await file.files[0].text());
      found = (Array.isArray(raw?.portfolio) ? raw.portfolio : []).map(cleanHolding).filter(Boolean);
    } catch {
      // handled by the empty check
    }
    if (found.length) {
      const have = loadHoldings();
      const fresh = found.filter((h) => !have.some((x) => x.id === h.id));
      message = saveHoldings([...have, ...fresh]) ? `Added ${fresh.length} holding${fresh.length === 1 ? "" : "s"} from the backup.` : "This browser would not save the backup.";
    } else message = "That file is not a portfolio backup from this site.";
    showPortfolio(box);
  });
  wireForm(box);
}

/** Loads prices for every holding. Used by this page and by the portfolio report. */
export async function loadPortfolio(onChange = () => {}) {
  const mine = ++run;
  const symbols = loadHoldings().map((h) => h.symbol);
  failed = {};
  loading = symbols.length > 0;
  if (loading) {
    await getManyStocks(symbols, (symbol, stock, error) => {
      if (mine !== run) return;
      if (stock) stocks = { ...stocks, [symbol]: stock };
      else failed[symbol] = error;
      onChange();
    });
  }
  if (mine === run) {
    loading = false;
    onChange();
  }
}

export async function showPortfolio(box, add) {
  if (add) {
    const m = (await loadMaster()).find((x) => x.primaryTicker === add || x.bseTicker === add);
    formFor = { symbol: add, name: stocks[add]?.name || m?.name || ticker(add) };
  }
  draw(box);
  await loadPortfolio(() => {
    // Don't wipe a half-filled form when a price arrives
    if (!formFor && !box.hidden) draw(box);
  });
}

export function refreshPortfolio(box) {
  if (!formFor && !box.contains(document.activeElement)) return loadPortfolio(() => !formFor && !box.hidden && draw(box));
}
