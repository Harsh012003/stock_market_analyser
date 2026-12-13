// Client-side Report & Data Export Utilities (CSV, Standalone HTML, Print-to-PDF)

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCsv(analysis, peerRows = []) {
  const s = analysis.stock;
  const f = s.fundamentals || {};
  const rows = [
    ["Indian Equities Analyzer - Factual Export"],
    ["Generated At", new Date().toISOString()],
    ["Data Source", s.meta?.provider || "Reference Snapshot"],
    [],
    ["Metric", "Value"],
    ["Symbol", s.symbol],
    ["Company", s.name],
    ["Sector", s.sector],
    ["Current Price (INR)", s.price],
    ["Change (%)", s.changePct],
    ["Final Recommendation", analysis.rating],
    ["Composite Score (/100)", analysis.totalScore],
    ["Graham Number (INR)", analysis.grahamNumber ?? "N/A"],
    ["DCF / Intrinsic Value (INR)", analysis.dcf?.value ?? "N/A"],
    ["Blended Margin of Safety (%)", analysis.mosBlended ?? "N/A"],
    ["Quality Score (/10)", analysis.quality.score],
    ["P/E Ratio", f.pe ?? "N/A"],
    ["P/B Ratio", f.pb ?? "N/A"],
    ["ROE (%)", f.roePct ?? "N/A"],
    ["ROCE (%)", f.rocePct ?? "N/A"],
    ["Debt-to-Equity", f.debtToEquity ?? "N/A"],
    ["Dividend Yield (%)", f.dividendYieldPct ?? "N/A"],
    ["30-Day Sentiment Score", s.sentiment?.score ?? 0],
    [],
    ["Peer Comparison", "Price (INR)", "Graham (INR)", "Intrinsic (INR)", "MoS (%)", "Quality (/10)"],
    ...peerRows.map((p) => [
      p.stock.symbol,
      p.stock.price,
      p.grahamNumber ?? "N/A",
      p.dcf?.value ?? "N/A",
      p.mosBlended ?? "N/A",
      p.quality.score,
    ]),
  ];

  const csv =
    "\uFEFF" +
    rows
      .map((r) =>
        r
          .map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`)
          .join(",")
      )
      .join("\r\n");

  triggerDownload(`${s.symbol.replace(".", "_")}_analysis.csv`, csv, "text/csv;charset=utf-8");
}

export function exportHtmlReport(analysis, peerRows = []) {
  const s = analysis.stock;
  const f = s.fundamentals || {};
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${s.name} (${s.symbol}) - Equity Research Report</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; max-width: 920px; margin: 32px auto; padding: 24px; line-height: 1.5; }
  h1, h2 { color: #f8fafc; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 6px; font-weight: 700; background: #10b98122; color: #34d399; border: 1px solid #10b98166; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin: 20px 0; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { text-align: left; padding: 10px; border-bottom: 1px solid #334155; }
  th { color: #94a3b8; font-size: 13px; }
  .muted { color: #94a3b8; font-size: 12px; }
</style>
</head>
<body>
  <h1>${s.name} (${s.symbol})</h1>
  <p class="muted">Sector: ${s.sector} | Data Source: ${s.meta?.provider || "Reference Snapshot"} | Generated: ${new Date().toLocaleString("en-IN")}</p>
  <p><span class="badge">${analysis.rating} — Score ${analysis.totalScore}/100</span></p>
  <div class="grid">
    <div class="card"><strong>Current Price</strong><div>₹${s.price?.toLocaleString("en-IN")}</div></div>
    <div class="card"><strong>Graham Number</strong><div>${analysis.grahamNumber ? "₹" + analysis.grahamNumber.toLocaleString("en-IN") : "N/A"}</div></div>
    <div class="card"><strong>${analysis.dcf.method}</strong><div>${analysis.dcf.value ? "₹" + analysis.dcf.value.toLocaleString("en-IN") : "N/A"}</div></div>
    <div class="card"><strong>Quality Score</strong><div>${analysis.quality.score}/10 (${analysis.quality.tier})</div></div>
  </div>
  <h2>Key Strengths</h2>
  <ul>${analysis.strengths.map((x) => `<li>${x}</li>`).join("")}</ul>
  <h2>Key Risks</h2>
  <ul>${analysis.risks.map((x) => `<li>${x}</li>`).join("")}</ul>
  <h2>Peer Comparison</h2>
  <table>
    <thead><tr><th>Symbol</th><th>Price</th><th>Graham</th><th>Intrinsic</th><th>MoS</th><th>Quality</th></tr></thead>
    <tbody>
      ${peerRows
        .map(
          (p) => `<tr>
          <td>${p.stock.symbol}</td>
          <td>₹${p.stock.price?.toLocaleString("en-IN")}</td>
          <td>${p.grahamNumber ? "₹" + p.grahamNumber.toLocaleString("en-IN") : "N/A"}</td>
          <td>${p.dcf?.value ? "₹" + p.dcf.value.toLocaleString("en-IN") : "N/A"}</td>
          <td>${p.mosBlended !== null ? p.mosBlended + "%" : "N/A"}</td>
          <td>${p.quality.score}/10</td>
        </tr>`
        )
        .join("")}
    </tbody>
  </table>
  <p class="muted" style="margin-top:28px;">Disclaimer: Informational and educational use only. Not SEBI-registered investment advice.</p>
</body>
</html>`;

  triggerDownload(`${s.symbol.replace(".", "_")}_report.html`, html, "text/html;charset=utf-8");
}

export function triggerPdfReport() {
  window.print();
}
