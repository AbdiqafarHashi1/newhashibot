import assert from 'node:assert/strict';
import test from 'node:test';
import { renderProfessionalTelegramMessage } from '../../supabase/functions/_shared/professional-telegram.ts';
import { renderCanonicalVipSignal, validateEditorialPublication, type EditorialPublication } from '../../supabase/functions/_shared/telegram-product.ts';
import { renderCanonicalTruth, TelegramCanonicalTransport } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { renderVipLifecycle } from '../../supabase/functions/_shared/vip-engine/narration.ts';
import { renderFreeConditionalSample } from '../../supabase/functions/_shared/vip-engine/free-preview.ts';
import { renderTelegramTemplate } from '../../supabase/functions/_shared/telegram-templates.ts';
import { advance, initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { productAudienceMatches } from '../../supabase/functions/_shared/telegram-membership.ts';
import { processTelegramFulfillmentJobs } from '../../supabase/functions/_shared/telegram-fulfillment-worker.ts';
import { handleTelegramJoinRequest } from '../../supabase/functions/_shared/telegram-join-request.ts';

const at=Date.UTC(2026,11,10,9), step=900000;
const plan={channel:'vip_forex_gold' as const,strategy_id:'FX-1',symbol:'EURUSD',direction:'LONG' as const,
  price_basis:'OANDA practice bid · reference price',sl:90,tp1:110,tp2:120,timestamp_utc:new Date(at).toISOString()};
const message={type:'TP1_HIT' as const,signal_reference:'HS-ABCD',market:'forex',symbol:'EURUSD',side:'buy' as const,
  strategy_display_name:'Published plan',timeframe:'15m',event_price:110,realized_r:550,occurred_at:new Date(at).toISOString()};
test('subscriber output uses canonical levels and observed milestones without money, paper equity or synthetic targets',()=>{
  const text=renderProfessionalTelegramMessage(message);
  assert.match(text,/TP1 REACHED/);assert.match(text,/Observed price: <b>110/);assert.match(text,/EAT/);
  assert.doesNotMatch(text,/550|Result:|Realized|PnL|Profit|PT-/);
  const signal=renderCanonicalVipSignal({signal_id:'S1',market:'forex',symbol:'EURUSD',direction:'buy',occurred_at:message.occurred_at,
    entry_low:100,entry_high:100,stop_loss:90,targets:[110,130],strategy:'forex.native-band-reentry-60-12-2-5'});
  assert.match(signal,/TP1: <b>110/);assert.match(signal,/TP2: <b>130/);assert.doesNotMatch(signal,/115|1\.5R|subscriber checkpoint/);
  const expiry=renderVipLifecycle({...plan,signal_status:'CONDITIONAL',conditional_id:'watch',trigger_condition:'Close above 100',projected_entry:100,expiry_candles:2,expires_at:new Date(at+2*step).toISOString()});
  assert.match(expiry,/WAIT · no entry/);assert.match(expiry,/12:30 EAT/);assert.match(expiry,/OANDA practice bid/);
  const confirmed=renderVipLifecycle({...plan,signal_status:'CONFIRMED',parent_conditional_id:'watch',entry_price:100,atr:1,regime_tag:'trend',ranking_reason:'source'});
  assert.match(confirmed,/Entry until .*12:15 EAT/);assert.match(confirmed,/✅ CONFIRMED/);assert.match(confirmed,/OANDA practice bid/);
  const free=renderFreeConditionalSample({symbol:'EURUSD',side:'buy',status:'CLOSED',result:'TP2',netR:550});
  assert.match(free,/TP2 reached/);assert.doesNotMatch(free,/550|Positive result|Negative result/);
  for(const channel of ['vip','vip_crypto','vip_forex_gold','customer']){
    const update=renderTelegramTemplate({eventType:'EXECUTION_CLOSED',symbol:'EURUSD',market:'forex',eventPrice:110,realizedR:550,timestamp:message.occurred_at},channel);
    assert.doesNotMatch(update,/550|Realized|PnL|Profit/);
  }
});
test('both-market outcomes retain source basis, native semantics and strict scope',()=>{
  for(const source of [
    {eventType:'VIP_FX_REFERENCE_RESULT',channel:'vip_forex_gold',other:'vip_crypto',symbol:'EURUSD',strategy:'FX-1',basis:'OANDA practice bid · reference price',invalid:/FX_REFERENCE_RESULT_INVALID/},
    {eventType:'VIP_CRYPTO_REFERENCE_OUTCOME',channel:'vip_crypto',other:'vip_forex_gold',symbol:'BTCUSDT',strategy:'CR-1',basis:'Binance Spot · reference price',invalid:/VIP_REFERENCE_OUTCOME_INVALID/},
  ])for(const outcome of ['TP1','TP2','RUNNER_STOP','STOP']){
    const stop=outcome==='RUNNER_STOP'||outcome==='STOP';
    const payload={...plan,channel:source.channel,symbol:source.symbol,price_basis:source.basis,kind:'BID_CHART_REFERENCE',
      setup_id:`vip-v1:${source.strategy}:${source.symbol}:LONG:${at}`,outcome,level:outcome==='TP2'?120:outcome==='TP1'?110:outcome==='STOP'?90:100,net_r:500};
    const truth={entityType:'lifecycle_event' as const,entityId:'e',eventType:source.eventType,eventVersion:1,occurredAt:message.occurred_at,customerId:null,payload};
    const text=renderCanonicalTruth(truth,stop?'admin':source.channel)[0].text;
    assert(text.includes(source.basis));assert.doesNotMatch(text,/500|profit|PnL|net.*R/);
    assert.match(text,new RegExp(`Price: <b>${payload.level}</b>`));
    if(stop){
      for(const audience of ['free','vip','vip_crypto','vip_forex_gold'])assert.throws(()=>renderCanonicalTruth(truth,audience),/STOP_OUTCOME_ADMIN_ONLY/);
      assert.throws(()=>renderCanonicalTruth({...truth,payload:{...payload,channel:source.other}},'admin'),source.invalid);
    }else assert.throws(()=>renderCanonicalTruth(truth,source.other),source.invalid);
  }
});
test('observed TP1 and optional TP2 do not alter primary accounting; stop-first and missing bars stay conservative',()=>{
  const prior=initialState();prior.at=at;
  prior.active.watch={symbol:'BTCUSDT',channel:'vip_crypto',strategy:'CR-1',direction:'LONG',entry:100,targets:{sl:90,tp1:110,tp2:120},openedAt:at,lastAt:at,primaryDone:false,published:true};
  const run=(state=prior,bar={at:at+step,open:100,high:111,low:99,close:110,volume:5})=>advance(state,{at:bar.at,markets:[{symbol:'BTCUSDT',bars:{'15m':[bar]}}],selectedStrategies:[],publication:true});
  const first=run();assert.deepEqual(first.results.map(r=>r.outcome),['TP1']);assert.equal(first.state.active.watch.primaryDone,true);
  const final=run(first.state,{at:at+2*step,open:112,high:121,low:111,close:120,volume:5});
  assert.deepEqual(final.results.map(r=>r.outcome),['TP2']);assert.equal(final.state.active.watch,undefined);
  assert.deepEqual(final.state.edge,first.state.edge,'runner updates must not rescore primary outcomes');
  const stopped=run(first.state,{at:at+2*step,open:111,high:125,low:99,close:110,volume:5});
  assert.deepEqual(stopped.results.map(r=>r.outcome),['RUNNER_STOP']);
  const catchUp=advance(prior,{at:at+2*step,markets:[{symbol:'BTCUSDT',bars:{'15m':[
    {at:at+step,open:100,high:111,low:99,close:110,volume:5},
    {at:at+2*step,open:111,high:125,low:99,close:110,volume:5},
  ]}}],selectedStrategies:[],publication:true});
  assert.deepEqual(catchUp.results.map(r=>[r.outcome,r.closedAt]),[['TP1',at+step],['RUNNER_STOP',at+2*step]]);
  assert.equal(catchUp.state.active.watch,undefined);
  const ambiguous=run(prior,{at:at+step,open:100,high:125,low:89,close:110,volume:5});
  assert.deepEqual(ambiguous.results.map(r=>r.outcome),['STOP']);
  const gap=run(first.state,{at:at+3*step,open:112,high:125,low:111,close:120,volume:5});
  assert.deepEqual(gap.results,[]);assert.ok(gap.state.active.watch);
  const sameBar=run(prior,{at:at+step,open:100,high:125,low:99,close:120,volume:5});
  assert.deepEqual(sameBar.results.map(r=>r.outcome),['TP1','TP2']);
  const single=structuredClone(prior);single.active.watch.targets.tp2=110;
  assert.deepEqual(run(single).results.map(r=>r.outcome),['TP1']);
  const full=structuredClone(prior);full.active.watch.expiresAt=at+4*step;
  assert.deepEqual(run(full).results.map(r=>r.outcome),['TP1']);
});
test('editorial approval and market routing remain authoritative; measured returns do not become customer copy',()=>{
  const publication:EditorialPublication={content_id:'lesson',content_type:'EDUCATION',audience:'free',title:'Position sizing',sections:[{body:'Choose a maximum loss before entry.'}],source_type:'HUMAN_APPROVED',source_ids:['source'],generated_at:new Date(at).toISOString(),evidence_class:'LIVE',author_type:'ADMIN',requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:'lesson'};
  assert.equal(validateEditorialPublication(publication,new Date(at)).valid,true);
  assert.equal(validateEditorialPublication({...publication,approval_state:'PENDING'},new Date(at)).reason,'EDITORIAL_APPROVAL_REQUIRED');
  assert.equal(validateEditorialPublication({...publication,sections:[{body:'Realized profit: $500'}]},new Date(at)).reason,'SUBSCRIBER_ACCOUNT_RESULT_BLOCKED');
  assert.equal(productAudienceMatches('VIP_SIGNALS','VIP_CRYPTO'),true);assert.equal(productAudienceMatches('VIP_SIGNALS','VIP_FOREX_GOLD'),true);
  assert.equal(productAudienceMatches('VIP_SIGNALS','VIP'),false);assert.equal(productAudienceMatches('VIP_SIGNALS','ADMIN'),false);
});

function fulfillmentFixture(overrides:Record<string,unknown>={}){
  const writes:any[]=[],calls:any[]=[];
  const job={id:'job-1',customer_id:'customer',entitlement_id:'ent',access_type:'VIP_SIGNALS',audience:'VIP_CRYPTO',action:'ADD',claim_token:'claim',attempt_count:1,max_attempts:5};
  const records:Record<string,any>={phase_h_entitlements:{customer_id:'customer',product_code:'VIP_SIGNALS',state:'ACTIVE',valid_from:new Date(at-1000).toISOString(),valid_until:'2099-01-01T00:00:00Z'},telegram_links:{id:'link',user_id:'customer',telegram_user_id:7001},telegram_audience_configuration:{audience:'VIP_CRYPTO',product_code:'VIP_SIGNALS',chat_id:-1001,enabled:true,bot_permission_verified_at:'now',join_mode:'JOIN_REQUEST'},...overrides};
  const db:any={rpc:async(name:string)=>({data:name==='claim_telegram_fulfillment'?[job]:true,error:null}),from(table:string){let patch:any;const q:any={select:()=>q,eq:()=>q,not:()=>q,order:()=>q,limit:()=>q,in:()=>q,lte:()=>q,gt:()=>q,update:(p:any)=>{patch=p;return q},upsert:(p:any)=>{writes.push({table,patch:p});return Promise.resolve({error:null})},maybeSingle:async()=>records[table]?.error?{data:null,error:records[table].error}:{data:records[table]??null,error:null},then:(resolve:any)=>{writes.push({table,patch});return Promise.resolve({error:null}).then(resolve)}};return q;}};
  const telegram=async(_token:string,method:string,body:any)=>{calls.push({method,body});return method==='getChatMember'?{status:'left'}:method==='createChatInviteLink'?{invite_link:'https://t.me/+fixture'}:true;};
  return {db,calls,writes,telegram};
}
test('VIP invitations stay bound to the customer, verified product and named market room; read errors are retried',async()=>{
  const f=fulfillmentFixture();const done=await processTelegramFulfillmentJobs(f.db,'fixture',f.telegram);
  assert.equal(done.results[0].state,'ACTION_REQUIRED');assert.match(f.calls.find(c=>c.method==='sendMessage').body.text,/Crypto VIP/);
  assert.equal(f.calls.find(c=>c.method==='createChatInviteLink').body.creates_join_request,true);
  for(const bad of [{phase_h_entitlements:{error:{message:'database down'}}},{phase_h_entitlements:{customer_id:'other',product_code:'VIP_SIGNALS',state:'ACTIVE'}},{telegram_audience_configuration:{audience:'VIP_CRYPTO',product_code:'FREE_SIGNALS',enabled:true}}]){
    const fixture=fulfillmentFixture(bad);const result=await processTelegramFulfillmentJobs(fixture.db,'fixture',fixture.telegram);
    assert.notEqual(result.results[0].state,'SUPERSEDED');assert.equal(fixture.calls.length,0);
  }
  const wrong=fulfillmentFixture({telegram_audience_configuration:{audience:'ADMIN',product_code:'VIP_SIGNALS',bot_permission_verified_at:'now'}});
  const result=await handleTelegramJoinRequest(wrong.db,{from:{id:7001},chat:{id:-1001}},async(method,body)=>wrong.telegram('fixture',method,body));
  assert.equal(result.state,'UNMANAGED_CHANNEL');assert.equal(wrong.calls.length,0);
});
test('private delivery resolves a connected linked identity and fails closed when the database is unavailable',async()=>{
  const old=(globalThis as any).Deno; (globalThis as any).Deno={env:{get:(k:string)=>k==='TELEGRAM_BOT_TOKEN'?'fixture':undefined}};
  try{
    const filters:any[]=[];let fail=false;const q:any={select:()=>q,eq:(k:string,v:unknown)=>{filters.push([k,v]);return q},not:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>fail?{error:new Error('down')}:{data:{telegram_user_id:7001}}};
    let sends=0;const transport=new TelegramCanonicalTransport({from:()=>q,rpc:async()=>({data:{},error:null})},async(_url,opts)=>{sends++;assert.equal(JSON.parse(String(opts?.body)).chat_id,'7001');return new Response(JSON.stringify({ok:true,result:{message_id:71,chat:{id:7001}}}),{status:200});});
    assert.equal((await transport.send({destination:'customer',customerId:'customer',text:'Price update',identity:'id'})).kind,'accepted');
    assert.deepEqual(filters,[['user_id','customer'],['status','connected']]);
    fail=true;assert.equal((await transport.edit({destination:'customer',customerId:'customer',text:'Price update',identity:'id',messageId:'71'})).kind,'retry');assert.equal(sends,1);
  }finally{(globalThis as any).Deno=old;}
});
