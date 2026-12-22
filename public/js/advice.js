// Verdict, risk level, price range and goal check. Pure functions, no page code.
import { analyzeStock, clamp, hasLendingArm } from "./engine.js";
import { findRedFlags } from "./redflags.js";

const known = (v) => typeof v === "number" && Number.isFinite(v);
const rupees = (v) => `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: v < 100 ? 2 : 0 })}`;

const SCORE_WEIGHTS = { quality: 35, valuation: 25, growth: 20, trend: 15, dividends: 5 };

export const VERDICTS = {
  buy: { label: "Buy", meaning: "Strong company at a fair price." },
  accumulate: { label: "Accumulate", meaning: "Good, but buy in small parts over time instead of all at once." },
  hold: { label: "Hold", meaning: "Fine to keep. No strong reason to buy more now." },
  reduce: { label: "Reduce", meaning: "Consider selling part of it." },
  sell: { label: "Sell", meaning: "The weak points outweigh the good ones." },
  unknown: { label: "No verdict", meaning: "Too much data is missing right now to judge this stock." },
};

function reasons(a, red) {
  const { stock } = a;
  const f = stock.fundamentals || {};
  const good = [];
  const bad = [];
  if (a.quality.score >= 7.5) good.push(`Strong business: ${a.quality.score} out of 10 on returns, debt and cash flow`);
  else if (a.quality.score < 5) bad.push(`Weak business: ${a.quality.score} out of 10 on returns, debt and cash flow`);
  if (a.upsidePct >= 10) good.push(`Price is about ${Math.round(a.upsidePct)}% below our fair value of ${rupees(a.fairValue)}`);
  if (a.upsidePct !== null && a.upsidePct <= -15) bad.push(`Expensive: our fair value is ${rupees(a.fairValue)}, about ${Math.round(-a.upsidePct)}% below today's price`);
  else if (a.upsidePct === null && f.pe > 50) bad.push(`Expensive: the price is ${Math.round(f.pe)} times yearly profit`);
  const span = a.profitGrowthYears > 1 ? `a year for ${a.profitGrowthYears} years` : "in the last year";
  if (a.profitGrowthPct >= 12) good.push(`Profit grew about ${Math.round(a.profitGrowthPct)}% ${span}`);
  if (a.profitGrowthPct <= -1) bad.push(`Profit fell about ${Math.round(-a.profitGrowthPct)}% ${span}`);
  if (f.revenueGrowthPct >= 12) good.push(`Sales are ${Math.round(f.revenueGrowthPct)}% higher than a year ago`);
  if (known(f.revenueGrowthPct) && f.revenueGrowthPct < 0) bad.push(`Sales are ${Math.round(-f.revenueGrowthPct)}% lower than a year ago`);
  if (a.aboveAveragePct <= -10) bad.push(`Price is falling: ${Math.round(-a.aboveAveragePct)}% below its 40-week average`);
  if (a.aboveAveragePct >= 5) good.push(`Price is rising: ${Math.round(a.aboveAveragePct)}% above its 40-week average`);
  if (f.eps !== null && f.eps < 0) bad.push("The company is making a loss");
  if (f.dividendYieldPct >= 2.5) good.push(`Pays ${f.dividendYieldPct.toFixed(1)}% a year in dividends`);
  const serious = red.flags.filter((x) => x.severity !== "info").slice(0, 2);
  bad.push(...serious.map((x) => x.title));
  return { good: good.slice(0, 4), bad: bad.slice(0, 5) };
}

export function riskLevel(a, red) {
  const { stock } = a;
  const f = stock.fundamentals || {};
  const why = [];
  let score = 100;
  const minus = (n, text) => {
    score -= n;
    why.push(text);
  };
  const last = (stock.annualHistory || []).at(-1);
  const debtMatters = !a.isFinancial && !hasLendingArm(stock);
  if (debtMatters && f.debtToEquity > 2) minus(25, "Very high debt");
  else if (debtMatters && f.debtToEquity > 1) minus(15, "High debt");
  if (last?.equityCr <= 0) minus(35, "Owes more than it owns");
  if (last?.netProfitCr < 0) minus(25, "Lost money last year");
  const vol = stock.priceStats?.volatilityPct;
  if (vol > 50) minus(40, "Price swings are very large");
  else if (vol > 38) minus(25, "Price swings are large");
  if (stock.high52W && stock.price < stock.high52W * 0.65) minus(10, `Down ${Math.round((1 - stock.price / stock.high52W) * 100)}% from its one-year high`);
  if (a.quality.score < 5) minus(15, "Weak returns on money invested");
  if (stock.marketCapCr && stock.marketCapCr < 2000) minus(10, "Small company");
  if (red.high) minus(Math.min(red.high * 15, 30), "Serious warning in the accounts");
  else if (red.medium >= 2) minus(10, "Several warnings in the accounts");
  const level = score >= 80 ? "low" : score >= 50 ? "medium" : "high";
  return { score: Math.max(score, 0), level, label: { low: "Lower risk", medium: "Medium risk", high: "High risk" }[level], why };
}

/** The one place that turns a stock into a verdict; every page calls this. */
export function judge(stock) {
  const a = analyzeStock(stock);
  const red = findRedFlags(stock, a.isFinancial);
  const risk = riskLevel(a, red);
  const f = stock.fundamentals || {};
  const total = Object.entries(SCORE_WEIGHTS).reduce((s, [k, w]) => s + a.subScores[k] * w, 0) / 100;
  const score = Math.round(clamp(total - Math.min(red.high * 7 + red.medium * 2, 15), 0, 100));
  let key = score >= 72 ? "buy" : score >= 62 ? "accumulate" : score >= 46 ? "hold" : score >= 38 ? "reduce" : "sell";
  if (key === "buy" && (risk.level === "high" || red.high)) key = "accumulate";
  const last = (stock.annualHistory || []).at(-1);
  if (!last || (!known(f.roePct) && !known(last.equityCr))) key = "unknown";
  return { ...a, red, risk, score, verdict: { key, ...VERDICTS[key] }, reasons: reasons(a, red) };
}

// ---------- Price range ----------
const MARKET_RETURN = 0.11; // rough long-run yearly return of Indian shares, price only

/** Expected yearly return: half the market's usual return, half what we know about this stock. */
export function expectedReturn(j) {
  const parts = [{ w: 0.5, r: MARKET_RETURN, name: "the market's usual return" }];
  const t = j.stock.analystTargets;
  if (t?.count >= 5) parts.push({ w: 0.25, r: clamp(t.mean / j.stock.price - 1, -0.3, 0.35), name: `the average target of ${t.count} analysts (${rupees(t.mean)})` });
  if (j.upsidePct !== null) parts.push({ w: 0.25, r: clamp(j.upsidePct / 300, -0.15, 0.2), name: `our fair value (${rupees(j.fairValue)})` });
  const w = parts.reduce((s, p) => s + p.w, 0);
  return { yearly: parts.reduce((s, p) => s + p.w * p.r, 0) / w, basedOn: parts.map((p) => p.name) };
}

function spread(j, years) {
  const vol = j.stock.priceStats?.volatilityPct;
  if (!vol || !j.stock.price) return null;
  const sigma = clamp(vol / 100, 0.15, 0.9) * Math.sqrt(years);
  const own = Math.log(1 + expectedReturn(j).yearly);
  // What we know about a stock today says less about later years, so those lean on the market.
  const later = (own + Math.log(1 + MARKET_RETURN)) / 2;
  return { sigma, drift: own * Math.min(years, 1) + later * Math.max(years - 1, 0) };
}

/** Prices the stock should stay between 8 times out of 10, and the middle of that range. */
export function priceRange(j, years) {
  const s = spread(j, years);
  if (!s) return null;
  const at = (z) => j.stock.price * Math.exp(s.drift + z * s.sigma);
  return { low: at(-1.2816), likely: at(0), high: at(1.2816) };
}

function normalCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

/** Chance (0-100) that the price is at or above `target` when `years` have passed. */
export function chanceOfPrice(j, target, years) {
  const s = years > 0 ? spread(j, years) : null;
  if (!s) return null;
  return Math.round((1 - normalCdf((Math.log(target / j.stock.price) - s.drift) / s.sigma)) * 100);
}

// ---------- Goals ----------
/** kind "total": 20 means +20% over the whole period. kind "cagr": 20 means 20% every year. */
export function goalMultiple({ pct, months, kind }) {
  return kind === "cagr" ? Math.pow(1 + pct / 100, months / 12) : 1 + pct / 100;
}

export function goalComment(goal) {
  const yearly = (Math.pow(goalMultiple(goal), 12 / goal.months) - 1) * 100;
  if (goal.months < 12) {
    const monthly = (Math.pow(goalMultiple(goal), 1 / goal.months) - 1) * 100;
    if (monthly >= 5) return "This is a very aggressive goal. Prices can move this much in a short time, but in either direction, so treat it as a bet you could lose.";
  }
  if (yearly > 25) return `This needs about ${Math.round(yearly)}% every year. Indian shares have returned roughly 11-12% a year over the long run, and very few stocks keep up more than 25%.`;
  if (yearly > 15) return `This needs about ${Math.round(yearly)}% every year, more than the market's usual 11-12%. Possible with a strong company.`;
  return "This is a realistic goal for shares over a long period.";
}

const DAY = 86400000;
const addMonths = (date, months) => {
  const [y, m, d] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
};

const ACTIONS = {
  buy: "Buy more", hold: "Hold", profit: "Book some profit", reduce: "Sell a part", sell: "Sell", unknown: "No advice yet",
};

/** What to do with a holding, given the stock's verdict, the user's goal and how big the holding is. */
export function adviseHolding(holding, j, { weightPct = 0, now = Date.now() } = {}) {
  const price = j.stock.price;
  const goalPrice = holding.avgPrice * goalMultiple(holding.goal);
  const endsAt = addMonths(holding.buyDate, holding.goal.months);
  const yearsLeft = (endsAt - now) / DAY / 365.25;
  const reached = price >= goalPrice;
  const late = !reached && yearsLeft <= 0;
  const needPct = (goalPrice / price - 1) * 100;
  const chance = reached || late ? null : chanceOfPrice(j, goalPrice, yearsLeft);
  const v = j.verdict.key;
  const good = v === "buy" || v === "accumulate";
  const why = [];
  let action;

  if (v === "unknown") {
    action = "unknown";
    why.push(j.verdict.meaning);
  } else if (v === "sell") {
    action = "sell";
    why.push(`${j.reasons.bad[0] || "The company's overall score is low"}.`);
    if (price < holding.avgPrice) why.push("You are at a loss, but waiting to get your money back is not a reason to keep a weak stock.");
  } else if (reached) {
    action = good ? "profit" : "sell";
    why.push(`Your goal of ${rupees(goalPrice)} is reached.`);
    why.push(good ? "The company still looks good, so you could sell a part and set a new goal for the rest." : "The company does not look strong enough to wait for more.");
  } else if (v === "reduce") {
    action = "reduce";
    why.push(`The company has more weak points than strong ones. ${j.reasons.bad[0] || "Its overall score is low"}.`);
  } else if (late) {
    action = good ? "hold" : "reduce";
    why.push(`The time you set has passed and the goal of ${rupees(goalPrice)} was not reached.`);
    why.push(good ? "The company still looks good. Set a new goal, or sell if you need the money." : "Consider moving part of this money to a stronger stock.");
  } else {
    action = good ? "buy" : "hold";
    why.push(`The price needs to rise ${needPct.toFixed(1)}% to reach your goal of ${rupees(goalPrice)}${chance === null ? "" : `. We estimate a ${chance}% chance of that in time`}.`);
    if (good && chance !== null && chance < 20) {
      action = "hold";
      why.push("The company looks good, but this goal is unlikely in the time you set. Give it longer or lower the goal before buying more.");
    } else if (good && weightPct > 25) {
      action = "hold";
      why.push(`This is already ${Math.round(weightPct)}% of your portfolio. Buying more would put too much in one stock.`);
    } else if (good && j.risk.level === "high") {
      action = "hold";
      why.push("The company scores well, but the risk is high, so we would not add more.");
    } else if (good) {
      why.push(`${j.reasons.good[0] || j.verdict.meaning}.`);
    } else if (chance !== null && chance < 20) {
      why.push("Your goal looks unlikely with this stock in the time you set.");
    } else {
      why.push(j.verdict.meaning);
    }
  }
  if (j.risk.level === "high" && action !== "sell") why.push(`High risk: ${j.risk.why.slice(0, 2).join(", ").toLowerCase()}.`);
  return { action, label: ACTIONS[action], why, goalPrice, endsAt: endsAt.toISOString().slice(0, 10), chance, reached, late };
}
