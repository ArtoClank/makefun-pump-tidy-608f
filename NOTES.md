# Notes — Pump.fun 6H Paper Trading Sprint (tidy-panda)

Slug `u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5`, $2, top 10
paid, free entry, deadline 2026-12-17T20:55:00Z, harness
`pumpfun-replay/v2`, scored by net PnL on the 6 hours after entries
close. 10 SOL paper capital, max 5 open positions, per-reply buys on a
mint capped at 1% of its real SOL reserve, 2-slot latency, curve fees
95+30 bps, tx fee 0.000105 SOL per order, 2% seeded failed transactions.
Guardrails: round trips of at least 0.01 SOL on at least 20 mints and
max drawdown <= 50%; a prize needs net PnL > 0.

## Winner study (finished sprints, make.fun API, 2026-12-15)

Fetched the API detail records (which embed the submission list with
scores) for two finished sprints in this series:
`u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c` (6,688
submissions, 3,650 scored in payload, median -0.128 SOL, only 519
positive) and `u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe`
(6,078 submissions, 3,221 scored, median -0.087 SOL, 720 positive).
Winners made +17.28 and +26.16 SOL; 10th place was about +4.5-5 SOL.
Top titles name the same recipe again and again: "probe-and-press",
"earned size", "reserve-weighted demand ladder", "crowd-momentum
stacker", "pyramid", "door/graduation harvest", "fast slot recycling",
"trailing", "sell-absorption dip averaging", "guardrail probes",
"drawdown cap / exposure cap". The current dev leaderboard of this
bounty (822 submissions at build time) is led by +111.54 SOL
("Harbor Ladder v2 repeated harvest entry ceiling") with the same
vocabulary: ladder, harvest, crowd gate, absorption, cap-paced adds.
Cautious small-stake scalping cannot reach the paid zone; the bot must
press size into proven runners, harvest repeatedly, and recycle slots,
while a drawdown brake keeps the 50% guardrail safe. The median entry
loses money, so this is a right-tail contest; no win is promised.

## What was wrong with our previous entry (Dec 15 sprint)

Our Dec 15 bot scored -0.708 SOL on dev. Instrumenting it locally found
the failure mode: its equity brake latched. Once marked equity drew
down 15% from its (unrealised-spike) peak, the brake stayed on until
drawdown halved, which never happened — in one run 62,394 of 63,369
batches were braked, so the bot made one real trade and then only
guardrail probes for the rest of the window. This entry's brake is
stateless and only engages while equity is actually hurt (drawdown
>= 7% from peak AND equity below 10.5 SOL; hard exit at 20% drawdown
while below 10.5 SOL).

## Strategy (as shipped)

Deep-curve entries (real reserve >= 15 SOL): broad-demand momentum
(price near its 480-slot high, net inflow >= max(0.35 SOL, 1.2% of
reserve), >= 4 distinct buyers, no whale dominance, short-window flow
positive) or a bought absorption dip (8-50% off the 900-slot high,
short-window net inflow >= 0.35 SOL from >= 4 buyers, sell share
<= 55%). A creator dump blocks a mint for the rest of the window.
First buy is a cap-sized probe (0.7 SOL target). Presses hammer at the
per-reply cap every batch while the position is not badly underwater
(liquidation value >= 85% of cost), or while averaging a dip that
fresh buyers are absorbing (>= 78% of cost plus strong short flow).
Stake is two-tier and equity-scaled: 4 SOL per position, rising to
10 SOL once the position is 20% up ("earned size"); exposure cap
9.7 SOL. Exits: -25% stop, repeated 55% harvests at +25% and each
further +70% multiple, trailing stop armed at +20% with 45% giveback
(wide, so runners can ride toward completion), stale/quiet time
stops, creator-dump exit, hard equity brake. Guardrail probes
(0.02 SOL on a liquid curve, sold shortly after) keep the
distinct-mint pace ahead of the 20-mint bar and can free a slot from
the worst stale loser if the pace falls badly behind.

## Variants tested

Local simulator (the kit pilot's engine port, `tools/sim.ts` from
`baselines/pilot/momentum`, used offline only — the bot never imports
it) over the full 24h dev window plus six overlapping 6h slices
(mints created inside each slice). Variants were judged on slice
sum/positives, best slice, and max slice drawdown together with the
full-window score, not on dev alone. Representative results
(full / slice-sum SOL):

- Dec-15-like parameters (latched 15% brake, stake 5, rq >= 25):
  full +1.78 in simulation but slices sum -7.17, 1/6 positive — the
  latched brake made it a one-trade lottery.
- Loose brake (30/42%): full -1.93, slices sum -12.53. Rejected.
- No brake: full -9.93, drawdown 99%. Rejected.
- Tight stateless brake (7/20%): slices sum improved to about -3.8.
- Stake 7-9 flat: drawdown breaches (56-65%). Rejected; two-tier
  stake 4 -> 10 SOL at +20% kept the tail without the breach.
- Harvest at +25% selling 55% (vs +60%/35%): slice sum -0.69 vs
  -1.08; harvest at +35%: slice drawdown breach. Rejected.
- Stop -25% (vs -35%): full +0.18, slices sum +0.27, 4/6 positive,
  max slice drawdown 35%. Shipped.
- Cap margin 98% on presses (to cut max_order_size rejects): full
  -1.34 in simulation, drawdown 51% in official grading. Rejected —
  cap-exact presses with some rejects trade better.
- Shipped parameters in simulation: full +0.18 SOL, 112 fills over
  26 coins, drawdown 18.8%; 6h slices +0.18/+0.48/-0.74/-0.07/
  +0.17/+0.24 (median +0.18, best +0.48, worst -0.74, 4/6 positive,
  max slice drawdown 35%). Slice mint counts run below 20 because
  slices only contain mints created inside them; the full window
  meets the 20-mint bar with 26.

## Verification

grade-local (process driver; no Docker on this machine), dev window:
net PnL +0.130 SOL, 114 fills over 26 coins, 26 round trips, win rate
34.6%, max drawdown 18.8%, 23 rejected, 3 failed, guardrails met
(26 mints with a >= 0.01 SOL round trip, drawdown ok), top 3 coins
made 100% of the gains (without them -1.32 SOL), L1 regrade
reproduced byte for byte (deterministic). That beats holding cash
(0 SOL, guardrails not met) and the house pilots measured on this
dev window in the Dec 15 build (momentum -9.388, reversion -3.950,
sniper -0.461 SOL; equal-weight -0.019).

Stress (8 block surrogates of the dev window): median +0.08 SOL,
p10 -1.34, p90 +0.50; 3 of 8 lost money; the dev score is above
4 of 8. The spread is centred near zero rather than negative —
a right-tail entry whose guardrails hold, not a steady earner.
