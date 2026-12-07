import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
test('actual outcome handler isolates paper preview behind auth and default-off switch',async()=>{
  const hooks=registerHooks({resolve(id,ctx,next){
    if(id.startsWith('jsr:')) return {url:'data:text/javascript,export{}',shortCircuit:true};
    if(id==='npm:@supabase/supabase-js@2') return {url:'data:text/javascript,export const createClient=()=>globalThis.referenceOutcomeFixture',shortCircuit:true};
    return next(id,ctx);
  }});
  let handler;
  const vars=new Map([['HASHIBOT_INTERNAL_SECRET','offline-fixture']]);
  globalThis.Deno={serve:fn=>{handler=fn},env:{get:key=>vars.get(key)}};
  try {
    await import('../../supabase/functions/evaluate-signal-outcomes/index.ts');
    const body={mode:'crypto_vip_paper_preview',as_of:'2025-01-01T00:05:00Z',
      policy:{mode:'offline_paper',admitted_at:'2025-01-01T00:00:00Z',fee_bps_per_side:5},
      plan:{market:'crypto',symbol:'BTCUSDT',provider:'binance_usdm',signal_id:'demo',strategy_id:'crypto.launch-trend-pullback-48-1.5-5',
        strategy_version:'fixture',side:'buy',timeframe:'1m',entry_low:100,entry_high:100,stop_loss:90,tp1:110,tp2:130,risk_reward:3,expires_at:'2025-01-01T00:05:00Z'},
      feed:{symbol:'BTCUSDT',provider:'binance_usdm',timeframe:'1m',candles:[
        {open_time:'2025-01-01T00:00:00Z',open:100,high:104,low:99,close:102},
        {open_time:'2025-01-01T00:01:00Z',open:102,high:111,low:101,close:109},
        {open_time:'2025-01-01T00:02:00Z',open:109,high:109,low:99,close:100}]}};
    const request=auth=>new Request('https://fixture.invalid/',{method:'POST',
      headers:auth?{'x-hashibot-internal-secret':'offline-fixture'}:{},body:JSON.stringify(body)});
    assert.equal((await handler(request(false))).status,401);
    assert.equal((await handler(request(true))).status,403);
    vars.set('CRYPTO_VIP_PAPER_PREVIEW','true');
    const result=await handler(request(true));assert.equal(result.status,200);
    const {trade,preview}=await result.json();assert.equal(trade.realized_r,.48975);assert.match(preview,/50%.*110/);
  } finally { hooks.deregister();delete globalThis.Deno; }
});

test('actual reference handler reports SQL failures and suppresses stale runner results', async () => {
  const hooks = registerHooks({ resolve(id, ctx, next) {
    if (id.startsWith('jsr:')) return { url: 'data:text/javascript,export{}', shortCircuit: true };
    if (id === 'npm:@supabase/supabase-js@2') {
      return { url: 'data:text/javascript,export const createClient=()=>globalThis.referenceOutcomeFixture', shortCircuit: true };
    }
    return next(id, ctx);
  } });
  let handler;
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ price: '132' });
  globalThis.Deno = {
    serve: fn => { handler = fn; },
    env: { get: name => name === 'HASHIBOT_INTERNAL_SECRET' ? 'offline-fixture' : undefined },
  };
  const updatedAt = '2026-11-24T00:00:00.123456Z';
  const signal = {
    id: 'test-signal', status: 'active', symbol: 'BTCUSDT', market_type: 'crypto',
    data_source: 'REAL DATA', direction: 'buy', entry_low: 100, entry_high: 100,
    stop_loss: 90, tp1: 110, tp2: 130, updated_at: updatedAt,
  };
  const replies = [
    { error: { message: 'outbox write failed' } },
    { data: { applied: true, paper_updated: true, publication_id: 'event' } },
    { data: { applied: false } },
  ];
  globalThis.referenceOutcomeFixture = {
    from(table) {
      if (table === 'scanner_config') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
      assert.equal(table, 'signals');
      const query = { select: () => query, in: () => query, or: () => query, order: () => query,
        limit: async () => ({ data: [signal] }) };
      return query;
    },
    async rpc(name, args) {
      assert.equal(name, 'commit_reference_signal_outcome');
      assert.equal(args.p_previous_status, 'active');
      assert.equal(args.p_expected_updated_at, updatedAt);
      assert.equal(args.p_next_status, 'tp2_hit');
      assert.equal(args.p_price, 132);
      assert.match(args.p_details, /BTCUSDT/);
      return replies.shift();
    },
  };
  try {
    await import('../../supabase/functions/evaluate-signal-outcomes/index.ts?reference-outcome-test');
    const invoke = () => handler(new Request('https://fixture.invalid/', {
      method: 'POST', headers: { 'x-hashibot-internal-secret': 'offline-fixture' }, body: '{}',
    }));
    assert.equal((await invoke()).status, 500);
    const committed = await (await invoke()).json();
    assert.equal(committed.signals_updated, 1);
    assert.equal(committed.paper_intents_updated, 1);
    assert.equal(committed.updates[0].telegram_reason, 'canonical_publication_queued');
    const duplicate = await (await invoke()).json();
    assert.equal(duplicate.signals_updated, 0);
    assert.equal(duplicate.duplicate_events_suppressed, 1);
    assert.equal(duplicate.telegram_skipped, 0);
  } finally {
    hooks.deregister();
    delete globalThis.Deno;
    delete globalThis.referenceOutcomeFixture;
    globalThis.fetch = fetchOriginal;
  }
});
