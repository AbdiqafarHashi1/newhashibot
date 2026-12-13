import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from '../operations/support/accountSchema.mjs';
import {parseAiNativeLedgerArchive,type AiNativeLedgerEvent} from '../../supabase/functions/_shared/ai-native-ledger-archive.ts';
import {parseAiExchangePropDayEvidence} from '../../supabase/functions/_shared/ai-exchange-prop-day-evidence.ts';
import type {AccountObjectiveProgramTerms} from '../../supabase/functions/_shared/account-objective-evidence.ts';

const OWNER='11111111-1111-4111-8111-111111111111',NOW='2030-01-03T00:04:00.000Z',BASELINE='2030-01-01T00:00:00.000Z';
const iso=(v:number)=>new Date(v).toISOString();
async function row(db:PGlite,sql:string,args:unknown[]=[]):Promise<any>{return (await db.query(sql,args)).rows[0];}
const cash=(id:string,at:string,amount:number,deposit=false):AiNativeLedgerEvent=>({kind:'CASH',nativeId:id,occurredAt:at,classification:deposit?'DEPOSIT':'TRADING',amount,entry:false,
 payload:{id,type:deposit?'TRANSFER_IN':'TRADE',change:String(amount),currency:'USDT',cashFlow:String(deposit?amount:amount+1),funding:'',fee:deposit?'':'1',transactionTime:String(Date.parse(at))}});
const entry=(id:string,at:string):AiNativeLedgerEvent=>({kind:'EXECUTION',nativeId:id,occurredAt:at,classification:'EXECUTION',amount:0,entry:true,
 payload:{execId:id,symbol:'BTCUSDT',execQty:'0.01',execTime:String(Date.parse(at)),execType:'Trade',closedSize:'0'}});

/** Real native event validation, wallet reconciliation, exact scope and the new
 * read-only day projection. Only the clock and provider transport are fixtures. */
async function fixture(baseline=BASELINE){
 const db=new PGlite();try{
  await db.exec(accountSchema);
  await db.exec('alter table execution_account_runtime_proof add execution_scope_key text primary key,add environment text,add monitor_status text;');
  const measured=await readFile('supabase/migrations/20261017014250_measured_execution_lineage.sql','utf8');
  await db.exec(measured.slice(measured.indexOf('create table public.account_observed_risk_tracking'),measured.indexOf('create function public.track_current_provider_risk')));
  const cycles=await readFile('supabase/migrations/20261113140000_prop_funded_profit_cutoff.sql','utf8');
  await db.exec(cycles.slice(cycles.indexOf('create table public.prop_profit_cycles'),cycles.indexOf('create function public.observe_prop_profit_cutoff')));
  await db.exec('alter table prop_profit_cycles add baseline_observed_at timestamptz;');
  const hyro=await readFile('supabase/migrations/20261212151000_hyro_instant_evidence_cycles.sql','utf8');
  await db.exec(hyro.slice(0,hyro.indexOf('create function public.hyro_instant_rules_valid')).replace(/^begin;\s*/,''));
  for(const name of ['20261213140000_ai_native_ledger_archive.sql','20261213152500_ai_exchange_prop_day_evidence.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
  await db.exec("create function fixture_exchange_day_now() returns timestamptz language sql as $$select current_setting('fixture.day.now')::timestamptz$$;");
  const functions=await db.query<{definition:string}>("select pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and (p.proname like 'ai_native_ledger_%' or p.proname='ai_exchange_prop_daily_evidence')");
  for(const f of functions.rows)await db.exec(f.definition.replace(/\bclock_timestamp\(\)/g,'fixture_exchange_day_now()'));
  await db.query("select set_config('fixture.day.now',$1,false)",[NOW]);
  const id=crypto.randomUUID(),instance=crypto.randomUUID(),native='native-'+id,credential='credential-'+id;
  const scope={executionAccountId:id,customerId:OWNER,provider:'BYBIT' as const,environment:'DEMO' as const,providerAccountId:native,providerAccountIdentity:native,executionInstanceId:instance,credentialRef:credential,accountPolicyVersion:'opaque-v9',baselineId:'evaluation:PHASE_1:'+Date.parse(baseline),baselineAt:baseline,baselineBalance:10000,currency:'USDT' as const};
  const terms:AccountObjectiveProgramTerms={schema:'ai-execution-program-terms/v1',sourceReference:'https://example.test/purchased-cft-bybit-contract',profileRevision:'fixture-v1',phase:'PHASE_1',dailyLossPct:5,totalLossPct:10,targetPct:8,minimumTradingDays:3,tradingDayBasis:'ENTRY_DAY',profitableDayMinimumPct:null,newsTradingAllowed:true,weekendHoldingAllowed:true,accountId:id,customerId:OWNER,policyVersion:scope.accountPolicyVersion,accountCurrency:'USDT',verifiedBy:OWNER,verifiedAt:baseline,dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:0,dailyLossBasis:'RESET_BALANCE'};
  const rules={schema_version:'ai-crypto-prop-account-rules/v1',bundle:'AI_EXCHANGE_CRYPTO_PROP',firm_profile:'CFT_BYBIT_2STEP',adapter:'BYBIT_API',source_policy:'AI_ONLY',execution_account_id:id,customer_id:OWNER,policy_version:scope.accountPolicyVersion,account_stage:'PHASE_1',profile_revision:terms.profileRevision,initial_balance:10000};
  const policy={ai_execution:{source:'AI_ONLY',market:'crypto',enabled:false,program_terms:terms},approved_prop_rules:rules,provider_phase_confirmation:{verified:true}};
  await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,execution_instance_id,policy_version,policy_overrides,account_mode) values($1,$2,$3,$3,'bybit','demo',$4,$5,$6,$7,'PROP_EVALUATION')",[id,OWNER,native,credential,instance,scope.accountPolicyVersion,JSON.stringify(policy)]);
  await db.query("insert into account_observed_risk_tracking(execution_account_id,customer_id,currency,initial_balance,inception_at,total_peak_equity,tracking_day,daily_starting_balance,daily_peak_equity,last_balance,last_equity,last_observed_at,source_reference,continuity_state) values($1,$2,'USDT',10000,$3,10000,'2030-01-03',10000,10000,10000,10000,$4,'fixture','OBSERVED')",[id,OWNER,baseline,NOW]);
  const proofId=[OWNER,'bybit',native,instance].join(':');
  const wallet=(balance:number)=>({wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:String(balance),equity:String(balance),bonus:'0'}]}]}});
  const state={now:NOW,balance:10000,events:[] as AiNativeLedgerEvent[],archive:null as any};
  await db.query("insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,execution_scope_key,environment,monitor_status) values($1,'bybit',$2,$3,$4,$5,$6,$7,'demo','healthy')",[OWNER,native,instance,credential,NOW,JSON.stringify(wallet(state.balance)),proofId]);
  const append=async(events:AiNativeLedgerEvent[],through=state.now)=>{
   const prior=state.archive;state.events.push(...events);state.balance+=events.filter(e=>e.kind==='CASH'&&Date.parse(e.occurredAt)>Date.parse(baseline)).reduce((sum,e)=>sum+e.amount,0);state.now=through;
   await db.query("select set_config('fixture.day.now',$1,false)",[through]);
   await db.query('update execution_account_runtime_proof set observed_at=$2,account_state=$3 where execution_scope_key=$1',[proofId,through,JSON.stringify(wallet(state.balance))]);
   await db.query('select ai_native_ledger_append($1,$2,$3)',[JSON.stringify(scope),prior?.version??0,JSON.stringify({from:prior?.through??baseline,through,observedAt:through,proofId,transactionsComplete:true,executionsComplete:true,events})]);
   const raw=(await row(db,'select ai_native_ledger_read($1) result',[JSON.stringify(scope)])).result;
   state.archive=parseAiNativeLedgerArchive(raw,scope);assert.equal(state.archive.state,'READY');
  };
  await append([
   cash('before-midnight','2030-01-01T23:59:00.000Z',100),cash('before-reset','2030-01-02T00:02:00.000Z',-20),
   cash('deposit-after-reset','2030-01-02T12:00:00.000Z',500,true),cash('loss-before-next-reset','2030-01-03T00:01:00.000Z',-30),
   entry('entry-before-midnight','2030-01-02T23:59:00.000Z'),entry('entry-after-midnight','2030-01-03T00:01:00.000Z'),
  ].filter(e=>Date.parse(e.occurredAt)>Date.parse(baseline)));
  const input=()=>({...scope,archiveId:state.archive.archiveId,archiveVersion:state.archive.version,observedAt:state.now});
  const read=async(patch:Record<string,unknown>={})=>(await row(db,'select ai_exchange_prop_daily_evidence($1) result',[JSON.stringify({...input(),...patch})])).result;
  const expected=()=>({scope,archive:state.archive,terms,programInitialBalance:10000,now:Date.parse(state.now)});
  const setTerms=async(patch:Partial<AccountObjectiveProgramTerms>)=>{Object.assign(terms,patch);await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{ai_execution,program_terms}',$2) where id=$1",[id,JSON.stringify(terms)]);};
  return {db,scope,state,terms,input,read,expected,append,setTerms};
 }catch(error){await db.close();throw error;}
}

test('exact 00:05 loss reset reconstructs native balance including deposits, without new saved history',async()=>{
 const x=await fixture();try{
  const before=await row(x.db,'select (select count(*) from ai_native_ledger_events) events,(select count(*) from ai_native_ledger_intervals) intervals');
  const v=parseAiExchangePropDayEvidence(await x.read(),x.expected());
  assert.equal(Date.parse(v.resetAt),Date.parse('2030-01-02T00:05:00Z'));assert.equal(v.resetBalance,10080);assert.equal(v.balance,10550);assert.equal(v.cashChangeSinceReset,470);assert.equal(v.dailyFloorAmount,9576);
  assert.equal(v.providerDayAtObservation,'2030-01-03');assert.deepEqual(v.entryDayIds,['2030-01-02','2030-01-03']);
  await x.read();assert.deepEqual(await row(x.db,'select (select count(*) from ai_native_ledger_events) events,(select count(*) from ai_native_ledger_intervals) intervals'),before);
 }finally{await x.db.close();}
});

test('crossing 00:05 changes the reset balance exactly while initial-balance and reset-balance loss bases differ',async()=>{
 const x=await fixture();try{
  await x.setTerms({dailyLossBasis:'INITIAL_BALANCE'});assert.equal(parseAiExchangePropDayEvidence(await x.read(),x.expected()).dailyFloorAmount,9580);
  await x.setTerms({dailyLossBasis:'RESET_BALANCE'});
  await x.append([cash('after-reset','2030-01-03T00:05:01.000Z',-50)],'2030-01-03T00:06:00.000Z');
  const v=parseAiExchangePropDayEvidence(await x.read(),x.expected());assert.equal(Date.parse(v.resetAt),Date.parse('2030-01-03T00:05:00Z'));assert.equal(v.resetBalance,10550);assert.equal(v.balance,10500);assert.equal(v.dailyFloorAmount,10022.5);
 }finally{await x.db.close();}
});

test('qualifying day boundary is independently verified and deposits never become profitable trading days',async()=>{
 const x=await fixture();try{
  await x.setTerms({tradingDayResetUtcMinutes:5});const shifted=parseAiExchangePropDayEvidence(await x.read(),x.expected());
  assert.equal(shifted.providerDayAtObservation,'2030-01-02');assert.deepEqual(shifted.entryDayIds,['2030-01-02']);
  await x.setTerms({tradingDayBasis:'PROFITABLE_DAY',profitableDayMinimumPct:0.1});const profit=parseAiExchangePropDayEvidence(await x.read(),x.expected());
  assert.deepEqual(profit.qualifyingDayIds,['2030-01-01']);assert.equal(profit.resetBalance,10080);
 }finally{await x.db.close();}
});

test('service authority, exact account/revision and reconciled fresh archive are required',async()=>{
 const x=await fixture();try{
  for(const role of ['anon','authenticated'])assert.equal((await row(x.db,"select has_function_privilege($1,'public.ai_exchange_prop_daily_evidence(jsonb)','EXECUTE') allowed",[role])).allowed,false);
  for(const patch of [{customerId:crypto.randomUUID()},{executionAccountId:crypto.randomUUID()},{accountPolicyVersion:'old'},{credentialRef:'foreign'},{archiveId:crypto.randomUUID()},{archiveVersion:0},{observedAt:iso(Date.parse(NOW)-1)}])await assert.rejects(x.read(patch));
  await x.db.query("select set_config('request.jwt.claim.role','authenticated',false)");await assert.rejects(x.read(),/SERVICE_ROLE_REQUIRED/);
  await x.db.query("select set_config('request.jwt.claim.role','service_role',false)");
  await x.db.query('update ai_native_ledger_archives set reconciliation_required=true');await assert.rejects(x.read(),/CURRENT_RECONCILED_ARCHIVE_REQUIRED/);
  await x.db.query('update ai_native_ledger_archives set reconciliation_required=false');
  await x.db.query("select set_config('fixture.day.now',$1,false)",[iso(Date.parse(NOW)+61_000)]);await assert.rejects(x.read(),/CURRENT_RECONCILED_ARCHIVE_REQUIRED/);
 }finally{await x.db.close();}
});

test('uncovered reset history and missing reset terms cannot inherit a guessed midnight balance',async()=>{
 const x=await fixture('2030-01-02T01:00:00.000Z');try{await assert.rejects(x.read(),/RESET_HISTORY_REQUIRED/);}finally{await x.db.close();}
 const y=await fixture();try{
  await y.db.query("update connected_execution_accounts set policy_overrides=policy_overrides #- '{ai_execution,program_terms,dailyResetUtcMinutes}'");
  await assert.rejects(y.read(),/DAY_TERMS_REQUIRED/);
 }finally{await y.db.close();}
});

test('runtime parser rejects altered floors, scope, cash arithmetic, day boundaries and stale receipts',async()=>{
 const x=await fixture();try{
  const value=await x.read();assert.doesNotThrow(()=>parseAiExchangePropDayEvidence(value,x.expected()));
  const altered=[{dailyFloorAmount:value.dailyFloorAmount-1},{resetBalance:value.resetBalance+1},{balance:value.balance+1},{cashChangeSinceReset:value.cashChangeSinceReset-500},
   {dailyResetUtcMinutes:0},{tradingDayResetUtcMinutes:5},{archiveVersion:value.archiveVersion+1},{scope:{...value.scope,credentialRef:'wrong'}},
   {providerDayAtObservation:'2030-01-02'},{entryDayIds:['2030-01-03','2030-01-02']},{sourceReference:'https://example.test/other'}];
  for(const patch of altered)assert.throws(()=>parseAiExchangePropDayEvidence({...value,...patch},x.expected()),/DAY_EVIDENCE_REQUIRED/);
  assert.throws(()=>parseAiExchangePropDayEvidence(value,{...x.expected(),now:Date.parse(NOW)+61_000}),/DAY_EVIDENCE_REQUIRED/);
 }finally{await x.db.close();}
});
