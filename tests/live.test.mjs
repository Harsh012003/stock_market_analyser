import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import analyze from "../netlify/functions/analyze.mjs";
import searchFn from "../netlify/functions/search.mjs";
import newsFn from "../netlify/functions/news.mjs";
import { namesCompany, resetNewsCache } from "../netlify/lib/news.mjs";
import ipos, { resetIpoCache } from "../netlify/functions/ipos.mjs";
import quotes from "../netlify/functions/quotes.mjs";
import { buildPriceStats, resetCaches } from "../netlify/lib/market.mjs";
import { closestBySize, findPeerGroup, GROUPS } from "../netlify/lib/peers.mjs";
import { fakeYahoo } from "./fixtures/fake-yahoo.mjs";
import { fakeIpoGuru } from "./fixtures/fake-ipoguru.mjs";

const call = (fn, qs) => fn(new Request(`https://site.test/x?${qs}`));
beforeEach(() => {
  resetCaches();
  resetNewsCache();
  console.error = () => {};
});

test("name and price come from the live source, not from the index file", async () => {
  globalThis.fetch = fakeYahoo({ price: 1010 });
  const s = await (await call(analyze, "symbol=TCS.NS")).json();
  assert.equal(s.name, "TCS Live Name Ltd");
  assert.equal(s.price, 1010);
  assert.equal(s.changePct, 1);
  assert.equal(s.fundamentals.pe, 20.2);
  assert.deepEqual(s.annualHistory.map((r) => r.period), ["FY24", "FY25", "FY26"]);
  assert.equal(s.fundamentals.rocePct, 20);
  assert.equal(s.peerGroup.label, "Large IT services");
  assert.deepEqual(s.peersData.map((p) => p.symbol).sort(), ["HCLTECH.NS", "INFY.NS", "LTM.NS", "TECHM.NS", "WIPRO.NS"]);
  assert.equal(s.priceStats.weeks, 60);
  assert.equal(s.sentiment.articles.length, 1);
});

test("without a Yahoo session, the daily change is still against yesterday's close", async () => {
  globalThis.fetch = fakeYahoo({ noSession: true });
  const s = await (await call(analyze, "symbol=TCS.NS")).json();
  assert.equal(s.changePct, 1);
  assert.deepEqual(s.meta.missing, ["ratios"]);
  assert.equal(s.fundamentals.roePct, null);
});

test("market cap uses the reported share count when Yahoo omits it", async () => {
  globalThis.fetch = fakeYahoo({ noShares: true, price: 1000 });
  const s = await (await call(analyze, "symbol=TCS.NS&lite=1")).json();
  assert.equal(s.fundamentals.sharesCr, 360);
  assert.equal(s.marketCapCr, 360000);
});

test("statements reported in US dollars are converted to rupees", async () => {
  globalThis.fetch = fakeYahoo({ currency: "USD" });
  const s = await (await call(analyze, "symbol=INFY.NS&lite=1")).json();
  assert.equal(s.annualHistory[2].revenueCr, (3e10 * 90) / 1e7);
  assert.equal(s.fundamentals.bvps, 360);
  assert.equal(s.fundamentals.evToEbitda, 10);
});

test("failures are errors, are never cached, and never carry a price", async () => {
  globalThis.fetch = fakeYahoo({ down: true });
  for (const [fn, qs] of [[analyze, "symbol=TCS.NS"], [quotes, "symbols=TCS.NS"]]) {
    const res = await call(fn, qs);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.json();
    assert.match(body.message, /429/);
    assert.equal(body.price, undefined);
  }
});

test("many symbols cost one batched request, and unknown ones are reported", async () => {
  globalThis.fetch = fakeYahoo();
  const body = await (await call(quotes, "symbols=TCS.NS,INFY.NS,M%26M.NS,NOPE.NS")).json();
  assert.deepEqual(Object.keys(body.quotes).sort(), ["INFY.NS", "M&M.NS", "TCS.NS"]);
  assert.ok(body.errors["NOPE.NS"]);
  assert.equal(fetch.calls.filter((c) => c === "/v7/finance/quote").length, 1);
});

test("the site ships no stock prices", () => {
  assert.equal(fs.existsSync(new URL("../public/js/data.js", import.meta.url)), false);
  const master = fs.readFileSync(new URL("../public/data/nse_bse_master.json", import.meta.url), "utf-8");
  assert.doesNotMatch(master, /"price"/);
});

test("peers are in the same business; Yahoo's industry is the fallback and is labelled", async () => {
  assert.deepEqual(findPeerGroup("TMCV.NS").members, ["ASHOKLEY", "FORCEMOT", "SMLMAH", "OLECTRA"]);
  assert.ok(!findPeerGroup("RELIANCE.NS").members.includes("TCS"));
  assert.equal(findPeerGroup("NOSUCH.NS"), null);
  for (const [name, m] of Object.entries(GROUPS)) assert.equal(new Set(m).size, m.length, name);
  assert.deepEqual(closestBySize([{ s: 1, marketCapCr: 10 }, { s: 2, marketCapCr: 900 }], 1000, 1).map((x) => x.s), [2]);
  globalThis.fetch = fakeYahoo();
  const s = await (await call(analyze, "symbol=PAGEIND.NS")).json();
  assert.equal(s.peerGroup.matchType, "industry");
  assert.deepEqual(s.peersData.map((p) => p.symbol), ["SAMEIND.NS"]);
});

test("a demerger drop does not blow up the price swings", () => {
  const flat = Array.from({ length: 100 }, (_, i) => 100 + (i % 2));
  const split = [...flat, ...flat.map((v) => v * 0.4)];
  assert.ok(buildPriceStats(split).volatilityPct < 30);
  assert.equal(buildPriceStats([1, 2, 3]), null);
});

test("headlines must name the company", () => {
  assert.ok(namesCompany("Tata Motors rises 3%", "Tata Motors Limited"));
  assert.ok(namesCompany("L&T wins order", "Larsen & Toubro Limited", ["L&T"]));
  assert.ok(!namesCompany("Meta Tech Ventures Share Price Today", "Tata Motors Limited", ["TMCV"]));
});

test("IPOs: no key, key, plan limits, and failures", async () => {
  resetIpoCache();
  delete process.env.IPOGURU_API_KEY;
  assert.equal((await (await call(ipos, "")).json()).configured, false);
  process.env.IPOGURU_API_KEY = "secret-key";
  globalThis.fetch = fakeIpoGuru({ plan: "free" });
  const res = await call(ipos, "");
  assert.match(res.headers.get("netlify-cdn-cache-control"), /durable, s-maxage=10800/);
  const text = await res.text();
  assert.equal(JSON.parse(text).ipos.length, 3);
  assert.doesNotMatch(text, /secret-key/);
  assert.equal(fetch.calls[0].key, "secret-key");
  await call(ipos, "");
  assert.equal(fetch.calls.length, 1, "second request is served from memory");
  assert.equal((await call(ipos, "slug=../me")).status, 400);
  resetIpoCache();
  globalThis.fetch = fakeIpoGuru({ status: 429 });
  assert.equal((await call(ipos, "")).status, 502);
  await call(ipos, "");
  assert.equal(fetch.calls.length, 1, "a used-up limit is not hammered");
  delete process.env.IPOGURU_API_KEY;
});

test("news: one refusal is retried; a lasting one is reported, not shown as no news", async () => {
  globalThis.fetch = fakeYahoo({ newsFailures: 1 });
  let s = await (await call(analyze, "symbol=TCS.NS")).json();
  assert.equal(s.sentiment.failed, false);
  assert.equal(s.sentiment.articles.length, 1);
  resetNewsCache();
  globalThis.fetch = fakeYahoo({ newsFailures: 99 });
  s = await (await call(analyze, "symbol=TCS.NS")).json();
  assert.equal(s.price, 1010);
  assert.equal(s.sentiment.failed, true);
  assert.equal((await call(newsFn, "symbol=TCS.NS")).status, 502);
  globalThis.fetch = fakeYahoo();
  assert.equal((await (await call(newsFn, "symbol=TCS.NS")).json()).articles.length, 1);
});

test("news: company names made of common words still match their own headlines", () => {
  assert.ok(namesCompany("Page Industries nears 52-week low", "Page Industries Limited", ["PAGEIND"]));
  assert.ok(!namesCompany("Front page news on markets", "Page Industries Limited", ["PAGEIND"]));
  assert.ok(namesCompany("Coal India raises prices", "Coal India Limited", ["COALINDIA"]));
  assert.ok(!namesCompany("Coal stocks fall", "Coal India Limited", ["COALINDIA"]));
});

test("search: finds companies however the name is typed", async () => {
  const first = async (q) => (await (await call(searchFn, `q=${encodeURIComponent(q)}`)).json()).results[0]?.symbol;
  globalThis.fetch = async () => new Response("", { status: 429 }); // NSE's list alone must be enough
  for (const [q, symbol] of Object.entries({
    "HG INFRA": "HGINFRA.NS", "h.g. infra": "HGINFRA.NS", "infra hg": "HGINFRA.NS", SBI: "SBIN.NS", LIC: "LICI.NS", "L&T": "LT.NS",
    "d mart": "DMART.NS", zomato: "ETERNAL.NS", relience: "RELIANCE.NS", "j k cement": "JKCEMENT.NS", "TCS.NS": "TCS.NS", xyzqwk: undefined,
  })) assert.equal(await first(q), symbol, q);
});

test("ipos: grey market premiums are never passed on", async () => {
  resetIpoCache();
  process.env.IPOGURU_API_KEY = "test";
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true, plan: "free", data: [{ slug: "a-ipo", name: "A", gmp: { price: "9" } }] }));
  const out = await (await call(ipos, "")).json();
  delete process.env.IPOGURU_API_KEY;
  assert.deepEqual(out.ipos, [{ slug: "a-ipo", name: "A" }]);
});
