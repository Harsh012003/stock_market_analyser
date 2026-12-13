// Client-side Report & Data Export Utilities (Sanitized HTML, Module-Aware CSV/HTML, Print-to-PDF)

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

export function exportCsv(analysis, peerRows = [], activeModules = {}) {
  const s = analysis.stock;
  const f = s.fundamentals || {};
  const rows = [
    ["Indian Equities Analyzer - Factual Export"],
    ["Generated At", new Date().toISOString()],
    ["Data Source", s.meta?.provider || "Reference Snapshot"],
    ["SEBI Basic Industry", s.basicIndustry || s.sector || "N/A"],
    [],
    ["Metric", "Value"],
    ["Symbol", s.symbol],
    ["Company", s.name],
    ["Current Price (INR)", s.price],
    ["Change (%)", s.changePct],
    ["Final Recommendation", analysis.rating],
    ["Composite Score (/100)", analysis.totalScore],
  ];

  if (activeModules.valuation !== false) {
    rows.push(
      ["Graham Number (INR)", analysis.grahamNumber ?? "N/A"],
      [`${analysis.dcf.method} Value (INR)`, analysis.dcf?.value ?? "N/A"],
      ["Margin of Safety (% Upside)", analysis.mosBlended ?? "N/A"],
      ["P/E Ratio", f.pe ?? "N/A"],
      ["P/B Ratio", f.pb ?? "N/A"]
    );
  }
  if (activeModules.quality !== false) {
    rows.push(
      ["Quality Score (/10)", analysis.quality.score],
      ["ROE (%)", f.roePct ?? "N/A"],
      ["ROCE (%)", f.rocePct ?? "N/A"],
      ["Debt-to-Equity", f.debtToEquity ?? "N/A"]
    );
  }
  if (activeModules.sentiment !== false) {
    rows.push(["30-Day Sentiment Score", s.sentiment?.score ?? 0]);
  }
  if (activeModules.peers !== false && peerRows.length > 0) {
    rows.push(
      [],
      ["Peer Comparison", "Price (INR)", "Graham (INR)", "Intrinsic (INR)", "MoS (% Upside)", "Quality (/10)"],
      ...peerRows.map((p) => [
        p.stock.symbol,
        p.stock.price,
        p.grahamNumber ?? "N/A",
        p.dcf?.value ?? "N/A",
        p.mosBlended ?? "N/A",
        p.quality.score,
      ])
    );
  }

  const csv =
    "\uFEFF" +
    rows
      .map((r) =>
        r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")
      )
      .join("\r\n");

  triggerDownload(`${s.symbol.replace(".", "_")}_analysis.csv`, csv, "text/csv;charset=utf-8");
}

export function exportHtmlReport(analysis, peerRows = [], activeModules = {}) {
  const s = analysis.stock;
  const valSection =
    activeModules.valuation !== false
      ? `<div class="grid">
          <div class="card"><strong>Current Price</strong><div>₹${escapeHtml(s.price?.toLocaleString("en-IN"))}</div></div>
          <div class="card"><strong>Graham Number (Ref)</strong><div>${analysis.grahamNumber ? "₹" + escapeHtml(analysis.grahamNumber.toLocaleString("en-IN")) : "N/A"}</div></div>
          <div class="card"><strong>${escapeHtml(analysis.dcf.method)}</strong><div>${analysis.dcf.value ? "₹" + escapeHtml(analysis.dcf.value.toLocaleString("en-IN")) : "N/A"}</div></div>
          <div class="card"><strong>Quality Score</strong><div>${escapeHtml(analysis.quality.score)}/10 (${escapeHtml(analysis.quality.tier)})</div></div>
        </div>`
      : "";

  const peerSection =
    activeModules.peers !== false && peerRows.length > 0
      ? `<h2>Peer Comparison (${escapeHtml(s.basicIndustry || s.sector)})</h2>
        <table>
          <thead><tr><th>Symbol</th><th>Price</th><th>Graham</th><th>Intrinsic</th><th>Upside MoS</th><th>Quality</th></tr></thead>
          <tbody>
            ${peerRows
              .map(
                (p) => `<tr>
                <td>${escapeHtml(p.stock.symbol)}</td>
                <td>₹${escapeHtml(p.stock.price?.toLocaleString("en-IN"))}</td>
                <td>${p.grahamNumber ? "₹" + escapeHtml(p.grahamNumber.toLocaleString("en-IN")) : "N/A"}</td>
                <td>${p.dcf?.value ? "₹" + escapeHtml(p.dcf.value.toLocaleString("en-IN")) : "N/A"}</td>
                <td>${p.mosBlended !== null ? escapeHtml(p.mosBlended) + "%" : "N/A"}</td>
                <td>${escapeHtml(p.quality.score)}/10</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(s.name)} (${escapeHtml(s.symbol)}) - Equity Research Report</title>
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
  <h1>${escapeHtml(s.name)} (${escapeHtml(s.symbol)})</h1>
  <p class="muted">Basic Industry: ${escapeHtml(s.basicIndustry || s.sector)} | Data Source: ${escapeHtml(s.meta?.provider || "Reference Snapshot")} | Generated: ${escapeHtml(new Date().toLocaleString("en-IN"))}</p>
  <p><span class="badge">${escapeHtml(analysis.rating)} — Score ${escapeHtml(analysis.totalScore)}/100</span></p>
  ${valSection}
  <h2>Key Strengths</h2>
  <ul>${analysis.strengths.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
  <h2>Key Risks</h2>
  <ul>${analysis.risks.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>
  ${peerSection}
  <p class="muted" style="margin-top:28px;">Disclaimer: Informational and educational use only. Not SEBI-registered investment advice.</p>
</body>
</html>`;

  triggerDownload(`${s.symbol.replace(".", "_")}_report.html`, html, "text/html;charset=utf-8");
}

export function triggerPdfReport() {
  window.print();
}
