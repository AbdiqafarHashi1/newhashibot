import {test} from 'node:test';import assert from 'node:assert/strict';
import {deliverIntelligenceOutput,intelligenceSourceFailures} from '../../supabase/functions/_shared/intelligence-delivery.ts';
import type {IntelligenceOutput} from '../../supabase/functions/_shared/intelligence-engine.ts';
import {dueIntelligenceKinds} from '../../supabase/functions/_shared/intelligence-schedule.ts';
import {freeIntelligenceSlot} from '../../supabase/functions/_shared/professional-signal-program.ts';
import {fixtureGroundedOutput} from '../fixtures/groundedIntelligence.ts';
const now=Date.parse('2026-10-30T12:00:00Z');
const output=async(patch:any={},at=now):Promise<IntelligenceOutput>=>{
 const stamp=patch.freshness?.generated_at?Date.parse(patch.freshness.generated_at):at;
 const base=await fixtureGroundedOutput({now:stamp,market:patch.market??'crypto',kind:patch.event_type??'morning_brief'});
 return {...base,...patch,metadata:{...base.metadata,...patch.metadata}};
};
const subscriberChannels=(market='crypto',kind='morning_brief',at=now)=>[
 ...(freeIntelligenceSlot(market,kind,new Date(at))?[['free']]:[]),['vip'],
];
test('incomplete analysis and news go to Admin only, without any Free/VIP delivery',async()=>{
 for(const market of ['crypto','forex'])for(const event_type of ['morning_brief','news_digest']){
  const events:any[]=[];const o=await output({market,event_type,status:'partial',summary:'News provider unavailable.',metadata:{feed_health:[{feed_type:'news',status:'failed',error_message:'upstream connection timed out'}]}});
  const r=await deliverIntelligenceOutput(o,{route:async e=>{events.push(e);return [];}},now);
  assert.equal(r.state,'HELD_SOURCE_EVIDENCE');assert.equal(events.length,1);assert.deepEqual(events[0].channels,['admin']);assert.match(events[0].text,/upstream connection timed out/);
 }
});
test('independent successful analysis can queue while failed optional source details stay Admin only',async()=>{
 const events:any[]=[];const o=await output({metadata:{feed_health:[{feed_type:'funding',status:'failed',error_message:'upstream timeout'}],feed_failures:[{symbol:'SOLUSDT',reason:'MT5 candles unavailable'}]}});
 const r=await deliverIntelligenceOutput(o,{route:async e=>{events.push(e);return [];}},now);
 assert.equal(r.state,'QUEUED');assert.deepEqual(events.map(e=>e.channels),[['admin'],...subscriberChannels()]);
 assert.equal(intelligenceSourceFailures(o).length,2);
 for(const e of events.filter(e=>e.editorial)){const text=JSON.stringify(e.editorial);assert.doesNotMatch(text,/upstream timeout|MT5 candles unavailable/);assert.match(text,/BTCUSDT/);}
});
test('technical error summaries and unsupported freshness are held for both subscriber audiences',async()=>{
 for(const patch of [{summary:'Site not found'},{summary:'Funding: upstream connection timed out',metadata:{feed_health:[{feed_type:'funding',status:'failed',error_message:'upstream connection timed out'}]}},{freshness:{generated_at:new Date(now-3600000).toISOString()}},{status:'failed'}]){
  const events:any[]=[];const r=await deliverIntelligenceOutput(await output(patch),{route:async e=>{events.push(e);return [];}},now);
  assert.equal(r.state,'HELD_SOURCE_EVIDENCE');assert(events.every(e=>e.channels.length===1&&e.channels[0]==='admin'));
 }
});
test('healthy intelligence has no diagnostic post; both subscriber audiences receive source-backed content',async()=>{
 const events:any[]=[];await deliverIntelligenceOutput(await output(),{route:async e=>{events.push(e);return [];}},now);
 assert.deepEqual(events.map(e=>e.channels),subscriberChannels());assert(events.every(e=>e.editorial.source_ids.includes('source-record')));
});

test('professional analysis excludes acquisition promotions and Free uses only its allocated market slot',async()=>{
 const morning=Date.parse('2026-12-14T05:00:00Z');
 assert.deepEqual(dueIntelligenceKinds(new Date(morning)),['morning_brief']);
 for(const market of ['crypto','forex'])for(const event_type of ['morning_brief','news_digest','watchlist_pattern_update','market_wrap']){
  // Set the source clock without overwriting the generated provenance: news
  // preparation can legitimately advance analysis.asOf by elapsed milliseconds.
  const events:any[]=[];const analysis=await output({market,event_type},morning);
  const result=await deliverIntelligenceOutput(analysis,{route:async e=>{events.push(e);return [];}},morning);
  assert.equal(result.state,'QUEUED');
  assert.deepEqual(events.map(e=>e.channels),subscriberChannels(market,event_type,morning));
  const vip=events.find(e=>e.editorial?.audience==='vip').editorial;
  assert.doesNotMatch(JSON.stringify(vip),/https:\/\/hashibot\.app\/(?:execution|vip)/);
  assert.ok(vip.source_ids.includes('source-record'));
 }
});

test('completed generation keeps its source clock while a rewritten request timestamp is rejected',async()=>{
 const completedAt=now+2;
 const analysis=await output({market:'forex',event_type:'news_digest'},completedAt);
 assert.notEqual(analysis.freshness.generated_at,new Date(now).toISOString());
 const delivered:any[]=[];
 const result=await deliverIntelligenceOutput(analysis,{route:async e=>{delivered.push(e);return [];}},completedAt);
 assert.equal(result.state,'QUEUED');assert.deepEqual(delivered.map(e=>e.channels),[['vip']]);
 const rewritten={...analysis,freshness:{...analysis.freshness,generated_at:new Date(now).toISOString()}};
 const diagnostics:any[]=[];
 const held=await deliverIntelligenceOutput(rewritten,{route:async e=>{diagnostics.push(e);return [];}},completedAt);
 assert.equal(held.state,'HELD_SOURCE_EVIDENCE');assert.deepEqual(diagnostics.map(e=>e.channels),[['admin']]);
 assert.match(diagnostics[0].text,/INTELLIGENCE_SOURCE_BINDING_INVALID/);
});
