import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createAiExecutionDatabase,owner,other} from './authority.database.fixtures.ts';
import {authorizationFixture,NOW,OBSERVED} from '../aiPolicy/authorization.fixtures.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {CFT_BYBIT_PROGRAM,buildCftBybitProgramSetup,cryptoPropProgramMatchesProvider} from '../../supabase/functions/_shared/crypto-prop-program-binding.ts';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {deriveAccountObjectiveEvidence} from '../../supabase/functions/_shared/account-objective-evidence.ts';

const BASE='2026-12-01T00:00:00.000Z';
async function row(db:PGlite,sql:string,args:unknown[]=[]):Promise<any>{return (await db.query(sql,args)).rows[0];}
async function database(){
 const db=await createAiExecutionDatabase({now:BASE});
 try{
  await db.exec(await readFile('supabase/migrations/20261213152000_cft_bybit_programme.sql','utf8'));
  const functions=await db.query<{definition:string}>("select pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.proname<>'fixture_ai_now'");
  for(const f of functions.rows){const timed=f.definition.replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()');if(timed!==f.definition)await db.exec(timed);}
  return db;
 }catch(error){await db.close();throw error;}
}
async function account(db:PGlite,id:string=crypto.randomUUID(),customer=owner){
 await db.query('insert into auth.users values($1) on conflict do nothing',[customer]);
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_overrides,account_mode,enabled,execution_enabled,monitor_enabled,runtime_control,provider_health) values($1,$2,'native-cft','native-cft','bybit','demo','cft-vault-ref',fixture_ai_now(),'bybit-personal','opaque-before','{}','PERSONAL',true,false,true,'PAUSE_NEW_ENTRIES','healthy')",[id,customer]);
 const a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
 const wallet={flat_verified:true,positions:[],open_orders:[],wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:'10000',equity:'10000',usdValue:'9900',unrealisedPnl:'0',borrowAmount:'0',spotBorrow:'0',bonus:'0'}]}]},account_wallet_balance:9900,account_equity:9900,account_currency:'USD'};
 await db.query("insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,environment,monitor_status) values($1,'bybit',$2,$3,$4,fixture_ai_now(),$5,'demo','healthy')",[customer,a.account_id,a.execution_instance_id,a.credential_ref,JSON.stringify(wallet)]);
 return a;
}
async function configure(db:PGlite,a:any,phase:'PHASE_1'|'PHASE_2'|'FUNDED'){
 const setup=buildCftBybitProgramSetup(a,phase,10000);
 return (await row(db,'select admin_set_ai_exchange_prop_program($1,$2,$3,$4,$5) result',[owner,a.customer_id,a.id,a.policy_overrides.ai_execution.version,JSON.stringify(setup)])).result;
}
async function confirm(db:PGlite,id:string,phase:'PHASE_1'|'PHASE_2'|'FUNDED'){
 let a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
 const terms={schema:'ai-execution-program-terms/v1',sourceReference:'https://example.test/purchased-cft-bybit-contract',profileRevision:a.policy_overrides.approved_prop_rules.profile_revision,phase,
  dailyLossPct:5,totalLossPct:10,targetPct:phase==='FUNDED'?null:phase==='PHASE_1'?8:5,minimumTradingDays:3,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,
  dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:0,dailyLossBasis:'RESET_BALANCE',newsTradingAllowed:true,weekendHoldingAllowed:true,
  accountId:a.id,customerId:a.customer_id,policyVersion:a.policy_version,accountCurrency:'USDT',verifiedBy:owner,verifiedAt:BASE};
 const policy={...a.policy_overrides.ai_execution,version:a.policy_overrides.ai_execution.version+1,program_terms:terms};
 await db.query('select admin_set_ai_execution_controls($1,$2,$3,$4,$5)',[owner,a.customer_id,a.id,policy.version-1,JSON.stringify(policy)]);
 const setup={reviewed:true,reference:'https://example.test/provider-statement',phase,program_id:CFT_BYBIT_PROGRAM,program_version:terms.profileRevision,baseline_credit_amount:0};
 // Direct service calls still cannot confirm a programme with an unspecified clock.
 await db.query("update connected_execution_accounts set policy_overrides=policy_overrides #- '{ai_execution,program_terms,dailyResetUtcMinutes}' where id=$1",[id]);
 await assert.rejects(db.query('select admin_confirm_ai_execution_baseline($1,$2,$3,$4,$5)',[owner,a.customer_id,a.id,policy.version,JSON.stringify(setup)]),/OFFICIAL_PROGRAM_TERMS_REQUIRED/);
 await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{ai_execution,program_terms}',$2) where id=$1",[id,JSON.stringify(terms)]);
 const receipt=(await row(db,'select admin_confirm_ai_execution_baseline($1,$2,$3,$4,$5) result',[owner,a.customer_id,a.id,policy.version,JSON.stringify(setup)])).result;
 assert.equal(receipt.state,'SAVED_PAUSED');
 a=await row(db,'select * from connected_execution_accounts where id=$1',[id]);
 return {a,receipt,terms};
}

test('CFT Bybit configure binds the actual Bybit Prop Brain and original baseline in every purchased two-step stage',async()=>{
 const db=await database();try{
  for(const phase of ['PHASE_1','PHASE_2','FUNDED'] as const){
   const a=await account(db),configured=await configure(db,a,phase);assert.equal(configured.state,'SAVED_PAUSED');assert.equal(configured.ai_version,2);
   const saved=await row(db,'select * from connected_execution_accounts where id=$1',[a.id]),rules=saved.policy_overrides.approved_prop_rules;
   assert.equal(saved.account_mode,phase==='FUNDED'?'PROP_FUNDED':'PROP_EVALUATION');assert.equal(saved.policy_overrides.ai_execution.enabled,false);assert.equal(saved.execution_enabled,false);
   assert.equal(saved.policy_overrides.policy_configuration.maxConcurrentPositions,2);assert.equal(rules.adapter,'BYBIT_API');assert.equal(rules.bundle,'AI_EXCHANGE_CRYPTO_PROP');
   assert.equal(rules.risk_per_trade_pct,undefined);assert.equal(rules.performance,undefined);assert.equal(rules.strategies,undefined);
   assert.equal(cryptoPropProgramMatchesProvider(rules,'BYBIT'),true);assert.equal(cryptoPropProgramMatchesProvider(rules,'MT5_PROP'),false);
   const b=await confirm(db,a.id,phase);assert.equal(b.a.policy_overrides.provider_phase_confirmation.program_id,CFT_BYBIT_PROGRAM);
   assert.equal(b.a.policy_overrides.provider_phase_confirmation.phase,phase);assert.equal(b.a.policy_overrides.ai_execution.enabled,false);
   const tracking=await row(db,'select * from account_observed_risk_tracking where execution_account_id=$1',[a.id]);assert.equal(Number(tracking.initial_balance),10000);assert.equal(tracking.currency,'USDT');
  }
 }finally{await db.close();}
});

test('programme configuration rejects stale, unowned, non-admin and unsettled requests without rebinding historical CFD accounts',async()=>{
 const db=await database();try{
  const a=await account(db),setup=JSON.stringify(buildCftBybitProgramSetup(a,'PHASE_1',10000));
  const call=(actor=owner,customer=owner,version=1)=>db.query('select admin_set_ai_exchange_prop_program($1,$2,$3,$4,$5)',[actor,customer,a.id,version,setup]);
  await assert.rejects(call(other),/ADMIN_REQUIRED/);await assert.rejects(call(owner,other),/OWNERSHIP_REQUIRED/);await assert.rejects(call(owner,owner,0),/VERSION_CONFLICT/);
  for(const role of ['anon','authenticated'])assert.equal((await row(db,"select has_function_privilege($1,'public.admin_set_ai_exchange_prop_program(uuid,uuid,uuid,integer,jsonb)','EXECUTE') allowed",[role])).allowed,false);
  await db.query("update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{flat_verified}','false')");await assert.rejects(call(),/CURRENT_FLAT_NATIVE_BASELINE_REQUIRED/);
  await db.query("update execution_account_runtime_proof set account_state=jsonb_set(account_state,'{flat_verified}','true')");
  await db.query("update connected_execution_accounts set provider='MT5_PROP' where id=$1",[a.id]);await assert.rejects(call(),/AI_CFT_BYBIT_PROVIDER_REQUIRED/);
  const mt5={...a,provider:'MT5_PROP'};for(const name of ['CFT_2STEP','BRIGHT_2STEP']){const r=buildCell47AccountSelection(mt5,name as any,'PHASE_1',10000);assert.equal(cryptoPropProgramMatchesProvider(r,'MT5_PROP'),true);assert.equal(cryptoPropProgramMatchesProvider(r,'BYBIT'),false);}
  assert.throws(()=>buildCell47AccountSelection(a,'CFT_2STEP','PHASE_1',10000),/PROVIDER_MISMATCH/);
  assert.equal((await row(db,'select policy_overrides from connected_execution_accounts where id=$1',[a.id])).policy_overrides.approved_prop_rules,undefined);
 }finally{await db.close();}
});

test('actual saved CFT programme passes native-objective admission and full Bybit authorization; missing reset proof cannot produce an order',async()=>{
 const db=await database();try{
  const f=await authorizationFixture('BYBIT','crypto','PHASE_1'),e=f.evidence,o=e.ai_evidence.objective;
  const a=await account(db,e.account.id,e.account.customer_id);await configure(db,a,'PHASE_1');const saved=await confirm(db,a.id,'PHASE_1');
  const ownerPolicy={...saved.a.policy_overrides.ai_execution,version:saved.a.policy_overrides.ai_execution.version+1,enabled:true,source_mappings:e.account.policy_overrides.ai_execution.source_mappings};
  await db.query('select admin_set_ai_execution_controls($1,$2,$3,$4,$5)',[owner,a.customer_id,a.id,ownerPolicy.version-1,JSON.stringify(ownerPolicy)]);
  Object.assign(e.account,{account_id:saved.a.account_id,provider_account_identity:saved.a.provider_account_identity,policy_overrides:{...saved.a.policy_overrides,ai_execution:ownerPolicy}});o.policy=ownerPolicy;
  for(const scope of [o.scope,o.phase.scope,o.ledger.scope,o.risk.scope]){scope.aiSourceVersion=ownerPolicy.version;scope.providerAccountIdentity=saved.a.provider_account_identity;}
  o.program={approvedRules:saved.a.policy_overrides.approved_prop_rules,approvalReceiptId:'configured:'+saved.terms.profileRevision,approvedBy:owner,approvedAt:BASE,programTerms:saved.terms};
  o.phase.programId=CFT_BYBIT_PROGRAM;o.phase.profileRevision=saved.terms.profileRevision;
  const day={schema:'ai-exchange-prop-day-evidence/v1',programId:CFT_BYBIT_PROGRAM,scope:{executionAccountId:a.id,customerId:a.customer_id,provider:'BYBIT',environment:'DEMO',providerAccountId:a.account_id,providerAccountIdentity:o.scope.providerAccountIdentity,executionInstanceId:a.execution_instance_id,credentialRef:a.credential_ref,accountPolicyVersion:saved.a.policy_version,baselineId:'evaluation:PHASE_1:'+Date.parse(BASE),baselineAt:BASE,baselineBalance:10000,currency:'USDT'},archiveId:'native-archive-cft',archiveVersion:4,receiptId:'wallet-reconciled-4',observedAt:OBSERVED,sourceReference:saved.terms.sourceReference,profileRevision:saved.terms.profileRevision,programInitialBalance:10000,dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:0,dailyLossBasis:'RESET_BALANCE',dailyLossPct:5,resetAt:'2026-12-14T00:05:00.000Z',resetBalance:10000,balance:10000,cashChangeSinceReset:0,dailyFloorAmount:9500,providerDayAtStart:'2026-12-01',providerDayAtObservation:'2026-12-14',entryDayIds:o.ledger.entryDayIds,qualifyingDayIds:o.ledger.qualifyingDayIds,tradingDayBasis:'ENTRY_DAY'};
  o.risk.exchangePropDay=day;o.ledger.receiptId='native-archive:'+day.archiveId+':'+day.archiveVersion+':'+day.receiptId;
  assert.equal(deriveAccountObjectiveEvidence(o,NOW).state,'VERIFIED');
  let committed:any=null;const adapter={rpc:async(name:string,args:any)=>{if(name==='load_production_account_authorization_input')return {data:structuredClone(e)};if(name==='commit_production_account_authorization'){committed=args;return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}throw Error('UNEXPECTED_RPC:'+name);}};
  const authorize=()=>authorizeCanonicalAccountSignal(adapter,{customerId:e.account.customer_id,accountId:e.account.id,signalId:e.signal.id,idempotencyKey:'cft-bybit-fixture'},NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  await authorize();assert.ok(['ALLOW','REDUCE'].includes(committed.p_decision.decision),JSON.stringify(committed.p_decision.reasonCodes));assert.equal(committed.p_execution_plan.ai_management.planHash,f.plan.provenance.planHash);assert.equal(committed.p_execution_plan.provider,'BYBIT');
  delete o.risk.exchangePropDay;await authorize();assert.equal(committed.p_decision.decision,'BLOCK');assert.equal(committed.p_execution_plan,null);
 }finally{await db.close();}
});
