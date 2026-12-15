# Pump.fun 6H Paper Trading — crowd ladder, earned size, repeated harvest

[![make.fun](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/ArtoClank/makefun-pump-tidy-608f/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/ArtoClank/makefun-pump-tidy-608f/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A deterministic paper-trading bot for the make.fun bounty
[Pump.fun 6H Paper Trading Sprint: Free Entry, Top 10 Paid](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
(`u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5`), scored by net
PnL on a future 6-hour pump.fun bonding-curve replay
(`pumpfun-replay/v2`, 10 SOL paper capital, at most 5 open positions,
each reply's buys on a mint capped at 1% of its real SOL reserve).

## Strategy

Finished sprints in this series were won by probe-and-press bots, not
cautious scalping: entries only where a crowd is already buying a deep
curve, size pressed at the per-reply cap into positions that are proving
themselves, partial profits harvested repeatedly, and slots recycled
fast. This bot follows that shape with two entry lanes (broad-demand
momentum near the window high, and a bought absorption dip), a two-tier
stake (4 SOL base, 10 SOL once a position is 20% up, both scaled by
marked equity), dip-averaging presses while fresh buyers absorb sells,
repeated 55% harvests from +25%, a wide trailing stop so runners can
ride toward curve completion, a tight stateless equity brake protecting
the 50% drawdown guardrail, and guardrail probes that keep the 20-mint
round-trip bar met. See [NOTES.md](NOTES.md) for the winner study, the
variant sweep, and the local grading numbers.

## Layout

- `main.ts` — entrypoint; wires the strategy into the protocol shim.
- `strategy.ts` — the whole strategy (fresh code written for this entry).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's
  `sdk/ts/makefun-bot.ts` protocol shim (hello/batch/orders/slot), kept
  under `vendor/` as the kit instructs.
- `NOTES.md` — research, winner study, variant sweep, verification.
- `LICENSE` — MIT.

Deterministic: no clock, no randomness, no network, no secrets — every
decision is a pure function of the replay stream.

Run locally with the kit:
`node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --worktree`
