import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {createDb as createContentPolicyDatabase} from '../telegram/contentPolicy.database.fixtures.ts';
import type {AiOpportunityInput} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
/** The predecessor-only SQL tests intentionally retain that migration's source
 * scope. New-profile tests use aiOpportunityEvidenceScope and the actual new SQL. */
export function preProfileAiOpportunityEvidenceScope(input:AiOpportunityInput){
 return {policyVersion:input.policyVersion,observations:input.observations.map(o=>({id:o.id,identity:o.identity,bars:o.bars}))};
}
const table=async(db:PGlite,name:string)=>!!(await db.query<{present:string|null}>('select to_regclass($1)::text present',[name])).rows[0].present;
const migration=(name:string)=>readFile('supabase/migrations/'+name,'utf8');
/** Applies the actual new SQL plus its actual paid-ledger and channel-control predecessors.
 * Existing execution test databases can use this installer before the execution-authority migration. */
export async function installAiOpportunityRuntime(db:PGlite,options:{now?:string}={}){
 await db.exec("create or replace function fixture_ai_now() returns timestamptz language sql as $$select coalesce(nullif(current_setting('fixture.ai.now',true),''),clock_timestamp()::text)::timestamptz$$;");
 if(options.now)await db.query("select set_config('fixture.ai.now',$1,false)",[options.now]);
 const sql=(value:string)=>options.now?value.replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'):value;
 if(!await table(db,'phase_o_agent_configurations')){
  const fixture=await readFile('tests/operations/aiGenerationBudget.database.test.mjs','utf8');
  const schema=fixture.slice(fixture.indexOf('create table phase_o_agent_configurations'),fixture.indexOf('`;'));
  await db.exec(schema);
 }
 if(!await table(db,'signals'))await db.exec('create table signals(id uuid primary key);');
 if(!await table(db,'scanner_runs'))await db.exec('create table scanner_runs(id uuid primary key);');
 if(!await table(db,'vip_engine_state'))await db.exec("create table vip_engine_state(id integer primary key,state jsonb);insert into vip_engine_state values(1,'{}');");
 if(!await table(db,'vip_native_signal_state'))await db.exec("create table vip_native_signal_state(mode text primary key,state jsonb);insert into vip_native_signal_state values('PUBLISH','{}'),('SHADOW','{}');");
 if(!await table(db,'canonical_lifecycle_events')){
  const fixture=await readFile('tests/telegram/contentPolicy.database.fixtures.ts','utf8');
  const schema=fixture.slice(fixture.indexOf('create table telegram_hub_audit'),fixture.indexOf('`;'));
  await db.exec(schema);
  const old=await migration('20261002120000_phase_m_canonical_reporting_validation.sql');
  await db.exec(old.slice(old.indexOf('CREATE OR REPLACE FUNCTION public.finish_canonical_delivery_part'),old.indexOf('CREATE OR REPLACE FUNCTION public.retry_signal_publication_work')));
  const prior=await migration('20261021053541_release1_publication_membership_recovery.sql');
  await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.reserve_canonical_delivery_part'),prior.indexOf('create or replace function public.install_hashibot_release_schedules')));
  for(const file of ['20261213014035_subscriber_lifecycle_media.sql','20261213023600_subscriber_tp1_only_media.sql','20261213031939_telegram_channel_content_controls.sql'])await db.exec(sql(await migration(file)));
 }
 await db.exec('alter table canonical_lifecycle_events alter column id set default gen_random_uuid();alter table canonical_lifecycle_events add column if not exists content_hash text;create unique index if not exists fixture_ai_outbox_key on signal_publication_work(event_key);');
 if(!await table(db,'vip_free_samples')){const original=await migration('20261205090000_vip_signal_arbitration.sql');await db.exec(original.slice(original.indexOf('create table public.vip_free_samples'),original.indexOf('create function public.enqueue_vip_free_sample')));}
 if(!(await db.query<{found:string|null}>("select to_regprocedure('public.vip_first_part_received(uuid)')::text found")).rows[0].found){const original=await migration('20261211061000_final_signal_release.sql');await db.exec(original.slice(original.indexOf('create function public.vip_first_part_received'),original.indexOf('-- Time-limited Forex plans')));}
 if(!await table(db,'ai_generation_requests'))await db.exec(sql(await migration('20261213014408_professional_ai_generation_budget.sql')));
 if(!await table(db,'scanner_ai_reviews'))await db.exec(sql(await migration('20261213023842_bounded_scanner_ai_review.sql')));
 if(!await table(db,'opportunity_scout_reviews'))await db.exec(sql(await migration('20261213031434_bounded_opportunity_scout.sql')));
 await db.exec(sql(await migration('20261213120000_ai_opportunity_runtime.sql')));
}
export async function createAiOpportunityDatabase(options:{now?:string}={}){
 const db=await createContentPolicyDatabase();try{await installAiOpportunityRuntime(db,options);return db;}catch(error){await db.close();throw error;}
}
