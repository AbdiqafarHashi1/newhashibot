import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareMt5FeedBatch } from '../../supabase/functions/_shared/mt5-feed-candles.ts';
import { loadMT5Candles } from '../../supabase/functions/_shared/mt5-market-data-provider.ts';
import { forexVipReleaseEligible } from '../../supabase/functions/_shared/forex-vip-releases.ts';
import { forexConfirmationPlan, forexVipPaperPreviewRequest } from '../../supabase/functions/_shared/vip-forex-subscriber.ts';
import { renderVipLifecycle } from '../../supabase/functions/_shared/vip-engine/narration.ts';
import { renderFreeVipSample } from '../../supabase/functions/_shared/vip-engine/free-preview.ts';
import { goldMomentumSignal } from '../../supabase/functions/_shared/vip-engine/forex-gold-momentum.ts';
import { runVipBatch } from '../../supabase/functions/_shared/vip-engine/runtime.ts';
import {createSignalForexReader} from '../../supabase/functions/_shared/signal-forex-feed.ts';
import { renderCanonicalTruth, SupabasePublicationStore } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { forexChartCost } from '../../supabase/functions/_shared/vip-engine/forex-reference-cost.ts';
import { halfHourBars, signalModeStrategies } from '../../supabase/functions/_shared/vip-engine/forex-signal-mode.ts';
import { FOREX_UNIVERSE, VIP_FEED_SYMBOLS } from '../../supabase/functions/_shared/vip-engine/forex-universe.ts';
import { advance, initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH, type Context, type Market } from '../../supabase/functions/_shared/vip-engine/types.ts';

const at = Date.parse('2026-06-17T12:00:00Z'), minute = 60000, quarter = WIDTH['15m'];
const iso = (time: number) => new Date(time).toISOString();
const bar = (at: number, close = 100) => ({ at, open: close-.1, close, high: close+.2, low: close-.2, volume: 100 });
const history = (width: number, length: number, rising = false) => Array.from({length}, (_, i) =>
  bar(at-(length-1-i)*width, rising ? 100-length+1+i : 100));

test('M30 and session forecasts use complete observations on the prior eight local weekdays across DST', () => {
  const a = {...bar(at-quarter), askLow:99.81}, b = {...bar(at, 101), askLow:100.83};
  assert.deepEqual(halfHourBars([a,b]),[{at,open:a.open,close:101,high:b.high,low:a.low,volume:200,askLow:a.askLow}]);
  assert.equal(halfHourBars([a,bar(at)]).at(0)?.askLow,undefined);
  assert.deepEqual(halfHourBars([a,{...b,at:at+2*quarter}]),[]);
  const watch = Date.parse('2026-03-30T07:30Z'); // Monday 08:30 in London after the DST change.
  const days = ['18','19','20','23','24','25','26','27'];
  const previous = days.map(day=>bar(Date.parse('2026-03-'+day+'T10:00Z')));
  const rule = signalModeStrategies.find(s=>s.id==='FX-SESSION-HOUR')!;
  const ctx = (hours: typeof previous): Context => ({at:watch, b:bar(watch), p:[], rows:[], atr:.3,
    bars:()=>hours, direction:'LONG', dxy:[], params:{buffer:.5,tp1:1,adx:25,volume:2}});
  const setup = rule.setup(ctx(previous));
  assert.equal(setup?.session,'London');
  assert.equal(rule.confirm({...ctx(previous),at:watch+2*15*minute,b:bar(watch+2*15*minute,100.1)},setup!,1),setup!.invalidation);
  assert.equal(rule.setup(ctx([...previous.slice(1),bar(watch+WIDTH['1h'])])),undefined);
  assert.equal(rule.setup(ctx(previous.map(b=>({...b,at:b.at-WIDTH['1h']})))),undefined);
});

test('partial investor feeds scope each symbol and frame and preserve execution-feed admission', async () => {
  assert.equal(FOREX_UNIVERSE.filter(s=>!s.startsWith('XA')).length,12);
  assert.ok(VIP_FEED_SYMBOLS.has('DXY') && !FOREX_UNIVERSE.some(s=>String(s)==='DXY'));
  const rows = (timeframe:string, width:number) => Array.from({length:55},(_,i)=>({
    open_time:iso(at-(55-i)*width),timeframe,open:1,low:.99,high:1.04,close:1.02,tick_volume:20}));
  const quarters = rows('15m',quarter), hours = rows('1h',WIDTH['1h']);
  const feed = {canonical_symbol:'EURGBP',broker_symbol:'EURGBP.raw',market_open:true,bid:.84,ask:.841,
    digits:5,point:.00001,last_update_at:iso(at),candles:quarters};
  const batch = prepareMt5FeedBatch([feed,{...feed,canonical_symbol:'GBPCHF',candles:[...hours,...quarters,quarters[0],
    {...quarters[0],timeframe:'unknown'}]}, {...feed,canonical_symbol:'XAUUSD',last_update_at:iso(at-3*minute)},
    {...feed,canonical_symbol:'USDCHF',digits:null}],true,at);
  assert.equal(batch.status,'PARTIAL');
  assert.equal(batch.complete,false);
  assert.deepEqual(batch.frames,{EURGBP:['15m'],GBPCHF:['1h']});
  assert.deepEqual(batch.rejected.sort(),['GBPCHF:15m','GBPCHF:unknown_frame','USDCHF']);
  assert.throws(()=>prepareMt5FeedBatch([feed],false,at));
  const authority = {status:batch.status,bridge_id:'investor',feed_identity:'owner',last_heartbeat_at:iso(at),
    validation_evidence:{vip_analysis:true,frames:batch.frames}};
  const latest = {...feed,stale:false};
  const db = {from(table:string) {
    const q:any={select:()=>q,eq:()=>q,is:()=>q,order:()=>q,limit:()=>table==='mt5_market_candles'?{data:[...quarters].reverse()}:q,
      maybeSingle:()=>({data:table==='mt5_scanner_feeds'?authority:latest})};
    return q;
  }};
  const read=(s:string,tf:string,vipAnalysis=true)=>loadMT5Candles(db,s,tf,60,{now:at,vipAnalysis});
  assert.equal((await read('EURGBP','15m')).candles.length,55);
  assert.ok((await read('EURGBP','1h')).error);
  assert.ok((await read('EURUSD','15m',false)).error);
  latest.stale=true;
  assert.ok((await read('EURGBP','15m')).error);
  const conversion = [bar(at),bar(at+quarter)];
  for(const [symbol,source] of [['EURGBP','GBPUSD'],['GBPCHF','USDCHF'],['AUDJPY','USDJPY']]){
    assert.ok(forexChartCost(symbol,1,1.01,at,at+quarter,k=>k===source?conversion:[])!>0);
    assert.equal(forexChartCost(symbol,1,1.01,at,at+quarter,()=>conversion.slice(1)),undefined);
  }
});

test('one admitted Gold fixture carries its entry contract through VIP, masked Free, subscriber paper and BID outcomes', () => {
  const state=initialState(), rule=goldMomentumSignal;
  state.edge['XAUUSD:'+rule.id]=Array.from({length:60},()=>({win:true,r:.75}));
  const market:Market={symbol:'XAUUSD',bars:{'1h':history(WIDTH['1h'],24),'15m':history(quarter,24),
    '4h':history(WIDTH['4h'],52,true),'1d':history(WIDTH['1d'],52,true)},
    goldMomentum:{at,direction:'LONG',entry:100,stop:98}};
  const input={at,markets:[market],selectedStrategies:[rule],publication:true,calendar:{observedAt:at,events:[]}};
  for(const fx of [undefined,forexVipReleaseEligible]) assert.deepEqual(advance(state,{...input,forexRelease:fx}).events,[]);
  assert.deepEqual(advance(state,{...input,forexRelease:()=>true,calendar:undefined}).events,[]);
  const step=advance(state,{...input,forexRelease:()=>true});
  assert.deepEqual(step.events.map(e=>e.signal_status),['CONDITIONAL','CONFIRMED']);
  const confirmed=step.events[1];
  assert.ok(confirmed.signal_status==='CONFIRMED' && confirmed.entry_window);
  const win=confirmed.entry_window, setup=confirmed.parent_conditional_id;
  assert.deepEqual(win,{zone_low:99.3,zone_high:100.7,entry_deadline_ms:at+16*minute,exit_ms:at+120*minute});
  assert.equal(confirmed.sl,98);
  assert.equal(confirmed.tp1,101.5);
  assert.equal(confirmed.tp2,confirmed.tp1);
  assert.match(renderVipLifecycle(confirmed).replace(/<[^>]*>/g,''),/Entry: 99.3–100.7[\s\S]*Target: 101.5 · full target[\s\S]*15:16 EAT[\s\S]*17:00 EAT/);
  const masked=renderFreeVipSample({kind:'PREVIEW',symbol:'XAUUSD',direction:'LONG',reference:'abc123456789',...win},iso(at),at);
  assert.doesNotMatch(masked,/99\.3|100\.7|101\.5|12:16|14:00/);
  const injected={...confirmed,entry_window:{...win,id:'forged',side:'sell',source:'wrong'}};
  const plan=forexConfirmationPlan(injected,'exness_raw_spread','dealer');
  assert.equal(plan.id,setup);
  assert.equal(plan.side,'buy');
  assert.equal(plan.source,'exness_raw_spread');
  const ticks=Array.from({length:121},(_,i)=>({at:at+i*minute,bid:i===120?100.3:100,ask:i===120?100.4:100.1}));
  const body={confirmation:confirmed,policy:{receipt_ms:at,delay_minutes:5,costs:'base'},as_of_ms:win.exit_ms,
    feed:{symbol:'XAUUSD',source:'exness_raw_spread',feed_id:'dealer',from_ms:at,ticks}};
  assert.equal(forexVipPaperPreviewRequest(body,false).status,403);
  const modeled=forexVipPaperPreviewRequest(body,true).body.trade!;
  assert.equal(modeled.signal_id,setup);
  assert.equal(modeled.state,'TIME');
  assert.equal(modeled.entry_ms,at+5*minute);
  assert.ok(Math.abs(modeled.net_r!-.045)<1e-10);
  assert.equal(forexVipPaperPreviewRequest({...body,policy:{...body.policy,receipt_ms:null}},true).body.trade?.state,'NO_RECEIPT');
  const complete=Array.from({length:8},(_,i)=>bar(at+(i+1)*quarter,i===7?100.3:100));
  const replay=(prior:typeof state,now:number,rows:typeof complete)=>advance(prior,{at:now,publication:true,
    markets:[{symbol:'XAUUSD',bars:{'15m':rows}}],selectedStrategies:[],cost:()=>.11});
  const shadow=advance(step.state,{at:win.exit_ms,publication:false,selectedStrategies:[],markets:[{symbol:'XAUUSD',bars:{'15m':complete}}]});
  assert.ok(shadow.state.active[setup]);
  assert.deepEqual(shadow.results,[]);
  const outage=replay(step.state,win.exit_ms,complete.slice(1));
  assert.ok(outage.state.active[setup]);
  assert.deepEqual(outage.results,[]);
  const closed=replay(outage.state,win.exit_ms+quarter,complete);
  assert.deepEqual(closed.results,[{setupId:setup,outcome:'TIME',closedAt:win.exit_ms,exitPrice:100.3}]);
  assert.deepEqual(Object.keys(closed.state.active),[]);
  assert.deepEqual(replay(closed.state,win.exit_ms+2*quarter,complete).results,[]);
});

test('runtime scans only Gold range dependencies and never publishes a private strategy', async () => {
  const names = ['15m','1h','4h','1d'] as const;
  const coverage = {XAUUSD:[...names]};
  const writes: any[] = [];
  let expectedCommit = '';
  const db = {from(table:string) {
    if(table==='vip_signal_strategy_controls')return {select:()=>({data:[{strategy_id:'FX-BALANCE',version:'1.0.0',
      enabled_symbols:['XAUUSD'],publication_symbols:[],shadow_enabled:true,publication_enabled:false,release_status:'PRIVATE'}]})};
    let tf:typeof names[number]='15m';
    const q:any={select:()=>q,eq:(k:string,v:any)=>{if(k==='timeframe')tf=v; return q;},not:()=>q,gte:()=>q,lte:()=>q,
      order:()=>q,is:()=>q,single:()=>({data:{version:3,state:initialState()}}),
      maybeSingle:()=>({data:table==='mt5_scanner_feeds'?{id:'owner',bridge_id:'bridge',status:'PARTIAL',last_heartbeat_at:iso(at),
        validation_evidence:{vip_analysis:true,frames:coverage}}:{stale:false,market_open:true,last_update_at:iso(at),bid:100,ask:100.1}}),
      limit:()=>table==='intelligence_events'?{data:[{created_at:iso(at),freshness:{generated_at:iso(at)},
        metadata:{calendar_available:true,high_impact_events:[]}}]}:table==='mt5_market_candles'?{data:history(WIDTH[tf],100)
          .map(b=>({...b,open_time:iso(b.at-WIDTH[tf]),tick_volume:100})).reverse()}:q};
    return q;
  },rpc:async (name:string,args:any)=>{assert.equal(name,expectedCommit);writes.push(args);return {data:true};}};
  for(const mode of ['SHADOW','PUBLISH'] as const){
    expectedCommit = mode === 'SHADOW' ? 'commit_vip_shadow_batch' : 'commit_vip_engine_batch';
    const result=await runVipBatch(db,{mode,forex:true,crypto:false,now:at,forexResearchShadow:true,feedIdentity:'owner',
      signalForexReader:createSignalForexReader(db,{now:at,feedIdentity:'owner',env:()=>undefined})});
    assert.equal(result.symbols,mode==='SHADOW'?1:0);
    assert.equal(result.candles,mode==='SHADOW'?250:0);
    assert.deepEqual(result.errors,[]);
    assert.ok(!result.errors.some(e=>e.includes(':XAUUSD:')));
    assert.deepEqual(writes.at(-1).p_events,[]);
    assert.deepEqual(writes.at(-1).p_results,[]);
  }
});

test('queued Forex entries and Free samples need an eligible strategy or an acknowledged matching preview', async () => {
  const base='vip-v1:FX-GOLD-H1-MOMENTUM:XAUUSD:LONG:'+at;
  let parentSent=false, partAcknowledged=false, publication=false;
  const origin={event_type:'VIP_FREE_SAMPLE',event_version:1,id:'canon',occurred_at:iso(at),event_key:base+':FREE_PREVIEW',
    payload:{kind:'PREVIEW',symbol:'XAUUSD',direction:'LONG',reference:'abc123456789'} as Record<string,unknown>};
  const db={rpc(name:string,args:{p_work?:string}){
    if(name==='vip_first_part_received'){
      assert.equal(args.p_work,'parent-work');
      return {data:partAcknowledged};
    }
    assert.equal(name,'vip_forex_preview_released');
    return {data:publication};
  },from(table:string){
    let priorKey='';
    const q:any={select:()=>q,or:()=>q,limit:()=>q,eq:(k:string,v:string)=>{if(k==='event_key')priorKey=v;return q;},
      maybeSingle:()=>({data:table==='canonical_lifecycle_events'?structuredClone(origin)
        : parentSent && [base+':FREE_PREVIEW:free',base+':CONFIRMED:vip_forex_gold'].includes(priorKey)?{id:'parent-work'}:null})};
    return q;
  }};
  const store=new SupabasePublicationStore(db,{revision:1,source:'DATABASE',lane:'PUBLISH',source_mode:'AI_PLUS_APPROVED',markets:['crypto','forex'],crypto_symbol_budget:15,explicit_budget:true,updated_at:null});
  const claim={id:'work',entityId:'canon',eventVersion:1,leaseToken:'fixture',attemptCount:1,customerId:null,entityType:'lifecycle_event',
    eventType:'VIP_FREE_SAMPLE',destination:'free' as const};
  assert.equal((await store.loadTruth(claim))!.payload._publication_hold,'VIP_STRATEGY_NOT_ADMITTED');
  publication=true;
  assert.equal((await store.loadTruth(claim))!.payload._publication_hold,undefined);
  publication=false;
  origin.event_key=base+':FREE_RESULT';
  origin.payload={...origin.payload,kind:'RESULT',outcome:'TIME'};
  assert.equal((await store.loadTruth(claim))!.payload._publication_hold,'FREE_PREVIEW_UNDELIVERED');
  parentSent=true;
  assert.equal((await store.loadTruth(claim))!.payload._publication_hold,'FREE_PREVIEW_UNDELIVERED');
  partAcknowledged=true;
  const released=await store.loadTruth(claim);
  assert.match(renderCanonicalTruth(released!,'free')[0].text,/Scheduled time exit/);
  origin.event_type='VIP_FX_REFERENCE_RESULT';
  origin.event_key=base+':PRIMARY_RESULT';
  origin.payload={kind:'BID_CHART_REFERENCE',channel:'vip_forex_gold',setup_id:base,symbol:'XAUUSD',outcome:'STOP'};
  const resultClaim={...claim,eventType:origin.event_type,destination:'vip_forex_gold' as const};
  partAcknowledged=false;
  assert.equal((await store.loadTruth(resultClaim))!.payload._publication_hold,'FOREX_CONFIRMATION_UNDELIVERED');
  partAcknowledged=true;
  const stopped=await store.loadTruth(resultClaim);
  assert.match(renderCanonicalTruth(stopped!,'admin')[0].text,/STOP HIT/);
  assert.throws(()=>renderCanonicalTruth(stopped!,'vip_forex_gold'),/STOP_OUTCOME_ADMIN_ONLY/);
  origin.event_type='VIP_CONDITIONAL';
  origin.event_key=base+':CONFIRMED';
  origin.payload={channel:'vip_forex_gold',lifecycle:{symbol:'XAUUSD',strategy_id:goldMomentumSignal.id,signal_status:'CONFIRMED'}};
  const held=await store.loadTruth({...claim,eventType:origin.event_type,destination:'vip_forex_gold'});
  assert.throws(()=>renderCanonicalTruth(held!,'vip_forex_gold'),/VIP_STRATEGY_NOT_ADMITTED/);
});
