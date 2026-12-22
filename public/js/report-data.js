// Turns an analysis into a report: { title, subtitle, blocks }. One shape feeds both PDF and Excel.
import { expectedReturn, judge, priceRange } from "./advice.js";
import { NOT_CHECKED, quarterName } from "./redflags.js";
import { esc, timeText, todayIst, ticker } from "./util.js";

const n = (v, d = 2) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(d)) : "Not available");
const table = (heading, head, rows) => ({ heading, head, rows });
const text = (heading, lines) => ({ heading, lines });
const DISCLAIMER = "For information and learning only. Not investment advice from a SEBI-registered adviser. Estimates can be wrong.";

const verdictBlock = (j) => table("Verdict", ["Item", "Result"], [
  ["Our verdict", `${j.verdict.label}. ${j.verdict.meaning}`], ["Total score (out of 100)", j.score], ["Risk", j.risk.why.length ? `${j.risk.label}: ${j.risk.why.join(", ")}` : j.risk.label],
  ["Price (₹)", n(j.stock.price)], ["Change today (%)", n(j.stock.changePct)],
]);
const flagBlock = (j) => j.red.flags.length
  ? table("Warnings in the accounts", ["How serious", "What we found", "Details"], j.red.flags.map((f) => [{ high: "Serious", medium: "Check this", info: "Good to know" }[f.severity], f.title, f.detail]))
  : text("Warnings in the accounts", [j.red.checks ? `None found in ${j.red.checks} checks.` : "The accounts were not available, so nothing was checked."]);
const HEAD = ["Period", "Sales (₹ Cr)", "Reported profit (₹ Cr)", "Profit without one-time items (₹ Cr)", "Profit before tax (₹ Cr)", "Tax (₹ Cr)"];
const period = (r) => [n(r.revenueCr, 1), n(r.netProfitCr, 1), n(r.coreProfitCr, 1), n(r.pretaxCr, 1), n(r.taxCr, 1)];
const accountBlocks = (s) => [
  table("Year by year", [...HEAD, "Cash from business (₹ Cr)", "Debt (₹ Cr)"], s.annualHistory.map((r) => [r.period, ...period(r), n(r.operatingCashCr, 1), n(r.debtCr, 1)])),
  table("Quarter by quarter", HEAD, s.quarterlyHistory.map((r) => [quarterName(r.endDate), ...period(r)])),
];
const peerBlock = (s) => {
  const g = s.peerGroup || {};
  if (!s.peersData?.length) return text("Similar companies", [g.label ? `No other listed company found in the same business (${g.label}).` : "Not available."]);
  return table(`Similar companies: ${g.label}${g.matchType === "industry" ? " (broad industry label)" : ""}`,
    ["Company", "Symbol", "Price (₹)", "Company value (₹ Cr)", "P/E", "Return on equity (%)", "Sales growth (%)", "Profit margin (%)", "Our verdict"],
    [s, ...s.peersData].map((p) => [p.name, ticker(p.symbol), n(p.price), n(p.marketCapCr, 0), n(p.fundamentals.pe), n(p.fundamentals.roePct), n(p.fundamentals.revenueGrowthPct), n(p.annualHistory?.at(-1)?.netMarginPct), judge(p).verdict.label]));
};

export const REPORT_TYPES = [
  { key: "full", name: "Full company report", about: "Verdict, reasons, price range, accounts, warnings and similar companies.", needs: "stock" },
  { key: "accounts", name: "Accounts report", about: "Sales, profit, tax and debt for each year and quarter, with every warning.", needs: "stock" },
  { key: "peers", name: "Comparison report", about: "The company next to others in the same business.", needs: "stock" },
  { key: "portfolio", name: "My portfolio report", about: "Everything you own, profit or loss, goals and advice.", needs: "portfolio" },
];

export function stockReport(stock, type) {
  const j = judge(stock);
  const f = stock.fundamentals;
  const name = REPORT_TYPES.find((t) => t.key === type).name;
  let blocks;
  if (type === "peers") blocks = [peerBlock(stock)];
  else if (type === "accounts") blocks = [flagBlock(j), ...accountBlocks(stock), text("Not checked", NOT_CHECKED)];
  else {
    const ranges = [["1 month", 1 / 12], ["6 months", 0.5], ["1 year", 1], ["3 years", 3]].map(([label, y]) => [label, priceRange(j, y)]);
    blocks = [
      verdictBlock(j), text("Good points", j.reasons.good.length ? j.reasons.good : ["None stand out"]), text("Weak points", j.reasons.bad.length ? j.reasons.bad : ["None stand out"]),
      ranges[0][1]
        ? table("Where the price could go (8 cases out of 10)", ["After", "Low (₹)", "Middle (₹)", "High (₹)"], ranges.map(([l, r]) => [l, n(r.low, 0), n(r.likely, 0), n(r.high, 0)]))
        : text("Where the price could go", ["Not enough price history."]),
      text("What the price range is based on", [`Past price swings, and for the middle: ${expectedReturn(j).basedOn.join(", ")}.`]),
      flagBlock(j), ...accountBlocks(stock), peerBlock(stock),
      table("Key numbers", ["Item", "Value"], [["Company value (₹ Cr)", n(stock.marketCapCr, 0)], ["P/E", n(f.pe)], ["P/B", n(f.pb)], ["Return on equity (%)", n(f.roePct)], ["Return on capital (%)", n(f.rocePct)], ["Debt ÷ equity", n(f.debtToEquity)], ["Dividend yield (%)", n(f.dividendYieldPct)], ["Our fair value (₹)", j.fairValue ? n(j.fairValue, 0) : j.fairValueNote], ["One-year low (₹)", n(stock.low52W)], ["One-year high (₹)", n(stock.high52W)]]),
      text("Not checked", NOT_CHECKED),
    ];
  }
  return {
    title: `${name}: ${stock.name}`,
    subtitle: `${ticker(stock.symbol)} on ${stock.meta.exchange}. Price as of ${timeText(stock.meta.quoteTime)}. Source: Yahoo Finance.${stock.meta.stale ? " OLD DATA: live data could not be loaded." : ""}`,
    fileName: `${ticker(stock.symbol)}-${type}-report-${todayIst()}`, blocks, footer: DISCLAIMER,
  };
}

export function portfolioReport({ rows, t }) {
  return {
    title: "My portfolio report", subtitle: `${rows.length} holding${rows.length === 1 ? "" : "s"}. Source of prices: Yahoo Finance.`, fileName: `my-portfolio-report-${todayIst()}`,
    blocks: [
      table("Total", ["Item", "Amount (₹)"], [["You paid", n(t.invested, 0)], ["Worth now", n(t.value, 0)], ["Profit or loss", n(t.profit, 0)], ["Profit or loss (%)", n(t.profitPct, 1)], ["Change today", n(t.today, 0)]]),
      ...(t.missing.length ? [text("Not counted, price not available", t.missing)] : []),
      table("Holdings", ["Company", "Shares", "Bought at (₹)", "Bought on", "Price now (₹)", "Profit or loss (₹)", "Profit or loss (%)", "Goal", "Goal price (₹)", "Goal date", "Advice", "Why"],
        rows.map(({ h, stock, advice, goal }) => stock
          ? [h.name, h.qty, n(h.avgPrice), h.buyDate, n(stock.price), n(h.qty * (stock.price - h.avgPrice), 0), n((stock.price / h.avgPrice - 1) * 100, 1), goal, n(advice.goalPrice, 0), advice.endsAt, advice.label, advice.why.join(" ")]
          : [h.name, h.qty, n(h.avgPrice), h.buyDate, "Not available", "", "", "", "", "", "", ""])),
    ],
    footer: DISCLAIMER,
  };
}

export function toCsv(r) {
  // A cell starting with = + - @ would run as a formula in Excel, so text gets a leading quote
  const cell = (v) => (typeof v === "number" ? String(v) : `"${(/^[=+\-@\t\r]/.test(String(v)) ? "'" : "") + String(v ?? "").replace(/"/g, '""')}"`);
  const lines = [[r.title], [r.subtitle], []];
  for (const b of r.blocks) lines.push([b.heading], ...(b.head ? [b.head, ...b.rows] : b.lines.map((l) => [l])), []);
  lines.push([r.footer]);
  return `\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\r\n")}`;
}

export function toHtml(r) {
  // A column is lined up on the right only when it holds numbers from top to bottom
  const isNum = (b, i) => b.rows.length > 0 && b.rows.every((row) => typeof row[i] === "number" || row[i] === "Not available") && b.rows.some((row) => typeof row[i] === "number");
  const body = r.blocks.map((b) => `<section><h2>${esc(b.heading)}</h2>${b.head
    ? `<table><thead><tr>${b.head.map((h, i) => `<th${isNum(b, i) ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>${b.rows.map((row) => `<tr>${row.map((c, i) => `<td${isNum(b, i) ? ' class="n"' : ""}>${esc(typeof c === "number" ? c.toLocaleString("en-IN") : c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : `<ul>${b.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`}</section>`).join("");
  const wide = r.blocks.some((b) => b.head?.length > 8);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(r.fileName)}</title><style>
    @page{size:A4 ${wide ? "landscape" : "portrait"};margin:14mm}body{font:13px/1.5 system-ui,sans-serif;color:#17202b;max-width:1000px;margin:24px auto;padding:0 16px}
    h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px}p{margin:0 0 6px;color:#4a5666}table{border-collapse:collapse;width:100%;font-size:11.5px}
    th,td{border-bottom:1px solid #d5dbe3;padding:5px 6px;text-align:left;vertical-align:top}th{background:#f1f4f8}.n{text-align:right;font-variant-numeric:tabular-nums}tr{break-inside:avoid}ul{margin:0;padding-left:18px}
    button{font:inherit;padding:9px 16px;margin-bottom:18px;border:0;border-radius:8px;background:#0f766e;color:#fff;cursor:pointer}@media print{button{display:none}body{margin:0;padding:0}}</style></head>
    <body><button type="button" id="save">Save as PDF</button><h1>${esc(r.title)}</h1><p>${esc(r.subtitle)}</p>${body}<p style="margin-top:24px">${esc(r.footer)}</p></body></html>`;
}
