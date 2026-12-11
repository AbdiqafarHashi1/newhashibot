import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { renderCanonicalTruth } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { allowedStrategy, cryptoWatchlist, forexWatchlist, liquidCryptoWatchlist, signalCatalog } from '../../supabase/functions/_shared/vip-engine/release-catalog.ts';
import { advanceSpotTrend, spotClosingWatch, type SpotEvent } from '../../supabase/functions/_shared/vip-engine/spot-trend.ts';
import { runVipBatch } from '../../supabase/functions/_shared/vip-engine/runtime.ts';
import { initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH } from '../../supabase/functions/_shared/vip-engine/types.ts';

test('both PR migration chains preserve gated target-free plans, receipts and immutable outcomes',async()=>{
  const db=new PGlite();
  const migration=(name:string)=>readFileSync('supabase/migrations/'+name,'utf8');
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
      create function auth.role() returns text language sql as $$select 'service_role'::text$$;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.viewer_id',true),'')::uuid$$;
      create function has_product_entitlement(uuid,text,timestamptz) returns boolean language sql stable as
        $$select $1='11111111-1111-1111-1111-111111111111'::uuid and $2='crypto_signal_room'$$;
      create function is_admin() returns boolean language sql stable as $$select current_setting('fixture.admin',true)='yes'$$;
      create table canonical_telegram_delivery_parts(publication_work_id uuid,message_part int,state text,telegram_message_id text);
      create table conditional_free_samples(setup_id text, market text);
      create table conditional_signal_setups(id text, market text, state jsonb, version int);
      create table mt5_market_candles(account_id uuid,open_time timestamptz,timeframe text);
      create table canonical_lifecycle_events(id uuid primary key default gen_random_uuid(),event_key text,event_type text,event_version int,
        signal_id uuid,execution_id uuid,customer_id uuid,account_id uuid,occurred_at timestamptz,payload jsonb,content_hash text,unique(event_key,event_version));
      create table signal_publication_work(id uuid primary key default gen_random_uuid(),signal_id uuid,entity_type text,entity_id uuid,
        event_type text,event_version int,destination text,customer_id uuid,event_key text unique,status text);`);
    const prior = migration('20261104224012_mission1_entry_lifecycle.sql');
    await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.enqueue_canonical_lifecycle_event'),
      prior.indexOf('-- A worker crash after send')));
    for(const file of ['20261205090000_vip_signal_arbitration.sql','20261210010000_crypto_vip_shadow_and_results.sql',
      '20261210020000_crypto_vip_signal_mode.sql','20261210090000_vip_fx_calendar_snapshots.sql',
      '20261210091000_forex_vip_channel_activity.sql','20261210100000_forex_vip_entry_window.sql',
      '20261211050528_integrated_signal_mode.sql'])await db.exec(migration(file));
    const rows=async(sql:string,args:any[]=[]) => (await db.query<any>(sql,args)).rows;
    const id='crypto.daily-ema-trend',day=WIDTH['1d'],at=Math.floor(Date.now()/day)*day-2*day;
    const sym='ETHUSDT',setup=['vip-v1',id,sym,'LONG',at].join(':');
    const plan={channel:'vip_crypto',strategy_id:id,strategy_version:'1.0.0',symbol:sym,direction:'LONG',track:'SWING',
      management:'DAILY_SPOT_TRAIL',instrument:'SPOT',expected_holding:'Days to weeks',setup_frame:'1d',entry_low:98,entry_high:102,
      sl:90,timestamp_utc:new Date(at).toISOString()};
    const events=[{...plan,signal_status:'CONDITIONAL',conditional_id:setup,trigger_condition:'Confirm on the next daily open.',
      projected_entry:100,expires_at:new Date(at+960000).toISOString()},
      {...plan,signal_status:'CONFIRMED',parent_conditional_id:setup,entry_price:100,entry_expires_at:new Date(at+960000).toISOString()}];
    const pos={id:setup,openedAt:at,lastDaily:at,entry:100,initialStop:90,stop:90};
    const commit=(v:number,t:number,p:object,e:object[],r:object[]=[],shadow=false)=>rows(
      'select '+(shadow?'commit_vip_shadow_batch':'commit_vip_engine_batch')+'($1,$2::jsonb,$3::jsonb,$4::jsonb) ok',
      [v,JSON.stringify({at:t,active:{},spotTrend:p}),JSON.stringify(e),JSON.stringify(r)]);
    const get=async()=> (await rows('select * from vip_signal_strategy_controls where strategy_id=$1',[id]))[0];
    const configure=(ts:string,enabled:boolean,symbols=['ETHUSDT'])=>rows('select configure_vip_signal_strategy($1,$2,$3,true,$4,$5)',[id,'1.0.0',symbols,enabled,ts]);
    // Fetch full PostgreSQL timestamp precision, matching PostgREST over the wire.
    const revision=async()=> (await rows('select updated_at::text rev from vip_signal_strategy_controls where strategy_id=$1',[id]))[0].rev;
    const options=await rows('select * from vip_signal_strategy_controls order by strategy_id');
    assert.deepEqual(options.filter(r=>r.release_status==='ELIGIBLE').map(r=>[r.strategy_id,r.publication_symbols]),[[id,['ETHUSDT']]]);
    assert.deepEqual(options.map(r=>r.strategy_id).sort(),Object.keys(signalCatalog).sort());
    assert.ok(options.every(r=>!r.publication_enabled&&!r.shadow_enabled));
    assert.equal((await commit(0,at+300000,{},events,[],true))[0].ok,true);
    assert.equal((await rows('select * from signal_publication_work')).length,0);
    await assert.rejects(commit(0,at,{[sym]:pos},events),/VIP_SIGNAL_MODE_RELEASE_REQUIRED/);
    const initial=await revision();
    await assert.rejects(configure(initial,true),/ADMIN_REQUIRED/);
    await db.exec("set fixture.admin='yes';set fixture.viewer_id='11111111-1111-1111-1111-111111111111'");
    await assert.rejects(configure(initial,true,['XAUUSD']),/check constraint/);
    await configure(initial,true);
    await assert.rejects(configure(initial,false),/SIGNAL_CONFIGURATION_CHANGED/);
    assert.ok(allowedStrategy([await get()],'PUBLISH',id,sym));
    assert.equal(allowedStrategy([await get()],'PUBLISH',id,'BTCUSDT'),false);
    const withTarget=events.map(e=>({...e,tp1:150}));
    await assert.rejects(commit(0,at,{[sym]:pos},withTarget),/SPOT_TRAIL_TERMS_INVALID/);
    const pre={...events[0],timestamp_utc:new Date(at-900000).toISOString(),expires_at:new Date(at).toISOString()};
    assert.equal((await rows('select commit_vip_engine_batch(0,$1::jsonb,$2::jsonb) ok',[
      JSON.stringify({at:at-900000,active:{},spotWatches:{[sym]:pre}}),JSON.stringify([pre])]))[0].ok,true);
    assert.equal((await commit(1,at,{[sym]:pos},[events[1]]))[0].ok,true);
    assert.equal((await commit(0,at,{[sym]:pos},events))[0].ok,false);
    const released=async()=> (await rows("select vip_crypto_entry_released($1,'CONFIRMED') ok",[setup]))[0].ok;
    assert.equal(await released(),true);
    const free=()=>rows('select * from my_crypto_free_sample()');
    const vip=()=>rows('select * from my_crypto_vip_channel()');
    assert.deepEqual(await vip(),[]);assert.deepEqual(await free(),[]);
    const ack=async(key:string)=>{
      await rows("insert into canonical_telegram_delivery_parts select id,0,'DELIVERED','ack' from signal_publication_work where event_key=$1",[key]);
      await rows("update signal_publication_work set status='sent' where event_key=$1",[key]);
    };
    await ack(setup+':CONFIRMED:vip_crypto');await ack(setup+':FREE_PREVIEW:free');
    const sent=(await vip())[0];assert.equal(sent.target1,null);assert.equal(sent.management,'DAILY_SPOT_TRAIL');
    assert.equal(sent.track,'SWING');assert.equal((await free())[0].symbol,sym);
    await configure(await revision(),false);
    assert.equal(await released(),false);
    const result=(outcome:string,closedAt:number,exitPrice:number)=>({setupId:setup,strategy:id,version:'1.0.0',symbol:sym,outcome,closedAt,exitPrice});
    await assert.rejects(commit(2,at+day,{[sym]:pos},[],[result('TRAIL_UPDATE',at+day,80)]),/SPOT_TRAIL_OUTCOME_INVALID/);
    const raised=result('TRAIL_UPDATE',at+day,110);
    await commit(2,at+day,{[sym]:{...pos,lastDaily:at+day,stop:110}},[],[raised]);
    await ack(setup+':TRAIL:'+(at+day)+':vip_crypto');
    assert.equal((await vip())[0].status,'TRAIL_UPDATE');
    await commit(3,at+2*day,{},[],[result('TRAIL_STOP',at+2*day,110)]);
    await ack(setup+':PRIMARY_RESULT:vip_crypto');await ack(setup+':FREE_RESULT:free');
    assert.equal((await vip())[0].status,'TRAIL_STOP');assert.equal(Number((await vip())[0].outcome_price),110);
    const sample=(await free())[0];assert.equal(sample.outcome,'TRAIL_STOP');assert.equal(sample.entry,undefined);
    const report=(await rows('select * from vip_signal_forward_performance()')).find(r=>r.strategy_id===id);
    assert.equal(Number(report.customer_confirmations),1);assert.equal(Number(report.customer_outcomes),1);assert.equal(Number(report.customer_scored),1);assert.equal(Number(report.customer_net_r),.974);
    await db.exec("set fixture.viewer_id='22222222-2222-2222-2222-222222222222';set fixture.admin='no'");
    assert.deepEqual(await vip(),[]);assert.deepEqual(await rows('select * from vip_signal_forward_performance()'),[]);
    await db.exec('set role authenticated');
    assert.deepEqual(await rows('select * from vip_signal_strategy_controls'),[]);
    await assert.rejects(rows('select * from vip_engine_shadow_batches'),/permission denied/);
    await assert.rejects(rows("select commit_vip_engine_batch(4,'{}','[]')"),/permission denied/);
  } finally {await db.close();}
});

test('native daily stop takes effect on the next bar, with target-free trade and masked management',()=>{
  const day=WIDTH['1d'],at=Math.floor(Date.now()/day)*day;
  const symbol='ETHUSDT',candles=Array.from({length:220},(_,i)=>({symbol,market_type:'crypto' as const,instrument_type:'SPOT' as const,
    timeframe:'1d',source:'BINANCE_SPOT_KLINES',open_time:new Date(at-(220-i)*day).toISOString(),open:100+i,high:104+i,low:98+i,close:102+i,volume:12}));
  const watch=spotClosingWatch(symbol,{at,candles,nextOpen:321},at+day-900000,321);
  assert.ok(watch);assert.equal(watch.expires_at,new Date(at+day).toISOString());assert.match(watch.trigger_condition,/daily close above/);
  assert.equal(spotClosingWatch(symbol,{at,candles,nextOpen:321},at+day-900000,1),undefined);
  const positions:Parameters<typeof advanceSpotTrend>[0]={};
  const first=advanceSpotTrend(positions,symbol,{at,candles,nextOpen:321},at,true);
  assert.equal(first.events.length,2);const e=first.events[1] as Extract<SpotEvent,{signal_status:'CONFIRMED'}>;
  assert.ok(e.sl<e.entry_low);assert.equal('tp1' in e,false);assert.equal('grade' in e,false);
  const truth=(eventType:string,payload:any)=>({entityId:'event',entityType:'lifecycle_event',eventVersion:1,eventType,occurredAt:new Date().toISOString(),payload});
  const now=Date.now(), fresh={...e,timestamp_utc:new Date(now-15.5*60000).toISOString(),entry_expires_at:new Date(now+.5*60000).toISOString()};
  assert.match(renderCanonicalTruth(truth('VIP_CONDITIONAL',{channel:'vip_crypto',lifecycle:fresh}),'vip_crypto')[0].text,/Protective stop/);
  assert.throws(()=>renderCanonicalTruth(truth('VIP_CONDITIONAL',{channel:'vip_crypto',lifecycle:{...fresh,entry_expires_at:new Date(now-1000).toISOString()}}),'vip_crypto'),/STALE/);
  const newCandle=(when:number,o:number,h:number,l:number,c:number)=>({...candles[0],open_time:new Date(when).toISOString(),open:o,high:h,low:l,close:c});
  candles.push(newCandle(at,321,365,315,360));
  const next=advanceSpotTrend(positions,symbol,{at:at+day,candles,nextOpen:359},at+day,false);
  assert.equal(next.results[0].outcome,'TRAIL_UPDATE');const stop=positions[symbol].stop;assert.ok(stop>321);
  candles.push(newCandle(at+day,359,361,stop-1,stop+2));
  const final=advanceSpotTrend(positions,symbol,{at:at+2*day,candles,nextOpen:stop},at+2*day,false);
  assert.equal(final.results[0].outcome,'TRAIL_STOP');assert.equal(final.results[0].exitPrice,stop);assert.ok(final.results[0].netR!>0);
  assert.equal(positions[symbol],undefined);
  const copy=renderCanonicalTruth(truth('VIP_SPOT_MANAGEMENT',{channel:'vip_crypto',symbol,direction:'LONG',setup_id:e.parent_conditional_id,
    strategy_version:'1.0.0',outcome:'TRAIL_STOP',level:stop,entry:321,initial_stop:e.sl}),'vip_crypto')[0].text;
  assert.match(copy,/Trailing stop reached/);assert.doesNotMatch(copy,/loss|A\+\+/i);
  const locked=renderCanonicalTruth(truth('VIP_FREE_SAMPLE',{kind:'RESULT',reference:'abcd12345678',outcome:'TRAIL_STOP',symbol}),'free')[0].text;
  assert.doesNotMatch(locked,/321|Protective stop|Entry zone/);
  assert.equal(cryptoWatchlist.length,15);assert.equal(forexWatchlist(false).length,13);assert.equal(forexWatchlist(true).length,14);
  assert.deepEqual(liquidCryptoWatchlist([{symbol,quoteVolume:1e9}],new Set([symbol])),[symbol]);
});

test('scanner carries the 23:45 spot watch into one midnight confirmation and still closes after a pause',async()=>{
  const day=WIDTH['1d'],seed=1518134400000,due=seed+250*day,symbol='ETHUSDT';
  let now=due-WIDTH['15m'],state=initialState(),version=0,publish=true;
  const packets:any[]=[];
  const db={from(table:string){if(table==='vip_signal_strategy_controls')return {select:()=>({data:[{
    strategy_id:'crypto.daily-ema-trend',enabled_symbols:[symbol],publication_symbols:[symbol],shadow_enabled:false,
    publication_enabled:publish,version:'1.0.0',release_status:'ELIGIBLE'}]})};
    assert.equal(table,'vip_engine_state');
    return {select:()=>({eq:()=>({single:()=>({data:{state,version}})})})};
  },rpc(name:string,args:any){assert.equal(name,'commit_vip_engine_batch');assert.equal(args.p_version,version++);
    state=args.p_state;packets.push(args);return {data:true};}};
  const raw=(t:number,w:number)=>{const i=Math.floor((t-seed)/day),v=100+i;
    return [t,v,v+3,i===250?50:v-2,v+1,10,t+w-1,10*v,2,5,5*v,0];};
  const fetcher=async(request:RequestInfo|URL)=>{
    const url=new URL(String(request));assert.equal(url.hostname,'data-api.binance.vision');
    if(url.searchParams.get('interval')==='15m')return Response.json([raw(now-WIDTH['15m'],WIDTH['15m'])]);
    const start=Number(url.searchParams.get('startTime')),end=Number(url.searchParams.get('endTime'));
    return Response.json(Array.from({length:(end-start)/day+1},(_,i)=>raw(start+i*day,day)));
  };
  const scan=()=>runVipBatch(db,{crypto:true,forex:false,mode:'PUBLISH',now:now+500,fetcher});
  assert.deepEqual((await scan()).errors,[]);
  const watch=packets[0].p_events[0];assert.equal(watch.signal_status,'CONDITIONAL');assert.ok(state.spotWatches?.[symbol]);
  now=due;assert.equal((await scan()).confirmed,1);
  assert.deepEqual(packets[1].p_events.map((e:any)=>e.signal_status),['CONFIRMED']);
  assert.equal(packets[1].p_events[0].parent_conditional_id,watch.conditional_id);assert.ok(!state.spotWatches?.[symbol]);
  publish=false;now+=day;await scan();
  assert.equal(packets[2].p_events.length,0);assert.equal(packets[2].p_results[0].outcome,'TRAIL_STOP');assert.ok(!state.spotTrend?.[symbol]);
});
