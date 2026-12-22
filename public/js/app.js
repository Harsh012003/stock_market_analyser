// Pages and navigation. Addresses look like #/stock/TCS.NS, #/portfolio, #/ipos, #/list, #/reports.
import { attachStockSearch } from "./search.js";
import { showIpos } from "./view-ipo.js";
import { loadList, showList } from "./view-list.js";
import { refreshPortfolio, showPortfolio } from "./view-portfolio.js";
import { showReports } from "./view-reports.js";
import { clearStock, recentStocks, refreshStock, showStock } from "./view-stock.js";
import { esc, isMarketHours } from "./util.js";

const $ = (id) => document.getElementById(id);
const PAGES = ["stock", "portfolio", "ipos", "list", "reports"];
const TITLES = { stock: "Check a stock", portfolio: "My Portfolio", ipos: "IPOs", list: "Stock list", reports: "Reports" };
const EXAMPLES = [["RELIANCE.NS", "Reliance"], ["TCS.NS", "TCS"], ["HDFCBANK.NS", "HDFC Bank"], ["TMCV.NS", "Tata Motors"], ["ITC.NS", "ITC"]];
let page = "stock";

function readAddress() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const [name, arg] = path.split("/");
  let value = "";
  try {
    value = decodeURIComponent(arg || "").toUpperCase();
  } catch {
    // a broken address opens the home page
  }
  return { name: PAGES.includes(name) ? name : "stock", arg: /^[A-Z0-9&.\-]{1,24}$/.test(value) ? value : "", query: new URLSearchParams(query || "") };
}

function drawChips() {
  const recent = recentStocks().slice(0, 5).map((r) => [r.symbol, r.name]);
  $("chips").innerHTML = `<span class="soft">${recent.length ? "Recent" : "Try"}:</span>${(recent.length ? recent : EXAMPLES).map(([s, n]) => `<a class="chip" href="#/stock/${encodeURIComponent(s)}">${esc(n)}</a>`).join("")}`;
}

async function route() {
  const { name, arg, query } = readAddress();
  page = name;
  for (const p of PAGES) $(`page-${p}`).hidden = p !== name;
  document.querySelectorAll("nav a").forEach((a) => {
    if (a.dataset.page === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.title = `${TITLES[name]} | Indian Equities Analyzer`;
  window.scrollTo(0, 0);
  $("stockSearch").value = "";
  $("stockList").hidden = true;
  const box = $(`page-${name}`);
  if (name === "stock") {
    drawChips();
    $("home").classList.toggle("compact", Boolean(arg));
    if (arg) {
      await showStock($("stockBox"), arg);
      if (page === "stock") drawChips();
    } else clearStock($("stockBox"));
  } else if (name === "portfolio") {
    const add = query.get("add");
    if (add) history.replaceState(null, "", "#/portfolio"); // so a reload doesn't reopen the form
    await showPortfolio(box, add && /^[A-Z0-9&.\-]{1,24}$/.test(add) ? add : "");
  } else if (name === "ipos") await showIpos(box);
  else if (name === "list") await showList(box);
  else await showReports(box, query.get("symbol") || "");
}

async function refresh() {
  if (document.hidden) return;
  if (page === "stock") await refreshStock($("stockBox"));
  else if (page === "portfolio") await refreshPortfolio($("page-portfolio"));
  else if (page === "list") await loadList($("page-list"));
}

function schedule() {
  setTimeout(async () => {
    await refresh();
    schedule();
  }, isMarketHours() ? 30000 : 300000);
}

const search = attachStockSearch($("stockSearch"), $("stockList"), (x) => {
  $("stockSearch").value = "";
  $("stockSearch").blur();
  location.hash = `#/stock/${encodeURIComponent(x.symbol)}`;
});
$("searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  search.submit();
});
window.addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => !document.hidden && refresh());
route();
schedule();
