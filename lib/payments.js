// lib/payments.js
// v1.2 - Auto payment verification for MIDAS MARKET.
// For each pending order with a txHash, query a public blockchain explorer API
// to check whether the transaction is confirmed, sent to the merchant address,
// and matches the expected amount.
//
// Supported:
//   USDC Polygon  -> polygonscan.com API (free key required for high volume)
//   USDT BEP20    -> bscscan.com API (same key family works)
//   LTC           -> blockcypher.com (free, no key for low volume)
//
// When verified, the order is auto-marked `paid`. If the product has
// `autoDeliver: true` and the merchant enabled `autoFulfillOnVerify`, the
// order is auto-marked `fulfilled` and the notify module kicks in to deliver.

const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

// ---------- helpers ----------
function normalizeAddr(a) {
  if (!a) return '';
  return String(a).toLowerCase().replace(/^0x/, '').replace(/\s+/g, '');
}

// Convert wei (string) to decimal token units (6 decimals for USDC/USDT)
function weiToTokens(weiStr, decimals) {
  const n = BigInt(weiStr || '0');
  const d = BigInt(10) ** BigInt(decimals || 6);
  const whole = n / d;
  const frac = n % d;
  return Number(whole.toString()) + Number(frac.toString()) / Number(d.toString());
}

// ---------- Polygon / BSC tx verification via explorer API ----------
// Both polygonscan and bscscan share the same Etherscan-family API.
// GET https://api.polygonscan.com/api?module=transaction&action=gettxinfo&txhash=0x...&apikey=...
// We actually use the "getTransactionReceipt" action which returns logs,
// but the simplest path is to fetch the tx + decode the Transfer event from logs.
//
// For v1.2 we use a simpler approach: query the merchant address's incoming
// ERC-20 transfers via the "account" module action=tokentx, then find a
// matching incoming transfer around the order's createdAt time.

async function verifyEtherscanFamily(opts) {
  const { baseUrl, apiKey, txHash, expectedAmount, expectedToken, merchantAddr, orderCreatedAt } = opts;
  if (!txHash || txHash.length < 10) return { ok: false, reason: 'no txHash' };
  if (!apiKey) return { ok: false, reason: 'no API key configured (set POLYGONSCAN_API_KEY / BSCSCAN_API_KEY in .env)' };

  // 1) Get tx receipt
  const txInfoUrl = `${baseUrl}?module=proxy&action=eth_getTransactionReceipt&txhash=${encodeURIComponent(txHash)}&apikey=${encodeURIComponent(apiKey)}`;
  let txRes;
  try {
    txRes = await fetch(txInfoUrl, { method: 'GET' });
  } catch (e) {
    return { ok: false, reason: 'fetch failed: ' + String(e) };
  }
  if (!txRes.ok) return { ok: false, reason: 'explorer HTTP ' + txRes.status };
  const txData = await txRes.json().catch(() => ({}));
  const receipt = txData && txData.result;
  if (!receipt) return { ok: false, reason: 'tx not found (check the hash)' };
  if (receipt.status !== '0x1') return { ok: false, reason: 'tx failed on-chain (status 0x0)' };

  // 2) Decode Transfer events from logs
  // ERC-20 Transfer topic: 0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef
  const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
  const merchantNorm = normalizeAddr(merchantAddr);
  // USDC and USDT both use 6 decimals
  const decimals = 6;

  for (const log of logs) {
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (!topics.length || topics[0].toLowerCase() !== TRANSFER_TOPIC) continue;
    // topics[1] = from (padded to 32 bytes), topics[2] = to
    const from = normalizeAddr(topics[1] && topics[1].slice(-40));
    const to = normalizeAddr(topics[2] && topics[2].slice(-40));
    const valueWei = log.data && log.data !== '0x' ? BigInt(log.data).toString() : '0';
    const amount = weiToTokens(valueWei, decimals);
    if (to === merchantNorm) {
      const expected = Number(expectedAmount);
      // Allow tiny rounding tolerance (1 unit of the token)
      if (Math.abs(amount - expected) > 0.01) {
        return { ok: false, reason: `amount mismatch: expected ${expected} ${expectedToken}, got ${amount}` };
      }
      return { ok: true, amount, token: expectedToken, from, txHash };
    }
  }
  return { ok: false, reason: 'no matching Transfer to merchant address in tx logs' };
}

// ---------- Litecoin tx verification via BlockCypher (free, no key) ----------
async function verifyLtc(opts) {
  const { txHash, expectedAmount, merchantAddr } = opts;
  if (!txHash || txHash.length < 8) return { ok: false, reason: 'no txHash' };
  const url = `https://api.blockcypher.com/v1/ltc/main/txs/${encodeURIComponent(txHash)}`;
  let res;
  try {
    res = await fetch(url, { method: 'GET' });
  } catch (e) {
    return { ok: false, reason: 'fetch failed: ' + String(e) };
  }
  if (!res.ok) {
    if (res.status === 404) return { ok: false, reason: 'tx not found on Litecoin chain' };
    return { ok: false, reason: 'blockcypher HTTP ' + res.status };
  }
  const data = await res.json().catch(() => ({}));
  if (!data || !data.outputs) return { ok: false, reason: 'unexpected blockcypher response' };
  const merchantNorm = normalizeAddrLtc(merchantAddr);
  // LTC amounts are in satoshis (1e8 per LTC)
  for (const out of data.outputs) {
    const addrs = Array.isArray(out.addresses) ? out.addresses.map(normalizeAddrLtc) : [];
    if (addrs.includes(merchantNorm)) {
      const ltc = (out.value || 0) / 1e8;
      const expected = Number(expectedAmount);
      if (Math.abs(ltc - expected) > 0.0001) {
        return { ok: false, reason: `amount mismatch: expected ${expected} LTC, got ${ltc}` };
      }
      return { ok: true, amount: ltc, token: 'LTC', txHash };
    }
  }
  return { ok: false, reason: 'no output to merchant address in LTC tx' };
}
function normalizeAddrLtc(a) {
  return String(a || '').toLowerCase().trim();
}

// ---------- public entry point ----------
// verifyOrderPayment(order, settings) -> { ok, reason, amount?, token? }
async function verifyOrderPayment(order, settings) {
  if (!order || order.status !== 'pending') {
    return { ok: false, reason: 'order is not pending' };
  }
  if (!order.txHash) return { ok: false, reason: 'order has no txHash' };
  const method = order.paymentMethod || 'USDC-Polygon';
  if (method === 'USDC-Polygon') {
    return verifyEtherscanFamily({
      baseUrl: 'https://api.polygonscan.com/api',
      apiKey: settings.polygonscanApiKey,
      txHash: order.txHash,
      expectedAmount: order.total,
      expectedToken: 'USDC',
      merchantAddr: settings.merchantUsdcAddress,
      orderCreatedAt: order.createdAt
    });
  }
  if (method === 'USDT-BEP20') {
    return verifyEtherscanFamily({
      baseUrl: 'https://api.bscscan.com/api',
      apiKey: settings.bscscanApiKey,
      txHash: order.txHash,
      expectedAmount: order.total,
      expectedToken: 'USDT',
      merchantAddr: settings.merchantUsdtBep20Address,
      orderCreatedAt: order.createdAt
    });
  }
  if (method === 'LTC') {
    return verifyLtc({
      txHash: order.txHash,
      expectedAmount: order.total,
      merchantAddr: settings.merchantLtcAddress
    });
  }
  return { ok: false, reason: 'unsupported payment method: ' + method };
}

// ---------- background poller ----------
// Every 60 seconds, scan pending orders with a txHash and try to verify them.
// If verified, auto-mark paid and (if autoDeliver + autoFulfillOnVerify) fulfilled.

let pollTimer = null;

function startAutoVerify(store, sheets, notify) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const pending = store.getOrders().filter(o =>
        o.status === 'pending' && o.txHash && o.txHash.length > 5
      );
      if (pending.length === 0) return;
      const s = store.getSettings();
      for (const order of pending) {
        // Skip if API keys missing for this method
        if (order.paymentMethod === 'USDC-Polygon' && !s.polygonscanApiKey) continue;
        if (order.paymentMethod === 'USDT-BEP20' && !s.bscscanApiKey) continue;
        // LTC doesn't need an API key

        const result = await verifyOrderPayment(order, s);
        if (result.ok) {
          console.log(`[auto-verify] Order ${order.id} confirmed: ${result.amount} ${result.token} received`);
          const updated = store.updateOrderStatus(order.id, 'paid', `Auto-verified: ${result.amount} ${result.token} received at ${new Date().toISOString()}`);
          if (updated) {
            sheets.pushToSheet(store, 'upsertOrder', { order: updated });
            // Check auto-deliver
            const product = store.findProduct(order.productId);
            if (s.autoFulfillOnVerify && product && product.autoDeliver) {
              const fulfilled = store.updateOrderStatus(order.id, 'fulfilled', 'Auto-delivered (digital product)');
              if (fulfilled) {
                sheets.pushToSheet(store, 'upsertOrder', { order: fulfilled });
                if (notify) notify.onOrderFulfilled(fulfilled, product);
              }
            } else if (notify) {
              notify.onOrderPaid(updated, product);
            }
          }
        }
      }
    } catch (e) {
      console.error('[auto-verify] poller error:', String(e));
    }
  }, 60_000); // every 60 seconds
}

function stopAutoVerify() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

module.exports = { verifyOrderPayment, startAutoVerify, stopAutoVerify };
