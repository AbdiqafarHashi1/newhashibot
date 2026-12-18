import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {mediaSnapshot,freeMediaSnapshot} from './subscriberMedia.fixtures.ts';

/** Minimal platform schema plus the actual text reservation, TP1 proof, media and content-control migrations. */
export const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',customer='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const migration=readFileSync('supabase/migrations/20261213014035_subscriber_lifecycle_media.sql','utf8');
const tp1Migration=readFileSync('supabase/migrations/20261213023600_subscriber_tp1_only_media.sql','utf8');
const old=readFileSync('supabase/migrations/20261002120000_phase_m_canonical_reporting_validation.sql','utf8');
const realTextFinish=old.slice(old.indexOf('CREATE OR REPLACE FUNCTION public.finish_canonical_delivery_part'),old.indexOf('CREATE OR REPLACE FUNCTION public.retry_signal_publication_work'));
const baseline=`
create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;grant usage on schema auth to authenticated,service_role;
create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${customer}');
create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('fixture.role',true),''),'service_role')$$;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.viewer',true),'')::uuid$$;
create table profiles(id uuid primary key,role text);insert into profiles values('${owner}','admin'),('${customer}','customer');
create function public.is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
create table telegram_hub_audit(id uuid default gen_random_uuid(),actor_id uuid,action text,audience text,details jsonb);
create table telegram_audience_configuration(audience text primary key,chat_id text,enabled boolean,bot_permission_verified_at timestamptz);
insert into telegram_audience_configuration values('VIP_CRYPTO','-1001234567890',true,now()),('VIP_FOREX_GOLD','-1002234567890',true,now()),('FREE','-1003234567890',true,now());
create table canonical_lifecycle_events(id uuid primary key,event_key text,event_type text,event_version integer,signal_id uuid,execution_id uuid,customer_id uuid,occurred_at timestamptz,payload jsonb,created_at timestamptz default now(),unique(event_key,event_version));
create table signal_editorial_program(id integer primary key,enabled boolean,valid_until timestamptz);
insert into signal_editorial_program values(1,false,null);
create table signal_publication_work(id uuid primary key default gen_random_uuid(),created_at timestamptz default now(),event_key text,attempt_count integer default 0,entity_type text,entity_id uuid,event_type text,event_version integer,destination text,customer_id uuid,status text,lease_token uuid,lease_owner text,lease_expires_at timestamptz,last_error text,next_attempt_at timestamptz default now(),updated_at timestamptz default now());
create table canonical_telegram_delivery_parts(id uuid primary key default gen_random_uuid(),publication_work_id uuid references signal_publication_work(id),message_identity text unique,attempt_count integer default 0,operation text default 'SEND',edited_from_message_id text,message_part integer,state text,telegram_message_id text,last_error text,next_attempt_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
`;
export async function createDb(options:{presentation?:boolean}={}){const db=new PGlite();const prior=readFileSync('supabase/migrations/20261021053541_release1_publication_membership_recovery.sql','utf8');const reserve=prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.reserve_canonical_delivery_part'),prior.indexOf('create or replace function public.install_hashibot_release_schedules'));await db.exec(baseline+realTextFinish+reserve+migration+tp1Migration+readFileSync('supabase/migrations/20261213031939_telegram_channel_content_controls.sql','utf8'));if(options.presentation)await db.exec(readFileSync('supabase/migrations/20261218132000_telegram_presentation_policy.sql','utf8'));return db;}
export async function enabled(db:PGlite,value=true){
  await db.exec(`set fixture.role='authenticated';set fixture.viewer='${owner}'`);
  await db.query('select set_subscriber_media_enabled($1)',[value]);
  await db.exec("set fixture.role='service_role';set fixture.viewer=''");
}
let seedCounter=0;
type SeedOptions={free?:boolean;parentChat?:string|null;childChat?:string|null;parentStatus?:string;noParent?:boolean;badReference?:boolean;old?:boolean;noQualification?:boolean;outcome?:string;mutate?:(snapshot:ReturnType<typeof mediaSnapshot>)=>void};
export async function seed(db:PGlite,options:SeedOptions={}){
  const snap=(options.free?freeMediaSnapshot:mediaSnapshot)(Date.now()-(options.old?3*3600_000:30_000));
  snap.parent.id=crypto.randomUUID();snap.event.id=crypto.randomUUID();
  // Different setup epochs allow independent seeded examples in one database.
  const suffix=String(++seedCounter),eventPrefix=snap.parent.event_key.slice(0,snap.parent.event_key.lastIndexOf(':'))+suffix;
  const oldPrefix=snap.parent.event_key.slice(0,snap.parent.event_key.lastIndexOf(':'));
  snap.parent.event_key=snap.parent.event_key.replace(oldPrefix,eventPrefix);snap.event.event_key=snap.event.event_key.replace(oldPrefix,eventPrefix);
  if(!options.free){snap.parent.payload.setup_id=eventPrefix;(snap.parent.payload.lifecycle as Record<string,unknown>).parent_conditional_id=eventPrefix;snap.event.payload.setup_id=eventPrefix;}
  if(options.free&&snap.qualification){const q=snap.qualification;q.parent.id=crypto.randomUUID();q.event.id=crypto.randomUUID();
    q.parent.event_key=eventPrefix+':CONFIRMED';q.event.event_key=eventPrefix+':PRIMARY_RESULT';q.parent.payload.setup_id=eventPrefix;
    (q.parent.payload.lifecycle as Record<string,unknown>).parent_conditional_id=eventPrefix;q.event.payload.setup_id=eventPrefix;
    snap.parent.payload.reference=q.parent.id.slice(0,12);snap.event.payload.reference=q.parent.id.slice(0,12);
  }
  if(options.outcome){snap.event.payload.outcome=options.outcome;snap.event.payload.level=options.outcome==='TP2'?120:options.outcome==='STOP'?90:110;}
  options.mutate?.(snap);
  if(options.badReference)snap.parent.payload.reference='deadbeef-123';
  for(const e of [...(options.free&&!options.noQualification&&snap.qualification?[snap.qualification.parent,snap.qualification.event]:[]),snap.parent,snap.event])await db.query('insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload) values($1,$2,$3,$4,$5,$6)',[e.id,e.event_key,e.event_type,e.event_version,e.occurred_at,JSON.stringify(e.payload)]);
  const destination=options.free?'free':'vip_crypto',room=options.free?'-1003234567890':'-1001234567890';
  const parentWork=crypto.randomUUID(),work=crypto.randomUUID(),lease=crypto.randomUUID();
  await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status) values($1,'lifecycle_event',$2,$3,1,$4,$5)",[parentWork,snap.parent.id,snap.parent.event_type,destination,options.parentStatus??'sent']);
  await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_type,event_version,destination,status,lease_token) values($1,'lifecycle_event',$2,$3,1,$4,'processing',$5)",[work,snap.event.id,snap.event.event_type,destination,lease]);
  let parentPart:string|null=null;
  if(!options.noParent){parentPart=crypto.randomUUID();await db.query("insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state,telegram_message_id,telegram_chat_id) values($1,$2,0,'DELIVERED','700',$3)",[parentPart,parentWork,options.parentChat===undefined?room:options.parentChat]);}
  const part=crypto.randomUUID();await db.query("insert into canonical_telegram_delivery_parts(id,publication_work_id,message_part,state) values($1,$2,0,'RESERVED')",[part,work]);
  await db.query("select finish_canonical_delivery_part($1,'DELIVERED','701')",[part]);
  const actualChat=options.childChat===undefined?room:options.childChat;
  if(actualChat)await db.query("select record_canonical_telegram_room($1,'701',$2)",[part,actualChat]);
  await db.query("select finish_signal_publication_work($1,$2,'sent')",[work,lease]);
  return{snap,work,parentWork,part,parentPart,room};
}
export const claimed=async(db:PGlite)=>(await db.query<any>("select * from claim_subscriber_lifecycle_media('fixture',1)")).rows;
export const begin=async(db:PGlite,m:any)=>(await db.query<any>("select begin_subscriber_media_send($1,$2,'phase-o-artifacts',$3,$4) as result",[m.id,m.lease_token,'subscriber-media/'+m.id+'/'+'a'.repeat(64)+'.png','a'.repeat(64)])).rows[0].result;
