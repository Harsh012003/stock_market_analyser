// "IPOs": open, upcoming and recently closed issues, GMP, and a check of the accounts.
import { analyzeIpo } from "./ipo.js";
import { callApi, dateText, errorBox, esc, flagList, money, safeUrl, timeText, verdictBadge } from "./util.js";

let data = null;
let tab = "Open";
const details = {}; // slug -> ipo | { error }
const openSlugs = new Set();

const CREDIT = '<p class="soft">IPO data by <a href="https://www.ipoguru.in/" target="_blank" rel="noopener">IPO Guru</a></p>';
const TABS = [["Open", "Open now"], ["Upcoming", "Coming soon"], ["Closed", "Closed recently"]];

function gmpText(ipo) {
  const g = ipo.gmp;
  if (!g || g.price === null || g.price === undefined || g.price === "") return '<strong>Not quoted</strong>';
  const pct = parseFloat(g.percentage);
  return `<strong>₹${esc(g.price)}${Number.isFinite(pct) ? ` (${pct > 0 ? "+" : ""}${pct.toFixed(1)}%)` : ""}</strong><span class="soft">${esc(g.updated_at_label || "time not given")}</span>`;
}

function detailBlock(ipo) {
  const d = details[ipo.slug];
  if (data.plan === "free") {
    return `<div class="notice">The accounts of IPO companies are not in the free data plan this site uses, so we can't judge this IPO. Read the financial pages of its offer document (RHP) before you apply.</div>`;
  }
  if (!d) return '<p class="soft" role="status">Loading the accounts…</p>';
  if (d.error) return `<div class="notice bad">Could not load the accounts: ${esc(d.error)}</div>`;
  const a = analyzeIpo(d);
  const rows = [["Sales", "revenue"], ["Profit", "profit"], ["Owners' money (net worth)", "netWorth"], ["Borrowings", "borrowing"]].filter(([, k]) => a.periods.some((p) => p[k] !== null));
  const fmt = (v) => (v === null ? "–" : `${money(v, 1)} Cr`);
  const newest = [...a.periods].reverse();
  const docs = Object.entries(d.documents || {}).map(([k, v]) => [k, safeUrl(typeof v === "string" ? v : v?.url)]).filter(([, u]) => u);
  const texts = (list) => (Array.isArray(list) ? list : []).filter((x) => typeof x === "string").slice(0, 6);
  return `<div class="ipo-detail">
    <p>${verdictBadge(a.result.key, a.result.label)} ${esc(a.result.meaning)}</p>
    ${a.good.length ? `<h4>Good points</h4><ul class="points good">${a.good.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${a.flags.length ? `<h4>Things to check</h4>${flagList(a.flags)}` : ""}
    ${rows.length ? `<h4>Accounts from the offer document</h4><div class="scroll"><table class="table"><thead><tr><th></th>${newest.map((p) => `<th class="n">${esc(p.label)}${p.fullYear ? "" : "<br><small>part of a year</small>"}</th>`).join("")}</tr></thead><tbody>${rows.map(([name, k]) => `<tr><td>${name}</td>${newest.map((p) => `<td class="n">${fmt(p[k])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
    ${texts(d.company?.risks).length ? `<h4>Risks noted by IPO Guru</h4><ul class="points weak">${texts(d.company.risks).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${docs.length ? `<p>Official documents: ${docs.map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(k.replace(/_/g, " ").toUpperCase())}</a>`).join(", ")}</p>` : ""}
    <p class="soft"><strong>Not checked:</strong> promoter and staff pay, deals with the promoter's other companies, bank statements and quarter-by-quarter results. Pay and related deals are in the offer document. Bank transactions are never made public.</p>
  </div>`;
}

function ipoCard(ipo) {
  const open = openSlugs.has(ipo.slug);
  const fact = (name, value) => `<div><small>${name}</small>${value}</div>`;
  const strong = (v) => `<strong>${v}</strong>`;
  return `<article class="card">
    <div class="holding-top"><div><h3>${esc(ipo.display_name || ipo.name)}</h3><p class="soft">${esc(ipo.type)}${ipo.industry ? ` · ${esc(ipo.industry)}` : ""}</p></div></div>
    <div class="facts">
      ${fact("Dates to apply", strong(ipo.dates_tba || !ipo.open_date ? "Not announced" : `${dateText(ipo.open_date).replace(/ \d{4}$/, "")} to ${dateText(ipo.close_date)}`))}
      ${fact("Price per share", strong(ipo.price_max ? (ipo.price_min && ipo.price_min !== ipo.price_max ? `${money(ipo.price_min)} to ${money(ipo.price_max)}` : money(ipo.price_max)) : "Not announced"))}
      ${fact("Smallest amount", strong(ipo.min_investment ? money(ipo.min_investment, 0) : "Not announced") + (ipo.lot_size ? `<span class="soft">${ipo.lot_size} shares</span>` : ""))}
      ${fact("Total size", strong(ipo.issue_size ? `₹${esc(ipo.issue_size)} Cr` : "Not announced"))}
      ${ipo.subscription_total ? fact("Applied for so far", strong(`${esc(ipo.subscription_total)} times`)) : ""}
      ${fact("GMP (unofficial)", gmpText(ipo))}
      ${ipo.listing_price ? fact("Listed at", strong(`₹${esc(ipo.listing_price)}`) + (typeof ipo.listing_gain_percent === "number" ? `<span class="${ipo.listing_gain_percent >= 0 ? "up" : "down"}">${ipo.listing_gain_percent > 0 ? "+" : ""}${ipo.listing_gain_percent.toFixed(1)}%</span>` : "")) : ""}
    </div>
    <button class="btn" data-ipo="${esc(ipo.slug)}" aria-expanded="${open}">${open ? "Hide" : "Check this company"}</button>
    ${open ? detailBlock(ipo) : ""}
  </article>`;
}

function draw(box) {
  const head = `<div class="page-head"><div><h2>IPOs</h2><p class="soft">New shares you can apply for, and whether the company's accounts look sound.</p></div></div>`;
  if (!data.configured) {
    box.innerHTML = `${head}<section class="card empty"><h3>IPO data is not connected yet</h3><p>This page needs a data key that only the site owner can add:</p>
      <ol><li>Sign up at the <a href="https://www.ipoguru.in/developer/login" target="_blank" rel="noopener">IPO Guru developer page</a> and copy the key.</li><li>In Netlify open Site configuration, then Environment variables, and add <code>IPOGURU_API_KEY</code> with that key.</li><li>Deploy the site again.</li></ol>
      <p class="soft">The free plan shows the IPO list, dates, prices and GMP. Company accounts, needed for the analysis, start with the ₹99 a month plan.</p></section>`;
    return;
  }
  const list = data.ipos.filter((x) => x.status === tab);
  const count = (s) => data.ipos.filter((x) => x.status === s).length;
  box.innerHTML = `${head}
    <div class="tabs" role="group" aria-label="Which IPOs to show">${TABS.map(([k, name]) => `<button data-tab="${k}" aria-pressed="${k === tab}">${name} (${count(k)})</button>`).join("")}</div>
    <div class="notice"><p><strong>About GMP:</strong> the grey market premium is what people pay privately for the shares before listing. It is unofficial, can be manipulated and often turns out wrong. We show it, but never use it to judge an IPO.</p></div>
    ${list.map(ipoCard).join("") || `<section class="card empty"><p>No IPOs here at the moment.</p></section>`}
    <p class="soft">${data.stale ? "Old data" : "Updated"} ${esc(timeText(data.fetchedAt))}</p>${CREDIT}`;
  box.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => ((tab = b.dataset.tab), draw(box))));
  box.querySelectorAll("[data-ipo]").forEach((b) => b.addEventListener("click", async () => {
    const slug = b.dataset.ipo;
    if (openSlugs.delete(slug)) return draw(box);
    openSlugs.add(slug);
    const ready = data.plan === "free" || (details[slug] && !details[slug].error);
    if (!ready) delete details[slug];
    draw(box);
    if (ready) return;
    try {
      details[slug] = (await callApi(`ipos?slug=${encodeURIComponent(slug)}`)).ipo || { error: "No details returned." };
    } catch (err) {
      details[slug] = { error: err.message };
    }
    draw(box);
  }));
}

export async function showIpos(box) {
  if (!data) box.innerHTML = '<div class="loading" role="status">Loading IPOs…</div>';
  try {
    const first = !data;
    data = await callApi("ipos");
    if (first && data.configured && !data.ipos.some((x) => x.status === "Open")) tab = "Upcoming";
    draw(box);
  } catch (err) {
    if (data) return draw(box);
    box.innerHTML = errorBox("Could not load IPOs", err.message);
    box.querySelector("[data-retry]").addEventListener("click", () => showIpos(box));
  }
}
