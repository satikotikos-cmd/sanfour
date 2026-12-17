# Sanfour

A personal portfolio app that installs on an iPhone home screen. It tracks holdings across five buckets, splits the next monthly deposit, shows news, and can have Claude write daily, weekly and monthly briefs.

This repository holds only the app's code. Your log, balances and keys stay on your phone. Never upload a backup file here.

## Put it online (GitHub Pages, free)

1. Put every file from this folder at the top level of a public repository. There are no subfolders.
2. Open **Settings → Pages**. Under "Build and deployment" choose **Deploy from a branch**, then `main` and `/ (root)`, and save.
3. After a minute or two it is live at `https://USERNAME.github.io/sanfour/`.

## Install it on an iPhone

1. Open that address in Safari, then tap **Share → Add to Home Screen**.
2. Open Sanfour from the home screen icon **before entering anything**. The installed app keeps its own storage.
3. Open Settings (the sliders icon), paste the keys, tap **Check keys**, set the target split, and save.

| Key | Needed for | Where |
|---|---|---|
| Finnhub (free) | US stock prices and headlines | finnhub.io, on the dashboard |
| CoinGecko demo (free, optional) | Higher limits for crypto and gold prices | coingecko.com, under Developer → API |
| Claude API (optional, paid per use) | The briefs | console.anthropic.com. Set a monthly spend limit there. |

## How it behaves

- Prices refresh when the app opens, and when you return after 15 minutes. It can't refresh in the background.
- Stocks and funds need to be US-listed. Saudi (Tadawul) tickers have no prices.
- Gold is priced from PAX Gold, a token backed by one troy ounce. Weight can be logged in grams or ounces, at 24, 22, 21 or 18 karat.
- The trading agent and private stakes have no live price. You enter their value by hand.
- "Past day" ignores stock quotes more than a day old, so weekends show no stock move.
- The chart saves one point on each day you open the app.
- Next deposit: half follows the target split, and half goes to the buckets below target, in proportion to how far below they are. Nothing is sold.
- Briefs: daily on the first open of the day, weekly on Saturday, month guide on the last Saturday. The bigger one replaces the smaller, and a missed one is written the next time you open the app. Keep the app open while one writes. After a failure it waits an hour before trying by itself.
- Estimated brief costs: daily about $0.04, weekly about $0.25, month guide about $0.75, so roughly $2 to $5 a month. Each brief shows the app's own count of its cost.
- When a brief is written, your holdings, values, watchlist and recent briefs are sent to Anthropic. Price services see which tickers and coins you ask about, not your amounts.

## Backups

**Settings → Export backup**. Your keys are left out unless you tick the box. Export now and then, and before changing phones.

## Updating

Replace the changed files in the repository. The app picks them up the next time it opens with a connection.

## Files

`core.js` arithmetic, `data.js` prices and news, `briefs.js` Claude, `app.js` screens and storage, `sw.js` offline support.

The Archivo font is used under the SIL Open Font License 1.1 (`archivo-license.txt`).

The app does arithmetic on targets you set, and the briefs are a research aid. Neither is financial advice.
