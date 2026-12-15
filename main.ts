// Entrypoint for the Pump.fun 6H Paper Trading Sprint entry
// (u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5).
//
// The grader runs `node main.ts`. The vendored shim in
// vendor/makefun-bot.ts (byte-identical copy of the kit's sdk/ts file,
// kept under vendor/ as the kit instructs) owns the agent-fun/replay/v2
// wire: it reads the hello line, then one batch line per slot, and
// writes one reply line of orders per batch. All strategy logic lives
// in strategy.ts (crowd-gated ladder entries, cap-paced presses with a
// two-tier stake, repeated partial harvests, tight stateless equity
// brake, guardrail probes); this file only wires it up. Deterministic:
// no clock, no randomness, no I/O beyond the protocol stream.

import { runBot } from './vendor/makefun-bot.ts';
import { createBot } from './strategy.ts';

await runBot(createBot());
