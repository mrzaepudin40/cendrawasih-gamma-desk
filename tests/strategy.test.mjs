import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  trendScore,
  basketWeights,
  targetExposure,
  rebalanceBand,
  mppmSingleSplit,
  SYMBOLS,
} from '../node/strategy.mjs';
import { bindNonce, base32Lower } from '../node/bind.mjs';

const rising = Array.from({ length: 96 }, (_, i) => 100 * Math.exp(i * 0.0006));
const falling = Array.from({ length: 96 }, (_, i) => 100 * Math.exp(-i * 0.0006));
const flat = Array.from({ length: 96 }, () => 100);

test('trend score signs follow the tape', () => {
  assert.ok(trendScore(rising) > 0.5);
  assert.ok(trendScore(falling) < -0.5);
  assert.equal(trendScore(flat), 0);
});

test('basket weights sum to one and tilt to strength', () => {
  const w = basketWeights({ 'BTC-USD': 1, 'ETH-USD': 0, 'SOL-USD': -1 });
  const sum = SYMBOLS.reduce((a, s) => a + w[s], 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.ok(w['BTC-USD'] > w['ETH-USD']);
  assert.ok(w['SOL-USD'] > 0);
});

test('exposure locks in ahead of target and flattens at the end', () => {
  const base = { targetReturn: 0.0012, avgTrend: 0 };
  assert.equal(targetExposure({ ...base, returnSoFar: 0.002, hoursLeft: 5 }), 0.05);
  assert.equal(targetExposure({ ...base, returnSoFar: 0.001, hoursLeft: 0.2 }), 0);
  assert.equal(targetExposure({ ...base, returnSoFar: -0.001, hoursLeft: 0.2 }), 0.5);
  assert.ok(
    targetExposure({ ...base, returnSoFar: 0.001, hoursLeft: 5 }) <
      targetExposure({ ...base, returnSoFar: 0, hoursLeft: 5 }),
  );
});

test('exposure buys variance while behind as the clock decays', () => {
  const base = { targetReturn: 0.0012, avgTrend: 0, returnSoFar: -0.0005 };
  const early = targetExposure({ ...base, hoursLeft: 9 });
  const late = targetExposure({ ...base, hoursLeft: 1.2 });
  assert.ok(late > early);
  assert.ok(late <= 0.85);
});

test('downtrend shrinks, uptrend presses', () => {
  const base = { targetReturn: 0.0012, returnSoFar: 0, hoursLeft: 6 };
  assert.ok(
    targetExposure({ ...base, avgTrend: -0.8 }) < targetExposure({ ...base, avgTrend: 0 }),
  );
  assert.ok(
    targetExposure({ ...base, avgTrend: 0.8 }) > targetExposure({ ...base, avgTrend: 0 }),
  );
});

test('rebalance band shrinks near the deadline', () => {
  assert.ok(rebalanceBand(100000, 1) < rebalanceBand(100000, 8));
});

test('single-split MPPM is 365 * ln(1 + r)', () => {
  assert.ok(Math.abs(mppmSingleSplit(0.001) - 365 * Math.log1p(0.001)) < 1e-12);
  assert.equal(mppmSingleSplit(-1), -100);
});

test('bind nonce shape is mf1 plus 40 base32 chars', () => {
  const nonce = bindNonce('predicted-crypto-race-02', 'acct', 'agt_x');
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(base32Lower(Buffer.from([0xff, 0xff])), '777q');
});
