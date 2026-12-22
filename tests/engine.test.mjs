import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { analyzeStock, computeGrahamNumber, computeIntrinsicDcf, computeMarginOfSafety, profitGrowth, searchMasterUniverse } from "../public/js/engine.js";
import { adviseHolding, chanceOfPrice, goalMultiple, judge, priceRange } from "../public/js/advice.js";
import { findRedFlags, oneTimeItem } from "../public/js/redflags.js";
import { analyzeIpo, parseFinancials } from "../public/js/ipo.js";
import { cleanHolding, totals, weightOf } from "../public/js/portfolio.js";
import { portfolioReport, stockReport, toCsv, toHtml } from "../public/js/report-data.js";
import { DETAIL } from "./fixtures/fake-ipoguru.mjs";
import { company, year } from "./fixtures/company.mjs";

const master = JSON.parse(fs.readFileSync(new URL("../public/data/nse_bse_master.json", import.meta.url), "utf-8"));
const titles = (stock) => findRedFlags(stock).flags.map((f) => `${f.severity}: ${f.title}`).join(" | ");

test("Graham number and upside", () => {
  assert.equal(computeGrahamNumber(-10, 200), null);
  assert.ok(Math.abs(computeGrahamNumber(24.8, 41.5) - Math.sqrt(22.5 * 24.8 * 41.5)) < 0.05);
  assert.equal(computeMarginOfSafety(1000, 800), 25);
  assert.equal(computeMarginOfSafety(null, 800), null);
});

test("banks are valued on book value, not cash flow", () => {
  const dcf = computeIntrinsicDcf(company({ sector: "Banks", fundamentals: { bvps: 300, roePct: 17 } }));
  assert.equal(dcf.method, "2-Stage Excess Return (Bank/NBFC)");
  assert.ok(dcf.value > 300);
});

test("a fair value far from the market price is ignored, and says so", () => {
  const a = analyzeStock(company({ price: 20 }));
  assert.equal(a.fairValue, null);
  assert.match(a.fairValueNote, /ignored/);
});

test("search finds BSE codes and old names", () => {
  assert.equal(searchMasterUniverse("500325", master)[0].symbol, "RELIANCE.BO");
  assert.equal(searchMasterUniverse("Zomato", master)[0].symbol, "ETERNAL.NS");
});

test("one-time income is flagged and does not count as growth", () => {
  const s = company({ annualHistory: [year(2024, { netProfitCr: 100, coreProfitCr: 100 }), year(2025, { netProfitCr: 100, coreProfitCr: 100 }), year(2026, { netProfitCr: 200, coreProfitCr: 90 })] });
  assert.match(titles(s), /high: FY26: profit was lifted by one-time income/);
  assert.match(titles(s), /high: Profit growth disappears/);
  assert.ok(profitGrowth(s).pct < 0);
  assert.equal(oneTimeItem({ netProfitCr: 100, coreProfitCr: 95 }), null);
});

test("a one-time cost is explained, not held against the company; a repeating one is", () => {
  const one = company({ annualHistory: [year(2025), year(2026, { netProfitCr: 60, coreProfitCr: 110 })] });
  assert.match(titles(one), /info: FY26: profit was pulled down/);
  const hit = { netProfitCr: 60, coreProfitCr: 110 };
  assert.match(titles(company({ annualHistory: [year(2024, hit), year(2025, hit), year(2026, hit)] })), /medium: "One-time" costs keep coming back/);
});

test("profit without cash is flagged, except where a lending arm explains it", () => {
  const rows = [2024, 2025, 2026].map((y) => year(y, { operatingCashCr: -50 }));
  assert.match(titles(company({ annualHistory: rows })), /high: Profit is not turning into cash/);
  const mm = findRedFlags(company({ symbol: "M&M.NS", annualHistory: rows }));
  assert.equal(mm.flags.length, 0);
  assert.match(mm.notes[0], /lending business/);
});

test("years before a demerger are not compared", () => {
  const s = company({ comparableFrom: "2025-03-31", annualHistory: [year(2024, { revenueCr: 9000, netProfitCr: 900, coreProfitCr: 900 }), year(2025), year(2026)] });
  assert.equal(profitGrowth(s).years, 1);
  assert.equal(findRedFlags(s).flags.length, 0);
});

test("missing accounts give no verdict and no clean bill of health", () => {
  const j = judge(company({ annualHistory: [], quarterlyHistory: [], fundamentals: { roePct: null } }));
  assert.equal(j.verdict.key, "unknown");
  assert.equal(j.red.checks, 0);
});

test("a strong company scores above a weak one", () => {
  const good = judge(company());
  const weak = judge(company({ fundamentals: { roePct: 2, rocePct: 3, debtToEquity: 3, fcfCr: -10, revenueGrowthPct: -20 }, priceStats: { volatilityPct: 60, average40w: 1500 } }));
  assert.ok(["buy", "accumulate"].includes(good.verdict.key));
  assert.ok(["reduce", "sell"].includes(weak.verdict.key));
  assert.equal(weak.risk.level, "high");
});

test("price range widens with time and agrees with the chance of a goal", () => {
  const j = judge(company());
  const [m, y] = [priceRange(j, 1 / 12), priceRange(j, 1)];
  assert.ok(m.low < 1000 && m.high > 1000 && y.high - y.low > m.high - m.low);
  assert.ok(Math.abs(chanceOfPrice(j, y.high, 1) - 10) <= 1);
  assert.ok(Math.abs(chanceOfPrice(j, y.low, 1) - 90) <= 1);
  assert.equal(priceRange(judge(company({ priceStats: null })), 1), null);
});

const holding = (o = {}) => ({ symbol: "GOOD.NS", name: "Good", qty: 10, avgPrice: 1000, buyDate: "2026-12-01", goal: { pct: 30, months: 36, kind: "cagr" }, ...o });
const now = Date.parse("2026-12-22");

test("goals: 30% a year for 3 years is 2.2 times, 20% in total is 1.2 times", () => {
  assert.ok(Math.abs(goalMultiple({ pct: 30, months: 36, kind: "cagr" }) - 2.197) < 0.001);
  assert.equal(goalMultiple({ pct: 20, months: 1, kind: "total" }), 1.2);
});

test("advice follows both the company and the goal", () => {
  const good = judge(company());
  const at = (h, j = good, o = {}) => adviseHolding(holding(h), j, { now, ...o });
  assert.equal(at({ goal: { pct: 8, months: 12, kind: "total" } }).action, "buy");
  assert.equal(at({ goal: { pct: 8, months: 12, kind: "total" } }, good, { weightPct: 60 }).action, "hold");
  assert.equal(at({ goal: { pct: 20, months: 1, kind: "total" } }).action, "hold");
  assert.equal(at({ avgPrice: 500, goal: { pct: 20, months: 6, kind: "total" } }).action, "profit");
  const late = at({ buyDate: "2025-01-01", goal: { pct: 50, months: 6, kind: "total" } });
  assert.ok(late.late && late.chance === null && late.action === "hold");
  const bad = judge(company({ fundamentals: { roePct: 1, rocePct: 1, debtToEquity: 4, fcfCr: -10, revenueGrowthPct: -30 }, priceStats: { volatilityPct: 60, average40w: 1500 } }));
  assert.equal(at({}, bad).action, "sell");
});

test("a goal bought on the 31st ends on the last day of a short month", () => {
  assert.equal(adviseHolding(holding({ buyDate: "2026-01-31", goal: { pct: 20, months: 1, kind: "total" } }), judge(company()), { now }).endsAt, "2026-02-28");
});

test("portfolio sums leave out unpriced stocks and bad backups are refused", () => {
  const hs = [holding(), holding({ symbol: "GONE.NS", name: "Gone" })];
  const stocks = { "GOOD.NS": { price: 1100, previousClose: 1090 } };
  const t = totals(hs, stocks);
  assert.deepEqual([t.invested, t.value, t.profit, t.today, t.missing], [10000, 11000, 1000, 100, ["Gone"]]);
  assert.equal(weightOf("GOOD.NS", hs, stocks, t.value), 100);
  assert.equal(cleanHolding(holding({ qty: -1 })), null);
  assert.equal(cleanHolding(holding({ buyDate: "2999-01-01" })), null);
  assert.equal(cleanHolding(holding({ symbol: "<img>" })), null);
  assert.notEqual(cleanHolding(holding({ id: '"><script>' })).id, '"><script>');
});

test("IPO: profit jump before the sale is flagged; part-years are not compared with full years", () => {
  const { periods, years } = parseFinancials(DETAIL.company.financials);
  assert.deepEqual([periods.length, years.length, years.at(-1).profit], [4, 3, 100]);
  const a = analyzeIpo(DETAIL);
  assert.match(a.flags[0].title, /Profit jumped just before the IPO/);
  assert.equal(a.result.key, "sell");
  assert.equal(analyzeIpo({ type: "Mainboard" }).result.key, "unknown");
  assert.deepEqual(analyzeIpo({ ...DETAIL, gmp: { price: "999" } }), a, "GMP must not change the result");
});

test("reports name the company, and spreadsheet or page code in names is harmless", () => {
  const stock = company({ name: '=HYPERLINK("x")<b>' });
  for (const type of ["full", "accounts", "peers"]) {
    const r = stockReport(stock, type);
    assert.match(r.fileName, new RegExp(`^GOOD-${type}-report-`));
    assert.doesNotMatch(toHtml(r), /<b>/);
  }
  assert.match(toCsv(stockReport(company({ peersData: [{ ...stock }] }), "peers")), /"'=HYPERLINK\(""x""\)<b>"/);
  assert.match(toCsv(portfolioReport({ rows: [{ h: holding(), stock: null }], t: totals([holding()], {}) })), /Not available/);
});
