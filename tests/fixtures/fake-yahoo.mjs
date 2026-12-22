// A stand-in for Yahoo Finance and Google News, so tests need no network.
export function fakeYahoo({ noShares = false, down = false, noSession = false, price = 1010, currency = "INR", newsFailures = 0 } = {}) {
  const json = (b) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });
  const raw = (v) => ({ raw: v });
  const calls = [];
  const fn = async (input) => {
    const u = new URL(String(input));
    calls.push(u.pathname);
    if (down) return new Response("Too Many Requests", { status: 429 });
    if (u.host === "fc.yahoo.com") {
      return new Response("", { status: 404, headers: noSession ? {} : { "Set-Cookie": "A3=x; Path=/" } });
    }
    if (u.pathname.endsWith("getcrumb")) return new Response("crumb1");
    const priceOf = (s) => (s === "USDINR=X" ? 90 : price);
    const nameOf = (s) => `${s.split(".")[0]} Live Name Ltd`;
    if (u.pathname === "/v7/finance/quote") {
      return json({ quoteResponse: { result: u.searchParams.get("symbols").split(",").filter((s) => !s.startsWith("NOPE")).map((s) => ({
        symbol: s, longName: nameOf(s), regularMarketPrice: priceOf(s), regularMarketPreviousClose: 1000,
        ...(noShares ? {} : { marketCap: 5e12 }), epsTrailingTwelveMonths: 50, trailingPE: 20, currency: "INR", marketState: "REGULAR",
        regularMarketTime: Math.floor(Date.now() / 1000), fiftyTwoWeekHigh: 1200, fiftyTwoWeekLow: 800 })) } });
    }
    if (u.pathname.startsWith("/v8/finance/chart/")) {
      const s = decodeURIComponent(u.pathname.split("/").pop());
      if (s.startsWith("NOPE")) return new Response("{}", { status: 404 });
      if (u.searchParams.get("range") === "5y") {
        return json({ chart: { result: [{ meta: {}, indicators: { adjclose: [{ adjclose: Array.from({ length: 60 }, (_, i) => 900 + i + (i % 3) * 12) }] } }] } });
      }
      // As on Yahoo, chartPreviousClose is the close before the requested range.
      const prev = u.searchParams.get("range") === "1d" ? 1000 : 400;
      return json({ chart: { result: [{ meta: { regularMarketPrice: priceOf(s), chartPreviousClose: prev, longName: nameOf(s), currency: "INR" } }] } });
    }
    if (u.pathname.startsWith("/v10/")) {
      return json({ quoteSummary: { result: [{
        summaryDetail: { dividendYield: raw(0.012) }, assetProfile: { sector: "Technology", industry: "IT" },
        defaultKeyStatistics: { trailingEps: raw(50), bookValue: raw(360), enterpriseValue: raw(4.5e12), sharesOutstanding: noShares ? {} : raw(4e9) },
        financialData: { financialCurrency: currency, ebitda: raw(currency === "USD" ? 5e9 : 4.5e11), returnOnEquity: raw(0.3), returnOnAssets: raw(0.02), totalDebt: raw(1e9), totalCash: raw(2e9), debtToEquity: raw(10), revenueGrowth: raw(0.08), earningsGrowth: raw(0.1) } }] } });
    }
    if (u.pathname.startsWith("/ws/")) {
      const mk = (type, vals, dates) => ({ meta: { type: [type] }, [type]: vals.map((v, i) => ({ asOfDate: dates[i], currencyCode: currency, reportedValue: raw(v) })) });
      const A = ["2024-03-31", "2025-03-31", "2026-03-31"];
      const Q = ["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
      return json({ timeseries: { result: [
        mk("annualTotalRevenue", [], A), mk("annualOperatingRevenue", [1e10, 2e10, 3e10], A), mk("annualNetIncome", [1e9, 2e9, 3e9], A),
        mk("annualEBIT", [2e9, 3e9, 4e9], A), mk("annualTotalAssets", [2e10, 2e10, 3e10], A),
        mk("annualCurrentLiabilities", [5e9, 5e9, 1e10], A), mk("quarterlyOrdinarySharesNumber", [3.6e9], ["2026-09-30"]), mk("annualFreeCashFlow", [1e9, 2e9, 3e9], A),
        mk("quarterlyOperatingRevenue", [7e9, 7e9, 8e9, 8e9], Q), mk("quarterlyNetIncome", [7e8, 7e8, 8e8, 8e8], Q) ] } });
    }
    if (u.pathname === "/v1/finance/screener") return json({ finance: { result: [{ quotes: [{ symbol: "PAGEIND.NS", marketCap: 5e12 }, { symbol: "SAMEIND.NS", marketCap: 4e12 }] }] } });
    if (u.pathname === "/v1/finance/search") return json({ quotes: [{ symbol: "TATAELXSI.NS", longname: "Tata Elxsi Limited", exchange: "NSI" }] });
    if (u.host === "news.google.com") {
      if (newsFailures-- > 0) return new Response("", { status: 429 });
      return new Response("<rss><item><title>TCS profit surges - Mint</title><link>https://example.com/a</link><source>Mint</source></item></rss>");
    }
    return new Response("", { status: 404 });
  };
  fn.calls = calls;
  return fn;
}
