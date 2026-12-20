import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createStandardProfileDatabase,setupProfileSource,profileRow as row} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {owner} from '../aiProvider/authority.database.fixtures.ts';
import {installAdminStopPresentation} from '../telegram/adminStopPolicy.database.fixtures.ts';
import {SOURCE_AT} from './aiOpportunity.fixtures.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates,admitStrategyCandidate,strategyCandidateHash} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {buildStrategyContextInput} from '../../supabase/functions/_shared/strategy-gpt-context.ts';
import {strategyBybitCostPolicy,strategyOpportunityPlan} from '../../supabase/functions/_shared/strategy-gpt-runtime.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import type {BybitBook} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';

export {row,owner};
export const now=SOURCE_AT+10000;
export const frozen=(sql:string)=>sql.replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()');
export async function createStrategyDatabase(){
 const db=await createStandardProfileDatabase();
 try{
  await db.exec(`create table hashibot_profiles as select * from profiles;
   alter table connected_execution_accounts add launch_archived_at timestamptz;
   create function public.is_hashibot_admin() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid() and role='admin')$$;
   create function public.is_hashibot_member() returns boolean language sql security definer as $$select exists(select 1 from hashibot_profiles where id=auth.uid())$$;`);
  for(const name of ['20261214082340_hourly_multi_timeframe_ai_discovery.sql','20261218020100_bybit_originals.sql',
   '20261218020200_consumer_limits.sql','20261218020300_bybit_controls.sql','20261218020400_market_evidence.sql','20261218113000_ai_private_owner_demo.sql'])
   await db.exec(frozen(await readFile('supabase/migrations/'+name,'utf8')));
  await installAdminStopPresentation(db,{frozenClock:true});
  await setupProfileSource(db,'PUBLISH');
  await db.exec("update telegram_audience_configuration set enabled=true,chat_id='12345',bot_permission_verified_at=fixture_ai_now() where audience='VIP_CRYPTO';");
  await db.exec("insert into hashibot_private.ai_market_rights values('BYBIT','fixture-only','2030-01-02',gen_random_uuid())");
  for(const name of ['20261218180310_actionable_signal_accounting.sql','20261218181051_strategy_gpt_context_authority.sql'])
   await db.exec(frozen(await readFile('supabase/migrations/'+name,'utf8')));
  const version=(await row(db,'select version from ai_opportunity_program')).version;
  await db.query('select save_strategy_gpt_configuration($1,$2,true,null)',[owner,version]);
  return db;
 }catch(error){await db.close();throw error;}
}

export function strategyObservation(symbol='BTCUSDT',frame:'5m'|'15m'|'1h'='5m',observedAt=now){
 const width=frame==='5m'?300000:frame==='15m'?900000:3600000;
 const bars=Array.from({length:60},(_,i)=>({at:SOURCE_AT-(59-i)*width,open:100,high:101,low:99,close:100,volume:100}));
 Object.assign(bars[56],{open:100.7,high:101.6,low:100.6,close:101.4});
 Object.assign(bars[57],{open:101.4,high:101.7,low:101.1,close:101.6});
 Object.assign(bars[58],{open:101.6,high:101.7,low:101.2,close:101.5});
 Object.assign(bars[59],{open:101.1,high:101.6,low:100.95,close:101.4});
 return scannerObservation(symbol,'vip_crypto',frame,bars,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,url:null},[],observedAt)!;
}
export async function strategyPacket(db:PGlite,symbol='BTCUSDT',observedAt=now,frame:'5m'|'15m'='5m'){
 const p=await row(db,'select * from ai_opportunity_program');
 const program={...p,approved_at:p.approved_at.toISOString(),valid_until:p.valid_until.toISOString()};
 const cat=await row(db,'select revision,profiles from ai_standard_consumer_catalog where id=1');
 const observation=strategyObservation(symbol,frame,observedAt);
 const candidate=discoverStrategyCandidates(observation,{now:observedAt,tracks:[frame==='5m'?'SCALP':'INTRADAY']}).candidates.find(c=>c.strategyId==='BREAKOUT_RETEST')!;
 assert.ok(candidate);
 const input=await buildStrategyContextInput([observation,strategyObservation(symbol,'1h',observedAt)],program,{consumerCatalog:cat,consumerScopes:[{profileId:'SIGNAL_CRYPTO',symbols:[symbol]}]},observedAt);
 const hash=await aiOpportunityHash(input);
 const args=[hash,hash,JSON.stringify(input),canonicalAiValue(input),program.version,canonicalAiValue(input)];
 const book:BybitBook={symbol,at:observedAt,bid:101.39,ask:101.4,tick:0.001,askSize:100,bidSize:100,
  turnover:100000000,openInterest:1000000,fundingMinutes:480,fundingRate:0.0001,nextFunding:observedAt+28800000,
  minQty:0.001,minValue:5,mark:101.395,step:0.001,maxQty:10000,maxLeverage:100,spreadBps:(101.4-101.39)/101.39*10000};
 const quote={sourceSymbol:symbol,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,observedAt,bid:book.bid,ask:book.ask,tickSize:book.tick};
 const policy=strategyBybitCostPolicy(candidate,book,observedAt);
 const admission={...admitStrategyCandidate(candidate,quote,policy,observedAt),marketEvidence:book};
 assert.equal(admission.eligible,true,JSON.stringify(admission));
 return {program,catalog:cat,observation,candidate,input,hash,args,book,quote,policy,admission};
}
export async function completeContext(db:PGlite,packet:Awaited<ReturnType<typeof strategyPacket>>,decision:'APPROVE'|'HOLD'='APPROVE',setups?:string[]){
 const claim=(await row(db,'select begin_strategy_gpt_context($1,$2,$3,$4,$5,$6) result',packet.args)).result;
 assert.equal(claim.state,'CLAIMED',JSON.stringify(claim));
 const paid=(await row(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+packet.hash])).result;
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-context-fixture','req-context-fixture',100,250,350,0,0,0,500,null)",[paid.generation_id,paid.reservation_token]);
 const review={...(setups?{setups}:{}),symbol:packet.candidate.symbol,sourceIdentity:packet.candidate.source.identity,market:packet.candidate.market,regime:'TREND_UP',decision,
  allowedSides:['buy'],allowedFamilies:['BREAKOUT_RETEST'],allowedTracks:[packet.candidate.track],rank:1,
  reason:decision==='APPROVE'?'Observed breakout holds above the completed range.':'Current context is mixed; wait for clearer structure.',evidenceIds:[packet.observation.id],invalidateBelow:packet.observation.facts.rangeLow,invalidateAbove:null};
 const response={generationId:paid.generation_id,responseId:'resp-context-fixture',model:'gpt-6.2-sol',generatedAt:new Date(now).toISOString(),
  inputHash:packet.hash,requestKey:'ai-opportunity:'+packet.hash,promptVersion:'strategy-gpt-context/v1',reviews:[review]};
 const finish=(await row(db,'select finish_strategy_gpt_context($1,$2,$3,$4,null) result',[claim.run.id,claim.run.claim_token,paid.generation_id,JSON.stringify(response)])).result;
 assert.equal(finish.state,'COMPLETE',JSON.stringify(finish));
 return {run:{...claim.run,input:packet.input,response,input_hash:packet.hash},response,review,claim,paid};
}
export async function recordCandidate(db:PGlite,packet:Awaited<ReturnType<typeof strategyPacket>>,context?:Awaited<ReturnType<typeof completeContext>>,options:{decision?:string;reason?:string;admission?:any}={}){
 return (await row(db,'select record_strategy_gpt_candidate($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',[
  packet.candidate.id,await strategyCandidateHash(packet.candidate),JSON.stringify(packet.candidate),canonicalAiValue(packet.candidate),JSON.stringify(packet.observation),canonicalAiValue(packet.observation),
  JSON.stringify(options.admission??packet.admission),context?.run.id??null,options.decision??context?.review.decision??'HOLD',options.reason??context?.review.reason??'STRATEGY_CONTEXT_MISSING'])).result;
}
export async function planPacket(packet:Awaited<ReturnType<typeof strategyPacket>>,context:Awaited<ReturnType<typeof completeContext>>,createdAt=now){
 const plan=await strategyOpportunityPlan(packet.candidate,packet.observation,packet.admission,context.run as any,context.review,packet.program,packet.catalog,createdAt);
 const state=initialAiOpportunityState(plan,packet.book,createdAt);
 const event={id:plan.id+':ACTIVE:'+packet.book.at,opportunityId:plan.id,planHash:plan.provenance.planHash,type:'ACTIVE',at:new Date(packet.book.at).toISOString(),price:state.entryPrice,reason:'Observed strategy and current paid context approved with quoted costs.',stateVersion:1};
 const unsigned=structuredClone(plan);unsigned.provenance.planHash='';
 return {plan,state,event,canonical:canonicalAiValue(unsigned)};
}
export async function admit(db:PGlite,candidateKey:string,p:Awaited<ReturnType<typeof planPacket>>){
 return (await row(db,'select admit_strategy_gpt_opportunity($1,$2,$3,$4,$5) result',[candidateKey,JSON.stringify(p.plan),p.canonical,JSON.stringify(p.state),JSON.stringify(p.event)])).result;
}
