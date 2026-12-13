// Pure SVG Charting Library (Aligned dual-axis baselines, Annual Combo Revenue+PAT, Explicit Legends)

function fmtCr(val) {
  if (val === null || val === undefined) return "N/A";
  const abs = Math.abs(val);
  if (abs >= 100000) return `₹${(val / 100000).toFixed(1)}L Cr`;
  if (abs >= 1000) return `₹${(val / 1000).toFixed(1)}k Cr`;
  return `₹${val.toLocaleString("en-IN")} Cr`;
}

export function renderSentimentGauge(container, score = 0, bullishThresh = 0.25, bearishThresh = -0.25) {
  const clamped = Math.max(-1, Math.min(1, score));
  const angleDeg = clamped * 90;
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = 120;
  const cy = 108;
  const rNeedle = 64;
  const nx = cx + rNeedle * Math.cos(rad);
  const ny = cy + rNeedle * Math.sin(rad);

  let label = "Neutral";
  let color = "#F59E0B";
  if (clamped >= bullishThresh) {
    label = "Bullish";
    color = "#10B981";
  } else if (clamped <= bearishThresh) {
    label = "Bearish";
    color = "#EF4444";
  }

  const arcPath = (startDeg, endDeg, rOuter, rInner) => {
    const toRad = (d) => ((d - 180) * Math.PI) / 180;
    const x1 = cx + rOuter * Math.cos(toRad(startDeg));
    const y1 = cy + rOuter * Math.sin(toRad(startDeg));
    const x2 = cx + rOuter * Math.cos(toRad(endDeg));
    const y2 = cy + rOuter * Math.sin(toRad(endDeg));
    const x3 = cx + rInner * Math.cos(toRad(endDeg));
    const y3 = cy + rInner * Math.sin(toRad(endDeg));
    const x4 = cx + rInner * Math.cos(toRad(startDeg));
    const y4 = cy + rInner * Math.sin(toRad(startDeg));
    return `M ${x1} ${y1} A ${rOuter} ${rOuter} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 0 0 ${x4} ${y4} Z`;
  };

  container.innerHTML = `
    <div class="gauge-wrap">
      <svg viewBox="0 0 240 132" class="gauge-svg" role="img" aria-label="30-Day Market Sentiment Gauge: ${label} (${clamped.toFixed(2)})">
        <path d="${arcPath(2, 34, 86, 62)}" fill="#EF4444" opacity="0.88" />
        <path d="${arcPath(38, 70, 86, 62)}" fill="#F97316" opacity="0.88" />
        <path d="${arcPath(74, 106, 86, 62)}" fill="#F59E0B" opacity="0.9" />
        <path d="${arcPath(110, 142, 86, 62)}" fill="#84CC16" opacity="0.88" />
        <path d="${arcPath(146, 178, 86, 62)}" fill="#10B981" opacity="0.92" />
        <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#F8FAFC" stroke-width="3.2" stroke-linecap="round" />
        <circle cx="${cx}" cy="${cy}" r="6.5" fill="#14B8A6" stroke="#0B1117" stroke-width="2" />
        <text x="24" y="124" fill="#64748B" font-size="10" font-family="JetBrains Mono, monospace">-1.0</text>
        <text x="112" y="16" fill="#64748B" font-size="10" font-family="JetBrains Mono, monospace">0.0</text>
        <text x="196" y="124" fill="#64748B" font-size="10" font-family="JetBrains Mono, monospace">+1.0</text>
      </svg>
      <div class="gauge-readout" style="color: ${color}">
        ${label} (${clamped >= 0 ? "+" : ""}${clamped.toFixed(2)})
      </div>
    </div>
  `;
}

export function renderAnnualChart(container, history = [], chartType = "combo") {
  if (!history || history.length === 0) {
    container.innerHTML = `<div class="chart-empty">No annual financial history available.</div>`;
    return;
  }

  const w = 440;
  const h = 190;
  const pad = { top: 20, right: 48, bottom: 28, left: 54 };
  const innerW = w - pad.left - pad.right;
  const innerH = h - pad.top - pad.bottom;

  const revs = history.map((d) => Math.max(0, d.revenueCr || 0));
  const maxRev = Math.max(...revs, 1) * 1.12;
  const pats = history.map((d) => d.netProfitCr || 0);
  const maxPat = Math.max(...pats, 1) * 1.15;
  const minPat = Math.min(0, ...pats);
  const spanPat = maxPat - minPat || 1;

  const stepX = innerW / history.length;
  const barW = Math.min(28, stepX * 0.56);

  const yTicks = [0, 0.5, 1].map((t) => ({
    y: pad.top + innerH * (1 - t),
    revLabel: fmtCr(Math.round(maxRev * t)).replace("₹", ""),
    patLabel: fmtCr(Math.round(minPat + spanPat * t)).replace("₹", ""),
  }));

  let seriesSvg = "";
  if (chartType === "line") {
    const pts = history
      .map((d, i) => {
        const x = pad.left + i * stepX + stepX / 2;
        const y = pad.top + innerH - ((d.revenueCr || 0) / maxRev) * innerH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    seriesSvg += `<polyline fill="none" stroke="#2DD4BF" stroke-width="2.5" points="${pts}" />`;
    history.forEach((d, i) => {
      const x = pad.left + i * stepX + stepX / 2;
      const y = pad.top + innerH - ((d.revenueCr || 0) / maxRev) * innerH;
      seriesSvg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#14B8A6" stroke="#0B1117" stroke-width="1.5">
        <title>${d.period}: Revenue ${fmtCr(d.revenueCr)} | Net Profit ${fmtCr(d.netProfitCr)}</title>
      </circle>`;
    });
  } else {
    history.forEach((d, i) => {
      const val = Math.max(0, d.revenueCr || 0);
      const bh = (val / maxRev) * innerH;
      const x = pad.left + i * stepX + (stepX - barW) / 2;
      const y = pad.top + innerH - bh;
      seriesSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="url(#revGrad)">
        <title>${d.period}: Revenue ${fmtCr(d.revenueCr)} | Net Profit ${fmtCr(d.netProfitCr)}</title>
      </rect>`;
    });

    if (chartType === "combo") {
      const patPts = history.map((d, i) => {
        const x = pad.left + i * stepX + stepX / 2;
        const y = pad.top + ((maxPat - (d.netProfitCr || 0)) / spanPat) * innerH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      seriesSvg += `<polyline fill="none" stroke="#F59E0B" stroke-width="2.2" points="${patPts.join(" ")}" />`;
      patPts.forEach((pt, i) => {
        const [cx, cy] = pt.split(",");
        const d = history[i];
        seriesSvg += `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#F59E0B" stroke="#0B1117" stroke-width="1.5">
          <title>${d.period}: Net Profit ${fmtCr(d.netProfitCr)}</title>
        </circle>`;
      });
    }
  }

  const xLabels = history
    .map((d, i) => {
      const x = pad.left + i * stepX + stepX / 2;
      return `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#94A3B8" font-size="10" font-family="JetBrains Mono, monospace">${d.period}</text>`;
    })
    .join("");

  const gridLines = yTicks
    .map(
      (t) => `
      <line x1="${pad.left}" y1="${t.y.toFixed(1)}" x2="${w - pad.right}" y2="${t.y.toFixed(1)}" stroke="#1E293B" stroke-dasharray="3 3" />
      <text x="${pad.left - 6}" y="${(t.y + 3).toFixed(1)}" text-anchor="end" fill="#64748B" font-size="9.5" font-family="JetBrains Mono, monospace">${t.revLabel}</text>
      ${chartType === "combo" ? `<text x="${w - pad.right + 6}" y="${(t.y + 3).toFixed(1)}" text-anchor="start" fill="#F59E0B" font-size="9.5" font-family="JetBrains Mono, monospace">${t.patLabel}</text>` : ""}
    `
    )
    .join("");

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="chart-svg" role="img" aria-label="Annual Revenue and Net Profit History">
      <defs>
        <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#2DD4BF" />
          <stop offset="100%" stop-color="#0F766E" />
        </linearGradient>
      </defs>
      ${gridLines}
      ${seriesSvg}
      ${xLabels}
    </svg>
    <div class="chart-legend">
      <span><i style="background:#2DD4BF"></i> Revenue (₹ Cr)</span>
      ${chartType === "combo" ? `<span><i style="background:#F59E0B"></i> Net Profit (₹ Cr)</span>` : ""}
    </div>
  `;
}

export function renderQuarterlyChart(container, quarterly = [], chartType = "combo") {
  if (!quarterly || quarterly.length === 0) {
    container.innerHTML = `<div class="chart-empty">No quarterly profit history available.</div>`;
    return;
  }

  const w = 440;
  const h = 190;
  const pad = { top: 20, right: 42, bottom: 28, left: 50 };
  const innerW = w - pad.left - pad.right;
  const innerH = h - pad.top - pad.bottom;

  const profits = quarterly.map((d) => d.netProfitCr || 0);
  const margins = quarterly.map((d) => d.netMarginPct ?? 0);

  // Align 0 and 0% baselines proportionally when negative values exist
  const maxP = Math.max(...profits, 1) * 1.15;
  const minP = Math.min(0, ...profits) * 1.15;
  const maxM = Math.max(...margins, 5) * 1.2;
  const minM = Math.min(0, ...margins) * 1.2;

  const negRatio = Math.max(
    minP < 0 ? Math.abs(minP) / (maxP - minP || 1) : 0,
    minM < 0 ? Math.abs(minM) / (maxM - minM || 1) : 0
  );
  const zeroY = pad.top + innerH * (1 - negRatio);
  const posH = zeroY - pad.top;
  const negH = pad.top + innerH - zeroY;

  const yForP = (val) =>
    val >= 0
      ? zeroY - (val / maxP) * posH
      : zeroY + (Math.abs(val) / Math.max(Math.abs(minP), 1)) * negH;

  const yForM = (val) =>
    val >= 0
      ? zeroY - (val / maxM) * posH
      : zeroY + (Math.abs(val) / Math.max(Math.abs(minM), 1)) * negH;

  const stepX = innerW / quarterly.length;
  const barW = Math.min(26, stepX * 0.5);

  let barsSvg = "";
  let linePts = [];

  quarterly.forEach((d, i) => {
    const p = d.netProfitCr || 0;
    const xCenter = pad.left + i * stepX + stepX / 2;
    const pY = yForP(p);
    const barH = Math.abs(zeroY - pY);
    const barY = p >= 0 ? pY : zeroY;
    const fill = p >= 0 ? "#10B981" : "#EF4444";

    if (chartType !== "line") {
      barsSvg += `<rect x="${(xCenter - barW / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(barH, 2).toFixed(1)}" rx="3" fill="${fill}" opacity="0.88">
        <title>${d.period}: Net Profit ${fmtCr(d.netProfitCr)} | Net Margin ${d.netMarginPct ?? "N/A"}%</title>
      </rect>`;
    }

    const m = d.netMarginPct ?? 0;
    linePts.push(`${xCenter.toFixed(1)},${yForM(m).toFixed(1)}`);
  });

  const lineSvg =
    chartType !== "bar"
      ? `<polyline fill="none" stroke="#F59E0B" stroke-width="2.2" points="${linePts.join(" ")}" />` +
        linePts
          .map((pt, i) => {
            const [cx, cy] = pt.split(",");
            const d = quarterly[i];
            return `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#F59E0B" stroke="#0B1117" stroke-width="1.5">
              <title>${d.period}: Net Margin ${d.netMarginPct ?? "N/A"}%</title>
            </circle>`;
          })
          .join("")
      : "";

  const xLabels = quarterly
    .map((d, i) => {
      const x = pad.left + i * stepX + stepX / 2;
      const shortP = d.period.length > 8 ? d.period.slice(0, 7) : d.period;
      return `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#94A3B8" font-size="9.5" font-family="JetBrains Mono, monospace">${shortP}</text>`;
    })
    .join("");

  const refLines = [
    { y: pad.top, pText: fmtCr(Math.round(maxP)).replace("₹", ""), mText: `${maxM.toFixed(0)}%` },
    { y: zeroY, pText: "0", mText: "0%" },
  ];
  if (negRatio > 0.02) {
    refLines.push({
      y: pad.top + innerH,
      pText: fmtCr(Math.round(minP)).replace("₹", ""),
      mText: `${minM.toFixed(0)}%`,
    });
  }

  const gridSvg = refLines
    .map(
      (r) => `
      <line x1="${pad.left}" y1="${r.y.toFixed(1)}" x2="${w - pad.right}" y2="${r.y.toFixed(1)}" stroke="${r.pText === "0" ? "#334155" : "#1E293B"}" ${r.pText === "0" ? "" : 'stroke-dasharray="3 3"'} />
      <text x="${pad.left - 6}" y="${(r.y + 3).toFixed(1)}" text-anchor="end" fill="#64748B" font-size="9.5" font-family="JetBrains Mono, monospace">${r.pText}</text>
      <text x="${w - pad.right + 6}" y="${(r.y + 3).toFixed(1)}" text-anchor="start" fill="#F59E0B" font-size="9.5" font-family="JetBrains Mono, monospace">${r.mText}</text>
    `
    )
    .join("");

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="chart-svg" role="img" aria-label="Quarterly Net Profit and Margin">
      ${gridSvg}
      ${barsSvg}
      ${lineSvg}
      ${xLabels}
    </svg>
    <div class="chart-legend">
      <span><i style="background:#10B981"></i> Net Profit (₹ Cr)</span>
      <span><i style="background:#F59E0B"></i> Net Margin (%)</span>
    </div>
  `;
}
