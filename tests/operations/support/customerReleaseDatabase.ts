import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './accountSchema.mjs';
export const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
function sqlFunction(source:string,name:string){const re=new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'),start=source.search(re);assert.ok(start>=0,name);const opening=source.indexOf('$$',start),end=source.indexOf('$$;',opening+2);assert.ok(end>opening,name);return source.slice(start,end+3)}
export async function customerReleaseDatabase(){
 const db=new PGlite();await db.exec(accountSchema);
 await db.exec(`create function prevent_monitor_evidence_mutation() returns trigger language plpgsql as $$begin raise exception 'IMMUTABLE';end$$;
 alter table connected_execution_accounts add runtime_control text default 'PAUSE_NEW_ENTRIES';
 alter table crypto_account_execution_truth add id uuid default gen_random_uuid(),add created_at timestamptz default now();
 create table mt5_account_execution_truth(id uuid,customer_id uuid,execution_account_id uuid,lifecycle_state text,created_at timestamptz);
 create table cell47_account_intents(execution_account_id uuid,state text,reason text,updated_at timestamptz);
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
 const selection=await readFile('supabase/migrations/20261112172016_account_strategy_selection.sql','utf8');await db.exec(sqlFunction(selection,'admin_set_account_strategies'));
 await db.exec(await readFile('supabase/migrations/20261212130000_customer_owner_approved_releases.sql','utf8'));
 await db.query("insert into profiles values($1,'admin'),($2,'user')",[owner,other]);return db;
}
export async function customerReleaseAccount(db:PGlite,mode='PERSONAL',environment='demo',customer=other){
 const id=crypto.randomUUID(),native=crypto.randomUUID(),bridge='bridge:'+id,provider=mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP';
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_preset,policy_overrides,account_mode,immutable_identity,enabled,execution_enabled,monitor_enabled,provider_health,last_synchronized_at) values($1::uuid,$2,$3,$3,$4,$5,'bound-secret',now(),'account-policy','1','PROP_SAFE','{\"policy_configuration\":{\"preset\":\"PROP_SAFE\",\"riskPerTradePct\":0.2}}',$6,$1::uuid::text,true,false,true,'healthy',now())",[id,customer,native,provider,environment,mode]);
 await db.query("insert into mt5_bridge_registry(bridge_id,status,lease_expires_at) values($1,'healthy',now()+interval '1 hour')",[bridge]);
 await db.query("insert into mt5_accounts(id,user_id,bridge_id,credential_ref,provider_health,last_heartbeat_at) values($1,$2,$3,'bound-secret','healthy',now())",[native,customer,bridge]);
 await db.query("insert into mt5_account_snapshots(account_id,owner_id,bridge_id,captured_at,terminal_identity,terminal_authenticated,read_status,positions,orders) values($1,$2,$3,clock_timestamp(),$4,true,'{\"positions\":true,\"orders\":true}','[]','[]')",[native,customer,bridge,JSON.stringify({provider_environment:environment.toUpperCase(),hedging:true})]);
 await db.query("insert into account_brain_assignments(customer_id,execution_account_id,policy_version,risk_preference) values($1,$2,'1',.2)",[customer,id]);
 const payment=crypto.randomUUID();await db.query("insert into commerce_payment_attempts values($1,$2,'SUCCEEDED')",[payment,customer]); const entitlement=crypto.randomUUID();await db.query("insert into phase_h_entitlements values($1,$2,'ACTIVE',$3,now()+interval '1 day',$4,'FOUNDING_AUTO_EXECUTION',$5)",[entitlement,customer,'PAYMENT',id,payment]);await db.query("insert into execution_entitlement_bindings values($1,$2,$3,'ACTIVE')",[customer,id,entitlement]);await db.query('insert into risk_acknowledgements values($1,$2)',[customer,id]);
 return {id,native,bridge,provider,environment,account_mode:mode,customer_id:customer};
}
