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
    const {getForexOutcomeFromCandles}=await import('../../supabase/functions/evaluate-signal-outcomes/index.ts');
    const at=Date.parse('2026-02-10T12:00:00Z'),m=60000;
    const signal={id:'fx',status:'waiting',symbol:'EURUSD',direction:'buy',timeframe:'15m',entry:100,stop_loss:95,tp1:110,tp2:120};
    const candle={open_time:new Date(at).toISOString(),open:106,high:111,low:99,close:106};
    assert.equal(getForexOutcomeFromCandles(signal,[candle],at).reason,'reference_entry_exit_order_unobserved');
    assert.equal(getForexOutcomeFromCandles({...signal,status:'active'},[candle],at+m).reason,'reference_boundary_order_unobserved');
    assert.equal(getForexOutcomeFromCandles(signal,[{...candle,open:100}],at).next_status,'tp1_hit');
    assert.equal(getForexOutcomeFromCandles(signal,[candle],at-30*m).reason,'reference_candle_gap');
    assert.equal(getForexOutcomeFromCandles(signal,[candle],at).source,'mt5_durable_candles');
    const body={mode:'crypto_vip_paper_preview',as_of:'2025-01-01T00:05:00Z',
      policy:{mode:'offline_paper',admitted_at:'2025-01-01T00:00:00Z',fee_bps_per_side:5},
      plan:{market:'crypto',symbol:'BTCUSDT',provider:'binance_usdm',signal_id:'demo',strategy_id:'crypto.launch-trend-pullback-48-1.5-5',
        strategy_version:'fixture',side:'buy',timeframe:'1m',entry_low:100,entry_high:100,stop_loss:90,tp1:110,tp2:130,risk_reward:3,expires_at:'2025-01-01T00:05:00Z'},
      feed:{symbol:'BTCUSDT',provider:'binance_usdm',timeframe:'1m',candles:[
        {open_time:'2025-01-01T00:00:00Z',open:100,high:104,low:99,close:102},
        {open_time:'2025-01-01T00:01:00Z',open:102,high:111,low:101,close:109},
        {open_time:'2025-01-01T00:02:00Z',open:109,high:109,low:99,close:100}]}};
    const request=(auth,packet=body)=>new Request('https://fixture.invalid/',{method:'POST',
      headers:auth?{'x-hashibot-internal-secret':'offline-fixture'}:{},body:JSON.stringify(packet)});
    assert.equal((await handler(request(false))).status,401);
    assert.equal((await handler(request(true))).status,403);
    vars.set('CRYPTO_VIP_PAPER_PREVIEW','true');
    const result=await handler(request(true));assert.equal(result.status,200);
    const {trade,preview}=await result.json();assert.equal(trade.realized_r,.48975);assert.match(preview,/50%.*110/);
    const plan={id:'fx',symbol:'EURUSD',source:'mt5_hashibridge',feed_id:'fixture-A',side:'buy',
      confirmed_ms:1000,entry_deadline_ms:61000,exit_ms:121000,entry:1,zone_low:.999,zone_high:1.001,stop:.99,target:1.01};
    const fx={mode:'forex_vip_paper_preview',plan,as_of_ms:1002,policy:{receipt_ms:1000,delay_minutes:0,costs:'base'},
      feed:{symbol:plan.symbol,source:plan.source,feed_id:plan.feed_id,from_ms:1000,
        ticks:[{at:1001,bid:.9999,ask:1},{at:1002,bid:1.011,ask:1.0111}]}};
    assert.equal((await handler(request(false,fx))).status,401);
    assert.equal((await handler(request(true,fx))).status,403);
    vars.set('FOREX_VIP_PAPER_PREVIEW','true');
    const forex=await handler(request(true,fx));assert.equal(forex.status,200);
    const paper=await forex.json();
    assert.equal(paper.evidence,'caller_supplied_forex_subscriber_simulation');
    assert.equal(paper.trade.state,'TARGET');assert.equal(paper.trade.net_win,true);
    assert.equal((await handler(request(true,{...fx,feed:{}}))).status,400);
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
