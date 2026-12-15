# Indian Equities Analyzer (NSE/BSE)

A factual, transparent, and Netlify-ready fundamental analysis & valuation workbench for Indian equities (NSE/BSE).


<br> <br> <br>
<h1> HELLO WORLD ..SAMPLE TEST </h1>
## Features
- **Live Data + Verified Fallback**: Serverless Netlify Functions (`netlify/functions/analyze.mjs`, `netlify/functions/search.mjs`) fetch live quotes, financial statements, and 30-day news headlines from Yahoo Finance & Google News RSS. When offline or rate-limited, the app transparently switches to a verified FY25 reference snapshot (`Snapshot Mode`).
- **Factual Valuation Models**:
  - **Graham Number**: `sqrt(22.5 × EPS × BVPS)` (strictly `N/A` when EPS or BVPS ≤ 0).
  - **2-Stage FCFF DCF** for non-financials & **Justified P/B Excess Return** for Banks/NBFCs.
  - **Quality Score (0–10)** with sector-aware checks (ROE, ROCE / Capital Efficiency, D/E, Free Cash Flow).
- **Interactive Workbench**:
  - 6 live-normalized Weight Configuration sliders.
  - Fuzzy search (`tata moters` → `TATAMOTORS.NS`) with adjustable tolerance.
  - Screener, Peer Comparison, Local History, and 30-Day Sentiment Gauge.
  - One-click **PDF (Print)**, **Standalone HTML**, and **CSV** exports.

## Deploy to Netlify
1. Push this folder to GitHub/GitLab/Bitbucket and connect it in Netlify — `netlify.toml` is pre-configured (`publish = "public"`, `functions = "netlify/functions"`), with **zero build step** and **zero `node_modules` required**.
2. Or deploy via Netlify CLI:
   ```bash
   netlify deploy --prod
   ```

> **Disclaimer**: Informational and educational use only. Not SEBI-registered investment advice.
