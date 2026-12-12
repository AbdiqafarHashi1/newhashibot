import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';
import {ownerForexTrialChoices} from '../../supabase/functions/_shared/owner-forex-phase3-trial.ts';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',gold='forex.custom-replacement-gold-rsi-h1-v1';
function sqlFunction(source:string,name:string){const re=new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'),start=source.search(re);assert.ok(start>=0,name);const opening=source.indexOf('$$',start),end=source.indexOf('$$;',opening+2);assert.ok(end>opening,name);return source.slice(start,end+3)}
async function database(){
 const db=new PGlite();await db.exec(accountSchema);
 await db.exec(`create function prevent_monitor_evidence_mutation() returns trigger language plpgsql as $$begin raise exception 'IMMUTABLE';end$$;
 alter table connected_execution_accounts add runtime_control text default 'PAUSE_NEW_ENTRIES';
 alter table crypto_account_execution_truth add id uuid default gen_random_uuid(),add created_at timestamptz default now();
 create table mt5_account_execution_truth(id uuid,customer_id uuid,execution_account_id uuid,lifecycle_state text,created_at timestamptz);
 alter table execution_orders add symbol text;
 alter table mt5_accounts add execution_enabled boolean default false,add operational boolean default false,add provider_health text,add last_heartbeat_at timestamptz;
 alter table mt5_bridge_registry add revoked_at timestamptz,add status text;
 create table mt5_account_snapshots(id bigint generated always as identity primary key,account_id uuid,owner_id uuid,bridge_id text,captured_at timestamptz,terminal_identity jsonb,terminal_authenticated boolean,read_status jsonb,positions jsonb,orders jsonb);
 create table signals(id uuid primary key,source text,signal_identity text,candidate_id uuid,strategy_id text,strategy_version text,symbol text,timeframe text,market_type text,status text,created_at timestamptz,expires_at timestamptz,mode_slug text);
 create table signal_updates(signal_id uuid,new_status text,reason text,price numeric,created_at timestamptz);
 create table conditional_execution_links(signal_id uuid,state text);
 create table backtest_runs(mode_slug text,status text,result_summary jsonb,created_at timestamptz);
 create table customer_onboarding_provisioning(execution_account_id uuid,customer_id uuid,product text,state text,qualified_set_id text,qualified_set_version text);
 create table customer_execution_strategy_bindings(execution_account_id uuid primary key,customer_id uuid,product text,state text,qualified_set_id text,qualified_set_version text,activated_by uuid,updated_at timestamptz);
 create table strategy_release_candidates(id uuid,strategy_id text,state text,immutable_configuration jsonb,release_kind text);
 create table phase_h_entitlements(id uuid primary key,customer_id uuid,state text,source text,valid_until timestamptz,execution_account_id uuid,product_code text,source_payment_id uuid);
 create table execution_entitlement_bindings(customer_id uuid,execution_account_id uuid,entitlement_id uuid,state text);
 create table commerce_payment_attempts(id uuid,customer_id uuid,state text);
 create table execution_account_policy_decisions(id text primary key,customer_id uuid,execution_account_id uuid,signal_id uuid,decision text,reason_codes text[],authorized_risk_pct numeric,brain_family text,brain_provider text,brain_version text,policy_profile_id text,policy_version text,configuration jsonb,created_at timestamptz,intent_id text,approved_quantity numeric,unique(customer_id,execution_account_id,signal_id,policy_profile_id,policy_version));
 create table account_live_permissions(execution_account_id uuid primary key,customer_id uuid,demo_account_id uuid,certification_run_id uuid,policy_version text,policy_configuration jsonb,maximum_equity numeric,maximum_risk_pct numeric,expires_at timestamptz,revoked_at timestamptz);
 create table customer_system_certification_runs(id uuid,execution_account_id uuid,customer_id uuid,status text,protection_state text);
 create table phase_n_account_operations_safe(account_id uuid,submission_uncertain boolean,open_protection_incident boolean);
 create table risk_acknowledgements(customer_id uuid,execution_account_id uuid);
 create table certified_execution_adoption_policies(account_id text,provider text,environment text,version text,current boolean,enabled boolean,rollout_percentage numeric,policy jsonb,changed_by uuid,changed_at timestamptz,unique(account_id,provider,environment,version));
 create table mt5_commands(id uuid primary key default gen_random_uuid(),account_id uuid,bridge_id text,operation text,payload jsonb,idempotency_key text,status text,expires_at timestamptz,claimed_at timestamptz,created_at timestamptz default now(),worker_id text,attempts integer default 0);
 create table certified_runtime_claims(execution_plan_id text,account_id text,state text);
 create function enqueue_cell47_account_intents() returns integer language sql as $$select 0$$;`);
 await db.exec(await readFile('supabase/migrations/20261016040740_account_authorization_and_outcome_evidence.sql','utf8'));
 await db.exec("alter table account_signal_authorization_jobs add dispatch_state text default 'PENDING',add dispatch_claimed_at timestamptz,add dispatch_receipt jsonb");
 const measured=await readFile('supabase/migrations/20261017014250_measured_execution_lineage.sql','utf8');await db.exec(measured.slice(0,measured.indexOf('-- Customer-terminal metadata')));
 const bounded=await readFile('supabase/migrations/20261030172615_bounded_live_execution.sql','utf8');for(const name of ['execution_environment_permitted','load_production_account_authorization_input','provision_forward_adoption_policy','assert_confirmed_account_entry','claim_mt5_command'])await db.exec(sqlFunction(bounded,name));
 const current=await readFile('supabase/migrations/20261211123835_owner_crypto_personal_demo.sql','utf8');await db.exec(sqlFunction(current,'set_customer_account_runtime'));
 const modes=await readFile('supabase/migrations/20261212120000_phase3_prop_account_modes.sql','utf8');await db.exec(sqlFunction(modes,'enqueue_production_account_authorizations'));
 await db.exec(await readFile('supabase/migrations/20261212123000_owner_forex_phase3_trial.sql','utf8'));
 await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,other]);return db;
}
async function account(db:PGlite,mode='PERSONAL',environment='demo'){
 const id=crypto.randomUUID(),native=crypto.randomUUID(),bridge='bridge:'+id,provider=mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP';
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_preset,policy_overrides,account_mode,immutable_identity,enabled,execution_enabled,monitor_enabled,provider_health,last_synchronized_at) values($1::uuid,$2,$3,$3,$4,$5,'bound-secret',now(),'account-policy','1','PROP_SAFE','{\"policy_configuration\":{\"preset\":\"PROP_SAFE\",\"riskPerTradePct\":0.2}}',$6,$1::uuid::text,true,false,true,'healthy',now())",[id,owner,native,provider,environment,mode]);
 await db.query("insert into mt5_bridge_registry(bridge_id,status,lease_expires_at) values($1,'healthy',now()+interval '1 hour')",[bridge]);
 await db.query("insert into mt5_accounts(id,user_id,bridge_id,credential_ref,provider_health,last_heartbeat_at) values($1,$2,$3,'bound-secret','healthy',now())",[native,owner,bridge]);
 await db.query("insert into mt5_account_snapshots(account_id,owner_id,bridge_id,captured_at,terminal_identity,terminal_authenticated,read_status,positions,orders) values($1,$2,$3,clock_timestamp(),$4,true,'{\"positions\":true,\"orders\":true}','[]','[]')",[native,owner,bridge,JSON.stringify({provider_environment:environment.toUpperCase(),hedging:true})]);
 await db.query("insert into account_brain_assignments(customer_id,execution_account_id,policy_version,risk_preference) values($1,$2,'1',.2)",[owner,id]);
 const entitlement=crypto.randomUUID();await db.query("insert into phase_h_entitlements values($1,$2,'ACTIVE',$3,now()+interval '1 day',$4,'FOUNDING_AUTO_EXECUTION',null)",[entitlement,owner,environment==='live'?'OWNER_LIVE':'OWNER_DEMO',id]);await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE')",[owner,id,entitlement]);await db.query('insert into risk_acknowledgements values($1,$2)',[owner,id]);
 return {id,native,bridge,provider,environment,account_mode:mode};
}
function profile(a:any,risk=.2){return {schema:'owner-forex-phase3-trial/v1',bundle:'OWNER_FOREX_PHASE3_TRIAL',risk_pct:risk,expires_at:new Date(Date.now()+3600000).toISOString(),strategies:ownerForexTrialChoices(a).filter(c=>c.id===gold).map(c=>c.frozen_strategy)}}
async function configure(db:PGlite,a:any,p=profile(a),actor=owner){return (await db.query('select configure_owner_forex_phase3_trial($1,$2,$3) result',[actor,a.id,JSON.stringify(p)])).rows[0].result as any}
async function start(db:PGlite,a:any){return db.query("select set_customer_account_runtime($1,$1,$2,'START')",[owner,a.id])}
function entry(a:any,p:any){
 const at=Date.now()-1000,created=new Date(at).toISOString(),closed=new Date(at-1000).toISOString(),opened=new Date(at-3601000).toISOString(),expires=new Date(at+89000).toISOString();
 const s={source:'owner_trial',status:'active',market_type:'forex',signal_identity:'private:'+crypto.randomUUID(),customer_id:owner,execution_account_id:a.id,profile_revision:p.profile_revision,strategy_id:gold,strategy_version:'1.0.0',symbol:'XAUUSD',timeframe:'1h',direction:'buy',entry_low:100,entry_high:100,stop_loss:99,tp1:101,tp2:102,confidence_score:90,grade:'A',created_at:created,expires_at:expires};
 const plan={identity:{strategy_id:gold,strategy_version:'1.0.0',certification_status:'RESEARCH',publication_mode:'SHADOW'},provenance:{evaluated_at:created,measured_release_id:null,evaluated_parameters:{entry_engine_version:1},owner_trial:{bundle:'OWNER_FOREX_PHASE3_TRIAL',customer_id:owner,execution_account_id:a.id,profile_revision:p.profile_revision,provider_account_identity:a.native,environment:a.environment,account_mode:a.account_mode},market_data_source:'mt5_hashibridge:investor',candle_boundary:{closed_only:true,last_open_time:opened}},market_context:{symbol:'XAUUSD',timeframe:'1h'},decision:{qualified:true,action:'BUY'},risk_proposal:{maximum_holding:{bars:6,timeframe:'1h'},initial_stop:99,tp1:101,tp2:102},entry_plan:{zone:{low:100,high:100},expires_at:expires}};
 const confirmation={schema:'owner-forex-trial-confirmation/v1',reason:'broker_closed_bar_and_quote',symbol:'XAUUSD',timeframe:'1h',feed_identity:'investor',data_account_id:'investor-account',bridge_id:'investor-bridge',broker_symbol:'XAUUSD.r',source:'mt5_hashibridge:investor',bar_open_time:opened,bar_close_time:closed,bar_close_price:100,confirmed_at:created,quote_observed_at:created,bid:99.99,ask:100,price:100};return {s,plan,confirmation};
}
const publish=async(db:PGlite,a:any,p:any,e:any)=>(await db.query('select publish_owner_forex_trial_signal($1,$2,$3,$4,$5) result',[a.id,p.profile_revision,JSON.stringify(e.s),JSON.stringify(e.plan),JSON.stringify(e.confirmation)])).rows[0].result as any;
test('private trial manifest matches every mode and configuration remains owned, paused, bounded and source pinned',async()=>{
 const db=await database();try{
  for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'])for(const c of ownerForexTrialChoices({provider:mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP',environment:'demo',account_mode:mode}))assert.equal((await db.query('select owner_forex_trial_strategy_valid($1,$2) ok',[mode,JSON.stringify(c.frozen_strategy)])).rows[0].ok,true);
  const a=await account(db,'PROP_INSTANT');await assert.rejects(configure(db,a,profile(a),other),/OWNER_FOREX_ADMIN/);await assert.rejects(configure(db,a,profile(a,.35)),/RISK_LIMIT/);
  const altered=profile(a);altered.strategies[0].maxBarsInTrade=99;await assert.rejects(configure(db,a,altered),/FROZEN_STRATEGIES/);
  await assert.rejects(configure(db,a,{...profile(a),expires_at:new Date(Date.now()+31*86400000).toISOString()}),/FINITE_EXPIRY/);
  const saved=await configure(db,a);assert.equal(saved.execution_enabled,false);assert.equal(saved.profile.authorized_by,owner);assert.equal(saved.profile.execution_account_id,a.id);assert.equal(saved.profile.provider_account_identity,a.native);
  assert.equal((await db.query('select owner_forex_phase3_trial_permitted($1) ok',[a.id])).rows[0].ok,false);await start(db,a);assert.equal((await db.query('select owner_forex_phase3_trial_permitted($1) ok',[a.id])).rows[0].ok,true);
  await assert.rejects(configure(db,a),/PAUSE_ENTRIES/);await db.exec("set request.jwt.claim.role='authenticated'");await assert.rejects(configure(db,a),/SERVICE_ROLE/);
 }finally{await db.close()}
});
test('private signal reaches the ordinary atomic decision, dispatch and native claim with no public release or signal',async()=>{
 const db=await database();try{
  const a=await account(db),foreign=await account(db),saved=await configure(db,a),p=saved.profile;await start(db,a);const e=entry(a,p);
  const bad=structuredClone(e);bad.confirmation.quote_observed_at=new Date(Date.now()-31000).toISOString();await assert.rejects(publish(db,a,p,bad),/PRIVATE_ENTRY_LINEAGE/);
  const missing=structuredClone(e);delete (missing.confirmation as any).bar_close_time;await assert.rejects(publish(db,a,p,missing),/PRIVATE_ENTRY_LINEAGE/);
  const unscoped=structuredClone(e);delete (unscoped.s as any).symbol;delete (unscoped.confirmation as any).symbol;delete (unscoped.plan.market_context as any).symbol;await assert.rejects(publish(db,a,p,unscoped),/PRIVATE_ENTRY_LINEAGE/);
  const first=await publish(db,a,p,e);assert.equal(first.state,'PUBLISHED');assert.deepEqual(await publish(db,a,p,e),{id:first.id,state:'DUPLICATE'});
  assert.equal((await db.query('select count(*)::int n from signals')).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from strategy_release_candidates')).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from backtest_runs')).rows[0].n,0);
  assert.deepEqual((await db.query('select execution_account_id,signal_id from account_signal_authorization_jobs')).rows,[{execution_account_id:a.id,signal_id:first.id}]);
  await db.query("insert into account_policy_evidence(customer_id,execution_account_id,execution_instance_id,credential_ref,provider,symbol,observed_at,account_context,contract_specification,routing_policy,capabilities,pending_orders,source_reference) select customer_id,id,execution_instance_id,credential_ref,provider,'XAUUSD',clock_timestamp(),'{\"equity\":10000}','{}','{}','{}',0,'actual-account-fixture' from connected_execution_accounts where id=$1",[a.id]);
  const load=async(id=a.id)=>(await db.query('select load_production_account_authorization_input($1,$2,$3) value',[owner,id,first.id])).rows[0].value as any;
  const fresh=await load();assert.equal(fresh.admission,'OWNER_FOREX_PHASE3_TRIAL');assert.equal(fresh.owner_trial_permitted,true);assert.equal(fresh.measured_release,null);assert.equal(fresh.qualified_set,null);assert.equal(fresh.provisioning,null);assert.equal(fresh.owner_trial_confirmation.signal_id,first.id);await assert.rejects(load(foreign.id),/CURRENT_OWNER_FOREX_TRIAL|PRIVATE_SIGNAL/);
  const decision={authorityVersion:'account-policy-authority/v1',decisionId:'private-decision',customerId:owner,accountId:a.id,signalId:first.id,immutableAccountIdentity:a.id,policyProfileId:'account-policy',policyVersion:'1',brainProvider:a.provider,brainFamily:'PERSONAL',brainVersion:'1',decision:'ALLOW',reasonCodes:['OWNER_AUTHORIZED_FORWARD_TRIAL'],authorizedRiskPct:.2,executionIntent:{intentId:'private-intent',approvedQuantity:.1},configuration:{preset:'PROP_SAFE'},evaluatedAt:new Date().toISOString()};
  const plan={schema_version:'execution-plan/v1',status:'PLANNED',evaluation_id:'private-eval',execution_plan_id:'private-plan',routing:{account_id:a.id},strategy_plan:e.plan,risk_decision:{decision_id:decision.decisionId,account:{id:a.id,customer_id:owner},authorized_envelope:{authorized_risk_percent:.2}},capital_allocation_plan:{allocation:{quantity:.1}}};
  const commit=(hash=fresh.evidence_hash,d=decision,execution=plan,key='private-key')=>db.query('select commit_production_account_authorization($1,$2,$3,$4,$5,$6,$7) result',[owner,a.id,first.id,key,hash,JSON.stringify(d),JSON.stringify(execution)]);
  await assert.rejects(commit('stale'),/EVIDENCE_CHANGED/);await assert.rejects(commit(fresh.evidence_hash,{...decision,authorizedRiskPct:.3}),/RISK_LIMIT/);
  assert.equal((await commit()).rows[0].result.decision,'ALLOW');assert.equal((await commit()).rows[0].result.idempotent,true);
  await db.query("update account_signal_authorization_jobs set state='RECORDED',decision_id=$2 where signal_id=$1",[first.id,decision.decisionId]);assert.equal((await db.query('select * from claim_account_dispatch(10)')).rows.length,1);
  await db.query('select assert_confirmed_account_entry($1,$2,$3)',[owner,a.id,first.id]);await assert.rejects(db.query('select assert_confirmed_account_entry($1,$2,$3)',[other,a.id,first.id]),/PRIVATE_ENTRY/);
  await db.query("insert into certified_runtime_claims values('private-plan',$1,'completed')",[a.id]);const command=crypto.randomUUID();await db.query("insert into mt5_commands(id,account_id,bridge_id,operation,payload,idempotency_key,status,expires_at) values($1,$2,$3,'OPEN_POSITION',$4,'deterministic','received',now()+interval '1 minute')",[command,a.native,a.bridge,JSON.stringify({phase_d_decision_id:decision.decisionId,certified:true,deterministic_identity:'deterministic',execution_plan_id:'private-plan'})]);
  assert.equal((await db.query('select * from claim_mt5_command($1,$2,$3,$4)',[a.native,owner,a.bridge,'worker'])).rows[0].id,command);
  await db.query('select revoke_owner_forex_phase3_trial($1,$2)',[owner,a.id]);assert.equal((await db.query('select owner_forex_trial_entry_current($1,$2) ok',[a.id,first.id])).rows[0].ok,false);await assert.rejects(load(),/CURRENT_OWNER/);
  const after=(await db.query('select execution_enabled,monitor_enabled,runtime_control,policy_overrides from connected_execution_accounts where id=$1',[a.id])).rows[0];assert.equal(after.execution_enabled,false);assert.equal(after.monitor_enabled,true);assert.equal(after.runtime_control,'PAUSE_NEW_ENTRIES');assert.equal(Object.hasOwn(after.policy_overrides,'owner_forex_phase3_trial'),false);
  const sync=crypto.randomUUID();await db.query("insert into mt5_commands(id,account_id,bridge_id,operation,payload,idempotency_key,status,expires_at) values($1,$2,$3,'SYNC_ACCOUNT','{}','manage','received',now()+interval '1 minute')",[sync,a.native,a.bridge]);assert.equal((await db.query('select * from claim_mt5_command($1,$2,$3,$4)',[a.native,owner,a.bridge,'worker'])).rows[0].id,sync);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[other]);await db.exec('set role authenticated');assert.equal((await db.query('select count(*)::int n from owner_forex_trial_signals')).rows[0].n,0);
 }finally{await db.close()}
});
test('a private trial cannot create or replace normal bounded live permission',async()=>{
 const db=await database();try{
  const a=await account(db,'PERSONAL','live');await configure(db,a);assert.equal((await db.query('select owner_forex_phase3_trial_permitted($1,false) ok',[a.id])).rows[0].ok,false);await assert.rejects(start(db,a),/CURRENT_ENVIRONMENT_AUTHORIZATION/);
  const certification=crypto.randomUUID(),demo=crypto.randomUUID();await db.query("insert into customer_system_certification_runs values($1,$2,$3,'PASSED','VERIFIED')",[certification,demo,owner]);
  await db.query("insert into account_live_permissions select id,customer_id,$2,$3,policy_version,jsonb_build_object('preset',policy_preset)||policy_overrides->'policy_configuration',20000,.25,now()+interval '1 hour',null from connected_execution_accounts where id=$1",[a.id,demo,certification]);
  await start(db,a);assert.equal((await db.query('select owner_forex_phase3_trial_permitted($1) ok',[a.id])).rows[0].ok,true);
  await db.query('update account_live_permissions set revoked_at=clock_timestamp() where execution_account_id=$1',[a.id]);assert.equal((await db.query('select owner_forex_phase3_trial_permitted($1) ok',[a.id])).rows[0].ok,false);
  assert.equal((await db.query('select count(*)::int n from strategy_release_candidates')).rows[0].n,0);
 }finally{await db.close()}
});
