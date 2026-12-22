// "Check a stock": verdict, price range, accounts check, same-industry comparison, news.
import { chanceOfPrice, expectedReturn, goalComment, goalMultiple, judge, priceRange } from "./advice.js";
import { renderAnnualChart, renderQuarterlyChart } from "./charts.js";
import { NOT_CHECKED, oneTimeItem, quarterName } from "./redflags.js";
import { crore, errorBox, esc, flagList, getFullStock, loadJson, money, percent, riskBadge, safeUrl, saveJson, signed, ticker, timeText, times, tone, verdictBadge, applyQuote, callApi, isMarketHours } from "./util.js";

const RECENT_KEY = "iea_recent_v1";
export const recentStocks = () => loadJson(RECENT_KEY, []);

let current = null; // { stock, j }
let loadId = 0;
let newsLoading = false;
let goal = { pct: 20, months: 12, kind: "total" };
export const currentStock = () => current?.stock || null;

function remember(stock) {
  const rest = recentStocks().filter((r) => r.symbol !== stock.symbol);
  saveJson(RECENT_KEY, [{ symbol: stock.symbol, name: stock.name }, ...rest].slice(0, 8));
}

export function statusLine(meta) {
  if (meta.stale) return `<span class="status old">Old data from ${esc(timeText(meta.fetchedAt))}. ${esc(meta.staleReason || "")}</span>`;
  const open = meta.marketState ? meta.marketState === "REGULAR" : isMarketHours();
  return `<span class="status ${open ? "live" : ""}">${open ? "Live price" : "Market closed. Last price"}, ${esc(timeText(meta.quoteTime))}</span>`;
}

const RANGE_STEPS = [["1 month", 1 / 12], ["6 months", 0.5], ["1 year", 1], ["3 years", 3]];

function rangeCard(j) {
  const rows = RANGE_STEPS.map(([name, years]) => [name, priceRange(j, years)]);
  if (!rows[0][1]) {
    return `<section class="card"><h3>Where the price could go</h3><p class="soft">There is not enough price history for an estimate.</p></section>`;
  }
  const base = j.stock.price;
  const cell = (v) => `${money(v, 0)} <small class="${tone(v - base)}">${signed((v / base - 1) * 100, 0)}</small>`;
  const t = j.stock.analystTargets;
  return `<section class="card">
    <h3>Where the price could go</h3>
    <p class="soft">In 8 cases out of 10 the price should end between “Low” and “High”. Nobody can know the exact price.</p>
    <div class="scroll"><table class="table"><thead><tr><th>After</th><th class="n">Low</th><th class="n">Middle</th><th class="n">High</th></tr></thead>
    <tbody>${rows.map(([name, r]) => `<tr><td>${name}</td><td class="n">${cell(r.low)}</td><td class="n"><strong>${cell(r.likely)}</strong></td><td class="n">${cell(r.high)}</td></tr>`).join("")}</tbody></table></div>
    ${t?.count ? `<p class="soft">${t.count} analyst${t.count > 1 ? "s expect" : " expects"} ${money(t.mean, 0)} in a year on average (from ${money(t.low, 0)} to ${money(t.high, 0)}).</p>` : ""}
    <form class="goal-check" id="goalForm">
      <strong>Can it reach my goal?</strong>
      <div class="fields">
        <label>I want <span class="unit"><input name="pct" type="number" min="1" max="1000" step="any" required value="${goal.pct}" />%</span></label>
        <label>Counted <select name="kind"><option value="total"${goal.kind === "total" ? " selected" : ""}>in total</option><option value="cagr"${goal.kind === "cagr" ? " selected" : ""}>every year (CAGR)</option></select></label>
        <label>Within <span class="unit"><input name="months" type="number" min="1" max="120" step="1" required value="${goal.months}" />months</span></label>
      </div>
      <div id="goalAnswer" aria-live="polite">${goalAnswer(j)}</div>
    </form>
    <details><summary>How is this worked out?</summary><p>The width comes from how much this share has really moved in the past. The middle starts from ${esc(expectedReturn(j).basedOn.join(", "))}. We tested the method on up to 10 years of prices for 48 large Indian companies: 80% to 84% of prices ended inside the range. Surprises such as fraud, war or a big order can still push the price outside it.</p></details>
  </section>`;
}

function goalAnswer(j) {
  const target = j.stock.price * goalMultiple(goal);
  const chance = chanceOfPrice(j, target, goal.months / 12);
  if (chance === null) return "";
  return `<p><strong>About ${chance < 1 ? "less than 1" : chance}% chance.</strong> The price would have to reach ${money(target, 0)}. ${esc(goalComment(goal))}</p>`;
}

function accountsCard(j) {
  const { red, stock } = j;
  const table = (rows, nameOf) => `<div class="scroll"><table class="table"><thead><tr><th>Period</th><th class="n">Sales</th><th class="n">Reported profit</th><th class="n">Profit without one-time items</th><th class="n">Tax paid</th></tr></thead><tbody>${[...rows]
    .reverse()
    .map((r) => `<tr><td>${esc(nameOf(r))}</td><td class="n">${crore(r.revenueCr)}</td><td class="n ${r.netProfitCr < 0 ? "down" : ""}">${crore(r.netProfitCr)}</td><td class="n${oneTimeItem(r) ? " marked" : ""}">${crore(r.coreProfitCr)}</td><td class="n">${r.pretaxCr > 0 && r.taxCr !== null ? percent((r.taxCr / r.pretaxCr) * 100, 0) : "–"}</td></tr>`)
    .join("")}</tbody></table></div>`;
  const serious = red.high + red.medium;
  const summary = !red.checks
    ? "The accounts could not be loaded, so nothing was checked."
    : serious
      ? `We ran ${red.checks} checks and found ${serious} thing${serious > 1 ? "s" : ""} to look at.`
      : `We ran ${red.checks} checks and found nothing suspicious.`;
  return `<section class="card">
    <h3>Are the profits real?</h3>
    <p>${summary}</p>
    ${red.flags.length ? flagList(red.flags) : ""}
    ${red.notes.map((n) => `<p class="soft">${esc(n)}</p>`).join("")}
    ${stock.annualHistory?.length ? `<h4>Year by year</h4>${table(stock.annualHistory, (r) => r.period)}` : ""}
    ${stock.quarterlyHistory?.length ? `<h4>Latest quarters</h4>${table(stock.quarterlyHistory, (r) => quarterName(r.endDate))}` : ""}
    <div class="two charts"><div id="annualChart" class="chart"></div><div id="quarterChart" class="chart"></div></div>
    <p class="soft"><strong>Not checked, because no free data source has it:</strong> ${NOT_CHECKED.map((x) => x.toLowerCase()).join(", ")}. Look for these in the company's annual report${stock.symbol.endsWith(".NS") ? ` on <a href="https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(ticker(stock.symbol))}" target="_blank" rel="noopener">its NSE page</a>` : ""}.</p>
  </section>`;
}

const COMPARE = [
  ["Price ÷ yearly profit (P/E)", (s) => s.fundamentals.pe, times, "low"],
  ["Return on equity", (s) => s.fundamentals.roePct, percent, "high"],
  ["Sales growth, 1 year", (s) => s.fundamentals.revenueGrowthPct, signed, "high"],
  ["Profit kept from sales", (s) => s.annualHistory?.at(-1)?.netMarginPct, percent, "high"],
];

function peersCard(j) {
  const { stock } = j;
  const g = stock.peerGroup || {};
  const peers = stock.peersData || [];
  if (!peers.length) {
    const why = g.matchType === "failed" ? "The comparison could not be loaded just now. Try again in a minute."
      : g.label ? `We found no other listed company in the same business (${g.label}), so there is nothing fair to compare with.`
      : "We could not tell which business this company is in.";
    return `<section class="card"><h3>Compared with similar companies</h3><p class="soft">${esc(why)}</p></section>`;
  }
  const rows = [stock, ...peers];
  const best = COMPARE.map(([, get, , way]) => {
    const vals = rows.map(get).filter((v) => typeof v === "number" && (way === "high" || v > 0));
    return vals.length > 1 ? (way === "high" ? Math.max(...vals) : Math.min(...vals)) : null;
  });
  const intro = g.matchType === "business"
    ? `All of these are in the same business: <strong>${esc(g.label)}</strong>.`
    : `Closest in size within <strong>${esc(g.label)}</strong>, an industry label from Yahoo Finance. It is broad, so these may not be direct rivals.`;
  return `<section class="card">
    <h3>Compared with similar companies</h3><p class="soft">${intro} The best figure in each column is in green.</p>
    <div class="scroll"><table class="table"><thead><tr><th>Company</th><th class="n">Price</th><th class="n">Company value</th>${COMPARE.map((c) => `<th class="n">${c[0]}</th>`).join("")}<th>Our verdict</th></tr></thead><tbody>
    ${rows.map((s, i) => {
      const v = i === 0 ? j.verdict : judge(s).verdict;
      return `<tr${i === 0 ? ' class="self"' : ""}><td>${i === 0 ? `<strong>${esc(s.name)}</strong>` : `<a href="#/stock/${encodeURIComponent(s.symbol)}">${esc(s.name)}</a>`}</td><td class="n">${money(s.price)}</td><td class="n">${crore(s.marketCapCr)}</td>${COMPARE.map(([, get, fmt], k) => `<td class="n${best[k] !== null && get(s) === best[k] ? " up" : ""}">${fmt(get(s) ?? null)}</td>`).join("")}<td>${verdictBadge(v.key, v.label)}</td></tr>`;
    }).join("")}</tbody></table></div>
    ${g.missing?.length ? `<p class="soft">Could not load: ${esc(g.missing.map(ticker).join(", "))}.</p>` : ""}
  </section>`;
}

function newsCard(stock) {
  const items = stock.sentiment?.articles || [];
  if (stock.sentiment?.failed) {
    return `<section class="card"><h3>In the news</h3>${newsLoading
      ? '<p class="soft" role="status">Loading the news…</p>'
      : '<p class="soft">The news could not be loaded just now. This does not affect the verdict.</p><div class="actions"><button class="btn small" data-news>Try again</button></div>'}</section>`;
  }
  return `<section class="card"><h3>In the news</h3>${items.length
    ? `<ul class="news">${items.map((a) => {
        const url = safeUrl(a.url);
        return `<li>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(a.title)}</a>` : esc(a.title)}<small>${esc(a.source)}</small></li>`;
      }).join("")}</ul>`
    : '<p class="soft">No headlines about this company in the last 30 days.</p>'}</section>`;
}

function numbersCard(j) {
  const f = j.stock.fundamentals;
  const item = (name, value) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
  const marks = { true: "✓", false: "✗", null: "–" };
  return `<details class="card more"><summary><h3>All the numbers</h3></summary>
    <dl class="numbers">
      ${item("Company value", crore(j.stock.marketCapCr))}${item("Profit per share", money(f.eps))}${item("Book value per share", money(f.bvps))}
      ${item("Price ÷ profit (P/E)", times(f.pe))}${item("Price ÷ book value (P/B)", times(f.pb))}${item("Return on equity", percent(f.roePct))}
      ${item("Return on capital", percent(f.rocePct))}${item("Debt ÷ equity", f.debtToEquity ?? "–")}${item("Dividend a year", percent(f.dividendYieldPct))}
      ${item("One-year low", money(j.stock.low52W))}${item("One-year high", money(j.stock.high52W))}${item("Usual price swing a year", percent(j.stock.priceStats?.volatilityPct ?? null, 0))}
      ${item("Our fair value", money(j.fairValue, 0))}${item("Graham number", money(j.grahamNumber, 0))}${item("Total score", `${j.score} / 100`)}
    </dl>
    ${j.fairValueNote ? `<p class="soft">${esc(j.fairValueNote)}</p>` : ""}
    <h4>Business strength: ${j.quality.score} out of 10</h4>
    <ul class="checks">${j.quality.checks.map((c) => `<li class="${c.passed === null ? "" : c.passed ? "up" : "down"}"><span aria-hidden="true">${marks[c.passed]}</span> <strong>${esc(c.label)}</strong> <small>${esc(c.note)}</small></li>`).join("")}</ul>
    <h4>How the score is made</h4>
    <p class="soft">Business strength ${j.subScores.quality} (counts 35%), price against value ${j.subScores.valuation} (25%), growth ${j.subScores.growth} (20%), price trend ${j.subScores.trend} (15%), dividends ${j.subScores.dividends} (5%). Warnings in the accounts take points off. News is shown but not counted.</p>
  </details>`;
}

function draw(box) {
  const { stock, j } = current;
  const open = [...box.querySelectorAll("details")].map((d) => d.open);
  const m = stock.meta;
  box.innerHTML = `
    <header class="stock-head">
      <div><h2>${esc(stock.name)}</h2><p class="soft">${esc(ticker(stock.symbol))} · ${esc(m.exchange)}${stock.peerGroup?.label ? ` · ${esc(stock.peerGroup.label)}` : ""}</p></div>
      <div class="price"><strong>${money(stock.price)}</strong> <span class="${tone(stock.changePct)}">${signed(stock.changePct, 2)} today</span>${statusLine(m)}</div>
    </header>
    ${m.missing?.length ? `<div class="notice">Not available right now: ${esc(m.missing.join(", "))}. The verdict may change when it loads.</div>` : ""}
    <section class="card verdict-card">
      <div class="verdict-top">${verdictBadge(j.verdict.key, j.verdict.label, true)}<div><p class="lead">${esc(j.verdict.meaning)}</p><p>${riskBadge(j.risk)} ${j.risk.why.length ? `<span class="soft">${esc(j.risk.why.join(". "))}.</span>` : '<span class="soft">No large debt, losses or unusual price swings.</span>'}</p></div></div>
      <div class="two">
        <div><h4>Good points</h4><ul class="points good">${j.reasons.good.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>None stand out</li>"}</ul></div>
        <div><h4>Weak points</h4><ul class="points weak">${j.reasons.bad.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>None stand out</li>"}</ul></div>
      </div>
      <div class="actions"><a class="btn primary" href="#/portfolio?add=${encodeURIComponent(stock.symbol)}">Add to my portfolio</a><a class="btn" href="#/reports?symbol=${encodeURIComponent(stock.symbol)}">Download report</a></div>
    </section>
    ${rangeCard(j)}${accountsCard(j)}${peersCard(j)}${newsCard(stock)}${numbersCard(j)}`;
  box.querySelectorAll("details").forEach((d, i) => (d.open = Boolean(open[i])));
  box.querySelector("[data-news]")?.addEventListener("click", () => loadNews(box));
  const a = box.querySelector("#annualChart");
  const q = box.querySelector("#quarterChart");
  if (a) renderAnnualChart(a, stock.annualHistory.filter((r) => r.endDate >= (stock.comparableFrom || "")), "combo");
  if (q) renderQuarterlyChart(q, stock.quarterlyHistory, "combo");
  box.querySelector("#goalForm")?.addEventListener("submit", (e) => e.preventDefault());
  box.querySelector("#goalForm")?.addEventListener("input", (e) => {
    const form = e.currentTarget;
    if (!form.checkValidity()) return;
    goal = { pct: Number(form.pct.value), months: Number(form.months.value), kind: form.kind.value };
    box.querySelector("#goalAnswer").innerHTML = goalAnswer(current.j);
  });
}

const typing = (box) => box.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);

/** Second chance for headlines that failed to load with the rest of the page. */
async function loadNews(box) {
  const mine = loadId;
  newsLoading = true;
  if (!typing(box)) draw(box);
  const news = await callApi(`news?symbol=${encodeURIComponent(current.stock.symbol)}`).catch(() => null);
  if (mine !== loadId || !current) return;
  newsLoading = false;
  if (news) current.stock = { ...current.stock, sentiment: news };
  // While the reader is typing a goal, the next price refresh shows the news instead
  if (!typing(box)) draw(box);
}

export async function showStock(box, symbol) {
  const mine = ++loadId;
  if (current?.stock.symbol !== symbol) {
    current = null;
    box.innerHTML = `<div class="loading" role="status">Loading ${esc(ticker(symbol))}…</div>`;
  }
  try {
    const stock = await getFullStock(symbol);
    if (mine !== loadId) return;
    current = { stock, j: judge(stock) };
    remember(stock);
    newsLoading = false;
    draw(box);
    if (stock.sentiment?.failed) setTimeout(() => mine === loadId && current && loadNews(box), 3000);
  } catch (err) {
    if (mine !== loadId) return;
    current = null;
    box.innerHTML = errorBox(`Could not load ${ticker(symbol)}`, err.message);
    box.querySelector("[data-retry]").addEventListener("click", () => showStock(box, symbol));
  }
}

export function clearStock(box) {
  loadId += 1;
  current = null;
  box.innerHTML = "";
}

/** New prices for what is on screen. Skipped while the reader is typing in the goal boxes. */
export async function refreshStock(box) {
  if (!current || typing(box)) return;
  const mine = loadId;
  const { stock } = current;
  let next;
  try {
    const symbols = [stock.symbol, ...(stock.peersData || []).map((p) => p.symbol)];
    const { quotes } = await callApi(`quotes?symbols=${encodeURIComponent(symbols.join(","))}`);
    if (!quotes[stock.symbol]) return;
    next = applyQuote(stock, quotes[stock.symbol]);
    next.peersData = (stock.peersData || []).map((p) => applyQuote(p, quotes[p.symbol]));
  } catch (err) {
    next = { ...stock, meta: { ...stock.meta, stale: true, staleReason: err.message } };
  }
  if (mine !== loadId) return;
  next.sentiment = current.stock.sentiment; // may have loaded while the prices were on their way
  current = { stock: next, j: judge(next) };
  draw(box);
}
