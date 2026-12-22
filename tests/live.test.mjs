import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import analyze from "../netlify/functions/analyze.mjs";
import quotes from "../netlify/functions/quotes.mjs";
import { resetCaches } from "../netlify/lib/market.mjs";
import { fakeYahoo } from "./fixtures/fake-yahoo.mjs";

const call = (fn, qs) => fn(new Request(`https://site.test/x?${qs}`));
beforeEach(() => {
  resetCaches();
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
  assert.equal(s.peersData.length, 4);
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
  const app = fs.readFileSync(new URL("../public/js/app.js", import.meta.url), "utf-8");
  assert.doesNotMatch(app, /REFERENCE_STOCKS|getSnapshotStock/);
});
