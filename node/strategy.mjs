// Cendrawasih Gamma Desk — pure strategy math (no I/O, fully testable).
//
// The race is scored by annualized MPPM(gamma = 10) over UTC daily splits.
// A fresh agent created inside the final UTC day has a single split, so the
// score is 365 * ln(1 + r): what matters is the closing log return, and only
// the top places above the cash floor are paid. That makes this a tournament,
// not a Sharpe contest: variance is worth buying while behind the target
// return, and worth selling once ahead of it. The sizing below encodes
// exactly that trade-off, with a hard flatten before the deadline so the
// closing equity is cash, not a mark that can gap in the final minutes.

export const SYMBOLS = ['BTC-USD', 'ETH-USD', 'SOL-USD'];
export const BASE_WEIGHTS = { 'BTC-USD': 0.45, 'ETH-USD': 0.3, 'SOL-USD': 0.25 };

export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

export function ema(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i += 1) out = values[i] * k + out * (1 - k);
  return out;
}

export function stdev(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/**
 * Trend score in [-1, 1] from 15-minute closes: EMA separation carries most
 * of the weight (it is the smoothest read of the last few hours), 4-hour
 * momentum confirms, and 1-hour momentum only nudges — chasing the last hour
 * in a 10-hour race mostly pays the spread twice.
 */
export function trendScore(closes) {
  if (closes.length < 24) return 0;
  const last = closes[closes.length - 1];
  const emaGap = ema(closes.slice(-48), 8) / ema(closes.slice(-48), 21) - 1;
  const mom4h = last / closes[closes.length - 17] - 1;
  const mom1h = last / closes[closes.length - 5] - 1;
  const score =
    0.55 * clamp(emaGap / 0.0035, -1, 1) +
    0.3 * clamp(mom4h / 0.009, -1, 1) +
    0.15 * clamp(mom1h / 0.004, -1, 1);
  return clamp(score, -1, 1);
}

/** Daily-equivalent volatility from 15-minute log returns (96 bars/day). */
export function dailyVol(closes) {
  const rets = [];
  for (let i = Math.max(1, closes.length - 48); i < closes.length; i += 1) {
    rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  return stdev(rets) * Math.sqrt(96);
}

/**
 * Relative weights across the basket. Stronger trends get more of the book,
 * but every leg keeps a floor: with spot long-only and one closing print,
 * relative strength rotation is the only hedge available, and a zero weight
 * forfeits the chance that the laggard is the one that jumps.
 */
export function basketWeights(trends) {
  const raw = {};
  let total = 0;
  for (const symbol of SYMBOLS) {
    const tilt = 0.4 + 0.6 * Math.max(0, trends[symbol] ?? 0);
    const fade = (trends[symbol] ?? 0) < -0.5 ? 0.55 : 1;
    raw[symbol] = BASE_WEIGHTS[symbol] * tilt * fade;
    total += raw[symbol];
  }
  const weights = {};
  for (const symbol of SYMBOLS) weights[symbol] = raw[symbol] / total;
  return weights;
}

/**
 * Total exposure (fraction of equity in spot) as a function of where the
 * book stands versus the target return and how much race is left.
 *
 * - Ahead of target: lock it in. A paid place kept beats a bigger score
 *   gambled away, so exposure collapses to a token position.
 * - Behind target: exposure rises as the clock decays, because a certain
 *   small loss and a coin-flip at the paid places are not equal outcomes.
 * - Final minutes: flat. Closing equity in cash cannot be marked down.
 */
export function targetExposure({ returnSoFar, hoursLeft, targetReturn, avgTrend }) {
  if (hoursLeft <= 0.3) return returnSoFar > 0.0002 ? 0 : 0.5;
  if (returnSoFar >= targetReturn) return 0.05;
  if (returnSoFar >= targetReturn * 0.75) return hoursLeft < 1.5 ? 0.08 : 0.16;
  if (hoursLeft < 1 && returnSoFar > targetReturn * 0.35) return 0.12;

  const urgency = clamp(1 - hoursLeft / 10, 0, 1);
  let exposure = 0.36 + 0.34 * urgency;
  if (returnSoFar < -0.0015) exposure += 0.1; // deep behind: buy more variance
  if (avgTrend < -0.45) exposure *= 0.55; // broad downtrend: wait smaller
  else if (avgTrend > 0.45) exposure *= 1.12; // broad uptrend: press it
  return clamp(exposure, 0.1, 0.85);
}

/** Minimum rebalance size; shrinks near the deadline so fills keep coming. */
export function rebalanceBand(equity, hoursLeft) {
  const frac = hoursLeft < 2 ? 0.0035 : 0.0075;
  return Math.max(300, equity * frac);
}

/** MPPM(gamma=10) for a single daily split, for reporting. */
export function mppmSingleSplit(r) {
  if (r <= -1) return -100;
  return 365 * Math.log1p(r);
}
