// Tide Rider Stocks — stocks-race-24h-20261202-0400
//
// Long-only drift rider for the tokenized-US-stocks 24h race (NVDAX, QQQX,
// SPYX, TSLAX, 1-minute bars, $1,000 paper capital).
//
// Design (from the dev window's own measurements, 2026-12-01 04:00 UTC ->
// 2026-12-02 04:00 UTC, 1,440 bars):
//   - 1-minute returns are near a random walk: lag-1 autocorrelations are
//     small (+0.04 TSLAX, +0.18 NVDAX, +0.20 SPYX, +0.31 QQQX, inflated by
//     flat bars) and a simple 10-minute momentum scalper LOSES -$4.11 on
//     this window, so no prediction is attempted.
//   - All four assets drifted up over the dev window, but only two clear
//     the ~30 bps round-trip cost (10 bps fee + 5 bps slippage each way):
//     TSLAX +133.1 bps (B&H max DD 1.89%), QQQX +51.1 bps (DD 1.00%).
//     SPYX +22.4 bps and NVDAX +14.6 bps do not, so they are not bought.
//   - $50 legs, ten per asset, entered on a 6-bar cadence spread across
//     the first 60 bars (seq 0, 6, ..., 54) and unwound on the same
//     cadence across the final stretch (seq 1384, 1390, ..., 1438), one
//     leg per asset per scheduled bar. Spreading the entry over the first
//     hour instead of concentrating it in the first 10 minutes averages
//     the fill price across more of the window's path; on the dev window
//     the approximate simulator measured the spread schedule ahead of the
//     concentrated one (+$5.57 vs +$5.29 net, max DD 1.41% vs 1.43%,
//     +$3.57 vs +$3.28 at double fees). Small legs keep price impact
//     under 1 bp (pools are ~$0.8-1.1M deep); the total round-trip cost
//     is ~30 bps of the $1,000 turned over.
//   - No pacing cycle: the race guardrail is 20 trades and this bot makes
//     40 (20 buys + 20 sells), so every trade is a real leg.
//   - Circuit breaker: if equity falls 20% from its peak, sell everything
//     and stop permanently. The dev window's worst peak-to-trough was
//     1.43%, so the breaker should never fire on a normal window.
//   - Fully deterministic: no clock, no randomness, no environment reads.
//     Every amount is an integer in micro-USDC; sells are self-correcting
//     fractions (1 / legs remaining) of the quantity actually held, so a
//     rejected or trimmed buy leg cannot strand a position.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

const ASSETS = ['TSLAX', 'QQQX'] as const;
const LEG_NOTIONAL = 50_000_000n; // $50 in micro-USDC (quote units)
const LEGS_PER_ASSET = 10;
const BUY_FIRST_SEQ = 0;
const BUY_LAST_SEQ = 54;
const BUY_STRIDE = 6; // one leg per asset every 6 bars -> 10 legs over 60 bars
const SELL_FIRST_SEQ = 1384;
const SELL_LAST_SEQ = 1438;
const SELL_STRIDE = 6; // unwind on the same 6-bar cadence, last sell at 1438
const MAX_SLIPPAGE_BPS = 200;
const MIN_NOTIONAL = 1_000_000n; // $1
const BREAKER_NUM = 4n; // halt when equity <= 4/5 of peak (a 20% fall)
const BREAKER_DEN = 5n;

const legsBought = new Map<string, number>();
const legsSold = new Map<string, number>();
let peakEquity = 0n;
let halted = false;

for (const s of ASSETS) {
  legsBought.set(s, 0);
  legsSold.set(s, 0);
}

function breakerBlown(state: BarsState): boolean {
  return peakEquity > 0n && state.equity * BREAKER_DEN <= peakEquity * BREAKER_NUM;
}

await runBars({
  onHello(state) {
    peakEquity = state.equity;
  },

  onBatch(state) {
    const orders: OrderInput[] = [];
    if (state.equity > peakEquity) peakEquity = state.equity;

    // Circuit breaker: liquidate everything once and stop for good.
    if (!halted && breakerBlown(state)) {
      halted = true;
      for (const s of ASSETS) {
        const held = state.positions.get(s);
        if (held !== undefined && held.qty > 0n) {
          orders.push({ side: 'sell', symbol: s, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
      return orders;
    }
    if (halted) return orders;

    const seq = state.seq;

    // Build phase: one $50 leg per asset on each scheduled bar (every 6th
    // bar across the first 60), trimmed to the 50% per-position weight cap
    // and to the cash actually available.
    if (seq >= BUY_FIRST_SEQ && seq <= BUY_LAST_SEQ && (seq - BUY_FIRST_SEQ) % BUY_STRIDE === 0) {
      for (const s of ASSETS) {
        if ((legsBought.get(s) ?? 0) >= LEGS_PER_ASSET) continue;
        const room = state.weightRoom(s);
        let amount = LEG_NOTIONAL;
        if (amount > room) amount = room;
        if (amount > state.cash) amount = state.cash;
        if (amount < MIN_NOTIONAL) continue;
        orders.push({ side: 'buy', symbol: s, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS });
        legsBought.set(s, (legsBought.get(s) ?? 0) + 1);
      }
      return orders;
    }

    // Wind-down phase: on each scheduled bar (every 6th bar from seq 1384
    // to 1438) sell 1 / (legs still held) of each position, so the last
    // scheduled sell bar empties the position exactly. The final bar
    // (1439) rejects orders as after_end, so the cadence ends at 1438.
    if (seq >= SELL_FIRST_SEQ && seq <= SELL_LAST_SEQ && (seq - SELL_FIRST_SEQ) % SELL_STRIDE === 0) {
      for (const s of ASSETS) {
        const held = state.positions.get(s);
        const bought = legsBought.get(s) ?? 0;
        const sold = legsSold.get(s) ?? 0;
        if (held === undefined || held.qty <= 0n) continue;
        if (sold >= bought) continue;
        const remaining = BigInt(bought - sold);
        const qty = held.qty / remaining;
        if (qty <= 0n) continue;
        orders.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        legsSold.set(s, sold + 1);
      }
      return orders;
    }

    return orders;
  },
});
