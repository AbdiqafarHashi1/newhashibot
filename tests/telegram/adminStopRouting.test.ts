import assert from 'node:assert/strict';
import test from 'node:test';
import {audienceAllows,processCanonicalPublicationBatch,type CanonicalPublicationTruth,type PublicationClaim} from '../../supabase/functions/_shared/canonical-publication-worker.ts';
import {renderCanonicalTruth,SupabasePublicationStore} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {opportunity,SOURCE_AT,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {mediaSnapshot} from './subscriberMedia.fixtures.ts';

const PUBLIC=['free','vip','vip_crypto','vip_forex_gold'] as const;
const truth=(eventType:string,payload:Record<string,unknown>):CanonicalPublicationTruth=>({entityType:'lifecycle_event',entityId:'event',eventType,eventVersion:1,occurredAt:'2026-12-18T10:00:00Z',customerId:null,payload});
const claim=(t:CanonicalPublicationTruth,destination:PublicationClaim['destination']):PublicationClaim=>({id:'work',entityType:t.entityType,entityId:t.entityId,eventType:t.eventType,eventVersion:t.eventVersion,destination,customerId:null,attemptCount:1,leaseToken:'lease'});

async function aiLifecycle(type:'SL'|'BREAK_EVEN'|'TP1'|'ACTIVE'){
  const plan=await opportunity(),activeAt=SOURCE_AT+310000,firstAt=SOURCE_AT+610000;
  const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,activeAt,[bar(SOURCE_AT+300000)],101),activeAt);
  let result=type==='ACTIVE'?active:advanceAiOpportunity(plan,active.state,feed(plan,firstAt,[type==='SL'?bar(SOURCE_AT+600000,101,102,94,95):bar(SOURCE_AT+600000,101,106,100,105)]),firstAt);
  if(type==='BREAK_EVEN')result=advanceAiOpportunity(plan,result.state,feed(plan,SOURCE_AT+910000,[bar(SOURCE_AT+900000,105,106,100,101)]),SOURCE_AT+910000);
  const event=result.events.find(e=>e.type===type)!;assert.ok(event);
  return{allowed:true,source:'AI_ORIGIN',market:plan.market,event_type:event.type,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,
    current_status:result.state.status,free_sampled:true,plan,state:result.state,event};
}

test('actual AI stop and runner-stop transitions render only for Admin; entry SL and TP1 guidance stay public',async()=>{
  for(const kind of ['SL','BREAK_EVEN'] as const){
    const payload=await aiLifecycle(kind),t=truth('AI_OPPORTUNITY',payload),now=Date.parse(payload.event.at);
    assert.equal(audienceAllows(claim(t,'admin'),t),true);
    const text=renderAiOpportunity(payload,'admin',now);
    assert.match(text,/STOP REACHED/);assert.match(text,/Observed price/);assert.doesNotMatch(text,/DESIGN TEST|SAMPLE DATA|PnL|profit/i);
    for(const audience of PUBLIC){
      assert.equal(audienceAllows(claim(t,audience),t),false);
      assert.throws(()=>renderAiOpportunity(payload,audience,now),/PUBLICATION_INVALID/);
      assert.throws(()=>renderCanonicalTruth(t,audience),/STOP_OUTCOME_ADMIN_ONLY/);
    }
    for(const changed of [{...payload,allowed:false},{...payload,event:{...payload.event,price:payload.event.price!+1}},{...payload,state:{...payload.state,closeReason:'TIMEOUT'}}])
      assert.throws(()=>renderAiOpportunity(changed,'admin',now),/PUBLICATION_INVALID/);
  }
  const active=await aiLifecycle('ACTIVE');
  for(const audience of ['vip_crypto','free'])assert.match(renderAiOpportunity(active,audience,Date.parse(active.event.at)),/SL: <b>95<\/b>[\s\S]*TP1: <b>105<\/b>[\s\S]*TP2: <b>110<\/b>/);
  const tp1=await aiLifecycle('TP1'),copy=renderAiOpportunity(tp1,'vip_crypto',Date.parse(tp1.event.at));
  assert.match(copy,/TP1 REACHED[\s\S]*Stop at entry: <b>101<\/b>/);
  assert.equal(audienceAllows(claim(truth('AI_OPPORTUNITY',tp1),'vip_crypto'),truth('AI_OPPORTUNITY',tp1)),true);
});

test('canonical stop closures are Admin-only across reference routes without disabling stop adjustment messages',()=>{
  const crypto={channel:'vip_crypto',setup_id:'vip-v1:CR-1:BTCUSDT:LONG:1000',symbol:'BTCUSDT',direction:'LONG',level:90};
  const forex={channel:'vip_forex_gold',kind:'BID_CHART_REFERENCE',setup_id:'vip-v1:FX-1:EURUSD:LONG:1000',symbol:'EURUSD',direction:'LONG',level:1.1};
  const spot={channel:'vip_crypto',setup_id:'vip-v1:crypto.daily-ema-trend:BTCUSDT:LONG:1000',symbol:'BTCUSDT',direction:'LONG',strategy_version:'1.0.0',entry:100,initial_stop:90,level:105};
  const native={...crypto,strategy_id:'EXT-SPOT-PowerTower',strategy_version:'1.0.0',setup_id:'vip-v1:EXT-SPOT-PowerTower:BTCUSDT:LONG:1000'};
  const cases=[
    truth('VIP_CRYPTO_REFERENCE_OUTCOME',{...crypto,outcome:'STOP'}),truth('VIP_CRYPTO_REFERENCE_OUTCOME',{...crypto,outcome:'RUNNER_STOP',level:100}),
    truth('VIP_FX_REFERENCE_RESULT',{...forex,outcome:'STOP'}),truth('VIP_FX_REFERENCE_RESULT',{...forex,outcome:'RUNNER_STOP'}),
    truth('VIP_SPOT_MANAGEMENT',{...spot,outcome:'TRAIL_STOP'}),truth('VIP_NATIVE_REFERENCE_RESULT',{...native,outcome:'STOP'}),
  ];
  for(const t of cases){
    assert.equal(audienceAllows(claim(t,'admin'),t),true,t.eventType);
    assert.match(renderCanonicalTruth(t,'admin')[0].text,/stop/i);
    for(const audience of PUBLIC){assert.equal(audienceAllows(claim(t,audience),t),false);assert.throws(()=>renderCanonicalTruth(t,audience),/STOP_OUTCOME_ADMIN_ONLY/);}
  }
  const freeStop=truth('VIP_FREE_SAMPLE',{kind:'RESULT',symbol:'BTCUSDT',reference:'abcd12345678',outcome:'STOP'});
  for(const audience of [...PUBLIC,'admin' as const])assert.equal(audienceAllows(claim(freeStop,audience),freeStop),false,'the primary market stop supplies the single Admin report');
  assert.throws(()=>renderCanonicalTruth(freeStop,'admin'),/FREE_STOP_PRIMARY_SOURCE_REQUIRED/);
  const trail=truth('VIP_SPOT_MANAGEMENT',{...spot,outcome:'TRAIL_UPDATE'});
  assert.equal(audienceAllows(claim(trail,'vip_crypto'),trail),true);assert.match(renderCanonicalTruth(trail,'vip_crypto')[0].text,/STOP UPDATED[\s\S]*Apply the new protective stop/);
  for(const eventType of ['BREAKEVEN','TRAILING','PROFIT_LOCK']){
    const instruction=truth(eventType,{symbol:'BTCUSDT',reason:'Protection armed'});
    assert.equal(audienceAllows(claim(instruction,'vip_crypto'),instruction),true,'management instruction '+eventType+' stays public');
  }
  for(const eventType of ['SIGNAL_OUTCOME','TERMINAL_CLOSURE']){
    const stop=truth(eventType,{symbol:'BTCUSDT',closure_reason:'BREAK_EVEN_STOP'});
    assert.equal(audienceAllows(claim(stop,'admin'),stop),true);assert.equal(audienceAllows(claim(stop,'vip_crypto'),stop),false);
  }
});

test('conditional terminal stops are private while an active runner keeps its protection guidance',()=>{
  const state={id:'conditional-fixture',symbol:'BTCUSDT',strategy:'crypto.conditional-intraday',variant:'TREND_PULLBACK',policy:'conditional-signals/v1',timeframe:'15m',track:'INTRADAY',side:'buy',
    status:'CLOSED',trigger:100,stop:90,tp1:110,tp2:120,fill:101,exit:90,holdBars:8,partial:true,management:{partialFraction:.5,breakEvenAfterTp1:true,maximumChaseR:.25},
    source:'Spot trade candles',sourceClose:'2026-12-18T09:00:00Z',lastBar:'2026-12-18T09:45:00Z',expiresAt:'2026-12-18T11:00:00Z'};
  for(const result of ['STOP','STOP_FIRST_AMBIGUOUS_BAR','TRAIL_OR_INITIAL_STOP','TP1_THEN_BREAKEVEN_CONSERVATIVE']){
    const t=truth('CONDITIONAL_SETUP',{market_type:'crypto',policy:'conditional-signals/v1',free_sample:true,message:'Canonical source message',state:{...state,result}});
    assert.equal(audienceAllows(claim(t,'admin'),t),true);assert.match(renderCanonicalTruth(t,'admin')[0].text,/STOP REACHED/);
    for(const audience of PUBLIC){assert.equal(audienceAllows(claim(t,audience),t),false);assert.throws(()=>renderCanonicalTruth(t,audience),/STOP_OUTCOME_ADMIN_ONLY/);}
  }
  const active=truth('CONDITIONAL_SETUP',{market_type:'crypto',policy:'conditional-signals/v1',message:'Canonical source message',_prior_product_delivery:true,state:{...state,status:'ACTIVE'}});
  assert.equal(audienceAllows(claim(active,'vip_crypto'),active),true);assert.match(renderCanonicalTruth(active,'vip_crypto')[0].text,/TP1 REACHED[\s\S]*Stop at entry: <b>101<\/b>/);
});

test('public stop work is suppressed before reservation; verified Admin text uses the normal canonical worker',async()=>{
  const t=truth('VIP_CRYPTO_REFERENCE_OUTCOME',{channel:'vip_crypto',setup_id:'vip-v1:CR-1:BTCUSDT:LONG:1000',symbol:'BTCUSDT',direction:'LONG',outcome:'STOP',level:90});
  const claims=[...PUBLIC,'admin' as const].map(destination=>claim(t,destination));
  const reserved:string[]=[],sent:string[]=[],finished:{destination:string;state:string}[]=[];
  await processCanonicalPublicationBatch({workerId:'stop-routing',render:renderCanonicalTruth,store:{claim:async()=>claims,loadTruth:async()=>t,
    reservePart:async({claim:c})=>{reserved.push(c.destination);return{state:'SEND',deliveryId:'part'};},finishPart:async()=>{},finishClaim:async({claim:c,state})=>{finished.push({destination:c.destination,state});}},
    transport:{send:async request=>{sent.push(request.destination);assert.match(request.text,/STOP HIT/);return{kind:'accepted',messageId:'123',chatId:'-1009876543210'};}}});
  assert.deepEqual(reserved,['admin']);assert.deepEqual(sent,['admin']);
  assert.deepEqual(finished.map(x=>x.state),['SUPPRESSED','SUPPRESSED','SUPPRESSED','SUPPRESSED','SENT']);
});

test('Admin reference text requires the real original source receipt, not an assumed Admin signal',async()=>{
  const source=mediaSnapshot();Object.assign(source.event.payload,{outcome:'STOP',level:90});
  let sourceDelivered=true,proofVersion=source.event.event_version;const lookedUp:string[]=[];
  const db={from(table:string){
    const filters=new Map<string,unknown>();const query:any={select(){return query;},eq(k:string,v:unknown){filters.set(k,v);return query;},or(){return query;},limit(){return query;},
      async maybeSingle(){
        if(table==='canonical_lifecycle_events')return{data:structuredClone(filters.has('event_key')?source.parent:source.event),error:null};
        assert.equal(table,'signal_publication_work');lookedUp.push(String(filters.get('destination')));
        assert.equal(filters.get('event_key'),source.parent.event_key+':vip_crypto');
        return{data:sourceDelivered?{id:'source-work'}:null,error:null};
      }};return query;
  },async rpc(name:string,args:any){
    if(name==='canonical_admin_stop_source'){
      assert.equal(args.p_work_id,'work');
      return{data:sourceDelivered?{allowed:true,source_destination:'vip_crypto',event:{...structuredClone(source.event),event_version:proofVersion},
        source_signal_receipt:{destination:'vip_crypto',chat_id:'-1009876543210',message_id:'700'}}:{allowed:false,reason:'ADMIN_STOP_ORIGINAL_SIGNAL_REQUIRED'},error:null};
    }
    assert.equal(name,'vip_first_part_received');return{data:sourceDelivered,error:null};
  }};
  const store=new SupabasePublicationStore(db),c={...claim(truth(source.event.event_type,source.event.payload),'admin'),entityId:source.event.id};
  const qualified=await store.loadTruth(c);assert.equal(qualified?.payload._publication_hold,undefined);assert.match(renderCanonicalTruth(qualified!,'admin')[0].text,/STOP HIT/);
  assert.match(renderCanonicalTruth(qualified!,'admin')[0].text,/<a href="https:\/\/t.me\/c\/9876543210\/700">Original signal<\/a>/);
  assert.deepEqual(lookedUp,['vip_crypto']);
  proofVersion++;assert.equal((await store.loadTruth(c))?.payload._publication_hold,'ADMIN_STOP_SOURCE_MISMATCH');proofVersion--;
  sourceDelivered=false;assert.equal((await store.loadTruth(c))?.payload._publication_hold,'ADMIN_STOP_ORIGINAL_SIGNAL_REQUIRED');
  sourceDelivered=true;(source.parent.payload.lifecycle as any).symbol='ETHUSDT';
  assert.equal((await store.loadTruth(c))?.payload._publication_hold,'ADMIN_STOP_ORIGINAL_SIGNAL_REQUIRED');
});
