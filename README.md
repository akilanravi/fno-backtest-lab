# Backtest Lab

A webpage to backtest your own strategies on F&O stocks, indices and sector indices. Type or paste a strategy, press one button, and see trades on the chart, charges, P&L graph, calendar and every trade.

## Set up once

1. **Settings > Pages > Source: GitHub Actions.**
2. **Settings > Secrets and variables > Actions**, add `DHAN_CLIENT_ID` and `DHAN_ACCESS_TOKEN` (the Dhan data plan must be active).
3. **Actions > Publish the webpage > Run workflow.** The page opens with the 5-minute candles in `seed/`.
4. **Actions > Download market data > Run workflow**, after 15:45 on a market day or any time on a holiday.

The download also starts by itself three times on market days. Put each day's new Dhan token in the secret first. An old token stops the run with a clear message, and nothing is lost.

## What gets downloaded (1 year)

| Order | Data | Detail |
|---|---|---|
| 1 | Candles of every F&O stock, index and sector index | 1 minute; the page builds 3m, 5m, 15m, 30m, 1h and day |
| 2 | Real option prices of NIFTY, BANKNIFTY, SENSEX, FINNIFTY, MIDCPNIFTY | ATM and 5 strikes each side, CE and PE, 1 minute, with IV, OI and volume |
| 3 | Real option prices of every F&O stock | ATM first, then 1 strike each side |

Dhan gives only 2 dates per 1-minute option request and pauses an account after many requests, so stock options need several nights. Newest months come first. Change the amounts in `downloader/config.json`.

Data is kept in the `data` branch as one commit, so the repository does not grow every night.

## How the backtest counts

- A rule is checked when a candle closes. The entry is the open of the next candle.
- Stop-loss and target are checked inside the trade on the smallest candles available. If both are touched in the same candle, the stop-loss counts.
- Option trades keep the strike bought at entry. Buy and sell use the last traded price of that minute for that strike.
- Delta, gamma, theta and vega are calculated from the real premium with Black-Scholes. Theta is per calendar day.
- `E` means one exit price was missing and was estimated. `M` means the whole premium was estimated, because no real prices are stored.
- Today's lot size is used for the whole year.
- Brokerage, STT, exchange charge, GST, stamp duty and SEBI fee can be changed in the page. The default rates are those since 1 April 2026.
- F&O stocks are today's list. Stocks that left F&O during the year are missing.

## Comparing a stock with its sector

- Chart: **Compare with** shows the sector's candles and how far the stock is ahead of it, under the stock.
- Results: **Stock against its sector** splits the trades into "with the sector" and "against the sector".
- Rules: `on(SECTOR, chg().day) > 0`, `on(SECTOR, close > ema(20))`. To backtest the sectors themselves choose the group "Sector indices".
- Names starting with `AVG_` are equal-weight averages of the sector's F&O stocks. They are used until the official sector index is downloaded, and always for sectors without one.

## Writing a strategy

In the page press **How to write**. **Copy the guide for Claude** gives a text you can paste in a Claude chat with your idea. Claude answers with a prompt that the page reads exactly.

## Files

`site/` the page, `downloader/` the Dhan download, `seed/` starting candles, `tests/` checks:
`python tests/check_engine.py` compares the page with a separate Python version; `python tests/check_download.py` runs the downloader against an imitation of Dhan.

Charts use TradingView Lightweight Charts (Apache 2.0).
