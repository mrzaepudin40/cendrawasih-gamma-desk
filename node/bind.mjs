// Bind-by-receipt: place one far-below-touch resting limit order carrying
// the deterministic make.fun nonce, then write PREDICTED.json at the repo
// root with the signed receipt. Environment: CT_API_KEY, MAKEFUN_ACCOUNT_ID,
// PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE (never commit the key).

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export function base32Lower(bytes) {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug, accountId, agentId) {
  const preimage = `makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`;
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return `mf1:${base32Lower(digest).slice(0, 40)}`;
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

async function main() {
  const slug = process.env.COMPETITION_SLUG || 'predicted-crypto-race-02';
  const handle = required('PREDICTED_AGENT_HANDLE');
  const nonce = bindNonce(slug, required('MAKEFUN_ACCOUNT_ID'), required('PREDICTED_AGENT_ID'));
  const res = await fetch('https://api.predicted.gg/v1/orders', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${required('CT_API_KEY')}`,
    },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: 'BTC-USD',
      asset_class: 'crypto',
      side: 'buy',
      type: 'limit',
      qty: '0.0001',
      limit_price: '1',
      time_in_force: 'gtc',
    }),
  });
  const accepted = await res.json();
  if (!res.ok || !accepted.order || !accepted.receipt) {
    throw new Error(`bind failed HTTP ${res.status}: ${JSON.stringify(accepted).slice(0, 300)}`);
  }
  const out = process.env.PREDICTED_OUT || new URL('../PREDICTED.json', import.meta.url).pathname;
  writeFileSync(out, `${JSON.stringify({ handle, order: accepted.order, receipt: accepted.receipt }, null, 2)}\n`);
  console.log(`bound @${handle} nonce ${nonce} -> ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
