# Dawn Patrol — Pump.fun Sharpe Sprint

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/luthfi130502/pump-fun-sharpe-sprint-cleanest/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/luthfi130502/pump-fun-sharpe-sprint-cleanest/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

Entry for the [make.fun bounty "Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins"](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532).

"Dawn Patrol" is a paper-trading bot for the pump.fun replay: an early-launch scalper that buys in the first slots only when the creator bought little, the run-up is small and several distinct buyers are already in, pyramids up to 3 adds, and exits fast (time cap, stop-loss, take-profit with half banked). Tuned by sweeping ~70 parameter variants against an offline simulator that reproduces the kit's grade-local to the lamport.

Dev grade (local): net PnL +0.155 SOL (+1.55%), Sharpe (hourly) +0.254, Sortino +0.914, max drawdown 0.46%, 98 round trips, deterministic.

Run it:

```sh
node main.ts
```

See `STRATEGY.md` for the design and tuning notes. License: MIT.
