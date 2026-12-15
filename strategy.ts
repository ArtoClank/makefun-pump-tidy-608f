// Crowd-gated ladder bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2, hello / batch / orders / slot protocol).
//
// Design, from studying finished sprints in this series (see NOTES.md):
// the paid places go to bots that (1) probe only where a crowd is already
// buying a reasonably deep curve, (2) press size at the per-reply cap
// (1% of real SOL reserve) into positions that are proving themselves --
// including averaging into a bought dip while fresh buyers keep arriving
// ("sell absorption"), (3) harvest partial profits repeatedly instead of
// banking once, so a runner funds the next press, (4) recycle the five
// position slots fast when a position goes stale or quiet, and (5) size
// as a share of marked equity so a growing book compounds and a shrinking
// book de-risks, with a drawdown brake well inside the 50% guardrail.
// The median entry in these sprints loses money; this bot is built for
// the right tail while keeping the guardrails (round trips of >= 0.01 SOL
// on >= 20 mints, max drawdown <= 50%, net PnL > 0 to take a prize).
//
// Entry lanes (both need a curve deep enough that the 1% cap lets a
// meaningful order through, and broad fresh demand):
//   1. Momentum ladder: price near its window high, net inflow a real
//      share of the reserve, many distinct buyers, no single whale.
//   2. Absorption dip: price well off its recent high but being bought
//      again hard in the short window (fresh buyers absorbing sells).
// Exits: hard stop, trailing stop once up, repeated partial harvests at
// rising multiples, stale/quiet time stops, creator-dump exit, and an
// equity brake. Guardrail probes keep the distinct-mint pace ahead of
// the 20-mint bar without blocking a real lane entry.
//
// Deterministic: no clock, no randomness, no I/O. Every decision is a
// pure function of the hello/batch stream and the slot numbers in it.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  window: number; // tape window (slots) for entry flow stats; 240 ~ 96 s
  shortWindow: number; // "flow still coming" window
  highWindow: number; // recent-high window for the dip lane
  // Momentum lane
  momMinRq: number;
  momMaxRq: number;
  momMinAge: number;
  momMinTrades: number;
  momMinBuyers: number;
  momMinNetFrac: number;
  momMinNetSol: number;
  momMinUp: number;
  momMaxUp: number;
  momNearHigh: number;
  momMaxSellShare: number;
  momMaxBuyerShare: number;
  // Absorption-dip lane
  dipMinRq: number;
  dipMinAge: number;
  dipMinDd: number;
  dipMaxDd: number;
  dipMinNetShort: number;
  dipMinBuyersShort: number;
  dipMaxSellShareShort: number;
  // Sizing / pressing
  probeSol: number;
  maxStakeSol: number; // per position, at 10 SOL equity, equity-scaled
  provenStakeSol: number; // larger stake cap once ratio >= provenRatio
  provenRatio: number;
  maxExposureSol: number;
  cashReserveSol: number;
  addEverySlots: number;
  addMinValueRatio: number; // press if liquidation value >= cost * this
  dipAddMinValueRatio: number; // lower bar when averaging a bought dip
  pressFlowGate: number; // 1 = press needs positive short net flow or a gain
  buySlipBps: number;
  // Exits
  stopLoss: number;
  trailArm: number;
  trailGiveback: number;
  harvestMultiple: number; // first partial harvest at value >= cost * this
  harvestStep: number; // each later harvest needs this much more multiple
  harvestShare: number; // share of tokens sold per harvest
  harvestCooldownSlots: number;
  staleSlots: number;
  staleKeepRatio: number;
  maxHoldSlots: number; // exit regardless after this long (slot recycling)
  takeProfitRatio: number; // full exit at value >= cost * this (0 = off)
  quietSlots: number;
  cooldownSlots: number;
  maxEntriesPerMint: number;
  creatorBlockSlots: number; // no entry for this long after a creator dump
  // Guardrail pacing
  guardrailTarget: number;
  guardrailPerHour: number;
  guardrailProbeSol: number;
  guardrailProbeMinRq: number;
  // Equity brake (guardrail is 50% max drawdown)
  brakeDrawdown: number; // stop new entries + presses beyond this
  hardBrakeDrawdown: number; // exit everything beyond this
}

// Chosen by the variant sweep in NOTES.md (full dev window + six 6h
// slices, judged on slice sum/positives and drawdown, not dev alone):
// tight stateless equity brake, two-tier stake (4 SOL base, 10 SOL once
// a position is 20% up), early repeated harvests, wide trail.
export const DEFAULT_PARAMS: Params = {
  window: 480,
  shortWindow: 30,
  highWindow: 900,
  momMinRq: 15,
  momMaxRq: 84,
  momMinAge: 90,
  momMinTrades: 4,
  momMinBuyers: 4,
  momMinNetFrac: 0.012,
  momMinNetSol: 0.35,
  momMinUp: -0.15,
  momMaxUp: 0.9,
  momNearHigh: 0.82,
  momMaxSellShare: 0.65,
  momMaxBuyerShare: 0.85,
  dipMinRq: 15,
  dipMinAge: 450,
  dipMinDd: 0.08,
  dipMaxDd: 0.5,
  dipMinNetShort: 0.35,
  dipMinBuyersShort: 4,
  dipMaxSellShareShort: 0.55,
  probeSol: 0.7,
  maxStakeSol: 4.0,
  provenStakeSol: 10.0,
  provenRatio: 1.2,
  maxExposureSol: 9.7,
  cashReserveSol: 0.15,
  addEverySlots: 1,
  addMinValueRatio: 0.85,
  dipAddMinValueRatio: 0.78,
  pressFlowGate: 0,
  buySlipBps: 1500,
  stopLoss: 0.25,
  trailArm: 0.2,
  trailGiveback: 0.45,
  harvestMultiple: 1.25,
  harvestStep: 0.7,
  harvestShare: 0.55,
  harvestCooldownSlots: 150,
  staleSlots: 3000,
  staleKeepRatio: 1.25,
  maxHoldSlots: 99999,
  takeProfitRatio: 0,
  quietSlots: 300,
  cooldownSlots: 0,
  maxEntriesPerMint: 8,
  creatorBlockSlots: 999999,
  guardrailTarget: 26,
  guardrailPerHour: 5.0,
  guardrailProbeSol: 0.02,
  guardrailProbeMinRq: 14,
  brakeDrawdown: 0.07,
  hardBrakeDrawdown: 0.2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // 95 bps protocol + 30 bps creator
const TX_SOL = 0.000105; // base + priority fee per order

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface MintInfo {
  createdSlot: number | null;
  creator: string | null;
  tape: Tick[];
  lastTradeSlot: number;
  entries: number;
  cooldownUntil: number;
  creatorDumpSlot: number; // last big creator sell; blocks entry briefly
}

interface PosInfo {
  entrySlot: number;
  lastBuySlot: number;
  peakValue: number;
  harvests: number;
  lastHarvestSlot: number;
  probe: boolean;
  exitSent: boolean;
}

interface WindowStats {
  trades: number;
  buyers: number;
  net: number;
  sellShare: number;
  maxBuyerShare: number;
  up: number;
  nearHigh: number;
  lastBuy: boolean;
}

export function createBot(overrides: Partial<Params> = {}): Bot {
  const p: Params = { ...DEFAULT_PARAMS, ...overrides };
  const mints = new Map<Pubkey, MintInfo>();
  const positions = new Map<Pubkey, PosInfo>();
  const boughtMints = new Set<Pubkey>();
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  let peakEquity = 0;
  let braked = false;

  const info = (mint: Pubkey): MintInfo => {
    let m = mints.get(mint);
    if (!m) {
      m = {
        createdSlot: null,
        creator: null,
        tape: [],
        lastTradeSlot: -1,
        entries: 0,
        cooldownUntil: -1,
        creatorDumpSlot: -999999,
      };
      mints.set(mint, m);
    }
    return m;
  };

  function windowStats(m: MintInfo, now: number, span: number, priceNow: number): WindowStats {
    const from = now - span;
    let trades = 0;
    let net = 0;
    let gross = 0;
    let sellSol = 0;
    let buySol = 0;
    let hi = 0;
    let startPrice = 0;
    let lastBuy = false;
    const byBuyer = new Map<string, number>();
    for (const t of m.tape) {
      if (t.slot < from) continue;
      if (trades === 0) startPrice = t.price;
      trades += 1;
      gross += t.sol;
      if (t.price > hi) hi = t.price;
      lastBuy = t.buy;
      if (t.buy) {
        net += t.sol;
        buySol += t.sol;
        byBuyer.set(t.user, (byBuyer.get(t.user) ?? 0) + t.sol);
      } else {
        net -= t.sol;
        sellSol += t.sol;
      }
    }
    let maxBuyer = 0;
    for (const v of byBuyer.values()) if (v > maxBuyer) maxBuyer = v;
    return {
      trades,
      buyers: byBuyer.size,
      net,
      sellShare: gross > 0 ? sellSol / gross : 1,
      maxBuyerShare: buySol > 0 ? maxBuyer / buySol : 1,
      up: startPrice > 0 ? priceNow / startPrice - 1 : 0,
      nearHigh: hi > 0 ? priceNow / hi : 0,
      lastBuy,
    };
  }

  function highPrice(m: MintInfo, now: number, span: number): number {
    const from = now - span;
    let hi = 0;
    for (const t of m.tape) if (t.slot >= from && t.price > hi) hi = t.price;
    return hi;
  }

  /** Liquidation value (SOL) of a token amount against the known curve. */
  function sellValue(state: BotState, mint: Pubkey, tokens: bigint): number {
    const c = state.curves.get(mint);
    if (!c || tokens <= 0n) return 0;
    const t = Number(tokens);
    const vt = Number(c.virtual_token_reserves);
    const vq = Number(c.virtual_quote_reserves) / LAMPORTS;
    if (vt <= 0) return 0;
    const q = (t * vq) / (vt + t);
    const rq = Number(c.real_quote_reserves) / LAMPORTS;
    return Math.min(q, rq) * (1 - CURVE_FEE) - TX_SOL;
  }

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    const orders: OrderInput[] = [];
    const capOrders = state.hello.caps.max_orders_per_batch;
    const maxPositions = state.hello.caps.max_open_positions;

    const touched = new Set<Pubkey>();
    for (const e of batch.events) {
      if (e.block_time !== null) {
        if (firstBlockTime === null) firstBlockTime = e.block_time;
        lastBlockTime = e.block_time;
      }
      const m = info(e.mint);
      if (e.event === 'CreateEvent') {
        m.createdSlot = e.slot;
        m.creator = e.creator;
      } else if (e.event === 'TradeEvent') {
        const vt = Number(BigInt(e.virtual_token_reserves));
        const price = vt > 0 ? Number(BigInt(e.virtual_quote_reserves)) / vt : 0;
        const solAmt = Number(BigInt(e.quote_amount)) / LAMPORTS;
        m.tape.push({ slot: e.slot, buy: e.is_buy, sol: solAmt, user: e.user, price });
        m.lastTradeSlot = e.slot;
        if (!e.is_buy && m.creator !== null && e.user === m.creator && solAmt >= 0.3) {
          m.creatorDumpSlot = e.slot;
        }
        touched.add(e.mint);
      }
    }
    const keepFrom = now - Math.max(p.highWindow, p.window) - 50;
    for (const mint of touched) {
      const m = mints.get(mint)!;
      let drop = 0;
      while (drop < m.tape.length && m.tape[drop]!.slot < keepFrom) drop += 1;
      if (drop > 64) m.tape.splice(0, drop);
      if (m.tape.length > 3000) m.tape.splice(0, m.tape.length - 3000);
    }

    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy' && Number(BigInt(f.quote_lamports)) / LAMPORTS >= 0.01) {
        boughtMints.add(f.mint);
      }
    }
    for (const [mint, pos] of [...positions]) {
      const held = state.positions.get(mint);
      const pendingBuy = [...state.pending.values()].some(
        (o) => o.order.side === 'buy' && o.order.mint === mint,
      );
      if (!held && !pendingBuy && now - pos.entrySlot > 4) {
        positions.delete(mint);
        const m = info(mint);
        m.cooldownUntil = now + p.cooldownSlots;
      }
    }

    const pendingMints = new Set<Pubkey>();
    let pendingBuySol = 0;
    for (const o of state.pending.values()) {
      pendingMints.add(o.order.mint);
      if (o.order.side === 'buy') pendingBuySol += Number(BigInt(o.order.quote_lamports)) / LAMPORTS;
    }
    const freeCash = Number(state.freeCashLamports()) / LAMPORTS;
    let exposure = pendingBuySol;
    for (const h of state.positions.values()) exposure += Number(h.cost_lamports) / LAMPORTS;

    let equity = Number(state.cash) / LAMPORTS;
    for (const [mint, held] of state.positions) equity += sellValue(state, mint, held.token_amount);
    if (equity > peakEquity) peakEquity = equity;
    const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
    // Brake only when the book is actually hurt: a marked-equity spike
    // that round-trips back near the 10 SOL start must not latch the bot
    // off for the rest of the window (that was the Dec 15 failure mode).
    // The hard brake still guards the 50% drawdown guardrail directly.
    braked = drawdown >= p.brakeDrawdown && equity < 10.5;
    const hardBrake = drawdown >= p.hardBrakeDrawdown && equity < 10.5;
    const scale = Math.min(30, Math.max(0.3, equity / 10));
    const maxStake = p.maxStakeSol * scale;
    const maxExposure = Math.min(p.maxExposureSol * scale, Math.max(0, equity - p.cashReserveSol * scale));

    // ---- Exits, harvests and presses on held positions first.
    for (const [mint, held] of state.positions) {
      if (orders.length >= capOrders) break;
      const pos = positions.get(mint);
      const curve = state.curves.get(mint);
      if (!pos || !curve || curve.complete) continue;
      const m = info(mint);
      const cost = Number(held.cost_lamports) / LAMPORTS;
      const value = sellValue(state, mint, held.token_amount);
      if (value > pos.peakValue) pos.peakValue = value;
      const heldSlots = now - pos.entrySlot;
      const ratio = cost > 0 ? value / cost : 0;
      const price = Number(curve.virtual_quote_reserves) / Math.max(1, Number(curve.virtual_token_reserves));

      let exit = false;
      if (hardBrake) exit = true;
      else if (pos.probe && heldSlots >= 12) exit = true;
      else if (now - m.creatorDumpSlot <= 300 && ratio < 1.6) exit = true;
      else if (ratio <= 1 - p.stopLoss) exit = true;
      else if (pos.peakValue >= cost * (1 + p.trailArm) && value <= pos.peakValue * (1 - p.trailGiveback)) exit = true;
      else if (p.takeProfitRatio > 0 && ratio >= p.takeProfitRatio) exit = true;
      else if (heldSlots >= p.maxHoldSlots) exit = true;
      else if (heldSlots >= p.staleSlots && ratio < p.staleKeepRatio) exit = true;
      else if (now - m.lastTradeSlot >= p.quietSlots && ratio < p.staleKeepRatio && heldSlots >= 250) exit = true;

      if (exit && !pendingMints.has(mint)) {
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: 10_000 });
        pos.exitSent = true;
        continue;
      }
      // Repeated partial harvest: bank a share at each rising multiple,
      // keep the rest riding. Freed cash funds the next press.
      const harvestAt = p.harvestMultiple + pos.harvests * p.harvestStep;
      if (
        !pos.probe &&
        ratio >= harvestAt &&
        now - pos.lastHarvestSlot >= p.harvestCooldownSlots &&
        !pendingMints.has(mint)
      ) {
        const part = (held.token_amount * BigInt(Math.round(p.harvestShare * 10_000))) / 10_000n;
        if (part > 0n && part < held.token_amount) {
          orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
          pos.harvests += 1;
          pos.lastHarvestSlot = now;
          pos.peakValue = value * (1 - p.harvestShare);
          continue;
        }
      }
      // Press at the per-reply cap: into a proven position, or averaging
      // a dip that fresh buyers are absorbing (lower value bar, but the
      // short-window flow must be clearly positive and broad).
      if (
        !braked &&
        !pos.probe &&
        !pos.exitSent &&
        now - pos.lastBuySlot >= p.addEverySlots &&
        cost < (ratio >= p.provenRatio ? Math.max(maxStake, p.provenStakeSol * scale) : maxStake) &&
        exposure < maxExposure &&
        freeCash > p.cashReserveSol * scale + 0.05
      ) {
        const short = windowStats(m, now, p.shortWindow, price);
        const proven = ratio >= p.addMinValueRatio && (p.pressFlowGate === 0 || short.net > 0 || ratio >= 1.25);
        const absorbing =
          ratio >= p.dipAddMinValueRatio &&
          ratio < p.addMinValueRatio &&
          short.net >= p.dipMinNetShort &&
          short.buyers >= p.dipMinBuyersShort &&
          short.sellShare <= p.dipMaxSellShareShort;
        if (proven || absorbing) {
          const cap = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          const stakeCap = ratio >= p.provenRatio ? Math.max(maxStake, p.provenStakeSol * scale) : maxStake;
          const size = Math.min(cap, stakeCap - cost, maxExposure - exposure, freeCash - p.cashReserveSol * scale);
          if (size >= 0.04) {
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
              max_slippage_bps: p.buySlipBps,
            });
            pos.lastBuySlot = now;
            exposure += size;
          }
        }
      }
    }

    // ---- New entries from mints that traded this batch.
    let slotsFree = maxPositions - state.committedPositionCount();
    if (!braked && slotsFree > 0 && orders.length < capOrders) {
      interface Candidate { mint: Pubkey; score: number }
      const candidates: Candidate[] = [];
      for (const mint of touched) {
        if (positions.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const m = info(mint);
        if (m.entries >= p.maxEntriesPerMint || now < m.cooldownUntil || now - m.creatorDumpSlot <= p.creatorBlockSlots) continue;
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        const age = m.createdSlot === null ? 999_999 : now - m.createdSlot;
        const price = Number(curve.virtual_quote_reserves) / Math.max(1, Number(curve.virtual_token_reserves));
        if (rq >= p.momMinRq && rq <= p.momMaxRq && age >= p.momMinAge) {
          const w = windowStats(m, now, p.window, price);
          const needNet = Math.max(p.momMinNetSol, p.momMinNetFrac * rq);
          if (
            w.trades >= p.momMinTrades &&
            w.buyers >= p.momMinBuyers &&
            w.net >= needNet &&
            w.up >= p.momMinUp &&
            w.up <= p.momMaxUp &&
            w.nearHigh >= p.momNearHigh &&
            w.sellShare <= p.momMaxSellShare &&
            w.maxBuyerShare <= p.momMaxBuyerShare
          ) {
            const s = windowStats(m, now, p.shortWindow, price);
            if (s.net > 0) {
              candidates.push({ mint, score: w.net / Math.max(1, rq) + w.buyers * 0.01 + s.net * 0.05 });
              continue;
            }
          }
        }
        if (rq >= p.dipMinRq && age >= p.dipMinAge) {
          const hi = highPrice(m, now, p.highWindow);
          const dd = hi > 0 ? 1 - price / hi : 0;
          if (dd >= p.dipMinDd && dd <= p.dipMaxDd) {
            const s = windowStats(m, now, p.shortWindow, price);
            if (
              s.net >= p.dipMinNetShort &&
              s.buyers >= p.dipMinBuyersShort &&
              s.sellShare <= p.dipMaxSellShareShort &&
              s.lastBuy
            ) {
              candidates.push({ mint, score: dd * 0.5 + s.net * 0.05 + s.buyers * 0.01 });
            }
          }
        }
      }
      candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
      for (const cand of candidates) {
        if (slotsFree <= 0 || orders.length >= capOrders) break;
        if (exposure >= maxExposure) break;
        const cap = Number(state.maxBuyLamports(cand.mint)) / LAMPORTS;
        const size = Math.min(cap, p.probeSol * scale, maxExposure - exposure, freeCash - p.cashReserveSol * scale);
        if (size < 0.04) continue;
        orders.push({
          side: 'buy',
          mint: cand.mint,
          quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
          max_slippage_bps: p.buySlipBps,
        });
        info(cand.mint).entries += 1;
        positions.set(cand.mint, {
          entrySlot: now,
          lastBuySlot: now,
          peakValue: 0,
          harvests: 0,
          lastHarvestSlot: -999_999,
          probe: false,
          exitSent: false,
        });
        exposure += size;
        slotsFree -= 1;
      }
    }

    // ---- Guardrail pacing: stay ahead of the 20-mint round-trip bar.
    const elapsedHours =
      firstBlockTime !== null && lastBlockTime !== null
        ? (lastBlockTime - firstBlockTime) / 3600
        : 0;
    const paceTarget = Math.min(p.guardrailTarget, 4 + elapsedHours * p.guardrailPerHour);
    if (
      slotsFree <= 0 &&
      orders.length < capOrders &&
      boughtMints.size < paceTarget - 6
    ) {
      // Badly behind with every slot taken: free one from the worst
      // stale loser; the 20-mint bar is a hard gate.
      let worst: Pubkey | null = null;
      let worstRatio = Infinity;
      for (const [mint, held] of state.positions) {
        const pos = positions.get(mint);
        if (!pos || pos.probe || pos.exitSent || pendingMints.has(mint)) continue;
        if (now - pos.entrySlot < 300) continue;
        const cost = Number(held.cost_lamports) / LAMPORTS;
        const ratio = cost > 0 ? sellValue(state, mint, held.token_amount) / cost : 0;
        if (ratio < worstRatio) { worstRatio = ratio; worst = mint; }
      }
      if (worst !== null && worstRatio < 0.9) {
        const held = state.positions.get(worst)!;
        orders.push({ side: 'sell', mint: worst, token_amount: held.token_amount, max_slippage_bps: 10_000 });
        positions.get(worst)!.exitSent = true;
      }
    }
    if (slotsFree > 0 && orders.length < capOrders && boughtMints.size < paceTarget) {
      let best: Pubkey | null = null;
      let bestRq = 0;
      for (const mint of touched) {
        if (positions.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        if (boughtMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rq >= p.guardrailProbeMinRq && rq > bestRq) {
          best = mint;
          bestRq = rq;
        }
      }
      if (best !== null) {
        const cap = Number(state.maxBuyLamports(best)) / LAMPORTS;
        const size = Math.min(cap, p.guardrailProbeSol);
        if (size >= 0.015 && freeCash > size + 0.01) {
          orders.push({
            side: 'buy',
            mint: best,
            quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
            max_slippage_bps: 10_000,
          });
          positions.set(best, {
            entrySlot: now,
            lastBuySlot: now,
            peakValue: 0,
            harvests: 0,
            lastHarvestSlot: -999_999,
            probe: true,
            exitSent: false,
          });
        }
      }
    }

    return orders.slice(0, capOrders);
  }

  return { onBatch };
}
