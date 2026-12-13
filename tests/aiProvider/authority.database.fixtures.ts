import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from '../operations/support/accountSchema.mjs';
import {installAiOpportunityRuntime} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
export const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
// Existing execution fixture, using the actual migrations and claim functions.
function sqlFunction(source:string,name:string){const re=new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'),start=source.search(re);assert.ok(start>=0,name);const opening=source.indexOf('$$',start),end=source.indexOf('$$;',opening+2);assert.ok(end>opening,name);return source.slice(start,end+3)}
async function baseExecutionDatabase(){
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

export async function createAiExecutionDatabase(options:{now?:string}={}){
 const db=await baseExecutionDatabase();
 try{
 await db.exec(`
 create table mt5_symbol_specs(account_id uuid,canonical_symbol text,broker_symbol text);
 alter table execution_account_runtime_proof add id uuid default gen_random_uuid(),add execution_scope_key text,add environment text,add monitor_status text;
 alter table crypto_account_execution_truth add execution_plan_id text;
 alter table mt5_account_execution_truth add execution_plan_id text,add mt5_account_id uuid,add bridge_id text,add signal_id uuid,add decision_id text,add intent_id text,add command_id uuid,add provider_order_id text,add provider_position_id text,add policy_profile_id text,add policy_version text,add brain_version text,add approved_quantity numeric,add authorized_risk_pct numeric,add incident_code text,add lineage jsonb,add last_provider_evidence jsonb,add updated_at timestamptz;
 alter table mt5_accounts add policy jsonb default '{}',add account_type text,add execution_mode text,add connection_status text,add server text;
 alter table mt5_account_snapshots add balance numeric,add equity numeric,add margin numeric,add free_margin numeric,add currency text,add leverage numeric,add history jsonb;
 alter table mt5_commands add intended_policy jsonb,add signal_id uuid,add error_code text,add owner_id uuid,add provider text;
 create unique index fixture_mt5_command_key on mt5_commands(account_id,idempotency_key);
 alter table certified_runtime_claims add id uuid default gen_random_uuid(),add idempotency_key text,add owner text,add claimed_at timestamptz,add lease_expires_at timestamptz,add completed_at timestamptz;
 `);
 const measured=await readFile('supabase/migrations/20261017014250_measured_execution_lineage.sql','utf8');
 await db.exec(measured.slice(measured.indexOf('create table public.account_observed_risk_tracking'),measured.indexOf('-- Quarantine is global')));
 const bounded=await readFile('supabase/migrations/20261030172615_bounded_live_execution.sql','utf8');
 await db.exec(sqlFunction(bounded,'track_current_provider_risk'));
 await db.exec(sqlFunction(bounded,'enqueue_phase_e_mt5_intent'));
 const claims=await readFile('supabase/migrations/20260727000000_phase1ga_certified_runtime_preparation.sql','utf8');
 await db.exec(sqlFunction(claims,'claim_certified_execution'));
 const cell47=await readFile('supabase/migrations/20261208120000_cell47_crypto_prop.sql','utf8');
 await db.exec(cell47.slice(0,cell47.indexOf('create function public.admin_set_cell47_account_controls')));
 await db.exec(sqlFunction(cell47,'admin_set_cell47_account_controls'));
 for(const name of ['enqueue_cell47_account_intents','claim_cell47_account_intent'])await db.exec(sqlFunction(cell47,name).replace(/^create function/i,'create or replace function'));
 await db.exec(sqlFunction(await readFile('supabase/migrations/20261208130000_cell47_execution_authority.sql','utf8'),'authorize_cell47_bybit_entry'));
 await db.exec(await readFile('supabase/migrations/20261212151000_hyro_instant_evidence_cycles.sql','utf8'));
 for(const name of ['20261113140000_prop_funded_profit_cutoff.sql','20261113160000_prop_payout_window_profiles.sql','20261114015908_prop_continuous_profit_behavior.sql'])await db.exec(await readFile('supabase/migrations/'+name,'utf8'));
 const modes=await readFile('supabase/migrations/20261212120000_phase3_prop_account_modes.sql','utf8');
 await db.exec(modes.slice(modes.indexOf('create or replace function public.phase3_prop_rules_validated'),modes.indexOf('create or replace function public.assign_customer_account_brain')));
 await db.exec(await readFile('supabase/migrations/20261212121000_phase3_prop_profit_cycles.sql','utf8'));
 const house=await readFile('supabase/migrations/20261118120000_house_money_state.sql','utf8');
 await db.exec(house.slice(0,house.indexOf('-- Opt in existing account policies')));
 await db.exec(await readFile('supabase/migrations/20261212122000_phase3_mt5_evidence.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/20261212122500_phase3_prop_withdrawal_reconciliation.sql','utf8'));
 await installAiOpportunityRuntime(db,options);
 await db.exec(await readFile('supabase/migrations/20261213130000_ai_execution_authority.sql','utf8'));
 // Advance the same clock through the real source and execution functions. Only
 // time is controlled; all production admission, ownership and claim SQL remains.
 if(options.now){
  const functions=await db.query<{definition:string}>("select pg_get_functiondef(p.oid) definition from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.proname<>'fixture_ai_now'");
  for(const f of functions.rows){const timed=f.definition.replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()');if(timed!==f.definition)await db.exec(timed);}
 }
 return db;
 }catch(error){
  await db.close();const e=error as {message?:string;code?:string;position?:string;internalPosition?:string;query?:string;internalQuery?:string;where?:string};
  const at=Number(e.position??e.internalPosition??0),source=String(e.query??e.internalQuery??'');
  throw Error(`${e.message??String(error)} [code=${e.code??''} position=${at}] ${e.where??''} ${source.slice(Math.max(0,at-140),at+140)}`);
 }
}
