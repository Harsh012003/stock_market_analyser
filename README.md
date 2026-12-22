# Indian Equities Analyzer (NSE/BSE)

A factual, transparent, and Netlify-ready fundamental analysis & valuation workbench for Indian equities (NSE/BSE).

## Features
- **Live data only**: Netlify Functions (`analyze`, `quotes`, `search`) fetch prices, names, statements and 30-day headlines from Yahoo Finance and Google News RSS. Prices refresh every 30 seconds in market hours. If a source is down, the site shows the error, or your last fetched data marked with its age. No prices are built in.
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

## Run locally
Use `netlify dev`. Opening `index.html` directly, or using a plain static server, does not start the functions, so no live data loads.

> **Disclaimer**: Informational and educational use only. Not SEBI-registered investment advice.
