import assert from 'node:assert/strict';
import test from 'node:test';
import { readSpotContext, spotContextSection } from '../../supabase/functions/_shared/spot-market-context.ts';
import { currencyLevels } from '../../supabase/functions/_shared/forex-market-context.ts';
import { intelligencePublication } from '../../supabase/functions/_shared/intelligence-publication.ts';
import { advance, initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { trendRetestRule } from '../../supabase/functions/_shared/vip-engine/trend-retest.ts';
import { allowedStrategy } from '../../supabase/functions/_shared/vip-engine/release-catalog.ts';
import { WIDTH, type Bar, type Market } from '../../supabase/functions/_shared/vip-engine/types.ts';
import type { StrategyCandle } from '../../supabase/functions/_shared/professional-strategies.ts';

test('spot context uses the last closed venue day, prior levels and a separately routed editorial',async()=>{
  const day=WIDTH['1d'], end=Date.UTC(2026,5,23), now=end+60000;
  const tape=Array.from({length:21},(_,i)=>{
    const open=end-(21-i)*day;
    return [open,100,110,i===20?89:90,i===20?105:100,10,open+day-1,1000,20,6,600];
  });
  const reader=async(input:RequestInfo|URL)=>{
    const url=new URL(String(input));
    assert.equal(url.hostname,'data-api.binance.vision');assert.equal(url.searchParams.get('endTime'),String(end-1));
    return Response.json(tape);
  };
  const context=await readSpotContext('ETHUSDT',now,reader);
  assert.deepEqual(context,{symbol:'ETHUSDT',closedAt:end,close:105,support:90,resistance:110,direction:'rising',accumulation:true});
  const source={event_id:'sample',event_type:'watchlist_pattern_update',market:'crypto',status:'generated',title:'Market watch',
    summary:'Latest closed observations.',data_sources:{spot:'Binance Spot daily'},freshness:{generated_at:new Date(now).toISOString()},
    metadata:{spot_context:[context]}} as Parameters<typeof intelligencePublication>[0];
  const paid=intelligencePublication(source,'vip',now),free=intelligencePublication(source,'free',now);
  assert.equal(paid.content_type,'WATCHLIST_UPDATE');
  const section=paid.sections.find(s=>s.heading==='Spot market context')!;
  assert.match(section.body,/Accumulation watch/);assert.doesNotMatch(section.body,/CONFIRMED|TP1|stop loss/i);
  assert.ok(!free.sections.some(s=>s.heading===section.heading));
  assert.deepEqual(spotContextSection([context],now+day),[]);
  tape[3][0]+=day;
  await assert.rejects(readSpotContext('ETHUSDT',now,reader),/SPOT_CONTEXT_GAP/);
});

test('currency levels require fresh, consecutive closed owner-feed hours',()=>{
  const hour=WIDTH['1h'], end=Date.UTC(2026,2,4,12);
  const candles: StrategyCandle[]=Array.from({length:21},(_,i)=>({symbol:'GBPUSD',timeframe:'1h',market_type:'forex',
    open_time:new Date(end-(21-i)*hour).toISOString(),open:1.3,high:1.32,low:1.28,close:i===20?1.31:1.3,
    volume:100,source:'mt5_hashibridge:investor'}));
  assert.match(currencyLevels('GBPUSD',candles,end)!,/above the 20-hour average · support 1.28 · resistance 1.32/);
  assert.equal(currencyLevels('GBPUSD',candles,end+hour),undefined);
  assert.equal(currencyLevels('GBPUSD',candles.filter((_,i)=>i!==10),end),undefined);
  assert.equal(currencyLevels('USDJPY',candles,end),undefined);
});

test('private trend scalp arms on the pullback, confirms on the next closed quarter and settles one target',()=>{
  const width=WIDTH['15m'], start=Date.UTC(2025,4,5);
  const bar=(i:number,open:number,high:number,low:number,close:number):Bar=>({at:start+i*width,open,high,low,close,volume:200});
  const history=Array.from({length:38},(_,i)=>{const c=100+i*.25;return bar(i,c-.15,c+.4,c-.4,c);});
  const rule=trendRetestRule('vip_crypto',false), symbol='SOLUSDT';
  const input=(rows:Bar[])=>{
    const at=rows.at(-1)!.at,hour=Math.floor(at/WIDTH['1h'])*WIDTH['1h'];
    const markets:Market[]=[{symbol,bars:{'15m':rows}},{symbol:'BTCUSDT',bars:{'1h':[hour-WIDTH['1h'],hour].map(t=>({...bar(0,100,101,99,100),at:t}))}}];
    return {at,markets,selectedStrategies:[rule],strategyEligible:(_:string,s:string)=>s===symbol,signalModeEntries:true,publication:true,
      signalMode:{mode:'SHADOW' as const,researchFamilies:[],allows:()=>false}};
  };
  history.push(bar(38,109.2,109.3,107.9,108.5));
  const watch=advance(initialState(),input(history));
  const first=watch.events.find(e=>e.signal_status==='CONDITIONAL')!;
  assert.match(first.trigger_condition,/next closed M15/);assert.equal(watch.events.some(e=>e.signal_status==='CONFIRMED'),false);
  history.push(bar(39,108.6,109.35,108.1,109.21));
  const trigger=advance(watch.state,input(history)),confirmed=trigger.events.find(e=>e.signal_status==='CONFIRMED')!;
  assert.equal(confirmed.parent_conditional_id,first.conditional_id);assert.equal(confirmed.tp1,confirmed.tp2);
  assert.ok(confirmed.entry_window!.zone_low<confirmed.entry_price);
  assert.equal(confirmed.entry_window!.exit_ms,history.at(-1)!.at+WIDTH['1h']);
  history.push(bar(40,109.21,confirmed.tp1+.1,109,confirmed.tp1));
  assert.deepEqual(advance(trigger.state,input(history)).results.map(r=>r.outcome),['TP1']);
  assert.equal(allowedStrategy([{strategy_id:rule.id,version:'1.0.0',enabled_symbols:[symbol],publication_symbols:[symbol],
    shadow_enabled:true,publication_enabled:true,release_status:'ELIGIBLE'}],'PUBLISH',rule.id,symbol),true);
  const publishInput=(rows:Bar[])=>({...input(rows),signalMode:{mode:'PUBLISH' as const,allows:()=>true}});
  const pubWatch=advance(initialState(),publishInput(history.slice(0,-2)));
  const pubTrigger=advance(pubWatch.state,publishInput(history.slice(0,-1)));
  const pub=pubTrigger.events.find(e=>e.signal_status==='CONFIRMED');assert.ok(pub);
  assert.equal(pub.management,'FULL_TARGET');assert.equal(pub.entry_window,undefined);
  assert.equal(Date.parse(pub.exit_by!),history.at(-2)!.at+WIDTH['1h']);
  assert.equal(advance(pubTrigger.state,publishInput(history)).results[0]?.outcome,'TP1');
});
