// IPO checks on the figures in the offer document. GMP is deliberately not used here:
// it is an unofficial grey-market rumour, so the page shows it on its own.

const toNum = (v) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(n) ? n : null;
};
const cr = (v) => `₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(v) < 100 ? 1 : 0 })} crore`;

const ROWS = {
  revenue: /revenue|total income|^sales/i,
  profit: /profit after tax|^pat\b|net profit|profit for the/i,
  ebitda: /^ebitda(?!.*margin)/i,
  netWorth: /net ?worth/i,
  borrowing: /borrowing|total debt/i,
  assets: /assets/i,
};

/** Turns the provider's table into periods, oldest first. Rows we can't recognise are left out. */
export function parseFinancials(fin) {
  const headers = fin?.headers || [];
  const periods = headers
    .map((label, i) => {
      const at = Date.parse(`${label} UTC`);
      const row = { label: String(label), at: Number.isFinite(at) ? at : null, fullYear: /mar/i.test(label) };
      for (const [key, rx] of Object.entries(ROWS)) {
        const found = (fin.rows || []).find((r) => rx.test(String(r.metric || "").trim()));
        row[key] = found ? toNum(found.data?.[i]) : null;
      }
      return row;
    })
    .filter((r) => r.at !== null)
    .sort((a, b) => a.at - b.at);
  return { periods, years: periods.filter((p) => p.fullYear) };
}

export function analyzeIpo(ipo) {
  const { periods, years } = parseFinancials(ipo.company?.financials);
  const flags = [];
  const good = [];
  const add = (severity, title, detail) => flags.push({ severity, title, detail });
  const y = years.at(-1);
  const p = years.at(-2);
  const first = years[0];
  const has = (r, k) => r && r[k] !== null;

  if (has(y, "profit") && y.profit < 0) add("high", "The company is losing money", `It lost ${cr(y.profit)} in the year to ${y.label}.`);
  if (has(y, "profit") && has(p, "profit") && has(y, "revenue") && has(p, "revenue") && p.revenue > 0) {
    const sales = (y.revenue / p.revenue - 1) * 100;
    const before = (p.profit / p.revenue) * 100;
    const now = (y.profit / y.revenue) * 100;
    if (p.profit > 0 && y.profit > p.profit * 1.75 && y.profit / p.profit > (y.revenue / p.revenue) * 1.4) {
      add("high", "Profit jumped just before the IPO",
        `Profit went from ${cr(p.profit)} to ${cr(y.profit)} while sales changed ${Math.round(sales)}%. Margin rose from ${before.toFixed(1)}% to ${now.toFixed(1)}%. Look in the offer document for one-time income, or for salaries and other costs that were cut before the sale.`);
    } else if (p.profit <= 0 && y.profit > 0) {
      add("medium", "It only became profitable last year", `It lost ${cr(p.profit)} the year before. One good year is little proof.`);
    }
    if (sales < 0) add("medium", "Sales are falling", `Sales fell ${Math.round(-sales)}% in the last full year.`);
    else if (sales >= 15) good.push(`Sales grew ${Math.round(sales)}% in the last full year`);
    if (first.profit > 0 && years.length >= 3 && years.every((r, i) => i === 0 || r.profit > years[i - 1].profit)) good.push("Profit has grown every year shown");
  }
  if (has(y, "borrowing") && has(p, "borrowing") && y.borrowing > p.borrowing * 1.4 && y.borrowing > (y.netWorth || 0) * 0.3) {
    add("medium", "Debt jumped before the IPO", `Borrowings went from ${cr(p.borrowing)} to ${cr(y.borrowing)}.`);
  }
  if (has(y, "borrowing") && y.netWorth > 0) {
    const ratio = y.borrowing / y.netWorth;
    if (ratio > 1.5) add("medium", "High debt", `Borrowings are ${ratio.toFixed(1)} times the owners' money.`);
    else if (ratio < 0.3) good.push("Low debt");
  }
  if (has(y, "profit") && y.netWorth > 0 && y.profit / y.netWorth >= 0.18) good.push(`Earns ${Math.round((y.profit / y.netWorth) * 100)}% a year on the owners' money`);

  const sale = String(ipo.issue?.sale_type || "").toLowerCase();
  if (sale && /ofs|offer for sale/.test(sale) && !/fresh/.test(sale)) {
    add("medium", "None of the money goes to the company", "This is only an offer for sale: existing owners are selling their shares and keep all the money.");
  } else if (/fresh/.test(sale) && !/ofs|offer for sale/.test(sale)) {
    good.push("All the money raised goes into the company");
  }
  if (/sme/i.test(ipo.type || "")) add("medium", "This is an SME IPO", "Small company with lighter checks, a large minimum investment and few buyers when you want to sell.");

  const enough = has(y, "profit") && has(y, "revenue") && years.length >= 2;
  const high = flags.filter((f) => f.severity === "high").length;
  const medium = flags.length - high;
  let result = { key: "unknown", label: "Not enough data", meaning: "The company's yearly accounts are not available here, so we can't judge it." };
  if (enough) {
    if (high || medium >= 3) result = { key: "sell", label: "Be careful", meaning: "There are serious points to check before you apply." };
    else if (medium || good.length < 2) result = { key: "hold", label: "Mixed", meaning: "Some good points and some concerns." };
    else result = { key: "buy", label: "Accounts look sound", meaning: "Nothing worrying in the yearly figures we can see." };
  }
  return { periods, years, flags, good, result };
}
