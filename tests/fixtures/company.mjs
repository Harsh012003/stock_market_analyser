// A made-up healthy company, with any part replaceable. Tests only.
export const year = (y, o = {}) => ({
  period: `FY${String(y).slice(2)}`, endDate: `${y}-03-31`, revenueCr: 1000, netProfitCr: 100, coreProfitCr: 100, netMarginPct: 10, pretaxCr: 133, taxCr: 33,
  interestCr: 2, otherIncomeCr: 5, depreciationCr: 20, discontinuedCr: null, operatingCashCr: 110, receivablesCr: 100, inventoryCr: 100, debtCr: 20, equityCr: 400, sharesCr: 10, ...o,
});
export function company({ fundamentals = {}, ...o } = {}) {
  return {
    symbol: "GOOD.NS", name: "Good Company Ltd", sector: "Consumer", industry: "Food", price: 1000, previousClose: 990, changePct: 1, high52W: 1100, low52W: 800, marketCapCr: 50000,
    fundamentals: { eps: 50, bvps: 250, pe: 20, pb: 4, roePct: 24, rocePct: 28, debtToEquity: 0.1, totalDebtCr: 20, netDebtCr: 0, dividendYieldPct: 1.5, revenueGrowthPct: 15, earningsGrowthPct: 15, beta: 1, fcfCr: 2000, sharesCr: 50, ...fundamentals },
    annualHistory: [year(2024), year(2025, { revenueCr: 1150, netProfitCr: 118, coreProfitCr: 118 }), year(2026, { revenueCr: 1320, netProfitCr: 140, coreProfitCr: 140, operatingCashCr: 150 })],
    quarterlyHistory: [], comparableFrom: "2024-03-31", priceStats: { volatilityPct: 25, average40w: 960, weeks: 260 }, analystTargets: null,
    meta: { exchange: "NSE", quoteTime: "2026-12-22T10:00:00Z", missing: [] }, ...o,
  };
}
