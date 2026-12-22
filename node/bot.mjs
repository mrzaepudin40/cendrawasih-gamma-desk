// Cendrawasih Gamma Desk — live paper-trading bot for predicted.gg.
//
// One tick: read the paper account and positions, pull 15-minute candles
// from a public exchange feed (predicted.gg serves no quotes by design),
// compute trend scores and the target-aware exposure from strategy.mjs,
// then rebalance the BTC/ETH/SOL spot basket toward its target notionals.
// Every order is tagged mf1.<commit8>.<n> for repo-to-tape attribution.
//
// Environment (never commit the key):
//   CT_API_KEY    predicted.gg agent API key (required)
//   RACE_COMMIT8  first 8 hex chars of the submitted commit (required)
//   STATE_PATH    where the order counter persists (default ./bot-state.json)
//   DEADLINE_ISO  race end (default 2026-12-22T21:15:00Z)
//   TARGET_RETURN closing return that locks exposure down (default 0.0012)
//   DRY_RUN=1     print the plan, place no orders
//   LOOP_SEC      if set, repeat the tick every N seconds

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import {
  SYMBOLS,
  trendScore,
  dailyVol,
  basketWeights,
  targetExposure,
  rebalanceBand,
  mppmSingleSplit,
} from './strategy.mjs';

const API = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
const DEADLINE = Date.parse(process.env.DEADLINE_ISO || '2026-12-22T21:15:00Z');
const TARGET_RETURN = Number(process.env.TARGET_RETURN || '0.0012');
const START_EQUITY = Number(process.env.START_EQUITY || '100000');
const STATE_PATH = process.env.STATE_PATH || './bot-state.json';
const DRY_RUN = process.env.DRY_RUN === '1';

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

const apiKey = required('CT_API_KEY');
const commit8 = required('RACE_COMMIT8').toLowerCase();
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

function loadState() {
  if (existsSync(STATE_PATH)) {
    try {
      return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    } catch {
      /* fall through to a fresh state */
    }
  }
  return { seq: 0, ticks: 0, orders: [] };
}

function saveState(state) {
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}

async function api(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

async function candles(symbol) {
  const url = `https://api.exchange.coinbase.com/products/${symbol}/candles?granularity=900`;
  const res = await fetch(url, { headers: { 'user-agent': 'cendrawasih-gamma-desk' } });
  if (!res.ok) throw new Error(`candle feed HTTP ${res.status} for ${symbol}`);
  const rows = await res.json();
  // Coinbase rows: [time, low, high, open, close, volume], newest first.
  return rows.sort((a, b) => a[0] - b[0]).map((r) => r[4]);
}

async function placeOrder(state, order) {
  state.seq += 1;
  const clientOrderId = `mf1.${commit8}.${state.seq}`;
  const body = { client_order_id: clientOrderId, asset_class: 'crypto', time_in_force: 'gtc', ...order };
  saveState(state); // persist the counter before sending: a retry never reuses an id
  if (DRY_RUN) {
    console.log(`[dry-run] would place ${JSON.stringify(body)}`);
    return { order: { status: 'dry-run' } };
  }
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  state.orders.push({
    client_order_id: clientOrderId,
    symbol: order.symbol,
    side: order.side,
    notional: order.notional || null,
    qty: order.qty || null,
    status: accepted.order?.status || 'accepted',
    at: new Date().toISOString(),
  });
  saveState(state);
  console.log(
    `order ${clientOrderId} ${order.side} ${order.symbol} ` +
      `${order.notional ? `$${order.notional}` : order.qty} -> ${accepted.order?.status || 'accepted'}`,
  );
  return accepted;
}

export async function tick() {
  const state = loadState();
  state.ticks += 1;
  const [account, positionList] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity);
  const positions = new Map((positionList.items || []).map((p) => [p.symbol, p]));

  const closes = {};
  const trends = {};
  const vols = {};
  for (const symbol of SYMBOLS) {
    closes[symbol] = await candles(symbol);
    trends[symbol] = trendScore(closes[symbol]);
    vols[symbol] = dailyVol(closes[symbol]);
  }
  const prices = Object.fromEntries(SYMBOLS.map((s) => [s, closes[s][closes[s].length - 1]]));
  const avgTrend = SYMBOLS.reduce((a, s) => a + trends[s], 0) / SYMBOLS.length;
  const hoursLeft = (DEADLINE - Date.now()) / 3_600_000;
  const returnSoFar = equity / START_EQUITY - 1;

  let exposure = targetExposure({
    returnSoFar,
    hoursLeft,
    targetReturn: TARGET_RETURN,
    avgTrend,
  });
  // First tick deploys in two tranches so the entry itself is not one print.
  if (state.ticks === 1 && positions.size === 0) exposure *= 0.55;

  const weights = basketWeights(trends);
  const band = rebalanceBand(equity, hoursLeft);
  console.log(
    `[${new Date().toISOString()}] tick ${state.ticks} equity $${equity.toFixed(2)} ` +
      `return ${(returnSoFar * 100).toFixed(4)}% mppm~${mppmSingleSplit(returnSoFar).toFixed(3)} ` +
      `hoursLeft ${hoursLeft.toFixed(2)} exposure ${(exposure * 100).toFixed(1)}% ` +
      `trends ${SYMBOLS.map((s) => `${s.split('-')[0]} ${trends[s].toFixed(2)}`).join(' ')} ` +
      `vol ${SYMBOLS.map((s) => `${(vols[s] * 100).toFixed(1)}%`).join('/')}`,
  );

  for (const symbol of SYMBOLS) {
    const targetNotional = equity * exposure * weights[symbol];
    const pos = positions.get(symbol);
    const heldQty = pos ? Number(pos.qty) : 0;
    const heldValue = heldQty * prices[symbol];
    const delta = targetNotional - heldValue;
    console.log(
      `  ${symbol} price ${prices[symbol]} held $${heldValue.toFixed(2)} ` +
        `target $${targetNotional.toFixed(2)} delta $${delta.toFixed(2)}`,
    );
    if (Math.abs(delta) < band && exposure > 0) continue;
    // The venue caps market orders against visible book size (a $10.7k BTC
    // order was rejected volume_cap while $2.5k chunks filled), and taker
    // fees run 10 bps, so every rebalance is chunked: same fee, no rejects,
    // and the fill count the race requires comes naturally.
    let maxChunk = Number(process.env.MAX_CHUNK || '2500');
    if (delta > 0) {
      let remaining = delta;
      let attempts = 0;
      while (remaining > 50 && attempts < 40) {
        attempts += 1;
        const chunk = Math.min(maxChunk, remaining);
        try {
          await placeOrder(state, {
            symbol,
            side: 'buy',
            type: 'market',
            notional: chunk.toFixed(2),
          });
          remaining -= chunk;
        } catch (err) {
          // The book cap moves with visible size (SOL rejected a chunk the
          // same size as earlier fills): halve and retry instead of dying
          // mid-tick with the remaining symbols untraded.
          if (/volume_cap/.test(err.message) && maxChunk > 200) {
            maxChunk = Math.max(200, Math.floor(maxChunk / 2));
            console.log(`  ${symbol} volume_cap: chunk cap -> $${maxChunk}, retrying`);
            continue;
          }
          console.log(`  ${symbol} buy failed, continuing: ${err.message.slice(0, 160)}`);
          break;
        }
      }
    } else if (heldQty > 0) {
      const sellValue = Math.min(heldValue, Math.abs(delta));
      const sellQtyTotal = heldQty * (sellValue / heldValue);
      let remainingValue = sellValue;
      let remainingQty = sellQtyTotal;
      while (remainingValue > 1 && remainingQty > 0) {
        const chunkValue = Math.min(maxChunk, remainingValue);
        const isLast = chunkValue >= remainingValue - 1;
        const qty = isLast
          ? sellValue >= heldValue - 1
            ? String(pos.qty)
            : remainingQty.toFixed(8)
          : (sellQtyTotal * (chunkValue / sellValue)).toFixed(8);
        if (Number(qty) <= 0) break;
        try {
          await placeOrder(state, { symbol, side: 'sell', type: 'market', qty });
        } catch (err) {
          console.log(`  ${symbol} sell failed, continuing: ${err.message.slice(0, 160)}`);
          break;
        }
        remainingQty -= Number(qty);
        remainingValue -= chunkValue;
      }
    }
  }
  saveState(state);
  return { equity, returnSoFar, exposure, hoursLeft, trends };
}

const loopSec = Number(process.env.LOOP_SEC || '0');
if (loopSec > 0) {
  for (;;) {
    try {
      await tick();
    } catch (err) {
      console.error(`tick error: ${err.message}`);
    }
    if (Date.now() > DEADLINE) break;
    await new Promise((r) => setTimeout(r, loopSec * 1000));
  }
} else {
  await tick();
}
