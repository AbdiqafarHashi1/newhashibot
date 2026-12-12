import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {accountSchema} from './support/accountSchema.mjs';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const demo='33333333-3333-4333-8333-333333333333',live='44444444-4444-4444-8444-444444444444',native='55555555-5555-4555-8555-555555555555';
const revision='66666666-6666-4666-8666-666666666666',intent='77777777-7777-4777-8777-777777777777';
const read=name=>readFileSync(`supabase/migrations/${name}.sql`,'utf8');
function functionSql(source,name){const start=source.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));assert.ok(start>=0,name);const open=source.indexOf('$$',start),end=source.indexOf('$$;',open+2);return source.slice(start,end+3)}
async function fixture(){
 const db=new PGlite();try{await db.exec(accountSchema);await db.exec(`
 alter table connected_execution_accounts add runtime_control text default 'PAUSE_NEW_ENTRIES';
 alter table mt5_accounts add server text,add credential_capability text,add operational boolean,add execution_enabled boolean;
 alter table mt5_bridge_registry add revoked_at timestamptz;
 alter table crypto_account_execution_truth add id uuid default gen_random_uuid(),add decision_id text,add execution_plan_id text,add incident_code text;
 create table mt5_account_execution_truth(id uuid default gen_random_uuid(),execution_account_id uuid,customer_id uuid,lifecycle_state text,decision_id text,execution_plan_id text,incident_code text);
 create table execution_account_policy_decisions(id text primary key,execution_account_id uuid,customer_id uuid,decision text,signal_id uuid,intent_id text,approved_quantity numeric,authorized_risk_pct numeric,policy_version text,configuration jsonb,reason_codes text[],brain_family text,brain_provider text,brain_version text,policy_profile_id text);
 create table certified_runtime_artifacts(evaluation_id text,account_id text,strategy_plan_id text,risk_decision jsonb,execution_plan jsonb);
 create table account_closed_provider_outcomes(id uuid default gen_random_uuid(),customer_id uuid,execution_account_id uuid,execution_truth_id uuid,provider text,source text,source_ids text[],net_pnl numeric);
 create table mt5_account_snapshots(id bigint generated always as identity primary key,account_id uuid,owner_id uuid,bridge_id text,worker_id text,terminal_authenticated boolean,terminal_identity jsonb,read_status jsonb,history jsonb,positions jsonb,orders jsonb,currency text,captured_at timestamptz,equity numeric,balance numeric);
 create table phase_h_entitlements(id uuid primary key default gen_random_uuid(),customer_id uuid,source_payment_id uuid,state text,source text,product_code text,execution_account_id uuid,valid_from timestamptz,valid_until timestamptz,account_limit int,feature_permissions jsonb,grant_reason text);
 create table execution_entitlement_bindings(entitlement_id uuid,customer_id uuid,execution_account_id uuid unique,state text,activated_at timestamptz,revoked_at timestamptz);
 create table commerce_payment_attempts(id uuid,customer_id uuid,state text);
 create table cell47_account_intents(id uuid primary key,execution_account_id uuid,customer_id uuid,boundary timestamptz,signal jsonb,profile_revision uuid,state text,venue_execution jsonb,reason text,updated_at timestamptz,mt5_command_id uuid);
 create table prop_profit_cycles(id uuid,execution_account_id uuid,cell47_revision uuid,state text,cooldown_until timestamptz,last_observed_at timestamptz,funded_reduced boolean,cycle_number integer);
 create table account_observed_risk_tracking(execution_account_id uuid,customer_id uuid,continuity_state text,last_observed_at timestamptz,reset_timezone text,currency text,daily_starting_balance numeric);
 create table mt5_symbol_specs(account_id uuid,canonical_symbol text,broker_symbol text,volume_min numeric,volume_max numeric,volume_step numeric);
 create table certified_runtime_claims(execution_plan_id text,account_id text,idempotency_key text,owner text,state text,lease_expires_at timestamptz,completed_at timestamptz);
 create function claim_cell47_account_intent(p_intent uuid) returns boolean language plpgsql as $$begin update cell47_account_intents set state='CLAIMED' where id=p_intent and state='PENDING';return found;end$$;
 create function enqueue_phase_e_mt5_intent(text,text,uuid,text,text,jsonb) returns table(command_id uuid) language sql as $$select gen_random_uuid()$$;
 `);
 const cert=read('20260926120000_phase_g_customer_001_certification');await db.exec(cert.slice(0,cert.indexOf('create or replace function')));
 const bounded=read('20261030172615_bounded_live_execution');await db.exec(bounded.slice(0,bounded.indexOf('create or replace function public.load_production_account_authorization_input')));
 const cell=read('20261208130000_cell47_execution_authority');
 for(const name of ['enqueue_cell47_mt5_entry','authorize_cell47_bybit_entry','reconcile_cell47_bybit_intent'])await db.exec(functionSql(cell,name));
 await db.exec(functionSql(read('20261212131000_cell47_customer_execution_scope'),'cell47_live_entry_authorized'));
 // Run the actual risk-ceiling migration before the new native migration.
 const modes=read('20261212120000_phase3_prop_account_modes');
 for(const name of ['admin_set_account_controls','persist_house_money_decision'])await db.exec(functionSql(modes,name));
 await db.exec(read('20261212150000_profile_aware_live_permissions'));
 await db.exec(read('20261212152000_native_demo_live_certification'));
 await db.query("insert into profiles values($1,'customer')",[owner]);
 return db;}catch(error){await db.close();error.message+=` [position=${error.position??''}; internal=${error.internalPosition??''}; where=${error.where??''}; query=${error.internalQuery??''}]`;throw error;}
}
async function accounts(db,provider='MT5_PERSONAL',profile={gold_turbo:{enabled:true,strategy_ids:['gold.turbo-micro-scalper'],risk_pct:.25}},mode='PERSONAL'){
 for(const [id,environment] of [[demo,'demo'],[live,'live']]){
  await db.query(`insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,account_mode,policy_version,policy_profile_id,policy_preset,policy_overrides,enabled,execution_enabled,runtime_control,provider_health,immutable_identity)
   values($1::uuid,$2,$1::text,$3,$4,$5,'cred',now(),$6,'v1','policy','CONSERVATIVE',$7,true,$8,$9,'healthy','immutable')`,[id,owner,native,provider,environment,mode,JSON.stringify({policy_configuration:{riskPerTradePct:.25},...profile}),environment==='demo',environment==='demo'?'START':'PAUSE_NEW_ENTRIES']);
  const paid=(await db.query('select gen_random_uuid() id')).rows[0].id;await db.query("insert into commerce_payment_attempts values($1,$2,'SUCCEEDED')",[paid,owner]);
  const ent=(await db.query("insert into phase_h_entitlements(customer_id,source_payment_id,state,source,execution_account_id,valid_from,valid_until) values($1,$2,'ACTIVE','VERIFIED_PAYMENT',$3,now()-interval '1 day',now()+interval '30 days') returning id",[owner,paid,id])).rows[0].id;
  await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE',now(),null)",[ent,owner,id]);
 }
}
async function goldFixture(db,rapid=false){
 const strategy=rapid?'gold.turbo-price-action-basket':'gold.turbo-micro-scalper';
 const config={enabled:true,strategy_ids:[strategy],risk_pct:.25,...(rapid?{execution_style:'RAPID_BASKET'}:{})};
 await accounts(db,'MT5_PERSONAL',{gold_turbo:config});
 await db.query("insert into mt5_accounts values($1,$2,'bridge','cred','Demo','master',true,true)",[native,owner]);
 await db.exec("insert into mt5_bridge_registry values('bridge','worker',now()+interval '1 hour',null)");
 const now=Date.now();const lease={schema:'gold-turbo-lease/v1',account_mode:'PERSONAL',execution_account_id:demo,account_id:native,owner_id:owner,bridge_id:'bridge',worker_id:'worker',environment:'demo',server:'Demo',issued_at_ms:now-2000,expires_at_ms:now+20000,strategy_ids:[strategy],risk_pct:.25};
 const authorization=(await db.query('select register_gold_turbo_demo_authorization($1,$2,$3,$4,$5,$6) id',[demo,native,'bridge','worker',JSON.stringify(config),JSON.stringify(lease)])).rows[0].id;
 const deal={position_id:'91',symbol:'XAUUSD.r',magic:886006,volume:.01,profit:0,commission:-.01,fee:0,swap:0};
 const history=[{...deal,ticket:'101',order:'71',entry:0,type:0,comment:'ht:abc',price:2000,time_msc:now-1000},{...deal,ticket:'102',order:'72',entry:1,type:1,comment:'close',price:1999,profit:-1,time_msc:now-100}];
 const snapshot=(await db.query(`insert into mt5_account_snapshots(account_id,owner_id,bridge_id,worker_id,terminal_authenticated,terminal_identity,read_status,history,positions,orders,currency,captured_at,equity,balance)
 values($1,$2,'bridge','worker',true,$3,'{"history":true,"positions":true,"orders":true}',$4,'[]','[]','USD',clock_timestamp(),999,999) returning id`,[native,owner,JSON.stringify({provider_environment:'demo',history_coverage:{from:new Date(now-5000).toISOString(),to:new Date(now).toISOString()}}),JSON.stringify(history)])).rows[0].id;
 const evidence={schema:'gold-turbo-roundtrip/v1',authorization_id:authorization,position_id:'91',comment:'ht:abc',symbol:'XAUUSD.r',side:'BUY',strategy_id:lease.strategy_ids[0],strategy_version:rapid?'0.2.0-rapid-research':'0.1.0-research',requested_quantity:.01,stop:1998,target:2002,submitted_at_ms:now-1100,protected_at_ms:now-500,protected_position:{identifier:'91',symbol:'XAUUSD.r',comment:'ht:abc',magic:886006,side:'buy',quantity:.01,sl:1998,tp:2002,entry_price:2000}};
 return {authorization,snapshot,evidence,history,lease,config};
}
test('native Gold earns a real account-bound certificate from pre-send authority, native protection and closed signed deals; a losing close permits bounded customer consent',async()=>{
 const db=await fixture();try{
  const f=await goldFixture(db);const record=async(e=f.evidence)=>db.query('select record_gold_turbo_demo_roundtrip($1,$2,$3) id',[f.authorization,f.snapshot,JSON.stringify(e)]);
  await assert.rejects(record({...f.evidence,protected_position:{...f.evidence.protected_position,sl:0}}),/PROTECTED/);
  await assert.rejects(record({...f.evidence,position_id:'foreign'}),/PROTECTED/);
  await assert.rejects(record({...f.evidence,submitted_at_ms:f.lease.expires_at_ms+1}),/ROUNDTRIP/);
  assert.equal((await db.query('select count(*) n from customer_system_certification_runs')).rows[0].n,0);
  const id=(await record()).rows[0].id;assert.equal((await record()).rows[0].id,id);
  const cert=(await db.query('select * from customer_system_certification_runs')).rows[0];assert.equal(cert.status,'PASSED');assert.equal(cert.decision_id,null);assert.equal(cert.native_source.net_pnl,-1.02);
  assert.equal((await db.query('select count(*) n from execution_account_policy_decisions')).rows[0].n,0,'native evidence never invents a canonical decision');
  const approve=(actor=owner,certification=id)=>db.query("select authorize_customer_live_account_with_evidence($1,$2,$3,1000,.25,'ENABLE LIVE EXECUTION',$4) result",[actor,live,demo,certification]);
  await assert.rejects(approve(other),/OWN_LIVE/);await assert.rejects(approve(owner,revision),/ROUND_TRIP/);
  const grant=(await approve()).rows[0].result;assert.equal(grant.execution_enabled,false);
  assert.equal((await db.query('select execution_environment_permitted($1) ok',[live])).rows[0].ok,true);
  await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{gold_turbo,risk_pct}','0.3') where id=$1",[live]);
  assert.equal((await db.query('select execution_environment_permitted($1) ok',[live])).rows[0].ok,false,'changing the native configuration invalidates its proof');
  await assert.rejects(db.query("update customer_system_certification_runs set native_scope='{}'"),/IMMUTABLE/);
  await db.exec("set request.jwt.claim.role='authenticated'");await assert.rejects(record(),/SERVICE_ROLE/);
 }finally{await db.close()}
});
test('Gold proof rejects unresolved quantities, missing signed costs and a foreign bridge snapshot',async()=>{
 const db=await fixture();try{
  const f=await goldFixture(db);const record=()=>db.query('select record_gold_turbo_demo_roundtrip($1,$2,$3)',[f.authorization,f.snapshot,JSON.stringify(f.evidence)]);
  await db.query("update mt5_account_snapshots set history=$1 where id=$2",[JSON.stringify([f.history[0],{...f.history[1],volume:.005}]),f.snapshot]);await assert.rejects(record(),/ROUNDTRIP/);
  const missing={...f.history[1]};delete missing.fee;await db.query('update mt5_account_snapshots set history=$1 where id=$2',[JSON.stringify([f.history[0],missing]),f.snapshot]);await assert.rejects(record(),/COMPLETE_DEALS/);
  await db.query("update mt5_account_snapshots set history=$1,bridge_id='foreign' where id=$2",[JSON.stringify(f.history),f.snapshot]);await assert.rejects(record(),/PROTECTED/);
  assert.equal((await db.query('select count(*) n from customer_system_certification_runs')).rows[0].n,0);
 }finally{await db.close()}
});

const cellRules={bundle:'CELL47_CRYPTO_PROP',schema_version:'crypto-prop-account-rules/v1',firm_profile:'HYRO_BYBIT_2STEP',account_stage:'PHASE_1',strategy_lineup:['C1_FVG','C2_DONCHIAN'],risk_per_trade:.0025,profile_revision:revision,approved_by:owner,approved_at:'2026-12-01T00:00:00Z'};
async function cellFixture(db,engine='C1_FVG'){
 await accounts(db,'bybit',{approved_prop_rules:cellRules});
 const boundary=new Date().toISOString();await db.query("insert into cell47_account_intents values($1,$2,$3,$4,$5,$6,'PENDING',null,null,now(),null)",[intent,demo,owner,boundary,JSON.stringify({engine,symbol:'BTCUSDT'}),revision]);
 const execution={qty:1,step:.001,side:'Buy',stop:99,order:{symbol:'BTCUSDT',orderLinkId:'c47e'+intent.replaceAll('-','')}};
 assert.equal((await db.query('select authorize_cell47_bybit_entry($1,1000,.25,$2) ok',[intent,JSON.stringify(execution)])).rows[0].ok,true);
 return execution;
}
function settlement(){const opened=new Date(Date.now()-1000).toISOString(),closed=new Date(Date.now()-50).toISOString();return {source:'BYBIT_CLOSED_PNL',accounting_schema:'bybit-closed-position/v1',accounting_complete:true,fully_closed:true,currency:'USDT',entry_order_id:'entry-native',position_key:'BTCUSDT:entry-native',opened_at:opened,closed_at:closed,entry_quantity:1,closed_quantity:1,ids:['close-native'],net_pnl:-1.2,provider_rows:[{id:'close-native',symbol:'BTCUSDT',side:'Sell',exec_type:'Trade',closed_size:1,entry_value:100,exit_value:99,open_fee:.1,close_fee:.1,net_pnl:-1.2,updated_at:closed}]}}
test('Cell47 Bybit certifies through its real native producer and signed settlement, then permits the exact engine and profile only',async()=>{
 const db=await fixture();try{
  const execution=await cellFixture(db);const reconcile=(from,to,value)=>db.query('select reconcile_cell47_bybit_intent($1,$2,$3,$4,null) ok',[intent,from,to,JSON.stringify(value)]);
  const initial=(await db.query('select * from customer_system_certification_runs')).rows[0];assert.equal(initial.status,'SUBMISSION_UNCERTAIN');assert.equal(initial.decision_id,null);assert.equal(initial.native_scope.family,'CELL47');
  await reconcile('UNCERTAIN','PLACED',{...execution,protection_verified:true});
  const close={...execution,protection_verified:true,filled:true,settlement:settlement()};await reconcile('PLACED','CLOSED',close);
  const cert=(await db.query('select * from customer_system_certification_runs')).rows[0];assert.equal(cert.status,'PASSED');assert.equal((await db.query('select phase_h_certification_status from connected_execution_accounts where id=$1',[demo])).rows[0].phase_h_certification_status,'PASSED');
  assert.equal((await db.query('select count(*) n from account_closed_provider_outcomes')).rows[0].n,0,'native settlement is not forged into unrelated canonical truth');
  const granted=(await db.query("select authorize_customer_live_account_with_evidence($1,$2,$3,2000,.25,'ENABLE LIVE EXECUTION',$4) result",[owner,live,demo,cert.id])).rows[0].result;assert.equal(granted.execution_enabled,false);
  assert.equal((await db.query("select cell47_live_entry_authorized($1,'C1_FVG',1000,.25) ok",[live])).rows[0].ok,true);
  assert.equal((await db.query("select cell47_live_entry_authorized($1,'C2_DONCHIAN',1000,.25) ok",[live])).rows[0].ok,false);
  await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{approved_prop_rules,account_stage}','\"FUNDED\"') where id=$1",[live]);
  assert.equal((await db.query('select execution_environment_permitted($1) ok',[live])).rows[0].ok,false);
 }finally{await db.close()}
});
test('Cell47 closure without a protected observation or complete signed settlement never passes',async()=>{
 const db=await fixture();try{
  const execution=await cellFixture(db);const close={...execution,filled:true,settlement:settlement()};
  await db.query("select reconcile_cell47_bybit_intent($1,'UNCERTAIN','CLOSED',$2,null)",[intent,JSON.stringify(close)]);
  assert.equal((await db.query('select status from customer_system_certification_runs')).rows[0].status,'CLOSED');
  assert.equal((await db.query('select cell47_native_settlement_complete($1,$2) ok',[JSON.stringify({...settlement(),accounting_complete:false}),JSON.stringify(execution)])).rows[0].ok,false);
  await assert.rejects(db.query("select authorize_customer_live_account($1,$2,$3,1000,.25,'ENABLE LIVE EXECUTION')",[owner,live,demo]),/ROUND_TRIP/);
 }finally{await db.close()}
});

test('Gold certification rejects incomplete native submission, strategy and protection data before recording any pass',async()=>{
 const db=await fixture();try{
  const f=await goldFixture(db);const record=e=>db.query('select record_gold_turbo_demo_roundtrip($1,$2,$3)',[f.authorization,f.snapshot,JSON.stringify(e)]);
  for(const field of ['authorization_id','submitted_at_ms','comment','side','strategy_id','strategy_version','protected_at_ms']){
   const value={...f.evidence};delete value[field];await assert.rejects(record(value),/PROTECTED|ROUNDTRIP/,field);
  }
  for(const value of [
   {...f.evidence,authorization_id:revision},
   {...f.evidence,strategy_version:'0.2.0-rapid-research'},
   {...f.evidence,strategy_id:'gold.turbo-range-scalper'},
   {...f.evidence,protection_incident:true},
   {...f.evidence,stop:'NaN'},
   {...f.evidence,protected_position:{...f.evidence.protected_position,entry_price:null}},
   {...f.evidence,protected_position:{...f.evidence.protected_position,tp:'Infinity'}},
  ])await assert.rejects(record(value),/PROTECTED/);
  await db.query('update mt5_account_snapshots set history=$1 where id=$2',[JSON.stringify([{...f.history[0],magic:0},f.history[1]]),f.snapshot]);
  await assert.rejects(record(f.evidence),/AUTHORIZED_NATIVE_FILL/);
  await db.query('update mt5_account_snapshots set history=$1 where id=$2',[JSON.stringify([f.history[0],{...f.history[1],type:0}]),f.snapshot]);
  await assert.rejects(record(f.evidence),/EXIT_SIDE/);
  assert.equal((await db.query('select count(*) n from customer_system_certification_runs')).rows[0].n,0);
 }finally{await db.close()}
});

test('Gold demo authorization rejects missing risk, a foreign owner and a bridge without a current execution lease',async()=>{
 const db=await fixture();try{
  const f=await goldFixture(db);const register=lease=>db.query('select register_gold_turbo_demo_authorization($1,$2,$3,$4,$5,$6)',[demo,native,'bridge','worker',JSON.stringify(f.config),JSON.stringify(lease)]);
  const missing={...f.lease};delete missing.risk_pct;await assert.rejects(register(missing),/AUTHORIZATION_SCOPE/);
  await assert.rejects(register({...f.lease,owner_id:other}),/AUTHORIZATION_SCOPE/);
  await db.exec("update mt5_bridge_registry set lease_expires_at=clock_timestamp()-interval '1 second'");
  await assert.rejects(register(f.lease),/AUTHORIZATION_SCOPE/);
  assert.equal((await db.query('select count(*) n from gold_turbo_demo_authorizations')).rows[0].n,1);
 }finally{await db.close()}
});

test('rapid Gold native proof binds to its implemented version and cannot authorize an original-style or foreign-owner account',async()=>{
 const db=await fixture();try{
  const f=await goldFixture(db,true);const record=e=>db.query('select record_gold_turbo_demo_roundtrip($1,$2,$3) id',[f.authorization,f.snapshot,JSON.stringify(e)]);
  await assert.rejects(record({...f.evidence,strategy_version:'0.1.0-research'}),/PROTECTED/);
  const id=(await record(f.evidence)).rows[0].id;
  const match=async()=> (await db.query('select native_demo_certification_matches($1,$2,$3) ok',[id,demo,live])).rows[0].ok;
  assert.equal(await match(),true);
  await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{gold_turbo,execution_style}','\"ORIGINAL\"') where id=$1",[live]);assert.equal(await match(),false);
  await db.query('update connected_execution_accounts set policy_overrides=$1,customer_id=$2 where id=$3',[JSON.stringify({policy_configuration:{riskPerTradePct:.25},gold_turbo:f.config}),other,live]);assert.equal(await match(),false);
 }finally{await db.close()}
});

test('native Bybit settlement requires finite complete execution and provider rows, even when aggregate cash appears valid',async()=>{
 const db=await fixture();try{
  const execution=await cellFixture(db),value=settlement();const check=async(s=value,e=execution)=>(await db.query('select cell47_native_settlement_complete($1,$2) ok',[JSON.stringify(s),JSON.stringify(e)])).rows[0].ok;
  assert.equal(await check(),true);
  for(const field of ['qty','side','step']){const x={...execution};delete x[field];assert.equal(await check(value,x),false,field)}
  for(const field of ['closed_size','entry_value','exit_value','open_fee','close_fee','net_pnl','updated_at','exec_type']){
   const x={...value.provider_rows[0]};delete x[field];assert.equal(await check({...value,provider_rows:[x]}),false,field);
  }
  assert.equal(await check({...value,provider_rows:[{...value.provider_rows[0],open_fee:'NaN'}]}),false);
  assert.equal(await check({...value,provider_rows:[value.provider_rows[0],value.provider_rows[0]]}),false);
 }finally{await db.close()}
});

test('Cell47 MT5 native producer reaches canonical protected closure and makes each certified engine available to the same live profile',async()=>{
 const db=await fixture();try{
  const rules={...cellRules,firm_profile:'CFT_2STEP',initial_balance:1000,daily_loss_guard:-.038,static_floor_guard:-.085,sprint_trigger:.015,sprint_risk:.005};
  await accounts(db,'MT5_PROP',{approved_prop_rules:rules},'PROP_EVALUATION');
  await db.query("insert into mt5_accounts values($1,$2,'bridge','cred','Demo','master',true,true)",[native,owner]);
  const snapshot=(await db.query(`insert into mt5_account_snapshots(account_id,owner_id,bridge_id,worker_id,terminal_authenticated,terminal_identity,read_status,history,positions,orders,currency,captured_at,equity,balance)
   values($1,$2,'bridge','worker',true,'{"provider_environment":"demo"}','{"history":true,"positions":true,"orders":true}','[]','[]','[]','USD',clock_timestamp(),1000,1000) returning captured_at`,[native,owner])).rows[0];
  await db.query("insert into account_observed_risk_tracking values($1,$2,'OBSERVED',$3,'UTC','USD',1000)",[demo,owner,snapshot.captured_at]);
  await db.query("insert into mt5_symbol_specs values($1,'BTCUSD','BTCUSD.r',.01,10,.01)",[native]);
  const proofs={};
  for(const engine of ['C1_FVG','C2_DONCHIAN']){
   const id=(await db.query('select gen_random_uuid() id')).rows[0].id,key='cell47:'+id;
   await db.query("insert into cell47_account_intents values($1,$2,$3,clock_timestamp(),$4,$5,'PENDING',null,null,clock_timestamp(),null)",[id,demo,owner,JSON.stringify({engine,symbol:'BTCUSDT'}),revision]);
   const payload={quantity:.02,authorized_risk_pct:.25,authorized_risk_amount:2.5,certified:true,signal_id:id,execution_plan_id:key,deterministic_identity:key,phase_d_decision_id:key,phase_d_intent_id:key,policy_version:'v1',policy_profile_id:'policy',immutable_account_identity:'immutable',symbol:'BTCUSD.r',side:'BUY'};
   assert.ok((await db.query('select enqueue_cell47_mt5_entry($1,$2) command_id',[id,JSON.stringify(payload)])).rows[0].command_id);
   const decision=(await db.query('select configuration from execution_account_policy_decisions where id=$1',[key])).rows[0];
   assert.deepEqual(decision.configuration,{preset:'CONSERVATIVE',riskPerTradePct:.25});
   const truth=(await db.query("insert into mt5_account_execution_truth(execution_account_id,customer_id,lifecycle_state,decision_id,execution_plan_id) values($1,$2,'ENTRY_SUBMITTED',$3,$3) returning id",[demo,owner,key])).rows[0].id;
   const cert=async()=> (await db.query('select * from customer_system_certification_runs where execution_plan_id=$1',[key])).rows[0];
   assert.equal((await cert()).native_source.kind,'CELL47');
   await db.query("update mt5_account_execution_truth set lifecycle_state='PROTECTION_VERIFIED' where id=$1",[truth]);assert.equal((await cert()).protection_state,'VERIFIED');
   await db.query("update mt5_account_execution_truth set lifecycle_state='CLOSED' where id=$1",[truth]);
   await db.query("insert into account_closed_provider_outcomes(customer_id,execution_account_id,execution_truth_id,provider,source,source_ids,net_pnl) values($1,$2,$3,'MT5_PROP','MT5_DEALS',array['entry-'||$4::text,'close-'||$4::text],-1.2)",[owner,demo,truth,id]);
   const passed=await cert();assert.equal(passed.status,'PASSED');proofs[engine]=passed.id;
  }
  await db.query("select authorize_customer_live_account_with_evidence($1,$2,$3,2000,.25,'ENABLE LIVE EXECUTION',$4)",[owner,live,demo,proofs.C1_FVG]);
  for(const engine of ['C1_FVG','C2_DONCHIAN']){
   assert.equal((await db.query('select cell47_live_entry_authorized($1,$2,1000,.25) ok',[live,engine])).rows[0].ok,true);
   assert.equal((await db.query('select load_customer_live_engine_certification($1,$2) proof',[live,engine])).rows[0].proof.id,proofs[engine]);
  }
  assert.equal((await db.query("select cell47_live_entry_authorized($1,'C6_EMA20_50_PULLBACK',1000,.25) ok",[live])).rows[0].ok,false);
  await db.query("update connected_execution_accounts set policy_overrides=jsonb_set(policy_overrides,'{approved_prop_rules,risk_per_trade}','0.0035') where id=$1",[live]);
  assert.equal((await db.query('select execution_environment_permitted($1) ok',[live])).rows[0].ok,false);
 }finally{await db.close()}
});

test('ordinary canonical Testnet certification and customer live authorization still work after the native migration',async()=>{
 const db=await fixture();try{
  await accounts(db,'binance',{});await db.query("update connected_execution_accounts set environment='testnet' where id=$1",[demo]);
  await db.query("insert into execution_account_policy_decisions(id,execution_account_id,customer_id,decision,signal_id,intent_id,approved_quantity,authorized_risk_pct,policy_version,configuration) values('ordinary',$1,$2,'ALLOW',gen_random_uuid(),'ordinary-intent',1,.25,'v1','{\"preset\":\"CONSERVATIVE\",\"riskPerTradePct\":0.25}')",[demo,owner]);
  const plan={execution_plan_id:'ordinary-plan',risk_decision:{decision_id:'ordinary'},orders:[{client_order_id:'ordinary-client',side:'BUY'}],routing:{canonical_symbol:'BTCUSDT'},strategy_plan:{identity:{strategy_id:'approved',strategy_version:'1.0.0'},entry_plan:{expires_at:new Date(Date.now()+90000).toISOString()}}};
  await db.query('insert into certified_runtime_artifacts(account_id,execution_plan) values($1,$2)',[demo,JSON.stringify(plan)]);
  const truth=(await db.query("insert into crypto_account_execution_truth(execution_account_id,customer_id,lifecycle_state,decision_id,execution_plan_id) values($1,$2,'ENTRY_SUBMITTED','ordinary','ordinary-plan') returning id",[demo,owner])).rows[0].id;
  await db.query("update crypto_account_execution_truth set lifecycle_state='PROTECTION_VERIFIED' where id=$1",[truth]);await db.query("update crypto_account_execution_truth set lifecycle_state='CLOSED' where id=$1",[truth]);
  await db.query("insert into account_closed_provider_outcomes(customer_id,execution_account_id,execution_truth_id,provider,source,source_ids,net_pnl) values($1,$2,$3,'BINANCE','VERIFIED_FILLS',array['ordinary-entry','ordinary-exit'],-1.2)",[owner,demo,truth]);
  const cert=(await db.query('select * from customer_system_certification_runs')).rows[0];assert.equal(cert.status,'PASSED');assert.deepEqual(cert.native_scope,{});
  const grant=(await db.query("select authorize_customer_live_account($1,$2,$3,2000,.25,'ENABLE LIVE EXECUTION') result",[owner,live,demo])).rows[0].result;assert.equal(grant.execution_enabled,false);
  assert.equal((await db.query('select execution_environment_permitted($1) ok',[live])).rows[0].ok,true);
 }finally{await db.close()}
});
