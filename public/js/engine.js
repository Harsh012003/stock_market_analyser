// Search, fair value and part-scores for one stock

const LEGAL_SUFFIXES = new Set([
  "ltd",
  "limited",
  "company",
  "co",
  "corp",
  "corporation",
  "plc",
  "inc",
  "pvt",
]);

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

/**
 * Search ISIN-linked NSE/BSE Master Universe with .BO / 6-digit BSE targeting,
 * legal suffix stripping, corporate-action aliases, and multi-token matching.
 */
export function searchMasterUniverse(query, universe, tolerancePct = 20) {
  const raw = (query || "").trim();
  if (!raw || !Array.isArray(universe)) return [];
  const qLower = raw.toLowerCase();
  const forceBse = qLower.endsWith(".bo") || /^\d{6}$/.test(qLower);
  const cleanQ = qLower.replace(/\.(ns|bo)$/i, "");
  const qTokens = cleanQ.split(/\s+/).filter((t) => t && !LEGAL_SUFFIXES.has(t));
  const maxDistRatio = clamp(tolerancePct / 100, 0.05, 0.45);

  const results = [];
  for (const item of universe) {
    const nseBase = (item.nseSymbol || "").toLowerCase();
    const bseCode = String(item.bseCode || "").toLowerCase();
    const isin = (item.isin || "").toLowerCase();
    const nameLower = (item.name || "").toLowerCase();
    const aliases = (item.aliases || []).map((a) => a.toLowerCase());

    if (forceBse && !bseCode) continue;

    // 1. Exact ticker, BSE scrip code, ISIN, or corporate alias match
    if (
      nseBase === cleanQ ||
      bseCode === cleanQ ||
      isin === cleanQ ||
      aliases.includes(cleanQ)
    ) {
      const symbol = forceBse && item.bseTicker ? item.bseTicker : item.primaryTicker;
      results.push({ item, symbol, score: 1.0, matchType: "exact" });
      continue;
    }

    // 2. Prefix & multi-token word matching
    const nameTokens = nameLower.split(/\s+/).filter((t) => t && !LEGAL_SUFFIXES.has(t));
    let score = 0;
    if (nseBase.startsWith(cleanQ) || nameLower.startsWith(cleanQ)) {
      score = 0.9;
    } else if (
      qTokens.length > 0 &&
      qTokens.every((qt) => nameTokens.some((nt) => nt.startsWith(qt)))
    ) {
      score = 0.85;
    } else if (qTokens.length > 0) {
      const compactQ = qTokens.join("");
      const targets = [nseBase, nameTokens.join(""), ...nameTokens];
      let bestSim = 0;
      for (const target of targets) {
        if (!target) continue;
        const dist = levenshtein(compactQ, target);
        const sim = 1 - dist / Math.max(compactQ.length, target.length, 1);
        if (sim > bestSim) bestSim = sim;
      }
      if (bestSim >= 1 - maxDistRatio) score = bestSim * 0.82;
    }

    if (score > 0) {
      const symbol = forceBse && item.bseTicker ? item.bseTicker : item.primaryTicker;
      results.push({
        item,
        symbol,
        score,
        matchType: score >= 0.85 ? "prefix" : "fuzzy",
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Show disambiguation whenever multiple close candidates exist (e.g. "Tata", "India").
 */
export function resolveSearchAction(matches) {
  if (!matches || matches.length === 0) return { action: "not_found" };
  const [top, second] = matches;
  const clearWinner =
    top.matchType === "exact" ||
    (top.score >= 0.88 && (!second || top.score - second.score >= 0.12));
  if (clearWinner) {
    return { action: "load", symbol: top.symbol, matchType: top.matchType };
  }
  return { action: "disambiguate", candidates: matches.slice(0, 8) };
}

export function isFinancialCompany(stock) {
  return Boolean(
    stock?.isFinancial ||
      /bank|financial|nbfc|insurance|capital\s*markets|credit\s*services|asset\s*management|holding\s*company/i.test(
        `${stock?.macroSector || ""} ${stock?.sector || ""} ${stock?.industry || ""} ${stock?.basicIndustry || ""}`
      )
  );
}

/** These sell goods but also own a lender, whose loans distort debt and cash flow in the group accounts. */
const LENDING_ARMS = new Set(["M&M", "ASHOKLEY", "BAJAJ-AUTO", "TVSMOTOR", "TVSHLTD", "LT", "ESCORTS", "PEL"]);
export const hasLendingArm = (stock) => LENDING_ARMS.has((stock?.symbol || "").replace(/\.(NS|BO)$/i, ""));

const isUtility = (stock) =>
  /power|utilit/i.test(`${stock?.macroSector || ""} ${stock?.sector || ""} ${stock?.industry || ""} ${stock?.yahooIndustry || ""}`);

/**
 * Benjamin Graham Number: sqrt(22.5 * EPS * BVPS)
 * Returns null when EPS <= 0 or BVPS <= 0.
 */
export function computeGrahamNumber(eps, bvps) {
  if (typeof eps !== "number" || typeof bvps !== "number") return null;
  if (eps <= 0 || bvps <= 0) return null;
  return Number(Math.sqrt(22.5 * eps * bvps).toFixed(2));
}

/**
 * Capital-Weighted After-Tax WACC DCF (Non-Financials) & 2-Stage Excess Return Model (Banks/NBFCs).
 */
export function computeIntrinsicDcf(stock) {
  const f = stock.fundamentals || {};
  const isFin = isFinancialCompany(stock);

  const beta = clamp(f.beta ?? 1.0, 0.5, 1.8);
  const rf = 0.0725; // India 10Y G-Sec yield (7.25%)
  const erp = 0.0475; // Implied India ERP (4.75%)
  const costOfEquity = clamp(rf + beta * erp, 0.095, 0.155);
  const terminalG = 0.045;

  // 2-Stage Excess Return Model for Banks / NBFCs / Financials
  if (isFin) {
    if (!f.bvps || !f.roePct || f.bvps <= 0) {
      return {
        value: null,
        method: "2-Stage Excess Return",
        waccPct: Number((costOfEquity * 100).toFixed(2)),
      };
    }
    const roe = clamp(f.roePct / 100, 0.08, 0.28);
    const retention = clamp(1 - (f.dividendYieldPct ? 0.22 : 0.2), 0.65, 0.9);
    let bv = f.bvps;
    let pvExcess = 0;

    for (let yr = 1; yr <= 5; yr++) {
      const yrRoe = roe + ((Math.max(roe * 0.85, costOfEquity + 0.01) - roe) * (yr - 1)) / 4;
      const excessReturn = bv * (yrRoe - costOfEquity);
      pvExcess += excessReturn / Math.pow(1 + costOfEquity, yr);
      bv = bv * (1 + yrRoe * retention);
    }

    const terminalRoe = clamp(roe * 0.85, costOfEquity + 0.015, 0.22);
    const terminalSpread = (bv * (terminalRoe - costOfEquity)) / Math.max(costOfEquity - terminalG, 0.03);
    const pvTerminal = terminalSpread / Math.pow(1 + costOfEquity, 5);
    const intrinsic = Math.max(0, f.bvps + pvExcess + pvTerminal);

    return {
      value: Number(intrinsic.toFixed(2)),
      method: "2-Stage Excess Return (Bank/NBFC)",
      waccPct: Number((costOfEquity * 100).toFixed(2)),
      growthPct: Number((terminalG * 100).toFixed(1)),
    };
  }

  // Capital-weighted after-tax WACC for Non-Financials
  const mcapCr = stock.marketCapCr || (stock.price && f.sharesCr ? stock.price * f.sharesCr : 0);
  const debtCr = Math.max(0, f.totalDebtCr ?? Math.max(0, f.netDebtCr ?? 0));
  const totalCap = mcapCr + debtCr;
  const kdPreTax = 0.085;
  const taxRate = 0.2517;
  const kdAfterTax = kdPreTax * (1 - taxRate);

  const wacc =
    totalCap > 0
      ? clamp((mcapCr / totalCap) * costOfEquity + (debtCr / totalCap) * kdAfterTax, 0.085, 0.145)
      : costOfEquity;

  if (!f.fcfCr || f.fcfCr <= 0 || !f.sharesCr || f.sharesCr <= 0) {
    return {
      value: null,
      method: "2-Stage FCFF DCF",
      waccPct: Number((wacc * 100).toFixed(2)),
    };
  }

  const rawGrowth = (f.earningsGrowthPct ?? f.revenueGrowthPct ?? 10) / 100;
  const g1 = clamp(rawGrowth, 0.05, 0.16);

  let pvFcf = 0;
  let fcf = f.fcfCr;
  for (let yr = 1; yr <= 5; yr++) {
    fcf = fcf * (1 + g1);
    pvFcf += fcf / Math.pow(1 + wacc, yr);
  }
  const terminalValue = (fcf * (1 + terminalG)) / Math.max(wacc - terminalG, 0.03);
  const pvTerminal = terminalValue / Math.pow(1 + wacc, 5);
  const evCr = pvFcf + pvTerminal;
  const equityCr = evCr - (f.netDebtCr ?? 0);
  const perShare = Math.max(0, equityCr / f.sharesCr);

  return {
    value: Number(perShare.toFixed(2)),
    method: "2-Stage FCFF DCF",
    waccPct: Number((wacc * 100).toFixed(2)),
    growthPct: Number((g1 * 100).toFixed(1)),
  };
}

/**
 * Standardized Margin of Safety (% upside/downside vs current price):
 * ((intrinsic - currentPrice) / currentPrice) * 100
 */
export function computeMarginOfSafety(intrinsicValue, currentPrice) {
  if (!intrinsicValue || !currentPrice || currentPrice <= 0) return null;
  return Number((((intrinsicValue - currentPrice) / currentPrice) * 100).toFixed(1));
}

export function computeQualityAssessment(stock) {
  const f = stock.fundamentals || {};
  const isFin = isFinancialCompany(stock);

  const checks = [];
  let points = 0;
  let maxPoints = 0;

  // 1. ROE
  maxPoints += 3;
  const roe = f.roePct;
  const roePass = roe !== null && roe !== undefined && roe >= 15;
  if (roePass) points += roe >= 22 ? 3 : 2.5;
  else if (roe !== null && roe !== undefined && roe >= 10) points += 1.5;
  checks.push({
    label: `ROE (${roe !== null && roe !== undefined ? roe.toFixed(1) + "%" : "N/A"})`,
    passed: roePass,
    note: roePass ? "Strong capital return (>=15%)" : "Below 15% benchmark",
  });

  if (isFin) {
    // 2. Return on Assets (RoA)
    // A figure the source doesn't publish is left out of the score, never assumed good or bad.
    const roa = f.roaPct;
    const hasRoa = roa !== null && roa !== undefined;
    const roaPass = hasRoa && roa >= 1.2;
    if (hasRoa) maxPoints += 3;
    if (roaPass) points += 2.7;
    else if (hasRoa) points += 1.5;
    checks.push({
      label: `RoA (${roa !== null && roa !== undefined ? roa.toFixed(2) + "%" : "N/A"})`,
      passed: roaPass,
      note: hasRoa ? "Bank/NBFC asset profitability (>=1.2%)" : "Not available, not scored",
    });

    // 3. Capital Adequacy (CAR)
    const car = f.carPct;
    const hasCar = car !== null && car !== undefined;
    const carPass = hasCar && car >= 14;
    if (hasCar) maxPoints += 2;
    if (carPass) points += 2;
    else if (hasCar) points += 1;
    checks.push({
      label: `Capital Adequacy (${car !== null && car !== undefined ? car.toFixed(1) + "%" : "N/A"})`,
      passed: carPass,
      note: hasCar ? "Well-capitalized (>=14%)" : "Not available, not scored",
    });

    // 4. Asset Quality (Net NPA)
    const nnpa = f.netNpaPct;
    const hasNpa = nnpa !== null && nnpa !== undefined;
    const npaPass = hasNpa && nnpa <= 1.0;
    if (hasNpa) maxPoints += 2;
    if (npaPass) points += 2;
    else if (hasNpa) points += 0.5;
    checks.push({
      label: `Net NPA (${nnpa !== null && nnpa !== undefined ? nnpa.toFixed(2) + "%" : "N/A"})`,
      passed: npaPass,
      note: !hasNpa ? "Not available, not scored" : npaPass ? "Clean loan book (<=1.0%)" : "Watch asset quality",
    });
  } else {
    // 2. ROCE
    maxPoints += 3;
    const roce = f.rocePct;
    const rocePass = roce !== null && roce !== undefined && roce >= 15;
    if (rocePass) points += roce >= 22 ? 3 : 2.5;
    else if (roce !== null && roce !== undefined && roce >= 10) points += 1.5;
    checks.push({
      label: `ROCE (${roce !== null && roce !== undefined ? roce.toFixed(1) + "%" : "N/A"})`,
      passed: rocePass,
      note: rocePass ? "Healthy operating capital return" : "ROCE below 15% or unavailable",
    });

    if (hasLendingArm(stock)) {
      checks.push({ label: "Debt and cash flow", passed: null, note: "Not scored: the group also owns a lending business" });
      return finishQuality(points, maxPoints, checks);
    }

    // 3. Debt-to-Equity. Power companies run on long, regulated loans, so more debt is normal there.
    maxPoints += 2;
    const de = f.debtToEquity;
    const [safe, fair] = isUtility(stock) ? [1.3, 2.5] : [0.6, 1.1];
    const dePass = de !== null && de !== undefined && de <= safe;
    if (dePass) points += 2;
    else if (de !== null && de !== undefined && de <= fair) points += 1;
    checks.push({
      label: `D/E Ratio (${de !== null && de !== undefined ? de.toFixed(2) : "N/A"})`,
      passed: dePass,
      note: dePass ? `Comfortable debt (${safe} or less)` : de === null || de === undefined ? "Not available" : "More debt than is comfortable",
    });

    // 4. Free Cash Flow
    maxPoints += 2;
    const cfPass = (f.fcfCr ?? 0) > 0;
    if (cfPass) points += 2;
    checks.push({
      label: "Free Cash Flow (3Y Norm)",
      passed: cfPass,
      note: cfPass
        ? `Positive FCF (₹${Math.round(f.fcfCr).toLocaleString("en-IN")} Cr)`
        : "Negative or unavailable FCF",
    });
  }

  return finishQuality(points, maxPoints, checks);
}

function finishQuality(points, maxPoints, checks) {
  const scoreOutOf10 = Number(((points / maxPoints) * 10).toFixed(1));
  const tier =
    scoreOutOf10 >= 7.5
      ? "High Quality"
      : scoreOutOf10 >= 5.0
      ? "Moderate Quality"
      : "Weak Quality";

  return { score: scoreOutOf10, tier, checks };
}

const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const known = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Yearly profit growth over years that describe the same company. Worked out with and without
 * one-time items, and the lower one is used: neither a windfall nor an "unusual" cost flatters it.
 */
export function profitGrowth(stock) {
  const rows = (stock.annualHistory || []).filter((r) => r.endDate >= (stock.comparableFrom || "")).slice(-3);
  const yearly = (key) => {
    const [first, end] = [rows[0]?.[key], rows.at(-1)?.[key]];
    return rows.length > 1 && first > 0 && end > 0 ? (Math.pow(end / first, 1 / (rows.length - 1)) - 1) * 100 : null;
  };
  const found = [yearly("coreProfitCr"), yearly("netProfitCr")].filter((v) => v !== null);
  return { pct: found.length ? Number(Math.min(...found).toFixed(1)) : null, years: rows.length - 1 };
}

/**
 * Fair value plus five part-scores (0-100). News and peers are shown to the reader but never
 * scored, so a stock gets the same verdict on every page.
 */
export function analyzeStock(stock) {
  const f = stock.fundamentals || {};
  const isFin = isFinancialCompany(stock);
  const graham = computeGrahamNumber(f.eps, f.bvps);
  const dcf = computeIntrinsicDcf(stock);

  // Graham's formula undervalues companies that need few assets, and lenders
  const assetLight = (f.pb ?? 0) > 4 || (f.rocePct ?? 0) > 25;
  let fairValue = dcf.value || null;
  if (!isFin && !assetLight && graham && dcf.value) {
    fairValue = Number((graham * 0.25 + dcf.value * 0.75).toFixed(2));
  }
  let upsidePct = computeMarginOfSafety(fairValue, stock.price);
  let fairValueNote = fairValue ? "" : "Not enough profit or cash-flow data for a fair value.";
  if (upsidePct !== null && (upsidePct > 75 || upsidePct < -50)) {
    // A formula this far from the market is far more likely to be wrong than right.
    fairValueNote = `Our formula gave ₹${Math.round(fairValue).toLocaleString("en-IN")}, too far from the market price to trust, so it is ignored.`;
    fairValue = null;
    upsidePct = null;
  }

  const quality = computeQualityAssessment(stock);
  const growth = profitGrowth(stock);

  let valuation = 40;
  if (upsidePct !== null) valuation = clamp(55 + upsidePct * 0.6, 15, 95);
  else if (f.pe) valuation = clamp(85 - f.pe, 20, 75);

  const growthParts = [];
  if (known(f.revenueGrowthPct)) growthParts.push(clamp(45 + f.revenueGrowthPct * 1.6, 10, 95));
  if (known(growth.pct)) growthParts.push(clamp(45 + growth.pct * 1.6, 10, 95));

  const above = stock.priceStats?.average40w ? (stock.price / stock.priceStats.average40w - 1) * 100 : null;
  const subScores = {
    quality: Math.round(clamp(quality.score * 10, 10, 98)),
    valuation: Math.round(valuation),
    growth: Math.round(avg(growthParts) ?? 50),
    trend: Math.round(above === null ? 50 : clamp(50 + above * 1.5, 15, 85)),
    dividends: Math.round(clamp(30 + (f.dividendYieldPct ?? 0) * 22, 25, 95)),
  };
  return {
    stock, isFinancial: isFin, grahamNumber: graham, dcf, fairValue, fairValueNote, upsidePct, quality,
    profitGrowthPct: growth.pct, profitGrowthYears: growth.years, aboveAveragePct: above === null ? null : Number(above.toFixed(1)), subScores,
  };
}
