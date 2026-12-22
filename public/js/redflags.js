// Accounts check: is the reported profit real, repeatable and turning into cash?
// Every flag states the figures behind it. A check without data is skipped, never passed.

import { hasLendingArm } from "./engine.js";

const known = (v) => typeof v === "number" && Number.isFinite(v);
const cr = (v) => `₹${Math.abs(Math.round(v)).toLocaleString("en-IN")} crore`;
const pct = (v) => `${Math.round(v)}%`;
const growth = (now, before) => (known(now) && known(before) && before > 0 ? (now / before - 1) * 100 : null);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const quarterName = (endDate) => `${MONTHS[Number(endDate.slice(5, 7)) - 1]} ${endDate.slice(0, 4)} quarter`;

/** One-time part of the profit for one period, or null when it is too small to matter. */
export function oneTimeItem(row) {
  if (!known(row?.netProfitCr) || !known(row?.coreProfitCr)) return null;
  const amount = row.netProfitCr - row.coreProfitCr;
  const base = Math.max(Math.abs(row.netProfitCr), Math.abs(row.coreProfitCr));
  if (base < 1 || Math.abs(amount) / base < 0.12) return null;
  return { amountCr: amount, sharePct: (Math.abs(amount) / base) * 100, inflated: amount > 0 };
}

function oneTimeFlag(row, when, recent) {
  const item = oneTimeItem(row);
  if (!item) return null;
  const sold = known(row.discontinuedCr) && row.discontinuedCr > Math.abs(item.amountCr) * 0.5;
  if (item.inflated) {
    return {
      severity: recent && item.sharePct >= 25 ? "high" : "medium",
      title: `${when}: profit was lifted by one-time income`,
      detail:
        `Reported profit ${row.netProfitCr < 0 ? "was a loss of " : "was "}${cr(row.netProfitCr)}. About ${cr(item.amountCr)} of it was one-time` +
        `${sold ? ", mostly from a business that was sold or separated" : ""}. ` +
        (row.coreProfitCr < 0
          ? `Without it the company made a loss of ${cr(row.coreProfitCr)}.`
          : `Normal profit was nearer ${cr(row.coreProfitCr)}.`),
    };
  }
  return {
    severity: "info",
    title: `${when}: profit was pulled down by a one-time cost`,
    detail:
      `Reported ${row.netProfitCr < 0 ? "loss" : "profit"} was ${cr(row.netProfitCr)}, after about ${cr(item.amountCr)} of one-time costs. ` +
      `Normal ${row.coreProfitCr < 0 ? "loss" : "profit"} was nearer ${cr(row.coreProfitCr)}, so the business did better than the headline.`,
  };
}

export function findRedFlags(stock, isFinancial = false) {
  const flags = [];
  const notes = [];
  let checks = 0;
  const add = (severity, title, detail) => flags.push({ severity, title, detail });
  const annual = (stock.annualHistory || []).filter((r) => r.endDate >= (stock.comparableFrom || ""));
  const quarters = stock.quarterlyHistory || [];
  const y = annual[annual.length - 1];
  const p = annual[annual.length - 2];

  if (annual.length < (stock.annualHistory || []).length) {
    notes.push(
      `Sales fell by more than half going into ${annual[0].period}, which usually means part of the business was separated. Earlier years are not compared.`
    );
  }

  const withCore = [...annual, ...quarters].filter((r) => known(r.netProfitCr) && known(r.coreProfitCr));
  if (withCore.length) checks += 1;
  // The same kind of item three times running isn't "one-time", whatever the company calls it.
  let sideIncomeEveryYear = false;
  const oneTime = (rows, nameOf, unit) => {
    const items = rows.map(oneTimeItem);
    const every = (inflated) => rows.length >= 3 && items.filter((x) => x && x.inflated === inflated).length >= 3;
    if (unit === "quarter" && sideIncomeEveryYear) return;
    if (every(true)) {
      if (unit === "year") sideIncomeEveryYear = true;
      add("info", `Part of the profit comes from side income every ${unit}`,
        `In at least 3 of the last ${rows.length} ${unit}s, gains on investments or similar items made up a good part of the profit. The latest ${unit} had ${cr(items.filter(Boolean).at(-1).amountCr)} of it. It repeats, but it isn't earned from customers.`);
      return;
    }
    if (every(false)) {
      add("medium", `"One-time" costs keep coming back`,
        `At least 3 of the last ${rows.length} ${unit}s had large costs marked as one-time, the latest ${cr(items.filter(Boolean).at(-1).amountCr)}. Costs that repeat are normal costs, so don't add them back to the profit.`);
      return;
    }
    rows.forEach((r, i) => {
      const flag = oneTimeFlag(r, nameOf(r), i === rows.length - 1);
      if (flag) flags.push(flag);
    });
  };
  oneTime(annual.slice(-3), (r) => r.period, "year");
  oneTime(quarters.slice(-4), (r) => quarterName(r.endDate), "quarter");

  // Don't call a cost one-time in one line and repeating in the next
  if (flags.some((f) => f.title.includes("keep coming back"))) {
    flags.splice(0, flags.length, ...flags.filter((f) => !f.title.includes("pulled down by a one-time cost")));
  }

  if (y && p) {
    const reported = growth(y.netProfitCr, p.netProfitCr);
    const core = growth(y.coreProfitCr, p.coreProfitCr);
    if (reported !== null && core !== null) {
      checks += 1;
      if (reported > 5 && core < -2) {
        add("high", "Profit growth disappears without one-time items",
          `Reported profit rose ${pct(reported)} in ${y.period}, but profit from normal business fell ${pct(-core)}.`);
      }
    }
    const sales = growth(y.revenueCr, p.revenueCr);

    if (known(y.taxCr) && y.pretaxCr > 0) {
      checks += 1;
      const rate = (y.taxCr / y.pretaxCr) * 100;
      if (rate < 12) {
        add("medium", "Very little tax was paid", `Tax was ${pct(Math.max(rate, 0))} of profit in ${y.period}; about 25% is normal. A tax credit can lift one year's profit and not repeat.`);
      }
    }
    if (known(y.otherIncomeCr) && y.pretaxCr > 0 && !isFinancial) {
      checks += 1;
      const share = (y.otherIncomeCr / y.pretaxCr) * 100;
      if (share > 30) add("medium", "A lot of profit is not from the main business", `Other income was ${pct(share)} of profit before tax in ${y.period}.`);
    }
    if (known(y.depreciationCr) && known(p.depreciationCr) && sales !== null) {
      checks += 1;
      const change = growth(y.depreciationCr, p.depreciationCr);
      if (change !== null && change < -25 && sales > 0) {
        add("medium", "Depreciation dropped while sales grew", `Depreciation fell ${pct(-change)} in ${y.period}. Charging less for wear and tear raises profit without selling more.`);
      }
    }
    if (known(y.sharesCr) && known(p.sharesCr)) {
      checks += 1;
      const more = growth(y.sharesCr, p.sharesCr);
      if (more > 4 && more < 20) add("medium", "New shares were issued", `The number of shares rose ${pct(more)} in ${y.period}, so each share owns a smaller part of the company.`);
    }

    if (!isFinancial && hasLendingArm(stock)) {
      notes.push("The group also owns a lending business. New loans count as cash going out and as debt, so the cash and debt checks are skipped.");
    } else if (!isFinancial) {
      const cashRows = annual.slice(-3).filter((r) => known(r.operatingCashCr) && known(r.netProfitCr));
      const profit = cashRows.reduce((s, r) => s + r.netProfitCr, 0);
      if (cashRows.length >= 2 && profit > 0) {
        checks += 1;
        const cash = cashRows.reduce((s, r) => s + r.operatingCashCr, 0);
        const turned = (cash / profit) * 100;
        if (turned < 60) {
          add(turned < 30 ? "high" : "medium", "Profit is not turning into cash",
            cash < 0
              ? `Over ${cashRows.length} years the company reported ${cr(profit)} profit, but its business used up ${cr(cash)} of cash.`
              : `Over ${cashRows.length} years the company reported ${cr(profit)} profit, but only ${cr(cash)} came in as cash.`);
        }
      }
      const owed = growth(y.receivablesCr, p.receivablesCr);
      if (owed !== null && sales !== null) {
        checks += 1;
        if (owed > sales + 25 && y.receivablesCr > y.revenueCr * 0.08) {
          add("medium", "Customers owe much more than before", `Money still owed by customers rose ${pct(owed)} while sales changed ${pct(sales)} in ${y.period}. Sales may be booked before the money arrives.`);
        }
      }
      const stockpile = growth(y.inventoryCr, p.inventoryCr);
      if (stockpile !== null && sales !== null) {
        checks += 1;
        if (stockpile > sales + 30 && y.inventoryCr > y.revenueCr * 0.08) {
          add("medium", "Unsold stock is piling up", `Inventory rose ${pct(stockpile)} while sales changed ${pct(sales)} in ${y.period}.`);
        }
      }
      if (known(y.debtCr) && known(p.debtCr) && y.equityCr > 0) {
        checks += 1;
        if (y.debtCr > p.debtCr * 1.4 && y.debtCr - p.debtCr > y.equityCr * 0.15) {
          add("medium", "Debt jumped", `Borrowings went from ${cr(p.debtCr)} to ${cr(y.debtCr)} in ${y.period}.`);
        }
      }
      if (y.interestCr > 0 && known(y.pretaxCr)) {
        checks += 1;
        const cover = (y.pretaxCr + y.interestCr) / y.interestCr;
        if (cover < 2) add(cover < 1.2 ? "high" : "medium", "Interest is hard to pay", `Profit before interest was only ${cover.toFixed(1)} times the interest bill in ${y.period}. Above 3 is comfortable.`);
      }
    }
  }

  // Latest quarter against the same quarter a year earlier: margin up a lot, sales barely up
  const q = quarters[quarters.length - 1];
  const lastYear = q && quarters.find((r) => r.endDate.slice(0, 7) === `${Number(q.endDate.slice(0, 4)) - 1}${q.endDate.slice(4, 7)}`);
  if (lastYear && known(q.coreProfitCr) && lastYear.coreProfitCr > 0) {
    checks += 1;
    const sales = growth(q.revenueCr, lastYear.revenueCr);
    const core = growth(q.coreProfitCr, lastYear.coreProfitCr);
    if (sales !== null && sales < 8 && core > 40) {
      add("medium", "Profit jumped without more sales", `In the ${quarterName(q.endDate)} profit rose ${pct(core)} from a year before while sales changed ${pct(sales)}. Costs such as salaries, advertising or raw material must have dropped. Check in the results whether that can last.`);
    }
  }

  const order = { high: 0, medium: 1, info: 2 };
  flags.sort((a, b) => order[a.severity] - order[b.severity]);
  const count = (s) => flags.filter((x) => x.severity === s).length;
  return { flags, notes, checks, high: count("high"), medium: count("medium") };
}

/** Said on the page so that "no flags" is never read as "everything was checked". */
export const NOT_CHECKED = [
  "Promoter and director pay",
  "Shares pledged by promoters",
  "Deals with the promoter's other companies",
  "Auditor remarks or resignations",
];
