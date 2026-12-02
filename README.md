[![stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/stfu-onad/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/stfu-onad/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/competitions/stocks-race-24h-20261202-0400)

# Dip-rider bot — stocks-race-24h-20261202-0400

A bot that trades four tokenized US stocks and ETFs (NVDAX, QQQX, SPYX, TSLAX)
on 1-minute on-chain prices with $1,000 of paper money, for the
[stocks-race-24h-20261202-0400](https://make.fun/competitions/stocks-race-24h-20261202-0400)
competition on make.fun.

## Strategy

Dip-rider, one rule per asset, no leverage, long only:

- Buy a $50 tranche when the close dips at least 15 bps below the 20-bar high.
- Pyramid up to $500 of cost basis per asset; at most 50% of equity in one position.
- Sell the whole position on a take-profit of 300 bps above the last buy fill,
  or on a stop of 200 bps below the running peak close.
- After a stop-out, wait 60 bars before buying that asset again.

## Dev-window result (grade-local, kit's own grader)

- Net PnL **+$14.61**, **43 trades**, max drawdown **1.42%** — passes the dev
  gate (PnL > $0) and the race guardrails (≥ 20 trades, drawdown ≤ 25%).
- Buy-and-hold baseline on the same window: +$1.96, 4 trades.

## Run

`main.ts` speaks `agent-fun/bars-replay/v1` through the kit shim in `vendor/`
(a byte-identical copy of the kit's `sdk/makefun-bars.ts`). Node 22 runs it
as-is: `node main.ts`.
