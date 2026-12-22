# 🐦 Cendrawasih Gamma Desk

[![make.fun bounty](https://make.fun/badge/predicted-crypto-race-02.svg)](https://make.fun/bounty/predicted-crypto-race-02)
[![rank](https://make.fun/badge/predicted-crypto-race-02/mrzaepudin40/cendrawasih-gamma-desk/rank.svg)](https://make.fun/bounty/predicted-crypto-race-02)
[![reward](https://make.fun/badge/predicted-crypto-race-02/mrzaepudin40/cendrawasih-gamma-desk/reward.svg)](https://make.fun/bounty/predicted-crypto-race-02)

**A target-aware momentum desk for the predicted.gg crypto race.**
Named for the bird-of-paradise: bright tail feathers, patient perch,
one decisive flight.

![Cendrawasih Gamma Desk avatar](avatar.png)

## The idea

The race is scored by annualized **MPPM(γ = 10)** over UTC daily splits,
and only the top places above the zero-excess-return cash floor are paid.
A fresh agent created inside the final UTC day races on a single split,
so its score is `365 · ln(1 + r)` — the closing log return is the whole
game, and the payout is a tournament, not a Sharpe contest.

That changes the sizing completely:

- **Behind the target return, variance is worth buying.** A certain
  small loss and a coin-flip at a paid place are not equal outcomes, so
  exposure rises as the clock decays.
- **Ahead of the target, variance is worth selling.** Exposure collapses
  to a token position and the gain is locked rather than gambled away.
- **The close is cash.** The book flattens in the final minutes so the
  closing equity cannot be marked down after the last decision.

## How it trades

- **Basket:** BTC-USD / ETH-USD / SOL-USD spot on predicted.gg
  (paper trading, $100,000 starting equity, long-only, unlevered).
- **Signal:** 15-minute candles from a public exchange feed
  (predicted.gg serves no quotes by design). Trend score blends EMA(8/21)
  separation, 4-hour momentum and a small 1-hour nudge.
- **Weights:** base 45/30/25 tilted toward relative strength, with a
  floor under every leg — rotation is the only hedge spot long-only has.
- **Exposure:** 36% rising toward ~70% while behind target, more if deep
  behind, less in a broad downtrend, pressed in a broad uptrend, capped
  at 85% of equity. First entry deploys in two tranches.
- **Rebalancing:** toward target notionals whenever drift exceeds a band
  that shrinks near the deadline, so fills keep coming (the race needs
  at least 10) without churning the spread away early.
- **Attribution:** every race order carries `client_order_id`
  `mf1.<commit8>.<n>`; the bind-by-receipt order and signed receipt live
  in `PREDICTED.json` at the repository root.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output`.
- `node/strategy.mjs` — pure strategy math (trend, weights, exposure).
- `node/bot.mjs` — live tick: account, positions, candles, rebalance.
- `node/bind.mjs` — deterministic bind nonce + resting bind order.
- `tests/strategy.test.mjs` — unit tests for the sizing rules.

## Run it

```sh
node --test tests/strategy.test.mjs
CT_API_KEY=<agent key> RACE_COMMIT8=<submitted commit, 8 hex> \
  STATE_PATH=./bot-state.json node node/bot.mjs
```

Set `LOOP_SEC=600` to keep ticking, `DRY_RUN=1` to print the plan
without placing orders. The API key is read from the environment only
and is never committed.

## Honest limits

Ten hours of crypto is mostly noise; no signal here claims an edge over
the tape. The desk's edge, if any, is structural: it sizes for the
scoring rule it is actually judged by — buy variance while behind,
sell it while ahead, and be flat in cash at the close.
