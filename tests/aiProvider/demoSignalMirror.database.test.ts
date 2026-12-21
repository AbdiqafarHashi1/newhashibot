import {binanceDemoReserveBps} from '../../supabase/functions/_shared/binance-demo-sampling.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createStrategyDatabase,strategyPacket,completeContext,recordCandidate,planPacket,admit,row,now,owner,frozen} from '../aiPolicy/strategyGpt.database.fixtures.ts';
import {configuredProfileAccount} from './standardProfiles.database.fixtures.ts';
import {DEFAULT_BINANCE_PERSONAL_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {buildAiPersonalDemoCapitalLimits} from '../../supabase/functions/_shared/ai-personal-demo-risk.ts';
import {assertAiPolicyAccountScope} from '../../supabase/functions/_shared/ai-execution-account-policy.ts';
import {other} from './authority.database.fixtures.ts';
import {authorizationFixture,NOW,OBSERVED} from '../aiPolicy/authorization.fixtures.ts';
import {assessAiExecutionCapacity,resolveAiCapacityPolicy} from '../../supabase/functions/_shared/ai-execution-capacity.ts';
import {evaluatePersonalCapitalEnvelope} from '../../supabase/functions/_shared/personal-capital-envelope.ts';
import {SOURCE_AT} from '../aiPolicy/aiOpportunity.fixtures.ts';

async function database(){
 const db=await createStrategyDatabase();
 try{
  for(const file of ['20261218103000_ai_personal_demo_compound.sql','20261219004806_forex_weekend_entry_policy.sql','20261219004824_admin_demo_signal_mirror.sql','20261219005708_strategy_funding_horizon_reserve.sql','20261219050645_binance_testnet_signal_sampling.sql','20261219060000_owner_binance_testnet_capital.sql','20261220073400_binance_demo_funding_estimate.sql','20261221053000_binance_demo_funding_schedule.sql'])
   await db.exec(frozen(await readFile('supabase/migrations/'+file,'utf8')));
  return db;
 }catch(e){await db.close();throw e;}
}

test('private owner demo mirror projects only freshly published signals and preserves ordinary account isolation',async()=>{
 const db=await database();try{
  const id=await configuredProfileAccount(db),ordinary=await configuredProfileAccount(db);
  const configure=(actor=owner,version=1,enabled=true)=>row(db,'select configure_ai_demo_signal_mirror($1,$2,$3,$4,$5) result',[actor,id,enabled,version,'Owner approved all-published demo signal quality sampling']);
  await assert.rejects(configure(other),/ADMIN_REQUIRED/);
  await assert.rejects(configure(owner,2),/VERSION_CONFLICT/);
  for(const [key,value,restore]of [['environment','live','demo'],['provider','binance','bybit'],['account_mode','PROP_EVALUATION','PERSONAL']]){
   await db.query(`update connected_execution_accounts set ${key}=$2 where id=$1`,[id,value]);
   await assert.rejects(configure(),/SCOPE_REQUIRED/);
   await db.query(`update connected_execution_accounts set ${key}=$2 where id=$1`,[id,restore]);
  }
  const saved=await configure();assert.equal(saved.result.enabled,true);assert.equal(saved.result.scope.accountId,id);
  const status=(await row(db,'select admin_ai_demo_signal_mirror_status($1,$2) result',[owner,id])).result;
  assert.equal(status.enabled,true);assert.equal(status.entriesRunning,true);assert.equal(status.normalPortfolioPerformance,false);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await row(db,"select has_table_privilege($1,'hashibot_private.ai_demo_signal_mirrors','INSERT,UPDATE,SELECT') ok",[role])).ok,false);
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.configure_ai_demo_signal_mirror(uuid,uuid,boolean,integer,text)','EXECUTE') ok",[role])).ok,false);
  const packet=await strategyPacket(db),context=await completeContext(db,packet);
  await recordCandidate(db,packet,context);const p=await planPacket(packet,context);
  assert.equal((await admit(db,packet.candidate.id,p)).created,true);
  const project=()=>row(db,'select project_ai_opportunity_for_execution($1,$2) n',[p.plan.id,p.plan.provenance.planHash]);
  assert.equal((await project()).n,0,'unpublished candidates cannot create demo orders');
  await db.query('select publish_ai_opportunity_events($1)',[p.plan.id]);
  assert.equal((await project()).n,1);
  assert.equal((await project()).n,0,'duplicate projection never creates another job');
  const jobs=(await db.query('select execution_account_id from account_signal_authorization_jobs where signal_id=$1',[p.plan.id])).rows;
  assert.deepEqual(jobs,[{execution_account_id:id}]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[ordinary,p.plan.id])).ok,false);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[id,p.plan.id])).ok,true);
  // Exercise the real daily-entry trigger with a local insert harness. The
  // source/foreign-key admission is tested above; this isolates its day quota.
  await db.exec(`create temporary table fixture_sample_entries(customer_id uuid,execution_account_id uuid,signal_id uuid,decision_id text,state text);
   create trigger actual_slot after insert on fixture_sample_entries for each row execute function hashibot_private.ai_entry_slot();`);
  for(let i=0;i<6;i++)await db.query("insert into fixture_sample_entries values($1,$2,$3,$4,'RESERVED')",[owner,id,crypto.randomUUID(),'sample-'+i]);
  for(let i=0;i<3;i++)await db.query("insert into fixture_sample_entries values($1,$2,$3,$4,'RESERVED')",[owner,ordinary,crypto.randomUUID(),'ordinary-'+i]);
  await assert.rejects(db.query("insert into fixture_sample_entries values($1,$2,$3,'ordinary-4','RESERVED')",[owner,ordinary,crypto.randomUUID()]),/DAILY_LIMIT_OR_REPLAY/);
  await configure(owner,1,false);assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[id,p.plan.id])).ok,false);
  await configure();
  await db.query("update connected_execution_accounts set provider_account_identity='new-native-account' where id=$1",[id]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[id,p.plan.id])).ok,false,'changing provider identity revokes the mirror');
  await db.query('update connected_execution_accounts set provider_account_identity=$1 where id=$1',[id]);
  await db.query("select set_config('fixture.ai.now',$1,false)",[new Date(now+95000).toISOString()]);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[id,p.plan.id])).ok,false,'fresh policy cannot revive an expired publication quote');
 }finally{await db.close();}
});

test('SQL independently recomputes demo capacity and capital while preserving native and ordinary limits',async()=>{
 const db=await database();try{
  const id=await configuredProfileAccount(db),f=await authorizationFixture('BYBIT','crypto'),stamp=new Date(now).toISOString();
  const replacements:Record<string,string>={[f.evidence.account.id]:id,[f.evidence.account.customer_id]:owner,[f.evidence.account.policy_version]:'opaque-v7','actual-terminal-77':id,[OBSERVED]:stamp,[NOW]:stamp};
  const rewrite=(v:any):any=>typeof v==='string'?(replacements[v]??v):Array.isArray(v)?v.map(rewrite):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,value])=>[k,rewrite(value)])):v;
  const x=rewrite(f.evidence),pc=x.ai_evidence.personalCapital;
  x.policy.policy_id='account-policy';x.account.policy_overrides.base_policy=x.policy;
  const positions=['ETHUSDT','SOLUSDT','DOGEUSDT'].map((symbol,i)=>({ticket_or_id:'native-'+i,symbol,canonical_symbol:symbol,side:'BUY',quantity:1,entry_price:100,current_price:100,unrealized_pnl:0,open_risk_amount:100,open_risk_pct:1,notional_value:100,opened_at:stamp}));
  x.context.open_positions=positions;Object.assign(x.context.exposure,{active_position_count:3,total_open_risk_usd:300,total_open_risk_pct:3,positions_by_symbol:{ETHUSDT:1,SOLUSDT:1,DOGEUSDT:1}});
  Object.assign(pc.snapshot,{openRiskAmount:300,dailyLossUsedAmount:1000,activeOrReservedPositionCount:3});
  await db.query('update connected_execution_accounts set policy_overrides=$2 where id=$1',[id,JSON.stringify(x.account.policy_overrides)]);
  const native=await row(db,`insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference,ai_evidence)
   select customer_id,id,execution_instance_id,credential_ref,'BYBIT','BTCUSDT',fixture_ai_now(),$2,$3,$4,$5,0,'native-demo-sample-fixture',$6 from connected_execution_accounts where id=$1 returning id`,[id,JSON.stringify(x.context),JSON.stringify(x.contract),JSON.stringify(x.routing_policy),JSON.stringify(x.capabilities),JSON.stringify(x.ai_evidence)]);
  x.provider_evidence_id=native.id;
  const capacity=()=>row(db,"select ai_execution_capacity_state($1,'TP1_THEN_RUNNER') result",[JSON.stringify(x)]).then(v=>v.result);
  assert.equal((await capacity()).maximumPositions,2,'ordinary saved account cap stays2');
  const scope=(await row(db,'select configure_ai_demo_signal_mirror($1,$2,true,2,$3) result',[owner,id,'Owner approved all-published demo sampling'])).result.scope;
  x.ai_demo_signal_mirror=scope;x.ai_demo_signal_source_current=true;
  const current=await capacity();assert.equal(current.maximumPositions,4);assert.equal(current.availablePhysicalPositions,1);
  const cp=resolveAiCapacityPolicy(x.policy,{preset:'BALANCED',...x.account.policy_overrides.policy_configuration});
  const receipt=assessAiExecutionCapacity({accountId:id,customerId:owner,provider:'BYBIT',providerEvidenceId:native.id,symbol:'BTCUSDT',providerSymbol:'BTCUSDT',management:{kind:'TP1_THEN_RUNNER'},context:x.context,reservations:[],policy:{...cp,baseMaximum:4,presetMaximum:4,configuredMaximum:4,maximumPositions:4,portfolioRiskPct:4.5,correlatedRiskPct:4.5}});
  for(const [key,value]of Object.entries(current))if(!['totalOpenRiskAmount','portfolioRiskAmount','correlatedRiskAmount'].includes(key))assert.deepEqual((receipt as any)[key],value,key);
  pc.demoSignalSampling=scope;const envelope=evaluatePersonalCapitalEnvelope(pc,now);assert.equal(envelope.status,'PROPOSED');
  // Provider raw evidence does not contain authorization flags. Only the
  // separately minted admission receipt carries the private sample scope.
  delete pc.demoSignalSampling;
  const d:any={aiAdmission:{demoSignalSampling:scope,personalCapital:{budget:envelope.budget},capacity:receipt,capital:{maximumMarginAmount:10000,maximumLeverage:10}}};
  const guard=(decision=d)=>db.query('select hashibot_private.assert_ai_demo_sampling_commit($1,$2)',[JSON.stringify(x),JSON.stringify(decision)]);
  await guard();
  for(const mutate of [(v:any)=>v.aiAdmission.personalCapital.budget.newEntryRiskAmount=51,(v:any)=>v.aiAdmission.capital.maximumMarginAmount=10001,(v:any)=>v.aiAdmission.capital.maximumLeverage=11,(v:any)=>delete v.aiAdmission.capital.maximumLeverage,(v:any)=>v.aiAdmission.demoSignalSampling.customerId=other]){
   const forged=structuredClone(d);mutate(forged);await assert.rejects(guard(forged),/AI_DEMO_/);
  }
  await db.query('select configure_ai_demo_signal_mirror($1,$2,false,2,$3)',[owner,id,'Disable sampled test mode']);
  await assert.rejects(guard(),/AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED/);
  assert.equal((await capacity()).maximumPositions,2);
 }finally{await db.close();}
});

test('delayed strategy qualification retains its original 90-second publication deadline and tighter plan expiry',async()=>{
 for(const delay of [150000,270000]){
  const db=await database();try{
   const id=await configuredProfileAccount(db),ordinary=await configuredProfileAccount(db);
   const configure=(enabled:boolean)=>db.query('select configure_ai_demo_signal_mirror($1,$2,$3,1,$4)',[owner,id,enabled,'Owner approved delayed-source demo sample']);
   await configure(true);
   const early=await strategyPacket(db),context=await completeContext(db,early),admittedAt=SOURCE_AT+delay;
   const clock=(at:number)=>db.query("select set_config('fixture.ai.now',$1,false)",[new Date(at).toISOString()]);
   await clock(admittedAt);
   const packet=await strategyPacket(db,'BTCUSDT',admittedAt);
   await recordCandidate(db,packet,context);const p=await planPacket(packet,context,admittedAt);
   assert.equal(Date.parse(p.state.entryObservedAt!)-Date.parse(p.state.confirmedAt!),delay);
   assert.equal((await admit(db,packet.candidate.id,p)).created,true);
   await db.query('select publish_ai_opportunity_events($1)',[p.plan.id]);
   assert.equal((await row(db,'select project_ai_opportunity_for_execution($1,$2) n',[p.plan.id,p.plan.provenance.planHash])).n,1);
   const deadline=Math.min(admittedAt+90000,Date.parse(p.plan.expiresAt));
   const projected=await row(db,'select expires_at from ai_execution_signals where id=$1',[p.plan.id]);
   assert.equal(projected.expires_at.getTime(),deadline);
   const current=(account=id)=>row(db,'select ai_account_entry_current($1,$2) ok',[account,p.plan.id]).then(r=>r.ok);
   assert.equal(await current(),true,'a fresh publication may use a source candle older than 90 seconds');
   assert.equal(await current(ordinary),false,'ordinary account source authority remains unchanged');
   await configure(false);assert.equal(await current(),false,'revocation immediately closes admission');
   await configure(true);
   await clock(deadline-1);assert.equal(await current(),true);
   await clock(deadline);assert.equal(await current(),false,'neither fresh policy nor quote can extend the published entry deadline');
   await clock(admittedAt+90001);assert.equal(await current(),false,'the original admitted quote never becomes current again');
  }finally{await db.close();}
 }
});

test('Binance requires a separate owner approval and projects once per eligible exchange',async()=>{
 const db=await database();try{
  const time=Date.parse('2026-12-19T01:00:00Z'),iso=(t:number)=>new Date(time+t).toISOString();
  const funding={schema:'binance-testnet-funding/v1',symbol:'BTCUSDT',rate:0.0001,observedAt:iso(0),nextFundingAt:iso(3600000)};
  const reserve=async(bars:number,f=funding)=>Number((await row(db,'select hashibot_private.ai_binance_testnet_reserve($1,$2,$3) n',[
   JSON.stringify({market:'crypto',sourceSymbol:'BTCUSDT',timeframe:'5m',maxHoldBars:bars,source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},decision:{schema:'bybit-decision/v1',maxFundingBps:2}}),
   JSON.stringify({binanceFunding:f}),iso(0)])).n);
  assert.equal(await reserve(11),0);assert.equal(await reserve(12),2);
  const estimate=async(bars:number,rate=.0001,ceiling=30)=>Number((await row(db,
   'select hashibot_private.ai_binance_testnet_reserve($1,$2,$3) n',[
     JSON.stringify({origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:'LINKUSDT',timeframe:'15m',maxHoldBars:bars,
      source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},decision:{schema:'bybit-decision/v1',maxFundingBps:ceiling}}),
     JSON.stringify({binanceFunding:{...funding,symbol:'LINKUSDT',rate,nextFundingAt:iso(1715000)}}),iso(0)])).n);
  assert.equal(await estimate(1),0);
  assert.equal(await estimate(2),1);
  assert.equal(await estimate(16),4);
  assert.equal(await estimate(16,-.0001,4),4);
  assert.equal(await estimate(16,0),0);
  await assert.rejects(estimate(16,.0001,3),/FUNDING_CEILING/);
  await assert.rejects(reserve(36),/FUNDING_CEILING/);
  await assert.rejects(reserve(12,{...funding,observedAt:iso(-31000)}),/FUNDING_UNAVAILABLE/);
  // Recompute at both the TypeScript decision and private SQL claim boundary.
  const at=Date.parse('2026-12-21T05:00:04Z'),hour=3600000,next=Date.parse('2026-12-21T08:00:00Z');
  const plan:any={origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:'BTCUSDT',timeframe:'1h',maxHoldBars:48,
   source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},
   decision:{schema:'bybit-decision/v1',maxFundingBps:30}};
  const receipt={...funding,rate:-.0001,observedAt:new Date(at-500).toISOString(),nextFundingAt:new Date(next).toISOString()};
  const history={schema:'binance-testnet-settlements/v1',source:'https://demo-fapi.binance.com/fapi/v1/fundingRate',
   symbol:'BTCUSDT',readAtMs:at,lastTimeMs:next-8*hour+1,previousTimeMs:next-16*hour};
  const compare=async(expected:number|RegExp,settlements:unknown,changes={},otherPlan={})=>{
   const c={binanceFunding:{...receipt,settlements,...changes}} as any,p={...plan,...otherPlan};
   const ts=()=>binanceDemoReserveBps(p,c,at);
   const sql=async()=>Number((await row(db,'select hashibot_private.ai_binance_testnet_reserve($1,$2,$3) n',
    [JSON.stringify(p),JSON.stringify(c),new Date(at).toISOString()])).n);
   if(typeof expected==='number'){
    assert(Math.abs(ts()-expected)<1e-9);
    assert(Math.abs((await sql())-expected)<1e-9);
   }else{
    assert.throws(ts,expected);await assert.rejects(sql(),expected);
   }
  };
  await compare(6,history);
  await compare(9,history,{},{maxHoldBars:72});
  await compare(30,history,{rate:.0005});
  await compare(/CEILING/,history,{rate:.00051});
  await compare(/CEILING/,history,{},{origin:'OTHER'});
  await compare(30,history,{rate:.00005},{origin:'OTHER'});
  await compare(/UNAVAILABLE/,history,{observedAt:new Date(at-30001).toISOString()});
  await compare(/UNAVAILABLE/,history,{symbol:'ETHUSDT'});
  await compare(/UNAVAILABLE/,history,{},{maxHoldBars:73});
  await compare(/UNAVAILABLE/,history,{},{maxHoldBars:47.5});
  await compare(12,{...history,lastTimeMs:next-4*hour,previousTimeMs:next-8*hour});
  // A shorter schedule needs a correspondingly fresh upcoming payment.
  for(const hours of [1,2]){
   const upcoming=next-2*hour;
   await compare(24/hours,{...history,lastTimeMs:upcoming-hour*hours,previousTimeMs:upcoming-2*hour*hours},
    {rate:.00005,nextFundingAt:new Date(upcoming).toISOString()});
  }
  for(const bad of [undefined,null,{}, {...history,symbol:'ETHUSDT'},{...history,schema:'other'},
   {...history,source:'https://fapi.binance.com/fapi/v1/fundingRate'},{...history,readAtMs:at-30001},
   {...history,readAtMs:at+1},{...history,lastTimeMs:'invalid'},{...history,previousTimeMs:next-24*hour},
   {...history,lastTimeMs:history.lastTimeMs+1000},{...history,readAtMs:at-.5}]){
   await compare(/CEILING/,bad);
   await compare(23,bad,{rate:.00005}); // the legacy 46 hourly windows at 0.5 bp
  }
  const bybit=await configuredProfileAccount(db),binance=await configuredProfileAccount(db);
  const configure=(id:string,enabled=true)=>row(db,'select configure_ai_demo_signal_mirror($1,$2,$3,1,$4) result',[owner,id,enabled,'Approved for separate sandbox contract testing']);
  const status=(id:string)=>row(db,'select admin_ai_demo_signal_mirror_status($1,$2) result',[owner,id]);
  const monitor=async()=> (await db.query('select execution_account_id from binance_sampling_monitor_accounts()')).rows;
  await configure(bybit);await configure(binance);
  await db.query("update connected_execution_accounts set provider='binance',environment='testnet' where id=$1",[binance]);
  assert.equal((await status(binance)).result.enabled,false);
  assert.deepEqual(await monitor(),[]);
  const s=(await configure(binance)).result.scope;
  assert.equal(s.provider,'BINANCE');assert.equal(s.environment,'TESTNET');
  assert.deepEqual(await monitor(),[{execution_account_id:binance}]);
  const packet=await strategyPacket(db),ctx=await completeContext(db,packet);
  await recordCandidate(db,packet,ctx);const p=await planPacket(packet,ctx);
  assert.equal((await admit(db,packet.candidate.id,p)).created,true);
  const project=()=>row(db,'select project_ai_opportunity_for_execution($1,$2) n',[p.plan.id,p.plan.provenance.planHash]);
  assert.equal((await project()).n,0);
  await db.query('select publish_ai_opportunity_events($1)',[p.plan.id]);
  assert.equal((await project()).n,2);assert.equal((await project()).n,0);
  await configure(binance,false);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[binance,p.plan.id])).ok,false);
  assert.equal((await row(db,'select ai_account_entry_current($1,$2) ok',[bybit,p.plan.id])).ok,true);
  await configure(binance);
  await db.query("update connected_execution_accounts set environment='live' where id=$1",[binance]);
  assert.deepEqual(await monitor(),[]);
  assert.equal((await status(binance)).result.enabled,false);
  await assert.rejects(configure(binance),/SCOPE_REQUIRED/);
 }finally{await db.close();}
});

test('only separately approved owner testnet can use the 3% profile, with a verified Binance balance and separate assignment',async()=>{
 const db=await database();try{
  const id=await configuredProfileAccount(db,{running:false});
  const base=DEFAULT_BINANCE_PERSONAL_POLICY;
  await db.query(`update connected_execution_accounts set provider='binance',environment='testnet',policy_profile_id=$2,policy_version='1.0.0',
    policy_overrides=policy_overrides||$3::jsonb where id=$1`,[id,base.policy_id,JSON.stringify({base_policy:base,policy_configuration:{preset:'CONSERVATIVE',riskPerTradePct:.5,allowedStrategies:[]}})]);
  await db.query("insert into account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by) values($1,$2,'PERSONAL_BINANCE_CRYPTO','1.0.0',.5,array['AI_ORIGIN'],'FIXTURE_ORIGINAL',$1)",[owner,id]);
  await db.query(`insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status)
   select customer_id,provider,account_id,execution_instance_id,credential_ref,fixture_ai_now(),$2::jsonb,environment,'healthy' from connected_execution_accounts where id=$1`,[id,JSON.stringify({flat_verified:true,account_total_wallet_balance:5000,account_total_margin_balance:5000,provider_account_currency:'USDT'})]);
  const setup={reviewed:true,reference:'Owner approved separate sandbox test',baseline_credit_amount:0,risk_profile:'DEMO_AGGRESSIVE_COMPOUND_V1',personal_capital:buildAiPersonalDemoCapitalLimits(5000,50000)};
  const confirm=()=>row(db,'select admin_confirm_ai_execution_baseline($1,$1,$2,1,$3) result',[owner,id,JSON.stringify(setup)]);
  await assert.rejects(confirm(),/AI_BINANCE_TESTNET_APPROVAL_REQUIRED/);
  await db.query("select configure_ai_demo_signal_mirror($1,$2,true,1,'Separate owner testnet approval')",[owner,id]);
  await db.query("update connected_execution_accounts set environment='live' where id=$1",[id]);
  await assert.rejects(confirm(),/AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED/);
  await db.query("update connected_execution_accounts set environment='testnet' where id=$1",[id]);
  const {result}=await confirm();assert.equal(result.state,'SAVED_PAUSED');
  const a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
  const approval=result.policy.personal_capital;
  assert.equal(approval.scope.provider,'BINANCE');assert.equal(approval.scope.environment,'TESTNET');
  assert.equal(approval.baselineCashBalanceAmount,5000);assert.equal(approval.riskPerTradePct,3);
  assert.equal(a.execution_enabled,false);
  assert.doesNotThrow(()=>assertAiPolicyAccountScope(result.policy,a));
  assert.throws(()=>assertAiPolicyAccountScope(result.policy,{...a,environment:'live'}));
  const forged=structuredClone(result.policy);forged.personal_capital.approvedBy=other;
  assert.throws(()=>assertAiPolicyAccountScope(forged,a));
  const brain=await row(db,'select * from account_brain_assignments where execution_account_id=$1 and superseded_at is null',[id]);
  assert.equal(brain.brain_family,'PERSONAL_BINANCE_CRYPTO');assert.equal(Number(brain.risk_preference),3);
 }finally{await db.close();}
});
