// Deterministic, Factual Financial Calculation, Search & Peer Engine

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

/**
 * SEBI 4-Tier Basic Industry Peer Selection with log market-cap proximity.
 */
export function selectSectorPeers(targetStock, masterUniverse, limit = 4) {
  if (!targetStock || !Array.isArray(masterUniverse)) {
    return { peers: [], matchLevel: "None" };
  }
  const candidates = masterUniverse.filter(
    (s) => s.primaryTicker !== targetStock.symbol && s.nseSymbol !== targetStock.symbol.replace(/\.(NS|BO)$/i, "")
  );

  let pool = candidates.filter(
    (s) => targetStock.basicIndustry && s.basicIndustry === targetStock.basicIndustry
  );
  let matchLevel = "Basic Industry";

  if (
    pool.length < 3 &&
    targetStock.industry &&
    targetStock.basicIndustry !== "Diversified"
  ) {
    pool = candidates.filter((s) => s.industry === targetStock.industry);
    matchLevel = "Industry";
  }

  if (pool.length === 0) {
    return { peers: [], matchLevel: "Diversified / Sum-of-the-Parts" };
  }

  const targetMcap = Math.max(targetStock.marketCapCr || 1, 1);
  pool.sort(
    (a, b) =>
      Math.abs(Math.log(Math.max(a.marketCapCr || 1, 1) / targetMcap)) -
      Math.abs(Math.log(Math.max(b.marketCapCr || 1, 1) / targetMcap))
  );

  return { peers: pool.slice(0, limit), matchLevel };
}

export function isFinancialCompany(stock) {
  return Boolean(
    stock?.isFinancial ||
      /bank|financial|nbfc|insurance|capital\s*markets|credit\s*services|asset\s*management|holding\s*company/i.test(
        `${stock?.macroSector || ""} ${stock?.sector || ""} ${stock?.industry || ""} ${stock?.basicIndustry || ""}`
      )
  );
}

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

    // 3. Debt-to-Equity
    maxPoints += 2;
    const de = f.debtToEquity;
    const dePass = de !== null && de !== undefined && de <= 0.6;
    if (dePass) points += 2;
    else if (de !== null && de !== undefined && de <= 1.1) points += 1;
    checks.push({
      label: `D/E Ratio (${de !== null && de !== undefined ? de.toFixed(2) : "N/A"})`,
      passed: dePass,
      note: dePass ? "Conservative leverage (<=0.6)" : "Elevated leverage",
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

  const scoreOutOf10 = Number(((points / maxPoints) * 10).toFixed(1));
  const tier =
    scoreOutOf10 >= 7.5
      ? "High Quality"
      : scoreOutOf10 >= 5.0
      ? "Moderate Quality"
      : "Weak Quality";

  return { score: scoreOutOf10, tier, checks };
}

/**
 * Sanity Gate: flags unadjusted split/bonus divergence (>15% price/eps vs pe)
 * and quarterly-vs-annual PAT mismatches.
 */
export function validateFundamentals(stock) {
  const warnings = [];
  const f = stock.fundamentals || {};
  if (stock.price && f.eps && f.eps > 0 && f.pe && f.pe > 0) {
    const impliedPe = stock.price / f.eps;
    const diffPct = Math.abs(impliedPe - f.pe) / f.pe;
    if (diffPct > 0.15) {
      warnings.push(
        `Possible unadjusted corporate action: Price/EPS (${impliedPe.toFixed(1)}x) diverges >15% from reported P/E (${f.pe.toFixed(1)}x).`
      );
    }
  }
  const q = stock.quarterlyHistory || [];
  const a = stock.annualHistory || [];
  if (q.length === 4 && a.length > 0) {
    const qSum = q.reduce((s, r) => s + (r.netProfitCr || 0), 0);
    const annPat = a[a.length - 1]?.netProfitCr;
    if (annPat && Math.abs(qSum - annPat) / Math.max(Math.abs(annPat), 1) > 0.1) {
      warnings.push(
        `Quarterly PAT sum (₹${Math.round(qSum).toLocaleString("en-IN")} Cr) differs from annual PAT (₹${Math.round(annPat).toLocaleString("en-IN")} Cr).`
      );
    }
  }
  return warnings;
}

export function analyzeStock(
  stock,
  peerStocks = [],
  weights = DEFAULT_WEIGHTS,
  settings = DEFAULT_SETTINGS
) {
  const f = stock.fundamentals || {};
  const isFin = isFinancialCompany(stock);
  const graham = computeGrahamNumber(f.eps, f.bvps);
  const dcf = computeIntrinsicDcf(stock);

  // Remove 40% Graham Number blend on asset-light compounders (PB > 4 or ROCE > 25%) and all financials
  const isAssetLightCompounder = (f.pb ?? 0) > 4 || (f.rocePct ?? 0) > 25;
  let blendedIntrinsic = null;
  if (isFin || isAssetLightCompounder) {
    blendedIntrinsic = dcf.value || graham || null;
  } else if (graham && dcf.value) {
    blendedIntrinsic = Number((graham * 0.25 + dcf.value * 0.75).toFixed(2));
  } else {
    blendedIntrinsic = dcf.value || graham || null;
  }

  const mosGraham = computeMarginOfSafety(graham, stock.price);
  const mosDcf = computeMarginOfSafety(dcf.value, stock.price);
  const mosBlended = computeMarginOfSafety(blendedIntrinsic, stock.price);
  const quality = computeQualityAssessment(stock);
  const sanityWarnings = validateFundamentals(stock);

  // 1. Valuation score
  let valScore = 50;
  if (mosBlended !== null) {
    valScore = clamp(58 + mosBlended * 1.05, 15, 98);
  } else if (f.pe) {
    valScore = clamp(90 - f.pe * 1.2, 15, 90);
  }

  // 2. Quality score
  const qualScore = clamp(quality.score * 10, 10, 98);

  // 3. Growth score
  const revG = f.revenueGrowthPct ?? 8;
  const epsG = f.earningsGrowthPct ?? revG;
  const growthScore = clamp(45 + revG * 1.4 + epsG * 1.1, 15, 98);

  // 4. Sentiment score (responsive to bullishThreshold setting)
  const sentRaw = stock.sentiment?.score ?? 0;
  const bullThresh = Math.max(0.05, settings.bullishThreshold ?? 0.25);
  const sentScore = clamp(50 + (sentRaw / bullThresh) * 18, 10, 95);
  let sentimentLabel = "Neutral";
  if (sentRaw >= bullThresh) sentimentLabel = "Bullish";
  else if (sentRaw <= -(bullThresh)) sentimentLabel = "Bearish";

  // 5. Dividends score
  const divY = f.dividendYieldPct ?? 0;
  const divScore = clamp(30 + divY * 22, 25, 95);

  // 6. Peer Rank score (sector-appropriate multiple)
  let peerRankScore = 60;
  const peersOnly = (Array.isArray(peerStocks) ? peerStocks : []).filter(
    (p) => p && p.symbol !== stock.symbol
  );
  if (peersOnly.length > 0) {
    const isCyclical = /energy|oil|telecom|construction|metals|utilities/i.test(
      `${stock.macroSector || ""} ${stock.sector || ""}`
    );
    if (isFin && f.pb && f.roePct) {
      const selfRatio = f.pb / Math.max(f.roePct, 1);
      const peerRatios = peersOnly
        .map((p) =>
          p.fundamentals?.pb && p.fundamentals?.roePct
            ? p.fundamentals.pb / Math.max(p.fundamentals.roePct, 1)
            : null
        )
        .filter((v) => v !== null);
      if (peerRatios.length > 0) {
        const avg = peerRatios.reduce((a, b) => a + b, 0) / peerRatios.length;
        peerRankScore = clamp(60 + ((avg - selfRatio) / avg) * 90, 20, 95);
      }
    } else if (isCyclical && f.evToEbitda) {
      const peerEv = peersOnly
        .map((p) => p.fundamentals?.evToEbitda)
        .filter((v) => typeof v === "number" && v > 0);
      if (peerEv.length > 0) {
        const avg = peerEv.reduce((a, b) => a + b, 0) / peerEv.length;
        peerRankScore = clamp(60 + ((avg - f.evToEbitda) / avg) * 90, 20, 95);
      }
    } else if (f.pe) {
      const peerPes = peersOnly
        .map((p) => p.fundamentals?.pe)
        .filter((v) => typeof v === "number" && v > 0);
      if (peerPes.length > 0) {
        const avg = peerPes.reduce((a, b) => a + b, 0) / peerPes.length;
        peerRankScore = clamp(60 + ((avg - f.pe) / avg) * 90, 20, 95);
      }
    }
  }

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

  const strengths = [];
  const risks = [];
  if (quality.score >= 7.5) strengths.push(`High quality fundamentals (${quality.score}/10)`);
  if (f.roePct !== null && f.roePct >= 18) strengths.push(`Strong ROE at ${f.roePct.toFixed(1)}%`);
  if (mosBlended !== null && mosBlended >= 10)
    strengths.push(`${mosBlended}% upside vs. intrinsic value estimate`);
  if ((f.revenueGrowthPct ?? 0) >= 12)
    strengths.push(`Healthy revenue growth (${f.revenueGrowthPct.toFixed(1)}% YoY)`);
  if ((f.dividendYieldPct ?? 0) >= 1.5)
    strengths.push(`Attractive dividend yield (${f.dividendYieldPct.toFixed(2)}%)`);
  if (strengths.length === 0) strengths.push("Established NSE/BSE listed franchise");

  if (mosBlended !== null && mosBlended < -10)
    risks.push(`Trading ${Math.abs(mosBlended)}% above intrinsic value estimate`);
  if (!isFin && f.debtToEquity !== null && f.debtToEquity > 0.7)
    risks.push(`Elevated Debt-to-Equity (${f.debtToEquity.toFixed(2)}x)`);
  if (f.pe !== null && f.pe > 35) risks.push(`Rich trailing P/E multiple (${f.pe.toFixed(1)}x)`);
  if (sentRaw <= -bullThresh) risks.push("Near-term negative news sentiment");
  if ((f.revenueGrowthPct ?? 10) < 5) risks.push("Modest top-line revenue growth");
  if (sanityWarnings.length > 0) risks.push(sanityWarnings[0]);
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
    sanityWarnings,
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
