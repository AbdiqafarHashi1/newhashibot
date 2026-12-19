import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aiManagementForOpportunity,aiOpportunityEntryWindowMs,aiOpportunityPlanCreatedAt,aiOpportunityHash,validateAiOpportunityPlan,verifyAiOpportunityPlanHash,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {advanceAiOpportunity,initialAiOpportunityState,initialStrategyGptOpportunityState,validateAiOpportunityState,validateBybitEntry,validateStrategyGptEntry,type StrategyGptCostProof,type StrategyGptQuote} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE,bybitBook,bybitContract} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {opportunity,SOURCE_AT,iso,bar,feed} from './aiOpportunity.fixtures.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';
import {renderAiOpportunity,subscriberEntryDeadline} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {subscriberDisplayTime} from '../../supabase/functions/_shared/subscriber-copy.ts';
import {SupabasePublicationStore,renderCanonicalTruth} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {processCanonicalPublicationBatch} from '../../supabase/functions/_shared/canonical-publication-worker.ts';
import {resolveSignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {watchAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {opportunityPolicy} from './aiOpportunity.fixtures.ts';
import {loadAiOpportunitySourceQuote} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';

const CREATED=SOURCE_AT+120000,ENTRY=SOURCE_AT+150000;
async function rehash(plan:AiOpportunityPlan){plan.provenance.planHash='';plan.provenance.planHash=await aiOpportunityHash(plan);return plan;}
async function strategyPlan(native=false):Promise<AiOpportunityPlan>{
 const p=await opportunity();
 Object.assign(p,{origin:'STRATEGY_GPT',market:native?'crypto':'forex',symbol:native?'BTCUSDT':'EURUSD',sourceSymbol:native?'BTCUSDT':'EURUSD',
  stop:native?95:1.097,tp1:native?110:1.106,tp2:native?110:1.106,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false},
  expiresAt:iso(SOURCE_AT+300000),maxHoldBars:12,consumerProfile:{schema:'ai-consumer-profile-binding/v1',revision:1,profileIds:[native?'SIGNAL_CRYPTO':'SIGNAL_FOREX']}});
 p.source=native?{...p.source,source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'}:
  {...p.source,source:'SIGNAL_FOREX_READER',provider:'OANDA',identity:'OANDA:v20:practice:BID',priceBasis:'OANDA bid candles',instrumentType:'FOREX_CFD'};
 p.confirmation.price=native?100:1.1;p.entry={kind:'CURRENT_QUOTE',maxChaseR:0.01};
 p.decision={schema:native?'bybit-decision/v1':'strategy-gpt-decision/v1',entryKind:'IMMEDIATE',rank:1,rankReason:'A deterministic completed pattern has approved context.',rewardR:2,maxSpreadBps:5,maxFundingBps:native?20:0,confirmedClose:p.confirmation.price,rankExpiresAt:p.expiresAt};
 p.collaboration={schema:'strategy-gpt-collaboration/v1',candidateKey:'strategy-gpt:1.0.0:TREND_PULLBACK:obs-fixture:buy:SCALP',candidateHash:'d'.repeat(64),strategyId:'TREND_PULLBACK',strategyVersion:'1.0.0',
  contextRunId:'33333333-3333-4333-8333-333333333333',contextAsOf:iso(SOURCE_AT-1800000),contextExpiresAt:iso(SOURCE_AT+1800000),contextDecision:'APPROVE',contextReason:'The observed directional context supports this completed setup.',candidateCreatedAt:iso(CREATED),
  confirmationBoundary:native?99:1.099,entryLow:native?99.01:1.09901,entryHigh:native?102.3:1.101};
 p.provenance.generatedAt=iso(SOURCE_AT-1790000);return rehash(p);
}
function quote(plan:AiOpportunityPlan,at=ENTRY):StrategyGptQuote{return {source:{source:plan.source.source,provider:plan.source.provider,identity:plan.source.identity,priceBasis:plan.source.priceBasis,sourceSymbol:plan.sourceSymbol},observedAt:iso(at),bid:1.1,ask:1.10002};}
function costs(plan:AiOpportunityPlan):StrategyGptCostProof{return {schema:'strategy-gpt-cost-proof/v1',candidateHash:plan.collaboration!.candidateHash,costEvidenceId:'configured-oanda-cost-policy:v1',roundTripFeeBps:0,slippageBps:1,fundingBps:0,spreadReserveFraction:0.5,minimumNetRewardR:1};}
function nativeQuote(at=ENTRY,bid=99.5,ask=99.51){return bybitBook(bybitContract('BTCUSDT',instrument('BTCUSDT')),{...ticker('BTCUSDT',at),bid1Price:String(bid),ask1Price:String(ask),markPrice:String(bid)},at,at);}

test('strategy origin requires its actual context binding and preserves management without granting account admission',async()=>{
 const p=await strategyPlan();validateAiOpportunityPlan(p);assert(await verifyAiOpportunityPlanHash(p));
 assert.equal(p.provenance.generatedAt,iso(SOURCE_AT-1790000));assert.equal(p.collaboration!.contextAsOf,iso(SOURCE_AT-1800000));assert.equal(aiOpportunityPlanCreatedAt(p),CREATED);
 assert.equal(aiManagementForOpportunity(p).planHash,p.provenance.planHash);
 assert.equal(p.origin,'STRATEGY_GPT');
 const legacy=await opportunity();validateAiOpportunityPlan(legacy);assert(aiManagementForOpportunity(legacy));
 for(const change of [
  (x:any)=>delete x.collaboration,(x:any)=>x.origin='AI_ORIGIN',(x:any)=>x.collaboration.contextDecision='REJECT',
  (x:any)=>x.collaboration.candidateHash='not-a-hash',(x:any)=>x.collaboration.contextRunId='invented',
  (x:any)=>x.collaboration.contextAsOf=iso(CREATED+1),(x:any)=>x.collaboration.contextExpiresAt=iso(CREATED),
  (x:any)=>delete x.collaboration.candidateCreatedAt,(x:any)=>x.provenance.generatedAt=iso(CREATED+1),
  (x:any)=>x.collaboration.contextAsOf=iso(SOURCE_AT-1800001),(x:any)=>x.decision.entryKind='CONDITIONAL',
  (x:any)=>x.collaboration.confirmationBoundary=x.confirmation.price,(x:any)=>x.collaboration.entryHigh=x.tp1,
 ]){const x=structuredClone(p);change(x);assert.throws(()=>validateAiOpportunityPlan(x),/AI_STRATEGY_GPT_/);}
 const altered=structuredClone(p);altered.collaboration!.entryHigh-=0.00001;assert.equal(await verifyAiOpportunityPlanHash(altered),false);
});

test('only strategy collaboration gets a maximum five-minute source-close admission window',async()=>{
 for(const frame of ['5m','15m','1h'] as const){
  const p=await strategyPlan(true);p.timeframe=frame;p.track=frame==='5m'?'SCALP':frame==='15m'?'INTRADAY':'SWING';p.maxHoldBars=frame==='1h'?48:12;
  validateAiOpportunityPlan(p);assert.equal(aiOpportunityEntryWindowMs(p),300000);
  const state=initialAiOpportunityState(p,nativeQuote(),ENTRY);validateAiOpportunityState(p,state);assert.equal(state.status,'ACTIVE');
  const tooLong=structuredClone(p);tooLong.expiresAt=iso(SOURCE_AT+300001);assert.throws(()=>validateAiOpportunityPlan(tooLong),/CONFIRMATION_OR_REWARD/);
 }
 const p=await strategyPlan(true);p.origin='AI_ORIGIN';delete p.collaboration;p.decision!.confirmedClose=100.01;
 assert.equal(aiOpportunityEntryWindowMs(p),90000);assert.throws(()=>validateAiOpportunityPlan(p),/CONFIRMATION_OR_REWARD/);
 p.provenance.generatedAt=iso(SOURCE_AT+10000);p.expiresAt=iso(SOURCE_AT+90000);p.decision!.rankExpiresAt=p.expiresAt;
 validateAiOpportunityPlan(p);assert.throws(()=>initialAiOpportunityState(p,nativeQuote(SOURCE_AT+20000,99.5,99.51),SOURCE_AT+20000),/CHASE_LIMIT/);
 p.entry.maxChaseR=1;assert.throws(()=>initialAiOpportunityState(p,nativeQuote(SOURCE_AT+20000,99.5,99.51),SOURCE_AT+20000),/CONFIRMATION_RETRACE/);
 assert.throws(()=>initialAiOpportunityState(p,nativeQuote(SOURCE_AT+90001,100,100.01),SOURCE_AT+90001),/FRESH_BOOK_REQUIRED/);
});

test('fresh generic Forex quotes use actual bid/ask, exact lineage, and original timestamps',async()=>{
 const p=await strategyPlan(),q=quote(p),proof=costs(p),state=initialStrategyGptOpportunityState(p,q,proof,ENTRY);
 assert.equal(state.status,'ACTIVE');assert.equal(state.entryPrice,q.ask);assert.equal(state.entryObservedAt,q.observedAt);
 assert.throws(()=>initialAiOpportunityState(p),/QUOTE_AND_COST_REQUIRED/);
 for(const key of ['source','provider','identity','priceBasis','sourceSymbol'] as const){
  const changed=structuredClone(q);(changed.source as any)[key]='OTHER';assert.throws(()=>validateStrategyGptEntry(p,changed,proof,ENTRY),/SOURCE_MISMATCH/);
 }
 assert.throws(()=>validateStrategyGptEntry(p,quote(p,CREATED-1),proof,ENTRY),/FRESH_QUOTE/);
 const beforeCreation=quote(p,CREATED-1000);
 assert.equal(validateStrategyGptEntry(p,beforeCreation,proof,CREATED+1000),beforeCreation.ask);
 assert.equal(initialStrategyGptOpportunityState(p,beforeCreation,proof,CREATED+1000).entryObservedAt,beforeCreation.observedAt);
 assert.throws(()=>validateStrategyGptEntry(p,quote(p,ENTRY+1),proof,ENTRY),/FRESH_QUOTE/);
 assert.throws(()=>validateStrategyGptEntry(p,quote(p,ENTRY),proof,ENTRY+30001),/FRESH_QUOTE/);
 assert.throws(()=>validateStrategyGptEntry(p,quote(p,SOURCE_AT+300000),proof,SOURCE_AT+300000),/FRESH_QUOTE/);
 assert.throws(()=>validateStrategyGptEntry(p,{...q,bid:q.ask+0.001},proof,ENTRY),/FRESH_QUOTE/);
});

test('generic admission requires explicit bound costs and rechecks net reward without changing stop or targets',async()=>{
 const p=await strategyPlan(),q=quote(p),proof=costs(p),before=structuredClone(p);
 assert.equal(validateStrategyGptEntry(p,q,proof,ENTRY),q.ask);
 for(const changed of [undefined,{...proof,candidateHash:'e'.repeat(64)},{...proof,costEvidenceId:''},{...proof,roundTripFeeBps:undefined},
  {...proof,slippageBps:NaN},{...proof,spreadReserveFraction:-1},{...proof,minimumNetRewardR:0.9}]){
  assert.throws(()=>validateStrategyGptEntry(p,q,changed as any,ENTRY),/COST_PROOF_REQUIRED/);
 }
 assert.throws(()=>validateStrategyGptEntry(p,q,{...proof,roundTripFeeBps:40},ENTRY),/NET_REWARD_COST_LIMIT/);
 assert.throws(()=>validateStrategyGptEntry(p,q,{...proof,fundingBps:1},ENTRY),/FUNDING_COST_LIMIT/);
 assert.throws(()=>validateStrategyGptEntry(p,{...q,ask:1.1006},proof,ENTRY),/SPREAD_LIMIT/);
 assert.deepEqual(p,before);
});

test('both sides accept a favorable pullback inside the economic zone and reject lost confirmation',async()=>{
 const buy=await strategyPlan(),buyQuote={...quote(buy),bid:1.09948,ask:1.0995};
 assert.equal(validateStrategyGptEntry(buy,buyQuote,costs(buy),ENTRY),1.0995);
 assert(Math.abs(buyQuote.ask-buy.confirmation.price)>Math.abs(buy.confirmation.price-buy.stop)*buy.entry.maxChaseR);
 assert.throws(()=>validateStrategyGptEntry(buy,{...buyQuote,bid:1.09898,ask:1.099},costs(buy),ENTRY),/ENTRY_RANGE_INVALID/);
 assert.throws(()=>validateStrategyGptEntry(buy,{...buyQuote,bid:1.10101,ask:1.10103},costs(buy),ENTRY),/ENTRY_RANGE_INVALID/);
 const sell=await strategyPlan();sell.side='sell';sell.confirmation.operator='BELOW';sell.stop=1.103;sell.tp1=sell.tp2=1.094;
 Object.assign(sell.collaboration!,{confirmationBoundary:1.101,entryLow:1.099,entryHigh:1.10099});validateAiOpportunityPlan(sell);
 const sellQuote={...quote(sell),bid:1.1005,ask:1.10052};assert.equal(validateStrategyGptEntry(sell,sellQuote,costs(sell),ENTRY),sellQuote.bid);
 assert.equal(initialStrategyGptOpportunityState(sell,sellQuote,costs(sell),ENTRY).entryPrice,sellQuote.bid);
 assert.throws(()=>validateStrategyGptEntry(sell,{...sellQuote,bid:1.101,ask:1.10102},costs(sell),ENTRY),/ENTRY_RANGE_INVALID/);
});

test('native strategy entry retains fresh book, depth, funding, mark and actual net reward gates',async()=>{
 const p=await strategyPlan(true),q=nativeQuote();
 assert.equal(validateBybitEntry(p,q,ENTRY),q.ask);assert.equal(initialAiOpportunityState(p,q,ENTRY).entryPrice,q.ask);
 const earlierServerQuote=nativeQuote(CREATED-1000);
 assert.equal(initialAiOpportunityState(p,earlierServerQuote,CREATED+1000).entryObservedAt,iso(CREATED-1000));
 assert.throws(()=>validateBybitEntry(p,{...q,at:ENTRY-15001},ENTRY),/FRESH_BOOK_REQUIRED/);
 assert.throws(()=>validateBybitEntry(p,{...q,askSize:0.001},ENTRY),/DEPTH_LIMIT/);
 assert.throws(()=>validateBybitEntry(p,{...q,mark:q.ask*1.006},ENTRY),/MARK_PRICE_DIVERGENCE/);
 assert.throws(()=>validateBybitEntry(p,{...q,nextFunding:ENTRY+1,fundingRate:0.003},ENTRY),/FUNDING_COST_LIMIT/);
 const expensive=nativeQuote(ENTRY,102.29,102.3);
 assert.throws(()=>validateBybitEntry(p,{...expensive,nextFunding:ENTRY+1,fundingRate:0.001},ENTRY),/NET_REWARD_COST_LIMIT/);
 assert.throws(()=>validateBybitEntry(p,nativeQuote(ENTRY,102.31,102.32),ENTRY),/ENTRY_RANGE_INVALID/);
 const wrong=structuredClone(p);wrong.decision!.schema='strategy-gpt-decision/v1';assert.throws(()=>validateAiOpportunityPlan(wrong),/STRATEGY_GPT_DECISION_INVALID/);
});

test('historical monitoring preserves original source and brackets after context expiry',async()=>{
 const p=await strategyPlan(),active=initialStrategyGptOpportunityState(p,quote(p),costs(p),ENTRY);
 const tampered=structuredClone(active);tampered.entryPrice=1.1011;assert.throws(()=>validateAiOpportunityState(p,tampered),/STATE_ENTRY_INVALID/);
 tampered.entryPrice=active.entryPrice;tampered.entryObservedAt=iso(SOURCE_AT+300001);tampered.evaluatedAt=tampered.entryObservedAt;assert.throws(()=>validateAiOpportunityState(p,tampered),/STATE_ENTRY_INVALID/);
 const t=SOURCE_AT+300000;
 const first=advanceAiOpportunity(p,active,feed(p,t,[bar(t,1.1,1.2,1,1.1005)]),t);
 assert.equal(first.state.status,'ACTIVE');assert.equal(first.state.tp1Reached,false);
 const late=SOURCE_AT+31*60000,source=feed(p,late,[bar(SOURCE_AT+600000,1.1005,1.1061,1.1,1.106)]);
 const changed=advanceAiOpportunity(p,first.state,{...source,identity:'different-source'},late);assert.equal(changed.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
 const done=advanceAiOpportunity(p,first.state,source,late);assert.equal(done.state.closeReason,'TP1');assert.equal(done.events[0].price,p.tp1);
 assert.equal(p.stop,1.097);assert.equal(p.tp1,1.106);validateAiOpportunityState(p,done.state);
});

test('five-minute strategy entry range is distinct from the unchanged 90-second first-publication freshness deadline',async()=>{
 const plan=await strategyPlan(),state=initialStrategyGptOpportunityState(plan,quote(plan),costs(plan),ENTRY);
 const event={id:plan.id+':ACTIVE:'+ENTRY,opportunityId:plan.id,planHash:plan.provenance.planHash,type:'ACTIVE',at:iso(ENTRY),price:state.entryPrice,reason:'Source quote admitted.',stateVersion:state.version};
 const payload={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,plan,state,event,current_status:'ACTIVE',free_sampled:true};
 for(const audience of ['vip_forex_gold','free']){
  const text=renderAiOpportunity(payload,audience,ENTRY+60000);assert.match(text,/CONFIRMED/);assert.match(text,/Strategy \+ GPT/);
  assert.equal(subscriberEntryDeadline(plan,state),SOURCE_AT+300000);
  assert(text.includes('Entry until '+subscriberDisplayTime(SOURCE_AT+300000,true)));
  assert.match(text,/Entry range:/);assert.match(text,/Skip outside the range or after the deadline/);
  assert.throws(()=>renderAiOpportunity(payload,audience,ENTRY+95000),/ENTRY_SUPERSEDED_OR_EXPIRED/);
 }
 const legacy=await opportunity(),confirmed=SOURCE_AT+300000,observed=confirmed+10000;
 const active=advanceAiOpportunity(legacy,initialAiOpportunityState(legacy),feed(legacy,observed,[bar(confirmed)],101),observed),e=active.events.find(e=>e.type==='ACTIVE')!;
 const old={allowed:true,opportunity_id:legacy.id,plan_hash:legacy.provenance.planHash,event_id:e.id,plan:legacy,state:active.state,event:e,current_status:'ACTIVE'};
 assert.doesNotMatch(renderAiOpportunity(old,'vip_crypto',confirmed+85000),/Strategy \+ GPT/);
 assert.throws(()=>renderAiOpportunity(old,'vip_crypto',confirmed+95000),/ENTRY_SUPERSEDED_OR_EXPIRED/);
});

test('the displayed strategy window requires a new valid quote and ends at the immutable five-minute boundary',async()=>{
 const plan=await strategyPlan(),late=SOURCE_AT+299000;
 assert.equal(validateStrategyGptEntry(plan,quote(plan,late),costs(plan),late),1.10002);
 assert.throws(()=>validateStrategyGptEntry(plan,quote(plan,ENTRY),costs(plan),late),/FRESH_QUOTE_REQUIRED/);
 assert.throws(()=>validateStrategyGptEntry(plan,{...quote(plan,late),bid:1.1011,ask:1.1012},costs(plan),late),/ENTRY_RANGE_INVALID/);
 assert.throws(()=>validateStrategyGptEntry(plan,quote(plan,SOURCE_AT+300000),costs(plan),SOURCE_AT+300000),/FRESH_QUOTE_REQUIRED/);
 const native=await strategyPlan(true),book=nativeQuote(late);
 assert.equal(validateBybitEntry(native,book,late),book.ask);
 assert.throws(()=>validateBybitEntry(native,nativeQuote(ENTRY),late),/FRESH_BOOK_REQUIRED/);
});

test('Friday entry copy stops at the actual market close and a weekend resend is rejected',async()=>{
 const friday=Date.parse('2026-12-18T21:55:00Z'),offset=friday-SOURCE_AT;
 const shift=(v:any):any=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)?iso(Date.parse(v)+offset):
  Array.isArray(v)?v.map(shift):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,shift(x)])):v;
 const plan=await rehash(shift(await strategyPlan())),entry=ENTRY+offset;
 const state=initialStrategyGptOpportunityState(plan,quote(plan,entry),costs(plan),entry);
 const event={id:plan.id+':ACTIVE:'+entry,opportunityId:plan.id,planHash:plan.provenance.planHash,type:'ACTIVE',at:iso(entry),price:state.entryPrice,reason:'Source quote admitted.',stateVersion:state.version};
 const payload={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,plan,state,event,current_status:'ACTIVE'};
 const close=Date.parse('2026-12-18T21:59:00Z');
 assert.equal(subscriberEntryDeadline(plan,state),close);
 assert.match(renderAiOpportunity(payload,'vip_forex_gold',entry),/Entry range:/);
 assert.throws(()=>renderAiOpportunity(payload,'vip_forex_gold',close),/FOREX_WEEKEND_MARKET_CLOSED/);
});

test('canonical publisher admits strategy provenance only with current database qualification and matching audience',async()=>{
 const plan=await strategyPlan(),state=initialStrategyGptOpportunityState(plan,quote(plan),costs(plan),ENTRY);
 const event={id:plan.id+':ACTIVE:'+ENTRY,opportunityId:plan.id,planHash:plan.provenance.planHash,type:'ACTIVE',at:iso(ENTRY),price:state.entryPrice,reason:'Source quote admitted.',stateVersion:state.version};
 const proof={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,plan,state,event,current_status:'ACTIVE',free_sampled:false};
 for(const example of [
  {destination:'vip_forex_gold',proof,send:true},
  {destination:'free',proof:{...proof,free_sampled:true},send:true},
  {destination:'vip_forex_gold',proof:{allowed:false,reason:'STRATEGY_GPT_COLLABORATION_UNPROVED'},send:false},
  {destination:'vip_forex_gold',proof:null,send:false},
  {destination:'vip_forex_gold',proof:{...proof,plan:{...plan,thesis:'A changed thesis invalidates the source hash.'}},send:false},
  {destination:'free',proof,send:false},{destination:'vip_crypto',proof,send:false},{destination:'customer',proof,send:false},
 ]){
  let sends=0,qualificationReads=0;const finishes:any[]=[];
  const canonical={id:'canonical-strategy-event',event_type:'AI_OPPORTUNITY',event_version:1,event_key:'ai-opportunity:'+event.id,occurred_at:event.at,
   payload:{source:'STRATEGY_GPT',market:plan.market,symbol:plan.symbol,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,event_type:'ACTIVE'}};
  const db={from(table:string){assert.equal(table,'canonical_lifecycle_events');const q:any={};for(const key of ['select','eq','or'])q[key]=()=>q;
   q.maybeSingle=async()=>({data:structuredClone(canonical),error:null});return q;},async rpc(name:string,args:any){
   if(name==='claim_signal_publication_work')return {data:[{id:'work',entity_type:'lifecycle_event',entity_id:canonical.id,event_type:'AI_OPPORTUNITY',event_version:1,
    destination:example.destination,customer_id:null,attempt_count:1,lease_token:'lease'}],error:null};
   if(name==='ai_opportunity_publication_truth'){qualificationReads++;assert.equal(args.p_event_id,event.id);return {data:structuredClone(example.proof),error:null};}
   if(name==='reserve_canonical_delivery_part')return {data:{id:'delivery',state:'RESERVED'},error:null};
   if(name==='finish_canonical_delivery_part'||name==='canonical_telegram_watch_status')return {data:null,error:null};
   if(name==='finish_signal_publication_work'){finishes.push(args);return {data:null,error:null};}
   throw Error('UNEXPECTED_RPC:'+name);
  }};
  const runtime=resolveSignalRuntimeSettings({revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:5},()=>undefined);
  const result=await processCanonicalPublicationBatch({store:new SupabasePublicationStore(db,runtime),workerId:'offline-worker',
   transport:{send:async()=>{sends++;return {kind:'accepted',messageId:'42'};}},render:(truth,audience)=>{
    const clock=Date.now;Date.now=()=>ENTRY+60000;try{return renderCanonicalTruth(truth,audience);}finally{Date.now=clock;}
   }});
  assert.equal(qualificationReads,1);assert.equal(sends,example.send?1:0);assert.equal(result[0].state,example.send?'SENT':'SUPPRESSED');
  assert.equal(finishes[0].p_status,example.send?'sent':'suppressed');
 }
});

test('active generic Forex strategy plans continue through the watcher without account projection or source substitution',async()=>{
 const plan=await strategyPlan(),state=initialStrategyGptOpportunityState(plan,quote(plan),costs(plan),ENTRY),now=SOURCE_AT+310000;
 for(const lane of ['PUBLISH','OFF'] as const){
  const calls:string[]=[],p={...opportunityPolicy(),strategy_gpt_enabled:true};
  const db={from(table:string){const q:any={};for(const key of ['select','eq','single','order','in','limit'])q[key]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?p:table==='ai_opportunity_roster'?[]:
    [{id:plan.id,mode:'PUBLISH',plan,plan_hash:plan.provenance.planHash,state,status:state.status,version:state.version}],error:null}).then(resolve);return q;},
   async rpc(name:string){calls.push(name);if(name==='advance_ai_opportunity')return {data:{state:'SAVED'},error:null};
    if(name==='publish_ai_opportunity_events')return {data:1,error:null};throw Error('UNEXPECTED_RPC:'+name);}};
  const forexReader={provider:plan.source.provider,identity:plan.source.identity,priceBasis:plan.source.priceBasis,configurationError:null,
   async load(symbol:string,timeframe:string){return {error:null,source:'oanda',candles:Array.from({length:60},(_,i)=>({symbol,market_type:'forex' as const,timeframe,
    open_time:iso(SOURCE_AT-(59-i)*300000),open:1.1,high:1.101,low:1.099,close:1.1005,volume:100,source:'oanda'})),
    lineage:{feed_identity:plan.source.identity,last_update_at:iso(now-1000),bid:1.1005,ask:1.10052,market_open:true,stale:false}};}};
  const result=await watchAiOpportunities(db,{now:()=>now,forexReader,fetcher:async()=>{throw Error('WRONG_SOURCE_NETWORK');},
   runtime:resolveSignalRuntimeSettings({revision:1,lane,source_mode:'AI_ONLY',markets:['crypto','forex'],crypto_symbol_budget:5},()=>undefined)});
  assert.equal(result.results[0].status,'ACTIVE',JSON.stringify(result));assert.equal(result.projected,0);
  assert.deepEqual(calls,['advance_ai_opportunity','publish_ai_opportunity_events']);
 }
});

async function nativeWatcherFixture(options:{cached?:boolean;blockedForMs?:number;rateLimit?:boolean;contextFailure?:boolean}={}){
 const plan=await strategyPlan(true),state=initialAiOpportunityState(plan,nativeQuote(),ENTRY);
 let now=SOURCE_AT+310000,rateLimit=options.rateLimit===true;
 const row={id:plan.id,mode:'PUBLISH',plan,plan_hash:plan.provenance.planHash,state,status:state.status,version:state.version};
 const calls:{name:string;args:any}[]=[],requests:string[]=[];
 const raw=()=>Array.from({length:61},(_,i)=>[String(Math.floor(now/300000)*300000-i*300000),'100','102','98','100','100','10000']);
 const market:any={windows:options.cached?{'BYBIT:BTCUSDT:5m':{open:SOURCE_AT+300000,rows:raw()}}:{},
  health:options.blockedForMs?{BYBIT:{blockedUntil:now+options.blockedForMs,failures:3,reason:'MARKET_RATE_LIMIT',lastGood:SOURCE_AT,calls:{kline:4},weight:4,status:'DEGRADED'}}:{}};
 const db={from(table:string){const q:any={};for(const key of ['select','eq','single','order','in','limit'])q[key]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?{...opportunityPolicy(),strategy_gpt_enabled:true}:table==='ai_opportunity_roster'?[]:[structuredClone(row)],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){calls.push({name,args});
   if(name==='ai_market_context')return options.contextFailure?{data:null,error:{message:'unavailable'}}:{data:structuredClone(market),error:null};
   if(name==='save_ai_market_context'){Object.assign(market.windows,structuredClone(args.p_windows));Object.assign(market.health,structuredClone(args.p_health));return {data:null,error:null};}
   if(name==='advance_ai_opportunity'){row.state=args.p_state;row.status=args.p_state.status;row.version=args.p_state.version;return {data:{state:'SAVED'},error:null};}
   if(name==='publish_ai_opportunity_events')return {data:1,error:null};
   throw Error('UNEXPECTED_RPC:'+name);
  }};
 const fetcher:typeof fetch=async url=>{
  const path=new URL(String(url)).pathname;requests.push(path);
  if(rateLimit)return new Response('',{status:429,headers:{'Retry-After':'120'}});
  const list=path.endsWith('/kline')?raw():path.endsWith('/instruments-info')?[instrument('BTCUSDT')]:
   [{...ticker('BTCUSDT',now),bid1Price:'99.5',ask1Price:'99.51',markPrice:'99.5'}];
  return Response.json({retCode:0,time:now,result:{category:'linear',symbol:'BTCUSDT',list}});
 };
 return {plan,row,calls,requests,market,db,fetcher,clock:()=>now,setNow:(at:number)=>{now=at;},recover:()=>{rateLimit=false;},
  run:()=>watchAiOpportunities(db,{now:()=>now,fetcher})};
}

test('native watcher respects shared cooldown, persists a repairable gap, and resumes the unchanged active plan after expiry',async()=>{
 const f=await nativeWatcherFixture({blockedForMs:60000}),original=structuredClone(f.plan),health=structuredClone(f.market.health);
 const held=await f.run();assert.equal(held.projected,0);assert.equal(f.requests.length,0);assert.equal(f.row.status,'ACTIVE');
 assert.equal(f.row.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');assert.deepEqual(f.market.health,health);
 f.setNow(f.clock()+60001);await f.run();assert.equal(f.requests.length,1);assert.equal(f.row.state.holdReason,null);assert.equal(f.row.status,'ACTIVE');
 assert.deepEqual(f.plan,original);assert.deepEqual(f.market.health,health);assert(!f.calls.some(c=>/project|execution|admit/.test(c.name)));
});

test('native watcher reuses exact cached windows during cooldown and persists a new rate hold with no candle writes',async()=>{
 const cached=await nativeWatcherFixture({cached:true,blockedForMs:60000});await cached.run();
 assert.equal(cached.requests.length,0);assert.equal(cached.row.state.holdReason,null);assert.equal(cached.row.status,'ACTIVE');
 const f=await nativeWatcherFixture({rateLimit:true});await f.run();assert.equal(f.requests.length,1);
 const saved=f.calls.find(c=>c.name==='save_ai_market_context')!.args;assert.deepEqual(saved.p_windows,{});
 assert.equal(saved.p_health.BYBIT.reason,'MARKET_RATE_LIMIT');assert.equal(saved.p_health.BYBIT.blockedUntil,f.clock()+120000);
 f.recover();f.setNow(f.clock()+1000);await f.run();assert.equal(f.requests.length,1);assert.equal(f.row.status,'ACTIVE');
 const missing=await nativeWatcherFixture({contextFailure:true});await missing.run();assert.equal(missing.requests.length,0);
 assert.equal(missing.row.status,'ACTIVE');assert.equal(missing.row.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
});

test('native source quote helper honors persisted holds and preserves the existing quote identity and 15-second expiry',async()=>{
 const f=await nativeWatcherFixture();f.setNow(ENTRY);
 f.market.health.BYBIT={blockedUntil:ENTRY+60000,failures:3,reason:'MARKET_RATE_LIMIT'};
 await assert.rejects(loadAiOpportunitySourceQuote(f.db,f.plan,ENTRY,{clock:f.clock,fetcher:f.fetcher}),/MARKET_CIRCUIT_OPEN/);
 assert.equal(f.requests.length,0);f.setNow(ENTRY+60001);
 const quote=await loadAiOpportunitySourceQuote(f.db,f.plan,f.clock(),{clock:f.clock,fetcher:f.fetcher});
 assert.equal(quote.identity,BYBIT_IDENTITY);assert.equal(quote.price,99.51);assert.equal(quote.observedAt,iso(f.clock()));
 assert.equal(quote.expiresAt,iso(f.clock()+15000));assert.equal(f.requests.length,2);
 assert.equal(f.market.health.BYBIT.failures,3,'a successful partial quote does not clear provider failure history');
});

test('native source quote failure persists its cooldown and unavailable shared state cannot fall back to a new queue',async()=>{
 const f=await nativeWatcherFixture({rateLimit:true});f.setNow(ENTRY);
 await assert.rejects(loadAiOpportunitySourceQuote(f.db,f.plan,ENTRY,{clock:f.clock,fetcher:f.fetcher}),/MARKET_PUBLIC_RESPONSE_UNAVAILABLE/);
 const receipt=f.market.health.BYBIT;assert.equal(receipt.reason,'MARKET_RATE_LIMIT');assert.equal(receipt.blockedUntil,ENTRY+120000);
 const requests=f.requests.length;f.recover();f.setNow(ENTRY+1000);
 await assert.rejects(loadAiOpportunitySourceQuote(f.db,f.plan,f.clock(),{clock:f.clock,fetcher:f.fetcher}),/MARKET_CIRCUIT_OPEN/);assert.equal(f.requests.length,requests);
 const missing=await nativeWatcherFixture({contextFailure:true});missing.setNow(ENTRY);
 await assert.rejects(loadAiOpportunitySourceQuote(missing.db,missing.plan,ENTRY,{clock:missing.clock,fetcher:missing.fetcher}),/AI_MARKET_CONTEXT_REQUIRED/);
 assert.equal(missing.requests.length,0);
});
