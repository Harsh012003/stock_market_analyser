// Netlify Function: Live NSE/BSE Symbol Search via Yahoo Finance

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/json",
};

export default async (request) => {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();

  if (!q || q.length < 2) {
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  try {
    const searchUrl = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
      q
    )}&quotesCount=12&newsCount=0`;
    const res = await fetch(searchUrl, { headers: HEADERS });
    if (!res.ok) {
      return new Response(JSON.stringify({ results: [], error: `Upstream ${res.status}` }), {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }
    const data = await res.json();
    const quotes = (data.quotes || [])
      .filter(
        (item) =>
          item.symbol &&
          (item.symbol.endsWith(".NS") ||
            item.symbol.endsWith(".BO") ||
            ["NSI", "NSE", "BSE", "BOM"].includes(item.exchange))
      )
      .slice(0, 8)
      .map((item) => ({
        symbol: item.symbol,
        name: item.longname || item.shortname || item.symbol,
        exchange: item.symbol.endsWith(".BO") ? "BSE" : "NSE",
        type: item.quoteType || "EQUITY",
      }));

    return new Response(JSON.stringify({ results: quotes }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ results: [], error: err?.message || "Search failed" }),
      {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      }
    );
  }
};
