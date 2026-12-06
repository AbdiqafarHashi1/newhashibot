import assert from 'node:assert/strict';
import test from 'node:test';
import { BybitExchangeProvider, buildBybitMarketBracket } from '../../v2/execution/adapters/bybit/provider.js';

const order = {
  symbol: 'BTCUSDT', side: 'long' as const, quantity: 0.005, reference: 100_000,
  stopLoss: 99_000, takeProfit: 101_800, clientOrderId: 'prop-test-001',
};

test('dry-run validates and builds a single native bracket without contacting Bybit', async () => {
  const provider = new BybitExchangeProvider({fetchImpl: async () => {
    throw new Error('unexpected network');
  }});
  const result = await provider.placeMarketWithNativeBracket(order);
  assert.equal(result.status, 'dry_run');
  assert.equal(result.payload?.stopLoss, '99000');
  assert.equal(result.payload?.takeProfit, '101800');
  assert.equal(result.payload?.tpslMode, 'Full');
  assert.throws(() => buildBybitMarketBracket({...order, takeProfit: Infinity}));
  assert.throws(() => buildBybitMarketBracket({...order, quantity: 0}));
  assert.throws(() => buildBybitMarketBracket({...order, side: 'short'}));
});

test('an acknowledged mock venue submission carries both protections and awaits confirmation', async () => {
  const seen: unknown[] = [];
  const provider = new BybitExchangeProvider({
    environment: 'demo', apiKey: 'test-key', apiSecret: 'test-secret',
    fetchImpl: async (url, request) => {
      assert.equal(String(url), 'https://api-demo.bybit.com/v5/order/create');
      seen.push(JSON.parse(String(request?.body)));
      return Response.json({retCode: 0, retMsg: 'OK', result: {orderId: 'mock-fill-id'}});
    },
  });
  const result = await provider.placeMarketWithNativeBracket(order, false);
  assert.equal(result.status, 'awaiting_fill_and_protection_confirmation');
  assert.deepEqual(seen, [buildBybitMarketBracket(order)]);
});
