import test from "node:test";
import assert from "node:assert/strict";
import {
  computeGrahamNumber,
  computeIntrinsicDcf,
  computeMarginOfSafety,
  fuzzyMatchStocks,
  analyzeStock,
} from "../public/js/engine.js";
import { REFERENCE_STOCKS, getSnapshotStock } from "../public/js/data.js";

test("Graham Number returns null for non-positive EPS or BVPS", () => {
  assert.equal(computeGrahamNumber(-10, 200), null);
  assert.equal(computeGrahamNumber(50, 0), null);
  const g = computeGrahamNumber(88.4, 245.6);
  assert.ok(Math.abs(g - Math.sqrt(22.5 * 88.4 * 245.6)) < 0.05);
});

test("Margin of Safety calculation is accurate", () => {
  assert.equal(computeMarginOfSafety(1000, 800), 20);
  assert.equal(computeMarginOfSafety(1000, 1100), -10);
  assert.equal(computeMarginOfSafety(null, 800), null);
});

test("Banks/NBFCs use Justified P/B instead of FCFF DCF", () => {
  const hdfc = getSnapshotStock("HDFCBANK.NS");
  const dcf = computeIntrinsicDcf(hdfc);
  assert.equal(dcf.method, "Justified P/B (Bank/NBFC)");
  assert.ok(dcf.value > 0);
});

test("Fuzzy search resolves common typos", () => {
  const matches = fuzzyMatchStocks("tata moters", REFERENCE_STOCKS, 20);
  assert.ok(matches.length > 0);
  assert.equal(matches[0].stock.symbol, "TATAMOTORS.NS");
});

test("Composite analysis produces bounded score and valid rating", () => {
  const tata = getSnapshotStock("TATAMOTORS.NS");
  const res = analyzeStock(tata, REFERENCE_STOCKS);
  assert.ok(res.totalScore >= 0 && res.totalScore <= 100);
  assert.ok(["STRONG BUY", "BUY", "HOLD", "SELL"].includes(res.rating));
});
