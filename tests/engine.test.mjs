import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  computeGrahamNumber,
  computeIntrinsicDcf,
  computeMarginOfSafety,
  searchMasterUniverse,
  resolveSearchAction,
  selectSectorPeers,
  validateFundamentals,
  analyzeStock,
} from "../public/js/engine.js";
import { REFERENCE_STOCKS, getSnapshotStock } from "./fixtures/reference-stocks.mjs";

const masterUniverse = JSON.parse(
  fs.readFileSync(new URL("../public/data/nse_bse_master.json", import.meta.url), "utf-8")
);

test("Graham Number returns null for non-positive EPS or BVPS", () => {
  assert.equal(computeGrahamNumber(-10, 200), null);
  assert.equal(computeGrahamNumber(50, 0), null);
  const g = computeGrahamNumber(24.8, 41.5);
  assert.ok(Math.abs(g - Math.sqrt(22.5 * 24.8 * 41.5)) < 0.05);
});

test("Margin of Safety computes upside/downside relative to currentPrice", () => {
  assert.equal(computeMarginOfSafety(1000, 800), 25);
  assert.equal(computeMarginOfSafety(800, 1000), -20);
  assert.equal(computeMarginOfSafety(null, 800), null);
});

test("Banks/NBFCs use 2-Stage Excess Return Model", () => {
  const hdfc = getSnapshotStock("HDFCBANK.NS");
  const dcf = computeIntrinsicDcf(hdfc);
  assert.equal(dcf.method, "2-Stage Excess Return (Bank/NBFC)");
  assert.ok(dcf.value > hdfc.fundamentals.bvps);
});

test("Master index resolves BSE codes, .BO, corporate aliases, and disambiguates Tata", () => {
  const bseRes = searchMasterUniverse("500325", masterUniverse);
  assert.equal(bseRes[0].symbol, "RELIANCE.BO");

  const boRes = searchMasterUniverse("RELIANCE.BO", masterUniverse);
  assert.equal(boRes[0].symbol, "RELIANCE.BO");

  const zomRes = searchMasterUniverse("Zomato", masterUniverse);
  assert.equal(zomRes[0].symbol, "ETERNAL.NS");

  const tataMatches = searchMasterUniverse("Tata", masterUniverse);
  const action = resolveSearchAction(tataMatches);
  assert.equal(action.action, "disambiguate");
});

test("SEBI 4-tier peer selection never mixes Pharma with IT/FMCG", () => {
  const sun = getSnapshotStock("SUNPHARMA.NS");
  const { peers } = selectSectorPeers(sun, masterUniverse, 4);
  assert.ok(peers.every((p) => p.basicIndustry === "Pharmaceuticals"));
});

test("All snapshot stocks pass Q1-Q4 vs Annual PAT reconciliation", () => {
  for (const stock of Object.values(REFERENCE_STOCKS)) {
    const warnings = validateFundamentals(stock);
    assert.equal(warnings.length, 0, `${stock.symbol} had warnings: ${warnings.join("; ")}`);
  }
});

test("Composite analysis produces bounded score and valid rating", () => {
  const tmcv = getSnapshotStock("TMCV.NS");
  const res = analyzeStock(tmcv, []);
  assert.ok(res.totalScore >= 0 && res.totalScore <= 100);
  assert.ok(["STRONG BUY", "BUY", "HOLD", "SELL"].includes(res.rating));
});
