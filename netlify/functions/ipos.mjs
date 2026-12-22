// Netlify Function: open, upcoming and recently closed IPOs, or one IPO in full (?slug=x).
// Source: the IPO Guru API. It needs a key in the IPOGURU_API_KEY environment variable.
import { jsonResponse } from "../lib/market.mjs";

const BASE = "https://www.ipoguru.in/api/v2";
const lastGood = new Map(); // path -> { savedAt, body }
let blockedUntil = 0;

/** The free plan allows 10 requests a day, so its answers are kept for hours, not minutes. */
const freshFor = (plan) => (!plan || plan === "free" ? 3 * 3600 : 1800);

async function ask(path) {
  const saved = lastGood.get(path);
  if (saved && Date.now() - saved.savedAt < freshFor(saved.body.plan) * 1000) return saved;
  try {
    if (Date.now() < blockedUntil) throw new Error("The IPO data limit for now has been used up.");
    const res = await fetch(BASE + path, {
      headers: { "X-API-KEY": process.env.IPOGURU_API_KEY, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 429) {
      blockedUntil = Date.now() + (Number(res.headers.get("retry-after")) || 3600) * 1000;
      throw new Error("The IPO data limit for now has been used up.");
    }
    if (res.status === 401 || res.status === 403) throw new Error("The IPO data key was not accepted.");
    if (!res.ok || !body.success) throw new Error(`IPO Guru: HTTP ${res.status}`);
    const entry = { savedAt: Date.now(), body };
    lastGood.set(path, entry);
    return entry;
  } catch (err) {
    if (saved) return { ...saved, stale: true };
    throw err;
  }
}

/** "durable" shares one copy between all Netlify servers, which keeps within the daily limit. */
function cached(body, seconds) {
  const res = jsonResponse(body);
  res.headers.set("Netlify-CDN-Cache-Control", `public, durable, s-maxage=${seconds}, stale-while-revalidate=${seconds}`);
  res.headers.set("Netlify-Vary", "query=slug");
  return res;
}

/** SEBI asked in November 2026 for grey market premiums not to be published, so they are never passed on. */
function withoutGmp(ipo) {
  if (!ipo) return ipo;
  return Object.fromEntries(Object.entries(ipo).filter(([key]) => !/gmp/i.test(key)));
}

export function resetIpoCache() {
  lastGood.clear();
  blockedUntil = 0;
}

export default async (request) => {
  const slug = new URL(request.url).searchParams.get("slug");
  if (slug !== null && !/^[a-z0-9-]{1,120}$/.test(slug)) return jsonResponse({ error: "Invalid 'slug'" }, 400);
  if (!process.env.IPOGURU_API_KEY) {
    return jsonResponse({ configured: false, message: "IPO data is not connected yet." });
  }
  try {
    const { body, savedAt, stale } = await ask(slug ? `/ipos/${slug}` : "/ipos?months=2");
    const out = {
      configured: true,
      plan: body.plan || "free",
      fetchedAt: new Date(savedAt).toISOString(),
      stale: Boolean(stale),
      ...(slug ? { ipo: withoutGmp(body.data) } : { ipos: (body.data || []).map(withoutGmp) }),
    };
    return stale ? jsonResponse(out) : cached(out, freshFor(body.plan));
  } catch (err) {
    console.error("ipos:", err.message);
    return jsonResponse({ configured: true, error: "IPO data unavailable", message: err.message }, 502);
  }
};
