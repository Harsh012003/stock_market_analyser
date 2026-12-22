# Indian Equities Analyzer (NSE/BSE)

Check any NSE or BSE stock, track a portfolio against your own goals, and follow new IPOs. Vanilla JavaScript plus Netlify Functions: no build step, no dependencies.

## Pages
- **Check a stock**: verdict (Buy, Accumulate, Hold, Reduce, Sell) with reasons, risk level, price range, goal check, accounts check, similar companies, headlines.
- **My Portfolio**: holdings with a short- or long-term goal, and advice for each. Saved only in the visitor's browser, with backup and restore.
- **IPOs**: open, upcoming and recently closed issues, and a check of the accounts. Needs a key, see below.
- **Stock list**: 48 well-known companies to browse and filter.
- **Reports**: company, accounts, comparison and portfolio reports as PDF (through the browser's print box) or CSV for Excel.

## How it decides
- **Verdict** (`public/js/advice.js`): business strength 35%, price against value 25%, growth 20%, price trend 15%, dividends 5%, minus points for warnings in the accounts. News and peers are shown but not scored. The verdict has not been tested against past returns.
- **Price range**: from the share's own past price swings. Tested on weekly prices of the 48 listed companies, 80% to 84% of prices ended inside the 80% range. These are today's large companies, so failed ones are not in that test.
- **Accounts check** (`public/js/redflags.js`): one-time items, profit against cash, unpaid sales, unsold stock, tax, debt and more. Promoter pay, pledged shares, related-party deals and auditor remarks have no free data source and are listed on the page as not checked.
- **Similar companies** (`netlify/lib/peers.mjs`): hand-made groups by actual business. Companies outside them use Yahoo's wider industry label, and the page says so.

## Data
Yahoo Finance (unofficial) and Google News. Nothing is built in or invented: if a source fails, the site shows an error or your last fetched data marked as old.

### IPO data
1. Get a key from the [IPO Guru developer page](https://www.ipoguru.in/developer/login).
2. In Netlify add the environment variable `IPOGURU_API_KEY`, then deploy again.

The free plan (10 requests a day, non-commercial) gives the list, dates and prices. Company accounts, and so the IPO analysis, need the Basic plan or higher. Their terms require the credit link shown on the page. Grey market premiums (GMP) are left out on purpose: SEBI asked in November 2026 for them to stop being published.

## Deploy and run
Connect the repository in Netlify; `netlify.toml` has the settings. Locally use `netlify dev` (opening `index.html` directly does not start the functions). Run the tests with `npm test`.

> For information and learning only. Not advice from a SEBI-registered adviser.

## Company list

Search uses `public/data/nse_companies.json`: names and symbols from NSE's official lists, no prices. Companies listed later are still found through Yahoo's own search. To refresh the list, run `node scripts/update-companies.mjs` and commit the file.
