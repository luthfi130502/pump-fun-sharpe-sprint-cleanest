# Dawn Patrol — Pump.fun Sharpe Sprint

A paper-trading bot for the 6-hour pump.fun replay. Ranked by **hourly Sharpe
ratio**, with a prize only when net PnL > 0, so the design goal is many small,
similar-sized, short-lived round trips with a positive expectancy and a tight
leash — steady hourly gains, tiny drawdown — not a few big swings.

## What the data says

Measured on the kit's dev window (24h, 1,222 coins) before writing the bot:

- Every naive trigger loses: buying a coin the moment it first holds 1 SOL of
  real reserves has an expected return of −2.7% after 30 slots and −8.7% after
  600 slots. Momentum-chasing (the kit's pilot) loses −9.4 SOL; mean
  reversion loses −4.0 SOL; the launch sniper loses −0.5 SOL.
- The only filters that move the expectancy above water are, together:
  **creator bought at most 1 SOL at launch** (a big creator buy is a dump in
  waiting), **price ran up at most +25% from creation** (no vertical spikes),
  **2–5 distinct buyers, sells small next to buys**, entered in the first
  4 slots, and exited within ~25 slots.
- Pyramiding into strength (up to 3 adds of 0.05 SOL, each after a further
  +2% step, ≥3 slots apart) is where the profit concentrates: adds only
  happen on coins that already proved themselves.

## Rules (see `strategy.ts` DEFAULT_PARAMS)

- Entry: age ≤ 4 slots, real SOL in [1, 30], creator's create-slot buys
  ≤ 1 SOL, creator has not sold, 2–5 distinct non-creator buyers, sells ≤ 50%
  of buys, run-up vs create price in [−5%, +25%], recent 10-slot net flow ≥ 0
  with ≥ 1 recent buyer. One stake of 0.1 SOL per coin (each buy still capped
  at 1% of real reserves by the harness).
- Adds: one add per ≥3 slots, price ≥ +2% over the last buy, flow still
  non-negative, up to 3 adds of 0.05 SOL.
- Exits (whole position, first trigger wins): take-profit +20% (half banked
  at +12%, remainder then stops at breakeven), stop-loss −14%, trailing stop
  once up +10% (exit on an 8% fall from the peak), 25-slot time cap,
  creator-sell, or no trade for 1,200 slots.
- Guardrails: every filled buy is ≥ 0.01 SOL, so every round trip counts
  toward the 20-coin bar; 98 distinct coins traded on dev.

## Dev results (grade-local, process driver)

- Net PnL **+0.155 SOL** (+1.55%), Sharpe (hourly) **+0.254**, Sortino +0.914
- 98 round trips, win rate 17.3%, max drawdown 0.46%, 242 fills, 0 rejected
- Exits: take-profit 8 trips averaging +0.028 SOL; time-cap exits 67 trips
  averaging −0.0003 SOL; stop-loss 13 trips averaging −0.0035 SOL.

## How it was tuned

An offline replica of the harness (`../sweep.mjs`, outside this repo) drives
the same `strategy.ts` through the same SDK shim and reproduces grade-local
exactly (net PnL to the lamport), so parameters were swept in seconds per
config instead of minutes. The final parameters sit in a flat region of the
grid (neighbouring cells score within ±0.02 SOL), not on a spike — see the
stress line of the grade output for the rebuilt-window spread.
