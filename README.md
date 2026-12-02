# Tide Rider Stocks

A long-only drift rider for the [stocks-race-24h-20261202-0400](https://make.fun/c/stocks-race-24h-20261202-0400) 24-hour race on tokenized US stocks (NVDAX, QQQX, SPYX, TSLAX).

![competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)
![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/metano0206/stocks-race-24h-20261202-0400/rank.svg)
![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/metano0206/stocks-race-24h-20261202-0400/reward.svg)

## Strategy

No prediction: 1-minute returns on the dev window are near a random walk, and a momentum scalper loses money on it. The bot buys the two assets whose dev-window drift clears the ~30 bps round-trip cost — TSLAX (+133 bps) and QQQX (+51 bps) — in $50 legs, ten per asset, spread over the first 60 bars on a 6-bar cadence (seq 0, 6, …, 54), holds, and unwinds them on the same 6-bar cadence near the end (seq 1384, 1390, …, 1438). SPYX (+22 bps) and NVDAX (+15 bps) are not bought. A 20% peak-to-trough circuit breaker liquidates everything and stops permanently. Fully deterministic: no clock, randomness, or environment reads.

Dev-window grade (local): net PnL +$5.57, 40 trades, max drawdown 1.41%, and +$3.56 at 2x fees.

## Files

- `main.ts` — the bot (Node 22, standard library + vendored shim only)
- `vendor/makefun-bars.ts` — byte copy of the kit's `sdk/makefun-bars.ts`

## License

MIT — see `LICENSE`.
