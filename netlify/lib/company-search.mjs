// Finds companies by name, symbol, short form or nickname in NSE's own list.
import { GROUPS } from "./peers.mjs";

// Everyday names that appear in neither the official name nor the symbol
const NICKNAMES = {
  sbi: "SBIN", "p&g": "PGHH", "angel broking": "ANGELONE", zomato: "ETERNAL", blinkit: "ETERNAL", jockey: "PAGEIND", policybazaar: "POLICYBZR", airtel: "BHARTIARTL", hul: "HINDUNILVR",
  "l&t": "LT", ril: "RELIANCE", jio: "JIOFIN", fevicol: "PIDILITIND", "royal enfield": "EICHERMOT", zudio: "TRENT",
  tanishq: "TITAN", dominos: "JUBLFOOD", maggi: "NESTLEIND", lic: "LICI", "mazagon dock": "MAZDOCK", vi: "IDEA", vodafone: "IDEA",
};
const SMALL_WORDS = new Set(["limited", "ltd", "the", "of", "and"]);

/** "H.G. Infra Engineering Limited" → ["hg","infra","engineering"], so "HG INFRA" and "h g infra" match. */
export function nameWords(text) {
  const raw = text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w && !SMALL_WORDS.has(w));
  const out = [];
  let initials = false;
  for (const w of raw) {
    if (w.length === 1 && initials) out[out.length - 1] += w;
    else out.push(w);
    initials = w.length === 1;
  }
  return out;
}

/** Edits needed to turn a into b (a swap of two neighbours counts once), or 9 when over `max`. */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return 9;
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length] <= max ? prev[b.length] : 9;
}
const typosAllowed = (w) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);

const wellKnown = new Set(Object.values(GROUPS).flat());

export function buildIndex(list) {
  return list.map(([symbol, name]) => {
    const words = nameWords(name);
    const base = symbol.replace(/(-SM)?\.NS$/, "");
    return { symbol, name, words, base: base.toLowerCase(), plainBase: base.toLowerCase().replace(/[^a-z0-9]/g, ""), joined: words.join(""), short: words.map((w) => w[0]).join(""), known: wellKnown.has(base) };
  });
}

function scoreOf(c, q) {
  if (c.base === q.raw || c.plainBase === q.joined) return 100;
  if (q.nickname === c.base) return 99;
  if (c.joined === q.joined) return 95;
  if (q.words.every((w, i) => c.words[i]?.startsWith(w)) || c.joined.startsWith(q.joined)) return 80;
  if (q.joined.length >= 3 && c.short === q.joined) return 78;
  if (q.words.every((w) => c.words.some((x) => x.startsWith(w)))) return 70;
  if (q.joined.length >= 3 && c.plainBase.startsWith(q.joined)) return 65;
  if (q.joined.length >= 4 && (c.joined.includes(q.joined) || c.plainBase.includes(q.joined))) return 50;
  return 0;
}

function typoScore(c, q) {
  let edits = 0;
  for (const w of q.words) {
    const max = typosAllowed(w);
    const best = Math.min(...c.words.map((x) => (x.startsWith(w) ? 0 : max ? editDistance(w, x, max) : 9)));
    if (best > max) return 0;
    edits += best;
  }
  return 40 - edits;
}

/** { exact, close }: `close` holds spelling guesses and is filled only when nothing else fits. */
export function searchCompanies(index, text, limit = 8) {
  const raw = text.trim().toLowerCase().replace(/\.(ns|bo)$/, "").replace(/\s+/g, " ");
  const words = nameWords(raw);
  if (!words.length) return { exact: [], close: [] };
  const q = { raw, words, joined: words.join(""), nickname: NICKNAMES[raw]?.toLowerCase() };
  const rank = (score) =>
    index
      .map((c) => ({ c, score: score(c, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.c.known - a.c.known || a.c.name.length - b.c.name.length)
      .slice(0, limit)
      .map(({ c, score: s }) => ({ symbol: c.symbol, name: c.name, exact: s >= 95 }));
  const exact = rank(scoreOf);
  return { exact, close: exact.length ? [] : rank(typoScore) };
}
