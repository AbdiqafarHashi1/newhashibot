import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite();
const a='00000000-0000-0000-0000-000000000001', c='00000000-0000-0000-0000-000000000002', s='00000000-0000-0000-0000-000000000003', d='00000000-0000-0000-0000-000000000004',p='plan-fake';
await db.exec(readFileSync('tests/rankedVip/guard.sql','utf8'));

const q=(sql,params=[])=>db.query(sql,params);
const json=o=>JSON.stringify(o);
const seq=['PLAN_ACCEPTED','CLAIM_ACQUIRED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','CONFIGURATION_REQUESTED','CONFIGURATION_ACKNOWLEDGED','ENTRY_SUBMISSION_REQUESTED','ENTRY_REJECTED'];
async function fixture({provider='bybit',environment=provider==='bybit'?'demo':'testnet',reason='AI_NATIVE_CAPACITY_REVALIDATION_REQUIRED',positions=['DOGEUSDT'],orders=[],fresh=true,grant=true,state='RESERVED',timing=false,providerId=false,unknown=false,duplicate=false,truth=false,activeOrder=false,receiptReason=null,scope='PERSONAL'}={}){
 const tables=['grants','connected_execution_accounts','hashibot_profiles','ai_execution_reservations','account_signal_authorization_jobs','execution_account_policy_decisions','ai_opportunity_plans','execution_account_runtime_proof','crypto_account_execution_truth','certified_runtime_artifacts','certified_runtime_events','execution_orders'];
 await db.exec('truncate '+tables.join(','));
 await q('insert into connected_execution_accounts values($1,$2,\'native\',$3,$4,$5,null,true,true,\'v1\',\'inst\',\'cred\')',[a,c,provider,environment,scope]);
 await q('insert into hashibot_profiles values($1,\'admin\')',[c]);if(grant) await q('insert into grants values($1,$2,$3)',[a,c,d]);
 await q("insert into ai_execution_reservations values($1,$2,$3,$4,$5,'BTCUSDT','BTCUSDT',$6)",[a,c,s,d,p,state]);
 const receipt={success:false,reason:receiptReason,canonical_state:'REJECTED',execution_plan_id:p,...(timing?{entry_timing:{request_started_at:'2026-01-01T00:00:00Z'}}:{})};
 await q("insert into account_signal_authorization_jobs values($1,$2,$3,$4,'RECORDED','FAILED',now()-interval '10 minutes','FAILED',$5::jsonb,now()-interval '9 minutes')",[a,c,s,d,json(receipt)]);
 await q("insert into execution_account_policy_decisions values($1,$2,$3,$4,'v1','ALLOW')",[a,c,s,d]);
 await q("insert into ai_opportunity_plans values($1,'PUBLISH',$2::jsonb,'hash')",[s,json({market:'crypto',sourceSymbol:'BTCUSDT'})]);
 const ar=xs=>xs.map(symbol=>({symbol})),account_state={native_reads:{positions:true,orders:true},bybit_snapshot:{schema:'bybit-signed-account-snapshot/v1',positions:ar(positions),orders:ar(orders)},open_binance_positions:ar(positions),open_binance_orders:ar(orders),open_positions_count:positions.length};
 await q("insert into execution_account_runtime_proof values($1,'native',$2,$3,'inst','cred','healthy',now()-($4::int*interval '1 second'),$5::jsonb)",[c,provider,environment,fresh?10:70,json(account_state)]);
 const attempt={execution_plan_id:p,lease_expires_at:new Date(Date.now()-180000).toISOString()},plan={status:'PLANNED',execution_plan_id:p,routing:{account_id:a,environment:environment.toUpperCase(),provider_symbol:'BTCUSDT'},provider:provider.toUpperCase(),ai_management:{opportunityId:s,planHash:'hash'},risk_decision:{decision_id:d}};
 // Build expires time from database clock rather than external machine.
 await q("insert into certified_runtime_artifacts values($1,jsonb_set($2::jsonb,'{lease_expires_at}',to_jsonb((now()-interval '3 minutes')::text)),$3::jsonb)",[a,json(attempt),json(plan)]);
 for(let i=0;i<seq.length;i++){
  const t=seq[i];
  const payload=i===2?{normalized_status:'SET_LEVERAGE'}:i===7?{redacted_provider_evidence:{},error:{message:reason},...(providerId?{provider_order_id:'unknown-live-id'}:{})}:{};
  const status=t==='ENTRY_SUBMISSION_REQUESTED'?'submitted':t==='ENTRY_REJECTED'?'rejected':'other';
  await q('insert into certified_runtime_events values($1,$2,$3,$4,$5,$6::jsonb)',[a,p,t,duplicate&&i===7?6:i,status,json(payload)]);
 }
 if(unknown)await q("insert into certified_runtime_events values($1,$2,'ENTRY_ACKNOWLEDGED',8,'acknowledged','{}')",[a,p]);
 if(truth)await q("insert into crypto_account_execution_truth values($1,$2,'BTCUSDT','OPEN',$3,$4,$5)",[c,a,p,s,d]);
 if(activeOrder)await q("insert into execution_orders values($1,'native',$2,$3,$4::jsonb,$5)",[c,provider,environment,json({certified_execution_plan_id:p}),s]);
}

const source=readFileSync('supabase/migrations/20261223082004_owner_demo_terminal_reservation_reconciliation.sql','utf8');
const original=source.slice(source.indexOf('CREATE OR REPLACE'),source.indexOf('end$function$;')+14);
await db.exec(original);
const wr='public.reconcile_ai_execution_reservations(uuid,uuid)';
await db.exec('revoke all on function '+wr+' from public; grant execute on function '+wr+' to service_role');
let patch=readFileSync('supabase/migrations/20261227020512_demo_pretransport_cleanup.sql','utf8');
// Two fixture-only helpers stand in for the private grants. Verify the real reconciler hash.
for(const [sig,hash] of [['owner_demo_grant_matches(uuid,uuid,text)','a8d208f8560430cc33e9e3744dd8d416'],['ai_demo_signal_mirror_scope(public.connected_execution_accounts)','a1185afdd09246e4a8f22cc01b7ac1e2']]){
 const actual=(await q("select md5(prosrc) as h from pg_proc where oid=$1::regprocedure",['hashibot_private.'+sig])).rows[0].h;
 patch=patch.replace(hash,actual);
}
const reconcile=async()=>{
 await q('select reconcile_ai_execution_reservations($1,$2)',[c,a]);
 return (await q('select state from ai_execution_reservations')).rows[0].state;
};
await fixture({provider:'binance',reason:'AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED'});
assert.equal(await reconcile(),'RESERVED');
await db.exec(patch);
assert.equal(await reconcile(),'RELEASED');
let cases=0;
async function check(options,expected='RESERVED',prep=''){
 await fixture(options);if(prep)await db.exec(prep);
 assert.equal(await reconcile(),expected,json(options)+prep);
 assert.equal(await reconcile(),expected,'idempotence');cases++;
}
const bind='phase_f_truth_binding_failed:CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED';
for(const provider of ['bybit','binance']){
 const good={provider,reason:provider==='bybit'?'AI_STRATEGY_GPT_ENTRY_RANGE_INVALID':'AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED'};
 for(const reason of [good.reason,bind,'AI_PHYSICAL_POSITION_CAPACITY_REACHED','AI_NATIVE_CAPACITY_REVALIDATION_REQUIRED'])
  await check({provider,reason},'RELEASED');
 for(const o of [{timing:true},{providerId:true},{unknown:true},{duplicate:true},{fresh:false},{grant:false},{environment:'live'},{scope:'PROP'},
    {truth:true},{activeOrder:true},{reason:'UNKNOWN'},{receiptReason:'OTHER'},{orders:['BTCUSDT']},{positions:['BTCUSDT']},
    {reason:provider==='bybit'?'AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED':'AI_STRATEGY_GPT_ENTRY_RANGE_INVALID'}])
  await check({...good,...o});
 await check({...good,state:'UNCERTAIN'},'UNCERTAIN');
 for(const sql of ["update certified_runtime_events set payload=payload||'{\"filled_quantity\":1}' where event_type='ENTRY_REJECTED'",
   "update certified_runtime_artifacts set execution_attempt=jsonb_set(execution_attempt,'{lease_expires_at}',to_jsonb((now()+interval '1 minute')::text))",
   "update certified_runtime_events set payload=payload||'{\"request_timestamp\":123}' where event_type='ENTRY_REJECTED'",
   "update execution_account_runtime_proof set monitor_status='degraded'",
   "update execution_account_runtime_proof set account_state=account_state-'native_reads'",
   "update connected_execution_accounts set policy_version='v2'",
   "update account_signal_authorization_jobs set updated_at=now()",
   "update certified_runtime_artifacts set execution_attempt=null",
   "insert into certified_runtime_artifacts select * from certified_runtime_artifacts"])
  await check(good,'RESERVED',sql);
}
for(const reason of ['AI_BYBIT_ENTRY_DEPTH_LIMIT','AI_ENTRY_REFERENCE_EXPIRED_OR_CHANGED']){
 const pre="update account_signal_authorization_jobs set last_error='"+reason+"', dispatch_receipt=jsonb_build_object('reason','"+reason+"','canonical_state',null,'success',false,'execution_plan_id','plan-fake');";
 await check({},'RELEASED',pre+'delete from certified_runtime_events;update certified_runtime_artifacts set execution_attempt=null');
 await check({},'RESERVED',pre+'delete from certified_runtime_events');
 await check({},'RESERVED',pre+'update certified_runtime_artifacts set execution_attempt=null');
}
console.log(cases,'guard scenarios passed, twice each, including before/after and active unrelated symbols');
await db.close();
