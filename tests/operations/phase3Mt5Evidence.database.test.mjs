import {test} from 'node:test';import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {accountSchema} from './support/accountSchema.mjs';
import {phase3PropAccountRules} from '../../supabase/functions/_shared/prop-program.ts';
const owner='11111111-1111-4111-8111-111111111111',account='33333333-3333-4333-8333-333333333333',terminal='44444444-4444-4444-8444-444444444444';
async function setup(zone='Europe/Prague'){
 const db=new PGlite();await db.exec(accountSchema);await db.exec(`
 create table mt5_account_snapshots(id bigint generated always as identity primary key,account_id uuid,owner_id uuid,bridge_id text,balance numeric,equity numeric,currency text,positions jsonb,orders jsonb,history jsonb,read_status jsonb,terminal_identity jsonb,terminal_authenticated boolean,captured_at timestamptz);
 create table account_observed_risk_tracking(execution_account_id uuid primary key,customer_id uuid,currency text,initial_balance numeric,inception_at timestamptz,total_peak_equity numeric,tracking_day date,daily_starting_balance numeric,daily_peak_equity numeric,last_balance numeric,last_equity numeric,last_observed_at timestamptz,source_reference text,continuity_state text,reset_timezone text);
 insert into connected_execution_accounts(id,customer_id,provider_account_identity,provider,environment,credential_ref,account_mode,policy_version) values('${account}','${owner}','${terminal}','MT5_PROP','demo','credential','PROP_INSTANT','1.0.0');
 insert into mt5_accounts values('${terminal}','${owner}','bridge','credential');
 `);
 const rules={...phase3PropAccountRules(zone==='BROKER_SERVER'?'FUNDEDNEXT_STELLAR_INSTANT':'FTMO_INSTANT',10000,'INSTANT'),execution_account_id:account,customer_id:owner,policy_version:'1.0.0',approved_by:owner,approved_at:new Date().toISOString()};
 await db.query("update connected_execution_accounts set policy_overrides=jsonb_build_object('approved_prop_rules',$1::jsonb) where id=$2",[JSON.stringify(rules),account]);
 const validation=await readFile('supabase/migrations/20261212120000_phase3_prop_account_modes.sql','utf8');
 await db.exec(validation.slice(validation.indexOf('create or replace function public.phase3_prop_rules_validated'),validation.indexOf('create or replace function public.assign_customer_account_brain')));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261212122000_phase3_mt5_evidence.sql',import.meta.url),'utf8'));
 return db;
}
async function snapshot(db,{balance=10000,history=[],identity={},reads={positions:true,orders:true,history:true},offset=120,ago=0}={}){
 const row=(await db.query(`select clock_timestamp()-make_interval(secs=>$1) as at`,[ago])).rows[0];const at=new Date(row.at).toISOString();
 const fullIdentity={provider_environment:'demo',account_login:'123',account_server:'server',history_coverage:{from:new Date(Date.parse(at)-86400000).toISOString(),to:at},economic_calendar:{observed_at:at,account_login:'123',server:'server',server_utc_offset_minutes:offset},...identity};
 const result=await db.query(`insert into mt5_account_snapshots(account_id,owner_id,bridge_id,balance,equity,currency,positions,orders,history,read_status,terminal_identity,terminal_authenticated,captured_at) values($1,$2,'bridge',$3,$3,'USD','[]','[]',$4,$5,$6,true,$7) returning id,captured_at`,[terminal,owner,balance,JSON.stringify(history),JSON.stringify(reads),JSON.stringify(fullIdentity),at]);return result.rows[0];
}
async function track(db){return (await db.query('select track_phase3_mt5_risk($1,$2) as result',[owner,account])).rows[0].result;}
test('Phase 3 history is scoped, immutable and keeps its original baseline across overlapping snapshots',async()=>{
 const db=await setup();try{
  const first=await snapshot(db,{ago:2});let r=await track(db);assert.equal(r.state,'READY');assert.equal(r.history.baseline_balance,10000);assert.equal(r.history.deals.length,0);
  const ms=new Date(first.captured_at).getTime()+1000,d={ticket:'1',position_id:'p',time:Math.floor(ms/1000),time_msc:ms,type:0,entry:0,volume:.1,profit:0,commission:0,swap:0,fee:0};
  await snapshot(db,{history:[d]});r=await track(db);assert.equal(r.history.deals.length,1);assert.equal(Date.parse(r.history.baseline_at),new Date(first.captured_at).getTime());
  await snapshot(db,{history:[{...d,profit:1}]});await assert.rejects(()=>track(db),/IMMUTABLE_DEAL_CONFLICT/);
  await snapshot(db,{history:[]});await assert.rejects(()=>track(db),/HISTORY_COVERAGE_OMISSION/);
 }finally{await db.close();}
});
test('unseen broker deals spanning an offset change require historical clock evidence',async()=>{
 const db=await setup('BROKER_SERVER');try{
  const first=await snapshot(db,{ago:5,offset:120});await track(db);
  const ms=new Date(first.captured_at).getTime()+1000,d={ticket:'late',position_id:'p',time:Math.floor(ms/1000),time_msc:ms,type:0,entry:0,volume:.1,profit:0,commission:0,swap:0,fee:0};
  await snapshot(db,{offset:180,history:[d]});await assert.rejects(()=>track(db),/HISTORICAL_SERVER_CLOCK/);
  assert.equal((await db.query('select count(*) from phase3_mt5_deals')).rows[0].count,0);
  await snapshot(db,{offset:180});await track(db); // a clock-only transition has no ambiguous deal
  await snapshot(db,{offset:180,history:[d]});await assert.rejects(()=>track(db),/HISTORY_COVERAGE_GAP/);
 }finally{await db.close();}
});
test('broker reset uses a current bound offset and never silently substitutes UTC',async()=>{
 const db=await setup('BROKER_SERVER');try{
  await snapshot(db);const r=await track(db);assert.equal(r.tracking.reset_timezone,'BROKER_SERVER');assert.equal(r.history.continuity_state,'OBSERVED');
  await snapshot(db,{offset:0});await assert.rejects(()=>track(db),/BOUND_SERVER_CLOCK/);
 }finally{await db.close();}
});
test('missing native history, another environment, partial reads and non-service callers are refused',async()=>{
 const db=await setup();try{
  await snapshot(db,{identity:{provider_environment:'live'}});await assert.rejects(()=>track(db),/CURRENT_AUTHENTICATED_HISTORY/);
  await snapshot(db,{reads:{positions:true,orders:true,history:false}});await assert.rejects(()=>track(db),/CURRENT_AUTHENTICATED_HISTORY/);
  await snapshot(db,{identity:{history_coverage:null}});await assert.rejects(()=>track(db),/HISTORY_COVERAGE/);
  await snapshot(db);await db.exec('update mt5_account_snapshots set positions=null where id=(select max(id) from mt5_account_snapshots)');await assert.rejects(()=>track(db),/CURRENT_AUTHENTICATED_HISTORY/);
  await snapshot(db);await db.exec("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{approved_prop_rules,execution_account_id}','\"foreign\"')");await assert.rejects(()=>track(db),/PROP_ACCOUNT_REQUIRED/);
  await snapshot(db);await db.exec("select set_config('request.jwt.claim.role','authenticated',false)");await assert.rejects(()=>track(db),/SERVICE_ROLE/);
 }finally{await db.close();}
});
