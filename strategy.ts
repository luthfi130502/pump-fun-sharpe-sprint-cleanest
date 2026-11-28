// Dawn Patrol: an early-launch scalper for the pump.fun bonding-curve replay.
//
// Idea, from first principles: on pump.fun almost every new coin spikes and then
// bleeds out, so the only repeatable edge is to be in during the first seconds of a
// launch that real buyers are piling into, take a modest gain fast, and cut the
// losers before they bleed. The ranking is hourly Sharpe, not total PnL, so the
// design goal is many small, similar-sized, short-lived round trips with a positive
// expectancy and a tight leash — steady hourly gains, tiny drawdown — instead of
// a few big swings.
//
// Entry: within a few slots of a coin's CreateEvent, only when the opening tape
// looks organic — the creator did not buy a huge chunk, the creator has not sold,
// several distinct wallets are buying, sells are small next to buys, and the price
// has not already run away vertically. One fixed stake per coin, at most one
// add-on into strength. Exits: take-profit, stop-loss, a trailing stop once the
// trade is up, a hard time cap, creator-sell, or the buy flow drying up.
//
// Deterministic by construction: no clock, no randomness, no I/O; iteration only
// over insertion-ordered maps fed by the batch stream.

import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Lamports to aim for per coin in total (each reply still capped at 1% of real SOL). */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. Also the guardrail floor: every
      filled buy is at least this, so every round trip counts toward the 20-coin bar. */
  minBuyLamports: number;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: at least / at most this (lamports). */
  minDevBuy: number;
  maxDevBuy: number;
  /** Largest single non-creator buyer's share of all buy SOL, as bps, at most. */
  maxBuyerShareBps: number;
  /** Distinct non-creator buyers seen before entry: at least / at most. */
  minBuyers: number;
  maxBuyers: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Price now over the create price, as a ratio in bps (10_000 = 1.00x): window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** The recent-flow window (slots) and what it must show. */
  flowWindow: number;
  minFlowLamports: number;
  minRecentBuyers: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1Bps over cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** After the first take-profit, the rest stops out at this much under its cost (bps). */
  slAfterTp1Bps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** The time limit does not apply while the position is up at least this much (bps). */
  holdIfUpBps: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when the recent net flow falls below minus this many lamports. */
  exitFlowLamports: number;
  /** Buys after the first one, each on a later batch, while the coin keeps qualifying. */
  maxAdds: number;
  /** An add needs the price at least this far (bps) above the previous buy's decision price. */
  addStepBps: number;
  /** An add waits this many slots after the previous buy was decided. */
  addDelay: number;
  /** Lamports per add (each still capped at 1% of real SOL). */
  addLamports: number;
  /** An add needs the recent net flow at least this. */
  addMinFlowLamports: number;
}

// Tuned on the dev window with an offline replica of the harness (sweep.mjs,
// verified to reproduce grade-local byte-for-byte on net PnL). The winning
// shape: enter launches in their first 4 slots whose creator bought at most
// 1 SOL, whose price ran up at most +25% from creation, with 2-5 distinct
// buyers and no heavy selling; pyramid up to 3 adds into +2% steps; exit fast
// (25 slots) with a -14% stop and +20% take-profit (half banked at +12%).
export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 4,
  stakeLamports: 100_000_000,
  minBuyLamports: 10_000_000,
  minRealSol: 1_000_000_000,
  maxRealSol: 30_000_000_000,
  minDevBuy: 0,
  maxDevBuy: 1_000_000_000,
  maxBuyerShareBps: 10_000,
  minBuyers: 2,
  maxBuyers: 5,
  maxSellRatioBps: 5_000,
  minRunupBps: 9_500,
  maxRunupBps: 12_500,
  flowWindow: 10,
  minFlowLamports: 0,
  minRecentBuyers: 1,
  skipDevSold: true,
  buySlippageBps: 10_000,
  tp1Bps: 1_200,
  tp1PartBps: 5_000,
  slAfterTp1Bps: 0,
  tpBps: 2_000,
  slBps: 1_400,
  trailArmBps: 1_000,
  trailBps: 800,
  maxHold: 25,
  holdIfUpBps: 1_000_000,
  exitOnDevSell: true,
  staleSlots: 1_200,
  exitFlowLamports: 1_000_000_000_000,
  maxAdds: 3,
  addStepBps: 200,
  addDelay: 3,
  addLamports: 50_000_000,
  addMinFlowLamports: 0,
};

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** Create-time reserves: the run-up is measured against them. */
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  /** Buy SOL per non-creator wallet (for the largest-buyer share). */
  buyerSol: Map<Pubkey, bigint>;
  bought: bigint;
  soldByOthers: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** Trades of the last flowWindow slots (older ones dropped as new ones come). */
  recent: Tick[];
  buysSent: number;
  spentSent: bigint;
  /** Decision price (vq/vt as a pair) of the last buy sent. */
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  lastBuySlot: number;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  devSoldAtOpen: boolean;
  tookTp1: boolean;
}

const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): {
  onBatch(state: BotState, batch: Batch): OrderInput[];
  onDone(state: BotState): void;
} {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);
  let filled = 0;

  // Diagnostics (stderr only, never stdout): per-round-trip exit reason and PnL.
  const tripPnl = new Map<Pubkey, bigint>();
  const tripOpenSlot = new Map<Pubkey, number>();
  const exitReason = new Map<Pubkey, string>();
  const trips: { reason: string; pnlSol: number; holdSlots: number }[] = [];
  const closeTrip = (mint: Pubkey, slot: number, reason: string): void => {
    const pnl = tripPnl.get(mint) ?? 0n;
    const opened = tripOpenSlot.get(mint);
    trips.push({ reason, pnlSol: Number(pnl) / 1e9, holdSlots: opened === undefined ? -1 : slot - opened });
    tripPnl.delete(mint);
    tripOpenSlot.delete(mint);
  };

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          buyerSol: new Map(),
          bought: 0n,
          soldByOthers: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          spentSent: 0n,
          lastBuyVq: 0n,
          lastBuyVt: 1n,
          lastBuySlot: 0,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) {
            c.buyers.add(e.user);
            c.buyerSol.set(e.user, (c.buyerSol.get(e.user) ?? 0n) + sol);
          }
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold and the distinct buyers, over the last flowWindow slots. */
  function flow(c: Coin, slot: number): { net: bigint; buyers: number } {
    const from = slot - P.flowWindow;
    let drop = 0;
    while (drop < c.recent.length && c.recent[drop]!.slot <= from) drop++;
    if (drop > 0) c.recent.splice(0, drop);
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.isBuy) {
        net += t.sol;
        if (t.user !== c.creator) buyers.add(t.user);
      } else net -= t.sol;
    }
    return { net, buyers: buyers.size };
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'buy') return true;
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'sell') return true;
    return false;
  }

  return {
    onBatch(state, batch) {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          if (tripPnl.has(f.mint)) closeTrip(f.mint, f.slot, 'harness');
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') filled += 1;
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.status === 'filled') {
          const d = (tripPnl.get(f.mint) ?? 0n) - BigInt(f.tx_fee_lamports) + (f.side === 'buy' ? -BigInt(f.quote_lamports) : BigInt(f.quote_lamports));
          tripPnl.set(f.mint, d);
          if (f.side === 'buy' && !tripOpenSlot.has(f.mint)) tripOpenSlot.set(f.mint, f.slot);
        }
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, devSoldAtOpen: coins.get(f.mint)?.devSold ?? false, tookTp1: false });
        }
        if (f.side === 'sell' && f.status === 'filled' && !state.positions.has(f.mint) && !hasPendingSell(state, f.mint)) {
          closeTrip(f.mint, f.slot, exitReason.get(f.mint) ?? 'sell');
          exitReason.delete(f.mint);
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }

      // Exits first: every held position is re-priced and sold whole on the first trigger.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n, devSoldAtOpen: c?.devSold ?? false, tookTp1: false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = '';
        if (basis > 0n) {
          // Partial take-profit first: bank half at +tp1, let the rest ride at breakeven.
          if (!h.tookTp1 && value * BPS >= basis * (BPS + BigInt(P.tp1Bps))) {
            const part = (pos.token_amount * BigInt(P.tp1PartBps)) / BPS;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
              selling.add(mint);
              h.tookTp1 = true;
              h.best = 0n;
              exitReason.set(mint, 'tp1');
              if (c !== undefined) c.done = true;
              continue;
            }
          }
          if (value * BPS >= basis * (BPS + BigInt(P.tpBps))) exit = 'tp';
          const sl = h.tookTp1 ? BigInt(P.slAfterTp1Bps) : BigInt(P.slBps);
          if (exit === '' && value * BPS <= basis * (BPS - sl)) exit = 'sl';
          if (exit === '' && h.best * BPS >= basis * (BPS + BigInt(P.trailArmBps)) && value * BPS <= h.best * (BPS - BigInt(P.trailBps))) exit = 'trail';
        }
        if (exit === '' && state.slot - h.openedSlot >= P.maxHold && !(basis > 0n && value * BPS >= basis * (BPS + BigInt(P.holdIfUpBps)))) exit = 'maxhold';
        if (c !== undefined) {
          if (exit === '' && P.exitOnDevSell && c.devSold && !h.devSoldAtOpen) exit = 'devsell';
          if (exit === '' && state.slot - c.lastTradeSlot >= P.staleSlots) exit = 'stale';
          if (exit === '' && flow(c, state.slot).net < -BigInt(P.exitFlowLamports)) exit = 'fade';
        }
        if (exit === '') continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        exitReason.set(mint, exit);
        if (c !== undefined) c.done = true;
      }

      // Entries and adds.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        const age = state.slot - c.createSlot;
        const isAdd = c.buysSent > 0;
        if (!isAdd && age > P.maxAge) {
          c.done = true;
          continue;
        }
        if (age < P.minAge) continue;
        if (isAdd) {
          if (c.buysSent > P.maxAdds) continue;
          if (!state.positions.has(c.mint) || selling.has(c.mint) || hasPendingBuy(state, c.mint)) continue;
        } else if (open >= state.hello.caps.max_open_positions) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (c.devSold && (P.skipDevSold || isAdd)) {
          if (!isAdd) c.done = true;
          continue;
        }
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        if (isAdd) {
          // One add-on into strength: price stepped up from the last buy, flow still positive.
          if (state.slot - c.lastBuySlot < P.addDelay) continue;
          if (vq * c.lastBuyVt * BPS < c.lastBuyVq * vt * BigInt(10_000 + P.addStepBps)) continue;
          if (flow(c, state.slot).net < BigInt(P.addMinFlowLamports)) continue;
          const maxAdd = state.maxBuyLamports(c.mint);
          const want = BigInt(P.addLamports);
          const amount = want < maxAdd ? want : maxAdd;
          if (amount < minBuy || free < amount + tx) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
          free -= amount + tx;
          c.buysSent += 1;
          c.spentSent += amount;
          c.lastBuyVq = vq;
          c.lastBuyVt = vt;
          c.lastBuySlot = state.slot;
          continue;
        }
        // Rug filter: organic-looking launch, modest run-up, live buy flow.
        const rq = curve.real_quote_reserves;
        if (rq < BigInt(P.minRealSol) || rq > BigInt(P.maxRealSol)) continue;
        if (c.devBuy < BigInt(P.minDevBuy) || c.devBuy > BigInt(P.maxDevBuy)) continue;
        if (c.buyers.size < P.minBuyers || c.buyers.size > P.maxBuyers) continue;
        if (c.bought > 0n && P.maxBuyerShareBps < 10_000) {
          let top = 0n;
          for (const v of c.buyerSol.values()) if (v > top) top = v;
          if (top * BPS > c.bought * BigInt(P.maxBuyerShareBps)) continue;
        }
        if (c.bought > 0n && c.soldByOthers * BPS > c.bought * BigInt(P.maxSellRatioBps)) continue;
        const runup = (vq * c.vt0 * BPS) / (vt * c.vq0);
        if (runup > BigInt(P.maxRunupBps) || runup < BigInt(P.minRunupBps)) continue;
        const fl = flow(c, state.slot);
        if (fl.net < BigInt(P.minFlowLamports) || fl.buyers < P.minRecentBuyers) continue;
        const room = stake - c.spentSent;
        if (room < minBuy) continue;
        const maxBuy = state.maxBuyLamports(c.mint);
        const amount = room < maxBuy ? room : maxBuy;
        if (amount < minBuy) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        c.buysSent += 1;
        c.spentSent += amount;
        c.lastBuyVq = vq;
        c.lastBuyVt = vt;
        c.lastBuySlot = state.slot;
        open += 1;
      }
      return orders;
    },

    onDone() {
      const byReason = new Map<string, { n: number; wins: number; pnl: number; hold: number }>();
      for (const t of trips) {
        const r = byReason.get(t.reason) ?? { n: 0, wins: 0, pnl: 0, hold: 0 };
        r.n++;
        if (t.pnlSol > 0) r.wins++;
        r.pnl += t.pnlSol;
        r.hold += t.holdSlots;
        byReason.set(t.reason, r);
      }
      const rows = [...byReason.entries()]
        .sort((a, b) => b[1].n - a[1].n)
        .map(([reason, r]) => `${reason}: n=${r.n} win=${((100 * r.wins) / r.n).toFixed(0)}% pnl=${r.pnl.toFixed(4)} avg=${(r.pnl / r.n).toFixed(5)} hold=${Math.round(r.hold / r.n)}`);
      const tot = trips.reduce((s, t) => s + t.pnlSol, 0);
      const wins = trips.filter((t) => t.pnlSol > 0).length;
      console.error(`[dawnpatrol] trips=${trips.length} wins=${wins} pnl=${tot.toFixed(4)} SOL | ${rows.join(' | ')}`);
    },
  };
}
