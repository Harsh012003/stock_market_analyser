// "Reports": pick the report, the company and the file type; the button says exactly what you get.
import { portfolioReport, REPORT_TYPES, stockReport, toCsv, toHtml } from "./report-data.js";
import { attachStockSearch } from "./search.js";
import { currentStock, recentStocks } from "./view-stock.js";
import { loadPortfolio, portfolioRows } from "./view-portfolio.js";
import { loadHoldings } from "./portfolio.js";
import { esc, getFullStock, loadMaster, ticker } from "./util.js";

let pick = { type: "full", format: "pdf", symbol: "", name: "" };
let busy = false;
let note = { text: "", bad: false };

const FORMATS = [["pdf", "PDF", "Best for reading, printing or sharing"], ["csv", "Excel (CSV)", "Best for working with the numbers"]];

function draw(box) {
  const type = REPORT_TYPES.find((t) => t.key === pick.type);
  const holdings = loadHoldings().length;
  const forStock = type.needs === "stock";
  const ready = forStock ? Boolean(pick.symbol) : holdings > 0;
  const radio = (group, value, name, about) => `<label class="option"><input type="radio" name="${group}" value="${value}"${pick[group] === value ? " checked" : ""} /><span><strong>${name}</strong><small>${about}</small></span></label>`;
  const recent = recentStocks().filter((r) => r.symbol !== pick.symbol).slice(0, 5);
  const subject = forStock ? pick.name || "a company" : "my portfolio";
  box.innerHTML = `
    <div class="page-head"><div><h2>Reports</h2><p class="soft">Choose what you want, and download it as a file.</p></div></div>
    <form class="card" id="reportForm">
      <fieldset><legend>1. Which report?</legend><div class="options">${REPORT_TYPES.map((t) => radio("type", t.key, t.name, t.about)).join("")}</div></fieldset>
      <fieldset><legend>2. For what?</legend>${forStock
        ? `<p>${pick.symbol ? `<strong>${esc(pick.name)}</strong> (${esc(ticker(pick.symbol))})` : "No company chosen yet."}</p>
          <div class="search-wrap"><input id="repStock" type="text" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="repList" aria-label="Choose a company" placeholder="${pick.symbol ? "Change company" : "Type a company name"}" /><ul id="repList" class="suggest" role="listbox" hidden></ul></div>
          ${recent.length ? `<div class="chips"><span class="soft">Recent:</span>${recent.map((r) => `<button type="button" class="chip" data-symbol="${esc(r.symbol)}" data-name="${esc(r.name)}">${esc(r.name)}</button>`).join("")}</div>` : ""}`
        : holdings ? `<p>The <strong>${holdings}</strong> holding${holdings === 1 ? "" : "s"} in My Portfolio.</p>` : '<p>Your portfolio is empty. <a href="#/portfolio">Add a stock first.</a></p>'}</fieldset>
      <fieldset><legend>3. Which file type?</legend><div class="options">${FORMATS.map((f) => radio("format", ...f)).join("")}</div></fieldset>
      <button class="btn primary wide" type="submit"${ready && !busy ? "" : " disabled"}>${busy ? "Preparing…" : `Download ${esc(type.name.toLowerCase())}${forStock ? ` for ${esc(subject)}` : ""} as ${pick.format === "pdf" ? "PDF" : "Excel file"}`}</button>
      <p class="${note.bad ? "form-error" : "soft"}" role="status">${esc(note.text)}</p>
    </form>`;
  const form = box.querySelector("#reportForm");
  form.addEventListener("change", (e) => {
    if (e.target.type !== "radio") return;
    pick[e.target.name] = e.target.value;
    note = { text: "", bad: false };
    const { name, value } = e.target;
    draw(box);
    box.querySelector(`input[name="${name}"][value="${value}"]`).focus();
  });
  const choose = (x) => {
    pick = { ...pick, symbol: x.symbol, name: x.name };
    note = { text: "", bad: false };
    draw(box);
  };
  const input = box.querySelector("#repStock");
  if (input) attachStockSearch(input, box.querySelector("#repList"), choose);
  box.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => choose(c.dataset)));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (ready && !busy) make(box);
  });
}

async function make(box) {
  // The window has to open during the click, or the browser blocks it as a pop-up
  const win = pick.format === "pdf" ? window.open("", "_blank") : null;
  if (pick.format === "pdf" && !win) {
    note = { text: "Your browser blocked the report window. Allow pop-ups for this site and try again.", bad: true };
    return draw(box);
  }
  if (win) win.document.body.textContent = "Preparing your report…";
  busy = true;
  note = { text: "", bad: false };
  draw(box);
  try {
    let report;
    if (pick.type === "portfolio") {
      await loadPortfolio();
      report = portfolioReport(portfolioRows());
    } else {
      const open = currentStock();
      const stock = open?.symbol === pick.symbol && !open.meta.stale ? open : await getFullStock(pick.symbol);
      report = stockReport(stock, pick.type);
    }
    if (win) {
      win.document.open();
      win.document.write(toHtml(report));
      win.document.close();
      win.document.getElementById("save").addEventListener("click", () => win.print());
      win.setTimeout(() => win.print(), 300);
      note = { text: "The report opened in a new tab. In the print box choose “Save as PDF”.", bad: false };
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([toCsv(report)], { type: "text/csv;charset=utf-8" }));
      a.download = `${report.fileName}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      note = { text: `Downloaded ${report.fileName}.csv`, bad: false };
    }
  } catch (err) {
    win?.close();
    note = { text: `Could not make the report: ${err.message}`, bad: true };
  }
  busy = false;
  if (!box.hidden) draw(box);
}

export async function showReports(box, symbol) {
  if (symbol) {
    const known = recentStocks().find((r) => r.symbol === symbol) || (await loadMaster()).find((m) => m.primaryTicker === symbol);
    pick = { ...pick, type: pick.type === "portfolio" ? "full" : pick.type, symbol, name: known?.name || ticker(symbol) };
  } else if (!pick.symbol) {
    const last = recentStocks()[0];
    if (last) pick = { ...pick, symbol: last.symbol, name: last.name };
  }
  note = { text: "", bad: false };
  draw(box);
}
