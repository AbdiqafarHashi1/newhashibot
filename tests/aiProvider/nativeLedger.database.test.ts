import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from '../operations/support/accountSchema.mjs';

const OWNER='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
const DAY=86400000;
const iso=(value:number)=>new Date(value).toISOString();
type LedgerEvent={kind:'CASH'|'EXECUTION';nativeId:string;occurredAt:string;classification:'TRADING'|'DEPOSIT'|'WITHDRAWAL'|'ADJUSTMENT'|'EXECUTION';amount:number;entry:boolean;payload:Record<string,unknown>};
async function row<T=any>(db:PGlite,sql:string,args:unknown[]=[]):Promise<T>{return (await db.query<T>(sql,args)).rows[0];}
const nativeWallet=(provider:'BINANCE'|'BYBIT',balance:number)=>provider==='BINANCE'?{provider_account_currency:'USDT',account_total_wallet_balance:balance}:{wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:String(balance),equity:String(balance),bonus:'0'}]}]}};
const binanceCash=(id:string,at:string,type:string,amount:number,classification:LedgerEvent['classification']='TRADING'):LedgerEvent=>({kind:'CASH',nativeId:type+':'+id,occurredAt:at,classification,amount,entry:false,payload:{tranId:id,incomeType:type,income:String(amount),asset:'USDT',time:Date.parse(at)}});

/** The real archive migration runs over the existing account/proof schema. No
 * RPC, account ownership, cursor, or native event validation is replaced. */
async function fixture(provider:'BINANCE'|'BYBIT'='BINANCE',ageDays=provider==='BYBIT'?4:50){
 const db=new PGlite(),now=Date.now(),baselineAt=iso(now-ageDays*DAY),observedAt=iso(now-1000),environment=provider==='BINANCE'?'TESTNET':'DEMO';
 try{
  await db.exec(accountSchema);
  await db.exec(`alter table execution_account_runtime_proof add execution_scope_key text primary key,add environment text,add monitor_status text;`);
  const measured=await readFile('supabase/migrations/20261017014250_measured_execution_lineage.sql','utf8');
  await db.exec(measured.slice(measured.indexOf('create table public.account_observed_risk_tracking'),measured.indexOf('create function public.track_current_provider_risk')));
  const cycles=await readFile('supabase/migrations/20261113140000_prop_funded_profit_cutoff.sql','utf8');
  await db.exec(cycles.slice(cycles.indexOf('create table public.prop_profit_cycles'),cycles.indexOf('create function public.observe_prop_profit_cutoff')));
  await db.exec('alter table prop_profit_cycles add baseline_observed_at timestamptz;');
  const hyro=await readFile('supabase/migrations/20261212151000_hyro_instant_evidence_cycles.sql','utf8');
  await db.exec(hyro.slice(0,hyro.indexOf('create function public.hyro_instant_rules_valid')).replace(/^begin;\s*/,''));
  await db.exec(await readFile('supabase/migrations/20261213140000_ai_native_ledger_archive.sql','utf8'));
  const id=crypto.randomUUID(),instance=crypto.randomUUID(),baselineId=crypto.randomUUID(),native='fixture-native-'+id,credential='fixture-credential-'+id;
  const scope={executionAccountId:id,customerId:OWNER,provider,environment,providerAccountId:native,providerAccountIdentity:native,executionInstanceId:instance,credentialRef:credential,accountPolicyVersion:'opaque-v7',baselineId:'personal:'+baselineId,baselineAt,baselineBalance:10000,currency:'USDT'};
  const proofId=[OWNER,provider.toLowerCase(),native,instance].join(':');
  const policy={ai_execution:{source:'AI_ONLY',market:'crypto',enabled:false,personal_capital:{baselineId,baselineAt,baselineCashBalanceAmount:10000}},provider_credit_confirmation:{verified:true,execution_account_id:id,customer_id:OWNER,provider_account_identity:native,policy_version:scope.accountPolicyVersion,baseline_id:baselineId,baseline_at:baselineAt,baseline_credit_amount:0,source_reference:'fixture-native-credit',verified_by:OWNER,verified_at:baselineAt}};
  await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,execution_instance_id,policy_version,policy_overrides,account_mode,enabled,monitor_enabled,provider_health) values($1,$2,$3,$3,$4,$10,$5,$6,$7,$8,$9,'PERSONAL',true,true,'healthy')",[id,OWNER,native,provider.toLowerCase(),credential,observedAt,instance,scope.accountPolicyVersion,JSON.stringify(policy),environment.toLowerCase()]);
  await db.query("insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state,execution_scope_key,environment,monitor_status) values($1,$2,$3,$4,$5,$6,$9,$7,$8,'healthy')",[OWNER,provider.toLowerCase(),native,instance,credential,observedAt,proofId,environment.toLowerCase(),JSON.stringify(nativeWallet(provider,10000))]);
  const read=(s=scope)=>row(db,'select ai_native_ledger_read($1) result',[JSON.stringify(s)]).then(r=>r.result);
  const batch=(from:string,through:string,events:LedgerEvent[]=[])=>({from,through,observedAt,proofId,transactionsComplete:true,executionsComplete:true,events});
  const append=(version:number,value:ReturnType<typeof batch>,s=scope)=>row(db,'select ai_native_ledger_append($1,$2,$3) result',[JSON.stringify(s),version,JSON.stringify(value)]).then(r=>r.result);
  const wallet=(balance:number,at=observedAt)=>db.query('update execution_account_runtime_proof set observed_at=$2,account_state=$3 where execution_scope_key=$1',[proofId,at,JSON.stringify(nativeWallet(provider,balance))]);
  return {db,now,scope,proofId,observedAt,policy,read,batch,append,wallet};
 }catch(error){await db.close();throw error;}
}

test('native archive RPCs require service authority and exact current account, baseline and opaque policy scope',async()=>{
 const x=await fixture();try{
  for(const name of ['ai_native_ledger_read(jsonb)','ai_native_ledger_append(jsonb,integer,jsonb)'])for(const role of ['anon','authenticated'])
   assert.equal((await row(x.db,'select has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,'public.'+name])).allowed,false,name+' '+role);
  const missing=await x.read();assert.equal(missing.state,'MISSING');assert.equal(missing.version,0);assert.ok(missing.totals==null,'unread history is not verified zero');
  const invalid:Partial<typeof x.scope>[]=[
   {executionAccountId:crypto.randomUUID()},{customerId:OTHER},{provider:'BYBIT'},{environment:'LIVE'},
   {providerAccountId:'foreign-account'},{providerAccountIdentity:'foreign-native'},
   {executionInstanceId:crypto.randomUUID()},{credentialRef:'foreign-credential'},
   {accountPolicyVersion:'opaque-stale'},{baselineId:'personal:'+crypto.randomUUID()},
   {baselineAt:iso(Date.parse(x.scope.baselineAt)+1)},{baselineBalance:10001},{currency:'USD'},
  ];
  for(const patch of invalid)await assert.rejects(x.read({...x.scope,...patch}),JSON.stringify(patch));
  await x.db.query("select set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(x.read());await assert.rejects(x.append(0,x.batch(x.scope.baselineAt,x.scope.baselineAt)));
  await x.db.query("select set_config('request.jwt.claim.role','service_role',false)");
  assert.equal((await x.read()).state,'MISSING');
 }finally{await x.db.close();}
});

test('completed intervals advance atomically, stale writers and uncovered gaps leave the archive unchanged',async()=>{
 const x=await fixture();try{
  const end=iso(Date.parse(x.scope.baselineAt)+7*DAY),first=x.batch(x.scope.baselineAt,end);
  const initial=await x.append(0,first);assert.equal(initial.state,'APPENDED');assert.equal(initial.version,1);assert.equal(initial.eventCount,0);
  const saved=await x.read();assert.equal(saved.state,'PENDING','a retrieved prefix is not yet reconciled to the current native wallet');assert.equal(Date.parse(saved.through),Date.parse(end));
  const next=x.batch(end,iso(Date.parse(end)+DAY));
  await assert.rejects(x.append(0,next),'stale worker cannot overwrite newer coverage');
  await assert.rejects(x.append(1,{...next,from:iso(Date.parse(end)+1)}),'a one-millisecond gap is unproven history');
  await assert.rejects(x.append(1,{...next,transactionsComplete:false}));
  await assert.rejects(x.append(1,{...next,executionsComplete:false}));
  await assert.rejects(x.append(1,{...next,proofId:'foreign-native-proof'}));
  await assert.rejects(x.append(1,{...next,observedAt:iso(Date.parse(x.observedAt)-1)}));
  assert.deepEqual(await x.read(),saved,'failed append cannot partially advance its cursor or totals');
  const appended=await x.append(1,next);assert.equal(appended.version,2);assert.equal(appended.archiveId,saved.archiveId);
  assert.equal(Date.parse(appended.baselineAt),Date.parse(x.scope.baselineAt));assert.equal(Number(appended.baselineBalance),10000);
 }finally{await x.db.close();}
});

test('native IDs deduplicate boundary overlap while changed or newly late receipts cannot rewrite reconciled history',async()=>{
 const x=await fixture('BYBIT',10000/DAY);try{
  const firstEnd=iso(Date.parse(x.scope.baselineAt)+2000),secondEnd=iso(Date.parse(x.scope.baselineAt)+5000);
  const trade:LedgerEvent={kind:'CASH',nativeId:'trade-17',occurredAt:firstEnd,classification:'TRADING',amount:10,entry:false,payload:{id:'trade-17',type:'TRADE',change:'10',currency:'USDT',cashFlow:'11',funding:'',fee:'1',transactionTime:String(Date.parse(firstEnd))}};
  const entry:LedgerEvent={kind:'EXECUTION',nativeId:'fill-12',occurredAt:firstEnd,classification:'EXECUTION',amount:0,entry:true,payload:{execId:'fill-12',symbol:'BTCUSDT',execQty:'0.01',execTime:String(Date.parse(firstEnd)),execType:'Trade',closedSize:'0'}};
  await x.wallet(10010,firstEnd);
  const first=await x.append(0,{...x.batch(x.scope.baselineAt,firstEnd,[trade,entry]),observedAt:firstEnd});assert.equal(first.coverageState,'READY');
  const fee:LedgerEvent={kind:'CASH',nativeId:'fee-18',occurredAt:secondEnd,classification:'TRADING',amount:-1,entry:false,payload:{id:'fee-18',type:'TRADE',change:'-1',currency:'USDT',cashFlow:'0',funding:'',fee:'1',transactionTime:String(Date.parse(secondEnd))}};
  await x.wallet(10009,secondEnd);
  const result=await x.append(1,{...x.batch(iso(Date.parse(firstEnd)-1000),secondEnd,[trade,entry,fee]),observedAt:secondEnd});assert.equal(result.coverageState,'READY');
  assert.equal(result.eventCount,3,'identical overlap receipts are counted once');assert.equal(Number(result.totals.netRealizedTradingProfitAmount),9);
  const saved=await x.read(),nextEnd=iso(Date.parse(x.scope.baselineAt)+8000);await x.wallet(10009,nextEnd);
  await assert.rejects(x.append(2,{...x.batch(secondEnd,nextEnd,[{...fee,amount:-2,payload:{...fee.payload,change:'-2',fee:'2'}}]),observedAt:nextEnd}),/CONFLICTING_NATIVE_EVENT/);
  await assert.rejects(x.append(2,{...x.batch(secondEnd,nextEnd,[{...fee,payload:{...fee.payload,changedEvidence:true}}]),observedAt:nextEnd}),'same amount with changed native source is also immutable');
  const late={...trade,nativeId:'previously-unseen',occurredAt:iso(Date.parse(secondEnd)-500),payload:{...trade.payload,id:'previously-unseen',transactionTime:String(Date.parse(secondEnd)-500)}};
  await assert.rejects(x.append(2,{...x.batch(iso(Date.parse(secondEnd)-1000),nextEnd,[late]),observedAt:nextEnd}),/LATE_EVENT_RECONCILIATION_REQUIRED/);
  await assert.rejects(x.db.query("update ai_native_ledger_events set payload=payload||'{\"edited\":true}' where archive_id=$1",[saved.archiveId]),/RECEIPT_IMMUTABLE/);
  await assert.rejects(x.db.query('delete from ai_native_ledger_events where archive_id=$1',[saved.archiveId]),/RECEIPT_IMMUTABLE/);
  await assert.rejects(x.db.query("update ai_native_ledger_intervals set content_hash='rewritten' where archive_id=$1",[saved.archiveId]),/RECEIPT_IMMUTABLE/);
  await assert.rejects(x.db.query('delete from ai_native_ledger_intervals where archive_id=$1',[saved.archiveId]),/RECEIPT_IMMUTABLE/);
  assert.deepEqual(await x.read(),saved);
 }finally{await x.db.close();}
});

test('Bybit Demo survives an original 50-day baseline through regular archived tails and holds a missing provider-retention prefix',async()=>{
 const x=await fixture('BYBIT',50);try{
  const base=Date.parse(x.scope.baselineAt);
  await assert.rejects(x.append(0,x.batch(x.scope.baselineAt,iso(base+7*DAY))),/PROVIDER_PREFIX_UNAVAILABLE/);
  assert.equal((await x.read()).state,'MISSING','unavailable old history must not become empty verified history');
  // Simulate real recurring monitor receipts over those same fifty days. Only
  // time advances; account scope, native proof and actual archive SQL remain.
  await x.db.exec("create function fixture_native_ledger_now() returns timestamptz language sql as $$select current_setting('fixture.ledger.now')::timestamptz$$;");
  const functions=await x.db.query<{definition:string}>("select pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.proname like 'ai_native_ledger_%'");
  for(const f of functions.rows){const timed=f.definition.replace(/\bclock_timestamp\(\)/g,'fixture_native_ledger_now()');if(timed!==f.definition)await x.db.exec(timed);}
  let cursor=base,version=0;
  for(let day=5;day<=50;day+=5){
   const observedAt=iso(base+day*DAY);
   await x.db.query("select set_config('fixture.ledger.now',$1,false)",[iso(Date.parse(observedAt)+1000)]);
   await x.db.query('update execution_account_runtime_proof set observed_at=$2 where execution_scope_key=$1',[x.proofId,observedAt]);
   const saved=await x.append(version,{...x.batch(iso(cursor),observedAt),observedAt});version++;cursor=Date.parse(observedAt);
   assert.equal(saved.version,version);assert.equal(Date.parse(saved.baselineAt),base);
  }
  const continuous=await x.read();assert.equal(continuous.version,10);assert.equal(Date.parse(continuous.through),base+50*DAY);assert.equal(Number(continuous.baselineBalance),10000);
  const afterGap=iso(cursor+8*DAY);
  await x.db.query("select set_config('fixture.ledger.now',$1,false)",[iso(Date.parse(afterGap)+1000)]);
  await x.db.query('update execution_account_runtime_proof set observed_at=$2 where execution_scope_key=$1',[x.proofId,afterGap]);
  await assert.rejects(x.append(version,{...x.batch(iso(cursor),iso(cursor+7*DAY)),observedAt:afterGap}),/PROVIDER_PREFIX_UNAVAILABLE/);
  assert.deepEqual(await x.read(),continuous,'a retention gap holds new accounting while preserving every archived day');
 }finally{await x.db.close();}
});

test('an original baseline older than 35 days continues through bounded persisted intervals without rebasing or lost cash adjustments',async()=>{
 const x=await fixture();try{
  const base=Date.parse(x.scope.baselineAt),end=Date.parse(x.observedAt);let cursor=base,version=0,archiveId:string|undefined;
  const cash=(id:string,day:number,classification:LedgerEvent['classification'],type:string,amount:number):LedgerEvent=>({kind:'CASH',nativeId:type+':'+id,occurredAt:iso(base+day*DAY),classification,amount,entry:false,payload:{tranId:id,incomeType:type,income:String(amount),asset:'USDT',time:base+day*DAY}});
  const events:LedgerEvent[]=[cash('realized-1',1,'TRADING','REALIZED_PNL',100),cash('deposit-2',9,'DEPOSIT','TRANSFER',500),cash('withdrawal-3',20,'WITHDRAWAL','TRANSFER',-20),cash('credit-4',30,'ADJUSTMENT','WELCOME_BONUS',50),cash('credit-removal-5',31,'ADJUSTMENT','WELCOME_BONUS',-50),cash('commission-6',45,'TRADING','COMMISSION',-1)];
  await x.wallet(10579);
  while(cursor<end){
   const through=Math.min(end,cursor+7*DAY),r=await x.append(version,x.batch(iso(cursor),iso(through),events.filter(e=>Date.parse(e.occurredAt)>cursor&&Date.parse(e.occurredAt)<=through)));
   version++;assert.equal(r.version,version);archiveId??=r.archiveId;assert.equal(r.archiveId,archiveId);cursor=through;
  }
  const current=await x.read();assert.equal(current.state,'READY');assert.equal(current.eventCount,6);assert.equal(Date.parse(current.through),end);
  assert.equal(Date.parse(current.baselineAt),base);assert.equal(Number(current.baselineBalance),10000);
  assert.equal(Number(current.totals.netRealizedTradingProfitAmount),99);assert.equal(Number(current.totals.creditedTradingProfitAmount),99);
  assert.equal(Number(current.totals.depositsAmount),500);assert.equal(Number(current.totals.withdrawalsAmount),20);
  assert.equal(Number(current.totals.nonTradingAdjustmentsAmount),0);assert.equal(Number(current.totals.positiveNonTradingAdjustmentsAmount),50,'net-zero credit changes retain the positive amount for conservative capital accounting');
  await x.db.query('update connected_execution_accounts set policy_version=$2 where id=$1',[x.scope.executionAccountId,'opaque-v8']);
  await assert.rejects(x.read(),'stale opaque account policy is refused');
  const updated={...x.scope,accountPolicyVersion:'opaque-v8'};
  await x.db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{provider_credit_confirmation,policy_version}',to_jsonb($2::text)) where id=$1",[x.scope.executionAccountId,updated.accountPolicyVersion]);
  const reread=await x.read(updated);assert.equal(reread.archiveId,current.archiveId);assert.equal(reread.version,current.version);assert.deepEqual(reread.totals,current.totals,'a policy revision cannot reset native history');
 }finally{await x.db.close();}
});

test('wallet mismatch rewinds only the unverified prefix and a delayed native cash row reconciles through bounded immutable replay',async()=>{
 const x=await fixture('BINANCE',2);try{
  const base=Date.parse(x.scope.baselineAt),firstEnd=iso(base+DAY);
  const trade=binanceCash('realized',iso(base+1000),'REALIZED_PNL',100);
  const delayed=binanceCash('delayed-deposit',iso(base+2000),'TRANSFER',500,'DEPOSIT');
  const fee=binanceCash('commission',iso(base+DAY+1000),'COMMISSION',-1);
  await x.wallet(10599);
  const prefix=await x.append(0,x.batch(x.scope.baselineAt,firstEnd,[trade]));
  assert.equal(prefix.coverageState,'PENDING');assert.equal(Number(prefix.totals.netRealizedTradingProfitAmount),100);assert.equal(Date.parse(prefix.reconciledThrough),base);
  const original=await row(x.db,'select content_hash,payload,recorded_at from ai_native_ledger_events where archive_id=$1 and native_id=$2',[prefix.archiveId,trade.nativeId]);
  const failed=await x.append(1,x.batch(firstEnd,x.observedAt,[fee]));
  assert.equal(failed.state,'RECONCILIATION_REQUIRED');assert.equal(failed.coverageState,'PENDING');assert.equal(failed.reason,'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED');
  assert.equal(failed.version,2);assert.equal(Date.parse(failed.through),base);assert.equal(Date.parse(failed.reconciledThrough),base);assert.equal(Date.parse(failed.highWaterThrough),Date.parse(x.observedAt));
  assert.equal(failed.eventCount,1);assert.equal(Number(failed.totals.netRealizedTradingProfitAmount),100,'failed final fee must roll back with its final batch');
  assert.equal((await row(x.db,'select count(*)::int n from ai_native_ledger_events where archive_id=$1 and native_id=$2',[prefix.archiveId,fee.nativeId])).n,0);
  const audit=await row(x.db,'select coverage_state,new_event_count from ai_native_ledger_intervals where archive_id=$1 and version=2',[prefix.archiveId]);
  assert.equal(audit.coverage_state,'RECONCILIATION_REQUIRED');assert.equal(audit.new_event_count,0);
  await assert.rejects(x.append(2,x.batch(x.scope.baselineAt,firstEnd,[delayed])),/OVERLAP_MISSING_EVENT/,'replay cannot omit an already retained native receipt');
  const replay=await x.append(2,x.batch(x.scope.baselineAt,firstEnd,[trade,delayed]));
  assert.equal(replay.version,3);assert.equal(replay.coverageState,'PENDING');assert.equal(replay.eventCount,2);assert.equal(Number(replay.totals.netRealizedTradingProfitAmount),100);assert.equal(Number(replay.totals.depositsAmount),500);
  assert.deepEqual(await row(x.db,'select content_hash,payload,recorded_at from ai_native_ledger_events where archive_id=$1 and native_id=$2',[prefix.archiveId,trade.nativeId]),original,'replay preserves the original immutable native receipt');
  await x.db.query("update execution_account_runtime_proof set account_state='{}' where execution_scope_key=$1",[x.proofId]);
  await assert.rejects(x.append(3,x.batch(firstEnd,x.observedAt,[fee])),/NATIVE_WALLET_REQUIRED/);
  assert.equal((await x.read()).version,3,'missing native wallet is not a zero-balance receipt');
  await x.wallet(10599);
  const current=await x.append(3,x.batch(firstEnd,x.observedAt,[fee]));
  assert.equal(current.state,'APPENDED');assert.equal(current.coverageState,'READY');assert.equal(current.version,4);assert.equal(current.eventCount,3);
  assert.equal(Date.parse(current.through),Date.parse(x.observedAt));assert.equal(Date.parse(current.reconciledThrough),Date.parse(x.observedAt));assert.equal(current.archiveId,prefix.archiveId);
  assert.equal(Number(current.baselineBalance),10000);assert.equal(Number(current.totals.netRealizedTradingProfitAmount),99);assert.equal(Number(current.totals.depositsAmount),500);
  await assert.rejects(x.append(1,x.batch(firstEnd,x.observedAt,[fee])),/VERSION_CHANGED/);
  assert.equal((await x.read()).state,'READY');
 }finally{await x.db.close();}
});

test('a rolled-back first batch can replay its exact baseline-instant receipt without treating baseline cash as new profit',async()=>{
 const x=await fixture('BINANCE',1);try{
  const baselineEvent=binanceCash('already-in-baseline',x.scope.baselineAt,'REALIZED_PNL',10);
  const delayed=binanceCash('later-profit',iso(Date.parse(x.scope.baselineAt)+1000),'REALIZED_PNL',5);
  await x.wallet(10005);
  const failed=await x.append(0,x.batch(x.scope.baselineAt,x.observedAt,[baselineEvent]));
  assert.equal(failed.state,'RECONCILIATION_REQUIRED');assert.equal(failed.version,1);assert.equal(failed.eventCount,0);assert.equal(Number(failed.totals.netRealizedTradingProfitAmount),0);
  const retry=await x.append(1,x.batch(x.scope.baselineAt,x.observedAt,[baselineEvent,delayed]));
  assert.equal(retry.coverageState,'READY');assert.equal(retry.eventCount,2);assert.equal(retry.version,2);
  assert.equal(Number(retry.baselineBalance),10000);assert.equal(Number(retry.totals.netRealizedTradingProfitAmount),5,'cash at the original baseline instant is already in baseline balance');
  const stored=await row(x.db,'select amount,payload from ai_native_ledger_events where archive_id=$1 and native_id=$2',[retry.archiveId,baselineEvent.nativeId]);
  assert.equal(Number(stored.amount),10);assert.deepEqual(stored.payload,baselineEvent.payload);
 }finally{await x.db.close();}
});
