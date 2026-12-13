// Deterministic, Factual Financial Calculation Engine

export const DEFAULT_WEIGHTS = {
  valuation: 25,
  quality: 30,
  growth: 18,
  sentiment: 12,
  dividends: 5,
  peerRank: 10,
};

export const DEFAULT_SETTINGS = {
  fuzzyTolerancePct: 20,
  bullishThreshold: 0.25,
  bearishThreshold: -0.25,
  cacheTtlMinutes: 15,
};

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

// Levenshtein distance for fuzzy search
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

export function fuzzyMatchStocks(query, stockMap, tolerancePct = 20) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [];
  const maxDistRatio = clamp(tolerancePct / 100, 0.05, 0.6);

  const scored = [];
  for (const stock of Object.values(stockMap)) {
    const sym = stock.symbol.toLowerCase();
    const symBase = sym.replace(/\.(ns|bo)$/, "");
    const name = stock.name.toLowerCase();

    if (sym === q || symBase === q) {
      scored.push({ stock, score: 1.0, matchType: "exact" });
      continue;
    }
    if (name.includes(q) || symBase.includes(q)) {
      scored.push({ stock, score: 0.92, matchType: "substring" });
      continue;
    }

    // Compare against symbol base and name words
    const candidates = [symBase, ...name.split(/\s+/)];
    let bestSim = 0;
    for (const cand of candidates) {
      if (!cand) continue;
      const dist = levenshtein(q, cand);
      const sim = 1 - dist / Math.max(q.length, cand.length, 1);
      if (sim > bestSim) bestSim = sim;
    }
    if (bestSim >= 1 - maxDistRatio * 1.5) {
      scored.push({ stock, score: bestSim, matchType: "fuzzy" });
    }
  }

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Benjamin Graham Number: sqrt(22.5 * EPS * BVPS)
 * Returns null when EPS <= 0 or BVPS <= 0 (to remain strictly factual).
 */
export function computeGrahamNumber(eps, bvps) {
  if (typeof eps !== "number" || typeof bvps !== "number") return null;
  if (eps <= 0 || bvps <= 0) return null;
  return Number(Math.sqrt(22.5 * eps * bvps).toFixed(2));
}

/**
 * 2-Stage DCF Intrinsic Value per share (in INR)
 * For Banks/NBFCs (isFinancial = true), uses Justified P/B Excess Return model:
 *   Intrinsic Price = BVPS * (ROE - g_terminal) / (CostOfEquity - g_terminal)
 */
export function computeIntrinsicDcf(stock) {
  const f = stock.fundamentals || {};
  const isFin =
    stock.isFinancial ||
    /bank|financial|nbfc|insurance/i.test(`${stock.sector} ${stock.industry}`);

  const beta = clamp(f.beta ?? 1.0, 0.5, 1.8);
  const rf = 0.07; // India 10Y G-Sec yield proxy (7.0%)
  const erp = 0.055; // India Equity Risk Premium (5.5%)
  const wacc = clamp(rf + beta * erp, 0.095, 0.15);
  const terminalG = 0.045; // Conservative 4.5% terminal growth

  if (isFin) {
    if (!f.bvps || !f.roePct || f.bvps <= 0) {
      return { value: null, method: "Justified P/B", waccPct: Number((wacc * 100).toFixed(2)) };
    }
    const roe = clamp(f.roePct / 100, 0.06, 0.28);
    const justifiedPb = clamp((roe - terminalG) / Math.max(wacc - terminalG, 0.03), 0.6, 5.5);
    return {
      value: Number((f.bvps * justifiedPb).toFixed(2)),
      method: "Justified P/B (Bank/NBFC)",
      waccPct: Number((wacc * 100).toFixed(2)),
      growthPct: Number((terminalG * 100).toFixed(1)),
    };
  }

  if (!f.fcfCr || f.fcfCr <= 0 || !f.sharesCr || f.sharesCr <= 0) {
    return { value: null, method: "2-Stage FCFF DCF", waccPct: Number((wacc * 100).toFixed(2)) };
  }

  const rawGrowth = (f.earningsGrowthPct ?? f.revenueGrowthPct ?? 10) / 100;
  const g1 = clamp(rawGrowth, 0.04, 0.16);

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

export function computeMarginOfSafety(intrinsicValue, currentPrice) {
  if (!intrinsicValue || !currentPrice || intrinsicValue <= 0) return null;
  return Number((((intrinsicValue - currentPrice) / intrinsicValue) * 100).toFixed(1));
}

export function computeQualityAssessment(stock) {
  const f = stock.fundamentals || {};
  const isFin =
    stock.isFinancial ||
    /bank|financial|nbfc|insurance/i.test(`${stock.sector} ${stock.industry}`);

  const checks = [];
  let points = 0;
  let maxPoints = 0;

  // 1. ROE
  maxPoints += 3;
  const roe = f.roePct;
  const roePass = roe !== null && roe >= 15;
  if (roePass) points += roe >= 22 ? 3 : 2.5;
  else if (roe !== null && roe >= 10) points += 1.5;
  checks.push({
    label: `ROE (${roe !== null ? roe.toFixed(1) + "%" : "N/A"})`,
    passed: roePass,
    note: roePass ? "Strong capital return (>=15%)" : "Below 15% benchmark",
  });

  // 2. ROCE (for non-financials) or Earnings Stability (for financials)
  maxPoints += 3;
  if (isFin) {
    const pbOk = f.pb !== null && f.pb <= 4.5 && (f.roePct ?? 0) >= 15;
    if (pbOk) points += 2.5;
    else points += 1.5;
    checks.push({
      label: `Bank/NBFC Capital Efficiency`,
      passed: (f.roePct ?? 0) >= 15,
      note: "ROCE N/A for financials; evaluated via ROE & P/B",
    });
  } else {
    const roce = f.rocePct;
    const rocePass = roce !== null && roce >= 15;
    if (rocePass) points += roce >= 22 ? 3 : 2.5;
    else if (roce !== null && roce >= 10) points += 1.5;
    checks.push({
      label: `ROCE (${roce !== null ? roce.toFixed(1) + "%" : "N/A"})`,
      passed: rocePass,
      note: rocePass ? "Healthy operating capital return" : "ROCE below 15% or unavailable",
    });
  }

  // 3. Debt-to-Equity (non-financials) or Growth Consistency (financials)
  maxPoints += 2;
  if (isFin) {
    const eg = f.earningsGrowthPct ?? 0;
    const egPass = eg >= 10;
    if (egPass) points += 2;
    else if (eg >= 5) points += 1;
    checks.push({
      label: `Profit Growth (${eg.toFixed(1)}%)`,
      passed: egPass,
      note: "D/E not applicable to deposit-taking institutions",
    });
  } else {
    const de = f.debtToEquity;
    const dePass = de !== null && de <= 0.6;
    if (dePass) points += 2;
    else if (de !== null && de <= 1.1) points += 1;
    checks.push({
      label: `D/E Ratio (${de !== null ? de.toFixed(2) : "N/A"})`,
      passed: dePass,
      note: dePass ? "Conservative leverage (<=0.6)" : "Elevated leverage",
    });
  }

  // 4. Cash Flow / Dividend Discipline
  maxPoints += 2;
  const cfPass = isFin ? (f.pe ?? 99) < 30 : (f.fcfCr ?? 0) > 0;
  if (cfPass) points += 2;
  checks.push({
    label: isFin ? "Valuation Discipline" : "Free Cash Flow",
    passed: cfPass,
    note: isFin
      ? cfPass
        ? "Reasonable earnings multiple"
        : "Rich earnings multiple"
      : cfPass
      ? `Positive FCF (₹${f.fcfCr?.toLocaleString("en-IN")} Cr)`
      : "Negative or unavailable FCF",
  });

  const scoreOutOf10 = Number(((points / maxPoints) * 10).toFixed(1));
  const tier =
    scoreOutOf10 >= 7.5
      ? "High Quality"
      : scoreOutOf10 >= 5.0
      ? "Moderate Quality"
      : "Weak Quality";

  return { score: scoreOutOf10, tier, checks };
}

export function analyzeStock(stock, universeMap = {}, weights = DEFAULT_WEIGHTS, settings = DEFAULT_SETTINGS) {
  const f = stock.fundamentals || {};
  const graham = computeGrahamNumber(f.eps, f.bvps);
  const dcf = computeIntrinsicDcf(stock);

  // Blended intrinsic value (use DCF + Graham when both exist, else whichever is valid)
  let blendedIntrinsic = null;
  if (graham && dcf.value) {
    blendedIntrinsic = Number(((graham * 0.4 + dcf.value * 0.6)).toFixed(2));
  } else {
    blendedIntrinsic = dcf.value || graham || null;
  }

  const mosGraham = computeMarginOfSafety(graham, stock.price);
  const mosDcf = computeMarginOfSafety(dcf.value, stock.price);
  const mosBlended = computeMarginOfSafety(blendedIntrinsic, stock.price);

  const quality = computeQualityAssessment(stock);

  // Sub-scores (0 to 100)
  // 1. Valuation score
  let valScore = 50;
  if (mosBlended !== null) {
    valScore = clamp(55 + mosBlended * 1.1, 15, 98);
  } else if (f.pe) {
    valScore = clamp(90 - f.pe * 1.3, 15, 90);
  }

  // 2. Quality score
  const qualScore = clamp(quality.score * 10, 10, 98);

  // 3. Growth score
  const revG = f.revenueGrowthPct ?? 8;
  const epsG = f.earningsGrowthPct ?? revG;
  const growthScore = clamp(45 + revG * 1.4 + epsG * 1.1, 15, 98);

  // 4. Sentiment score
  const sentRaw = stock.sentiment?.score ?? 0;
  const sentScore = clamp(50 + sentRaw * 45, 10, 95);
  let sentimentLabel = "Neutral";
  if (sentRaw >= settings.bullishThreshold) sentimentLabel = "Bullish";
  else if (sentRaw <= settings.bearishThreshold) sentimentLabel = "Bearish";

  // 5. Dividends score
  const divY = f.dividendYieldPct ?? 0;
  const divScore = clamp(30 + divY * 22, 25, 95);

  // 6. Peer Rank score
  const peerSymbols = (stock.peers || []).filter((s) => universeMap[s]);
  let peerRankScore = 60;
  if (peerSymbols.length > 0 && f.pe) {
    const peerPes = peerSymbols
      .map((s) => universeMap[s].fundamentals?.pe)
      .filter((v) => typeof v === "number" && v > 0);
    if (peerPes.length > 0) {
      const avgPeerPe = peerPes.reduce((a, b) => a + b, 0) / peerPes.length;
      const peDiffPct = ((avgPeerPe - f.pe) / avgPeerPe) * 100;
      peerRankScore = clamp(60 + peDiffPct * 0.9, 20, 95);
    }
  }

  // Normalize weights
  const wSum =
    (weights.valuation || 0) +
      (weights.quality || 0) +
      (weights.growth || 0) +
      (weights.sentiment || 0) +
      (weights.dividends || 0) +
      (weights.peerRank || 0) || 100;

  const totalScore = Math.round(
    (valScore * (weights.valuation || 0) +
      qualScore * (weights.quality || 0) +
      growthScore * (weights.growth || 0) +
      sentScore * (weights.sentiment || 0) +
      divScore * (weights.dividends || 0) +
      peerRankScore * (weights.peerRank || 0)) /
      wSum
  );

  let rating = "HOLD";
  if (totalScore >= 78) rating = "STRONG BUY";
  else if (totalScore >= 64) rating = "BUY";
  else if (totalScore < 45) rating = "SELL";

  // Factual strengths & risks
  const strengths = [];
  const risks = [];

  if (quality.score >= 7.5) strengths.push(`High quality fundamentals (${quality.score}/10)`);
  if (f.roePct !== null && f.roePct >= 18) strengths.push(`Strong ROE at ${f.roePct.toFixed(1)}%`);
  if (mosBlended !== null && mosBlended >= 10)
    strengths.push(`Trading at ${mosBlended}% Margin of Safety vs. intrinsic value`);
  if ((f.revenueGrowthPct ?? 0) >= 12)
    strengths.push(`Healthy revenue growth (${f.revenueGrowthPct.toFixed(1)}% YoY)`);
  if ((f.dividendYieldPct ?? 0) >= 1.5)
    strengths.push(`Attractive dividend yield (${f.dividendYieldPct.toFixed(2)}%)`);
  if (strengths.length === 0) strengths.push("Established large-cap market presence");

  if (mosBlended !== null && mosBlended < 0)
    risks.push(`Trading ${Math.abs(mosBlended)}% above blended intrinsic estimate`);
  if (!stock.isFinancial && f.debtToEquity !== null && f.debtToEquity > 0.7)
    risks.push(`Elevated Debt-to-Equity (${f.debtToEquity.toFixed(2)}x)`);
  if (f.pe !== null && f.pe > 35) risks.push(`Rich trailing P/E multiple (${f.pe.toFixed(1)}x)`);
  if (sentRaw <= settings.bearishThreshold) risks.push("Near-term negative news sentiment");
  if ((f.revenueGrowthPct ?? 10) < 5) risks.push("Modest top-line revenue growth");
  if (risks.length === 0) risks.push("Normal equity market & sector cyclicality");

  return {
    stock,
    grahamNumber: graham,
    dcf,
    blendedIntrinsic,
    mosGraham,
    mosDcf,
    mosBlended,
    quality,
    sentimentLabel,
    subScores: {
      valuation: Math.round(valScore),
      quality: Math.round(qualScore),
      growth: Math.round(growthScore),
      sentiment: Math.round(sentScore),
      dividends: Math.round(divScore),
      peerRank: Math.round(peerRankScore),
    },
    totalScore,
    rating,
    strengths: strengths.slice(0, 3),
    risks: risks.slice(0, 3),
  };
}
