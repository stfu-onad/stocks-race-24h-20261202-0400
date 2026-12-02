// Dip-rider bot for stocks-race-24h-20261202-0400.
//
// Strategy (validated offline against the dev window, then by grade-local):
// per asset, buy a $50 tranche when the close dips at least 15 bps below the
// 20-bar high, pyramid up to $500 of cost basis per asset, sell the whole
// position on a take-profit of 300 bps above the last buy fill, or on a stop
// of 200 bps below the running peak close; after a stop-out, wait 60 bars
// before buying that asset again. At most 50% of equity in one position.
// Dev-window sim: net PnL +$14.61, 43 trades, max drawdown 1.42%.
// Grade-local (kit's own grader, --driver process, 2026-12-02): net PnL
// +$14.32, 44 trades, max drawdown 1.43%, 0 rejected, guardrails met, and
// the L1 regrade reproduced the action log byte for byte.
// Buy-and-hold on the same window: +$1.96, 4 trades.
//
// The bot speaks agent-fun/bars-replay/v1 through the kit shim in vendor/.
// Orders decided on the bars closing at minute t fill at the next bar's open,
// so every decision here uses only closes and fills already seen. No clock,
// no environment, no randomness: two runs on the same data answer alike.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];
const BPS = 10_000n;
const DIP_BPS = 15n; // buy when the close is this far below the 20-bar high
const WIN_BARS = 20; // bars in the high window
const MIN_BARS = 60; // bars of history before the first trade
const TP_BPS = 300n; // sell all when the close is this far above the last buy fill
const STOP_BPS = 200n; // sell all when the close is this far below the peak close
const TRANCHE = 50_000_000n; // $50 per buy, in quote units (USDC, 6 decimals)
const COST_CAP = 500_000_000n; // $500 of cost basis per asset (10 tranches)
const MIN_NOTIONAL = 1_000_000n; // $1, the harness minimum for a buy
const COOLDOWN_BARS = 60; // bars to wait after a stop-out before buying again
const MAX_WEIGHT_BPS = 5_000n; // at most 50% of equity in one position
const MAX_SLIPPAGE_BPS = 100;

interface SymState {
  closes: bigint[]; // closes seen, oldest first
  peak: bigint; // highest close while holding (0 when flat)
  lastBuy: bigint; // fill price of the latest buy (0 when flat)
  cost: bigint; // cost basis, quote units: buys add notional less fee
  lastStopSeq: number; // batch seq of the latest stop-out
}

const per = new Map<string, SymState>();
for (const symbol of SYMBOLS) {
  per.set(symbol, { closes: [], peak: 0n, lastBuy: 0n, cost: 0n, lastStopSeq: -1_000_000_000 });
}

await runBars({
  onBatch(state, batch) {
    // Fold in the fills of the orders decided on the previous batch first:
    // they set the cost basis and the last-buy price the exits read.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const st = per.get(fill.symbol);
      if (st === undefined) continue;
      if (fill.side === 'buy') {
        st.cost += BigInt(fill.notional_quote_units) - BigInt(fill.fee_quote_units);
        st.lastBuy = BigInt(fill.price);
      } else {
        const sold = BigInt(fill.qty);
        const after = state.positions.get(fill.symbol)?.qty ?? 0n;
        const before = after + sold;
        if (before > 0n) st.cost = (st.cost * after) / before;
        if (after === 0n) {
          st.cost = 0n;
          st.peak = 0n;
          st.lastBuy = 0n;
        }
      }
    }

    // Record this batch's closes and the running peak while holding.
    for (const bar of batch.bars) {
      const st = per.get(bar.symbol);
      if (st === undefined) continue;
      const c = BigInt(bar.c);
      st.closes.push(c);
      const qty = state.positions.get(bar.symbol)?.qty ?? 0n;
      if (qty > 0n && c > st.peak) st.peak = c;
    }

    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];
    let cashLeft = state.cash;
    for (const symbol of SYMBOLS) {
      const st = per.get(symbol);
      const close = state.close(symbol);
      if (st === undefined || close === null) continue;
      if (st.closes.length < MIN_BARS) continue;
      const qty = state.positions.get(symbol)?.qty ?? 0n;

      if (qty > 0n) {
        // Stop-out first: the close fell 200 bps below the peak close.
        if (st.peak > 0n && close * BPS < st.peak * (BPS - STOP_BPS)) {
          orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          st.lastStopSeq = state.seq;
          continue;
        }
        // Take-profit: the close rose 300 bps above the last buy fill.
        if (st.lastBuy > 0n && close * BPS >= st.lastBuy * (BPS + TP_BPS)) {
          orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          continue;
        }
      }

      // No fresh buy inside the cooldown after a stop-out.
      if (state.seq - st.lastStopSeq < COOLDOWN_BARS) continue;

      // Dip: the close is at least 15 bps below the 20-bar high.
      let hi = 0n;
      const n = st.closes.length;
      for (let i = n - WIN_BARS; i < n; i++) {
        const c = st.closes[i];
        if (c !== undefined && c > hi) hi = c;
      }
      if (close * BPS > hi * (BPS - DIP_BPS)) continue;
      if (st.cost >= COST_CAP) continue;

      // Size the tranche: $50, capped by the cash left, the 50% weight cap,
      // and never below the $1 minimum (a smaller tranche still rides).
      const posValue = state.value(symbol, qty);
      let room = (state.equity * MAX_WEIGHT_BPS) / BPS - posValue;
      let amt = TRANCHE;
      if (room < amt) amt = room;
      if (cashLeft < amt) amt = cashLeft;
      if (amt < MIN_NOTIONAL) continue;
      orders.push({ side: 'buy', symbol, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cashLeft -= amt;
    }
    return orders;
  },
});
