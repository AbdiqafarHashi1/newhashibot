import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
// Node 24 with --import tsx. Hosted DB creation must not run here.
const hooks = registerHooks({ resolve(specifier, ctx, next) {
  if (specifier === 'npm:@supabase/supabase-js@2') return {
    url: 'data:text/javascript,export const createClient=()=>{throw Error("OFFLINE_DB_FACTORY_NOT_ALLOWED")}',
    shortCircuit: true,
  };
  return next(specifier, ctx);
} });
let renderCanonicalTruth, TelegramCanonicalTransport;
try {
  ({ renderCanonicalTruth, TelegramCanonicalTransport } =
    await import('../../supabase/functions/_shared/canonical-publication-runtime.ts'));
} finally { hooks.deregister(); }

const signals = [
  ['crypto', 'BTCUSDT', 'crypto.launch-trend-pullback-48-1.5-5', 'vip_crypto', 'vip_forex_gold'],
  ['forex', 'GBPUSD', 'forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008', 'vip_forex_gold', 'vip_crypto'],
];
for (const [market, symbol, strategy, right, wrong] of signals) {
  test(`canonical ${market} initial signal cannot cross the split VIP channels`, () => {
    const truth = {
      entityType: 'signal', entityId: 'fixture', eventType: 'SIGNAL_QUALIFIED',
      eventVersion: 1, occurredAt: '2026-10-01T12:00:00Z',
      payload: { market_type: market, symbol, strategy_id: strategy, direction: 'buy',
        entry_low: 100, entry_high: 100, stop_loss: 90, tp1: 115, tp2: 130 },
    };
    assert.match(renderCanonicalTruth(truth, right)[0].text, new RegExp(symbol));
    assert.throws(() => renderCanonicalTruth(truth, wrong), /VIP_SIGNAL_MARKET_DESTINATION_MISMATCH/);
  });
}

test('VIP transport uses exact verified destinations and retries DB outages without network fallback', async () => {
  const previous = globalThis.Deno;
  globalThis.Deno = { env: { get: key => key === 'TELEGRAM_BOT_TOKEN' ? 'fixture' : 'wrong-fallback' } };
  const state = {
    VIP_CRYPTO: { chat_id: '-101', enabled: true, bot_permission_verified_at: 'verified' },
    VIP_FOREX_GOLD: { chat_id: '-202', enabled: true, bot_permission_verified_at: 'verified' },
  };
  const db = { async rpc(name,args) {assert.equal(name,'authorize_canonical_telegram_dispatch');assert.equal(args.p_identity,'fixture-1');return {data:{allowed:true,version:1},error:null};}, from(table) {
    assert.equal(table, 'telegram_audience_configuration');
    let audience;
    const q = { select: () => q, eq: (_key, value) => (audience = value, q),
      maybeSingle: async () => state[audience] === 'outage'
        ? { error: new Error('offline') } : { data: state[audience] ?? null, error: null } };
    return q;
  } };
  const calls = [];
  try {
    const transport = new TelegramCanonicalTransport(db, async (url, init) => {
      calls.push([new URL(url).pathname.split('/').at(-1), JSON.parse(init.body).chat_id]);
      return Response.json({ ok: true, result: { message_id: 17 } });
    });
    const request = { customerId: null, identity: 'fixture-1', text: 'offline fixture' };
    assert.equal((await transport.send({ ...request, destination: 'vip_crypto' })).kind, 'accepted');
    assert.equal((await transport.edit({ ...request, destination: 'vip_forex_gold', messageId: '17' })).kind, 'accepted');
    state.VIP_FOREX_GOLD = { ...state.VIP_FOREX_GOLD, bot_permission_verified_at: null };
    assert.equal((await transport.send({ ...request, destination: 'vip_forex_gold' })).kind, 'permanent');
    state.VIP_FOREX_GOLD = 'outage';
    for (const action of ['send', 'edit']) {
      assert.deepEqual(await transport[action]({ ...request, destination: 'vip_forex_gold', messageId: '17' }),
        { kind: 'retry', retryAfterMs: 5000, reason: 'TELEGRAM_CHANNEL_LOOKUP_UNAVAILABLE' });
    }
    assert.deepEqual(calls, [['sendMessage', '-101'], ['editMessageText', '-202']]);
  } finally { globalThis.Deno = previous; }
});

test('Crypto VIP initial message uses actual source targets and does not advertise phantom partials',()=>{
 const payload={market_type:'crypto',symbol:'BTCUSDT',strategy_id:signals[0][2],direction:'buy',
  entry_low:67000,entry_high:67006.7,stop_loss:66330,tp1:67670,tp2:68340,expires_at:'2026-10-05T12:00:00Z'};
 const truth={entityType:'signal',entityId:'geometry-fixture',eventType:'SIGNAL_QUALIFIED',
  eventVersion:1,occurredAt:'2026-10-01T12:00:00Z',payload};
 const message=p=>renderCanonicalTruth({...truth,payload:p},'vip_crypto')[0].text;
 assert.match(message(payload),/TP1: 67670\.00/);
 assert.match(message(payload),/TP2: 68340\.00/);
 assert.match(message(payload),/Plan management: take half at TP1 and move the remaining stop to entry; close the remainder at TP2/);
 assert.match(message(payload),/Entry deadline: .*EAT/);
 assert.doesNotMatch(message(payload),/68021\.75|subscriber checkpoint|PAPER PREVIEW/);
 assert.match(message({...payload,tp1:payload.tp2}),/Full target: 68340\.00/);
 assert.doesNotMatch(message({...payload,tp1:payload.tp2}),/close 50%|TP1:|TP2:|breakeven/);
 const sell=message({...payload,direction:'sell',entry_low:100,entry_high:100,stop_loss:110,tp1:90,tp2:80});
 assert.match(sell,/TP1: 90\.00/);
 assert.throws(()=>message({...payload,tp1:payload.tp2+1}),/VIP_PLAN_GEOMETRY_REQUIRED/);
});
