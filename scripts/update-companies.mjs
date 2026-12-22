// Rebuilds public/data/nse_companies.json (names and symbols only) from NSE's official lists.
// Run now and then to pick up new listings: node scripts/update-companies.mjs
import fs from "node:fs/promises";
import { fetchQuotes } from "../netlify/lib/market.mjs";

const BASE = "https://nsearchives.nseindia.com/";
async function rows(file) {
  const res = await fetch(BASE + file, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  return (await res.text()).trim().split("\n").slice(1).map((l) => l.split(",").map((x) => x.trim()));
}

const [main, sme] = await Promise.all([rows("content/equities/EQUITY_L.csv"), rows("emerge/corporates/content/SME_EQUITY_L.csv")]);
const list = new Map(main.map((r) => [`${r[0]}.NS`, r[1]]));
// Yahoo adds -SM to the symbols of most small companies on NSE Emerge, but not all of them
const small = sme.filter((r) => !list.has(`${r[0]}.NS`));
for (let i = 0; i < small.length; i += 80) {
  const part = small.slice(i, i + 80);
  const { quotes } = await fetchQuotes(part.map((r) => `${r[0]}-SM.NS`));
  // Without this a refused request would look like "no -SM symbol" and save wrong symbols
  if (Object.keys(quotes).length < part.length / 2) throw new Error("Yahoo refused the check, so the saved list was kept. Try again later");
  for (const r of part) list.set(quotes[`${r[0]}-SM.NS`] ? `${r[0]}-SM.NS` : `${r[0]}.NS`, r[1]);
}
if (list.size < 2500) throw new Error(`Only ${list.size} companies received, so the saved list was kept`);
await fs.writeFile("public/data/nse_companies.json", `[\n${[...list].map((x) => JSON.stringify(x)).join(",\n")}\n]\n`);
console.log(`${list.size} companies saved`);
