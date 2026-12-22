// Made-up IPOs in the shape of the IPO Guru API v2 documentation.
const row = (slug, name, status, extra = {}) => ({
  slug, name, display_name: name, type: "Mainboard", industry: "Packaging", status, is_listed: false, dates_tba: false,
  open_date: "2026-12-21", close_date: "2026-12-23", price_min: 140, price_max: 148, issue_size: "708.02", lot_size: 101, min_investment: 14948,
  gmp: { price: "7.5", percentage: "5.07", updated_at_label: "22 Dec 2026, 12:36 PM IST" }, subscription_total: "1.42",
  listing_price: null, listing_gain_percent: null, ...extra,
});
export const LIST = [
  row("sample-packaging-ipo", "Sample Packaging", "Open"),
  row("example-tools-ipo", "Example Tools", "Open", { type: "SME", gmp: { price: "0", percentage: "0", updated_at_label: "22 Dec 2026, 12:36 PM IST" } }),
  row("future-foods-ipo", "Future Foods", "Upcoming", { dates_tba: true, open_date: null, close_date: null, price_min: null, price_max: null, min_investment: null, lot_size: null, issue_size: null, subscription_total: null, gmp: { price: null } }),
];
export const DETAIL = {
  ...LIST[0], issue: { sale_type: "Fresh capital cum OFS" },
  company: {
    risks: ["Two customers bring in half of the sales."],
    financials: {
      headers: ["30 Sep 2026", "31 Mar 2026", "31 Mar 2025", "31 Mar 2024"], unit: "Rs. Crore",
      rows: [
        { metric: "Assets", data: ["900.10", "850.00", "700.00", "650.00"] }, { metric: "Total Income", data: ["560.00", "1,050.00", "1,000.00", "950.00"] },
        { metric: "Profit After Tax", data: ["55.00", "100.00", "40.00", "38.00"] }, { metric: "NET Worth", data: ["455.00", "400.00", "300.00", "260.00"] },
        { metric: "Total Borrowing", data: ["150.00", "140.00", "130.00", "120.00"] },
      ],
    },
  },
  documents: { rhp: "https://example.com/rhp.pdf", drhp: null },
};
export function fakeIpoGuru({ plan = "basic", status = 200 } = {}) {
  const fn = async (input, init) => {
    fn.calls.push({ path: new URL(String(input)).pathname, key: init?.headers?.["X-API-KEY"] });
    if (status !== 200) return new Response("{}", { status, headers: { "retry-after": "60" } });
    const one = /\/ipos\/.+/.test(String(input));
    return new Response(JSON.stringify({ success: true, plan, data: one ? DETAIL : LIST }), { headers: { "Content-Type": "application/json" } });
  };
  fn.calls = [];
  return fn;
}
