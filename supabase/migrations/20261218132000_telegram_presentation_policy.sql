-- Created with `supabase migration new telegram_presentation_policy` as
-- 20261218091351. Before deployment, its version was moved to 20261218132000
-- so fresh replay and live rollout both follow the existing baseline through
-- 20261218131000. No previously applied migration or SQL behavior was changed.
begin;

-- New cards use a versioned deterministic layout. Historical image bytes and
-- uncertain/in-flight receipts keep their original template identity.
alter table public.subscriber_lifecycle_media drop constraint subscriber_lifecycle_media_template_version_check;
alter table public.subscriber_lifecycle_media add constraint subscriber_lifecycle_media_template_version_check
 check(template_version in('lifecycle-png/v1','lifecycle-png/v2'));
alter table public.subscriber_lifecycle_media alter column template_version set default 'lifecycle-png/v2';
update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error='MEDIA_TEMPLATE_UPGRADED',
 lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where template_version='lifecycle-png/v1' and state in('PENDING','RETRY','CLAIMED');

-- Owner-approved presentation: confirmed signals are the normal feed; public
-- watches remain an optional delivery switch. Internal scans/execution are unchanged.
create or replace function hashibot_private.telegram_content_keys() returns text[]
language sql immutable set search_path='' as $$ select array[
 'new_signals','conditional_setups','tp1','tp2','stop_loss','break_even','trailing_updates','management_updates',
 'expiry','cancellation','briefs','news','market_analysis','opportunity_watchlist','education','daily_recap',
 'promotions','tp1_images','result_images','admin_alerts']::text[] $$;
update public.telegram_channel_content_policy
 set content=jsonb_set(content,'{result_images}',to_jsonb(audience<>'ADMIN')),
     version=version+1,updated_at=clock_timestamp();
update public.telegram_channel_content_policy
 set content=jsonb_set(content,'{conditional_setups}','false'::jsonb)
 where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD');
insert into hashibot_private.telegram_content_discard_before(audience,category,discarded_at)
 select audience,'conditional_setups',clock_timestamp() from public.telegram_channel_content_policy
 where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD')
 on conflict(audience,category) do update set discarded_at=excluded.discarded_at;
-- Queued watches are muted; sent watches retain their closure/confirmation replies.
update public.signal_publication_work w set status=status
 where destination in('free','vip_crypto','vip_forex_gold') and status in('pending','failed','processing')
 and not exists(select 1 from public.canonical_telegram_delivery_parts d where d.publication_work_id=w.id
  and d.state='RESERVED' and d.dispatch_authorized_at is not null);

-- A milestone key scopes idempotence per signal and outcome. TP1 keys are unchanged.
create or replace function hashibot_private.subscriber_media_milestone(p_source jsonb)
returns text language sql immutable set search_path='' as $$
 select case when p_source#>>'{event,event_type}'='AI_OPPORTUNITY'
  then case p_source#>>'{event,payload,event_type}' when 'TP1' then 'TP1' when 'TP2' then 'TP2' when 'SL' then 'STOP' end
  else case p_source#>>'{event,payload,outcome}' when 'TP1' then 'TP1' when 'TP2' then 'TP2' when 'STOP' then 'STOP' end end
$$;


-- Canonical target/stop images use the original confirmed plan and its exact level.
create or replace function hashibot_private.subscriber_tp1_paid_proof(p_source jsonb,p_destination text)
returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare e jsonb:=p_source->'event';parent jsonb:=p_source->'parent';p jsonb:=e->'payload';plan jsonb:=parent->'payload'->'lifecycle';
 setup text:=p->>'setup_id';kind text:=e->>'event_type';side integer;entry numeric;stop numeric;first_target numeric;second_target numeric;level numeric;expected_level numeric;milestone text:=p->>'outcome';
begin
 if coalesce(p_destination,'') not in('vip_crypto','vip_forex_gold') or coalesce(p->>'outcome','') not in('TP1','TP2','STOP')
  or coalesce(kind,'') not in('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  or p->>'channel' is distinct from p_destination or parent->'payload'->>'channel' is distinct from p_destination
  or parent->>'event_type' is distinct from 'VIP_CONDITIONAL' or plan->>'signal_status' is distinct from 'CONFIRMED'
  or coalesce(setup,'')!~'^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):[0-9]+$'
  or parent->>'event_key' is distinct from setup||':CONFIRMED' or plan->>'parent_conditional_id' is distinct from setup
  or left(coalesce(e->>'event_key',''),length(setup)+1)<>setup||':'
  or (parent->'payload'->>'setup_id' is not null and parent->'payload'->>'setup_id'<>setup)
  or coalesce(p->>'symbol','')!~'^[A-Z0-9]{3,20}$' or plan->>'symbol' is distinct from p->>'symbol'
  or coalesce(p->>'direction','') not in('LONG','SHORT') or plan->>'direction' is distinct from p->>'direction'
  or position(':'||(p->>'symbol')||':'||(p->>'direction')||':' in setup)=0
  or (p->>'strategy_id' is not null and p->>'strategy_id' is distinct from plan->>'strategy_id')
  or (p->>'strategy_version' is not null and p->>'strategy_version' is distinct from plan->>'strategy_version') then return false;end if;
 if kind='VIP_FX_REFERENCE_RESULT' and (p_destination<>'vip_forex_gold' or p->>'kind' is distinct from 'BID_CHART_REFERENCE')
  or kind='VIP_CRYPTO_REFERENCE_OUTCOME' and p_destination<>'vip_crypto' then return false;end if;
 -- Current NATIVE_REFERENCE / DAILY_SPOT_TRAIL / FULL_TARGET contracts do not publish a named partial TP1.
 -- A second target is optional; a collapsed equal-target plan is a full exit, not a TP1 milestone.
 if plan->>'management' is not null or jsonb_typeof(plan->'entry_price') is distinct from 'number'
  or jsonb_typeof(plan->'sl') is distinct from 'number' or jsonb_typeof(plan->'tp1') is distinct from 'number' then return false;end if;
 entry:=(plan->>'entry_price')::numeric;stop:=(plan->>'sl')::numeric;first_target:=(plan->>'tp1')::numeric;
 side:=case p->>'direction' when 'LONG' then 1 else -1 end;
 if entry<=0 or stop<=0 or first_target<=0 or side*(entry-stop)<=0 or side*(first_target-entry)<=0 then return false;end if;
 if plan->'tp2' is not null and plan->'tp2'<>'null'::jsonb then
  if jsonb_typeof(plan->'tp2')<>'number' then return false;end if;second_target:=(plan->>'tp2')::numeric;
  if second_target<=0 or side*(second_target-first_target)<=0 or abs(second_target-first_target)<=greatest(second_target,first_target)*0.0000000001 then return false;end if;
 end if;
 expected_level:=case milestone when 'TP1' then first_target when 'TP2' then second_target when 'STOP' then stop end;
 if expected_level is null then return false;end if;
 if kind='VIP_FX_REFERENCE_RESULT' and milestone in('TP1','STOP') and (p->'level' is null or p->'level'='null'::jsonb) then level:=expected_level;
 else if jsonb_typeof(p->'level') is distinct from 'number' then return false;end if;level:=(p->>'level')::numeric;end if;
 if level<=0 or abs(level-expected_level)>greatest(level,expected_level)*0.0000000001
  or (e->>'event_version')::integer<1 or (e->>'occurred_at')::timestamptz<(parent->>'occurred_at')::timestamptz then return false;end if;
 return true;
exception when others then return false;
end$$;

create or replace function hashibot_private.subscriber_tp1_media_eligible_before_ai(p_source jsonb,p_destination text,p_qualification jsonb default null)
returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare e jsonb:=p_source->'event';parent jsonb:=p_source->'parent';p jsonb:=e->'payload';preview jsonb:=parent->'payload';setup text;
begin
 if p_destination<>'free' then return hashibot_private.subscriber_tp1_paid_proof(p_source,p_destination);end if;
 if coalesce(p->>'outcome','') not in('TP1','TP2','STOP') or e->>'event_type' is distinct from 'VIP_FREE_SAMPLE' or parent->>'event_type' is distinct from 'VIP_FREE_SAMPLE'
  or p->>'kind' is distinct from 'RESULT' or preview->>'kind' is distinct from 'PREVIEW' or coalesce(e->>'event_key','') not like '%:FREE_RESULT'
  or coalesce(p->>'symbol','')!~'^[A-Z0-9]{3,20}$' or p->>'symbol' is distinct from preview->>'symbol'
  or coalesce(p->>'reference','')!~'^[a-f0-9-]{12}$' or p->>'reference' is distinct from preview->>'reference'
  or (e->>'occurred_at')::timestamptz<(parent->>'occurred_at')::timestamptz then return false;end if;
 setup:=left(e->>'event_key',-length(':FREE_RESULT'));
 if parent->>'event_key' is distinct from setup||':FREE_PREVIEW' or p_qualification is null
  or not hashibot_private.subscriber_tp1_paid_proof(p_qualification,p_qualification->'event'->'payload'->>'channel')
  or p_qualification->'event'->'payload'->>'outcome' is distinct from p->>'outcome'
  or p_qualification->'event'->'payload'->>'setup_id' is distinct from setup
  or p_qualification->'event'->'payload'->>'symbol' is distinct from p->>'symbol'
  or (p_qualification->'event'->>'occurred_at')::timestamptz is distinct from (e->>'occurred_at')::timestamptz
  or left(p_qualification->'parent'->>'id',12) is distinct from p->>'reference'
  or (p_qualification->'parent'->>'occurred_at')::timestamptz is distinct from (parent->>'occurred_at')::timestamptz then return false;end if;
 return true;
exception when others then return false;
end$$;

-- AI outcomes must be immutable, activated and at the original target/stop.
create or replace function hashibot_private.subscriber_tp1_media_eligible(p_source jsonb,p_destination text,p_qualification jsonb default null)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare truth jsonb;parent record;expected_level numeric;milestone text;proof jsonb:=p_source->'ai_origin';payload jsonb:=p_source->'event'->'payload';
begin
 if p_source->'event'->>'event_type' is distinct from 'AI_OPPORTUNITY' then return hashibot_private.subscriber_tp1_media_eligible_before_ai(p_source,p_destination,p_qualification);end if;
 if p_destination not in('free','vip_crypto','vip_forex_gold') or coalesce(payload->>'event_type','') not in('TP1','TP2','SL') or p_source->'parent'->>'event_type' is distinct from 'AI_OPPORTUNITY' or p_source->'parent'->'payload'->>'event_type' is distinct from 'ACTIVE' then return false;end if;
 milestone:=payload->>'event_type';
 truth:=public.ai_opportunity_publication_truth(payload->>'event_id',p_destination);
 expected_level:=case milestone when 'TP1' then (truth->'plan'->>'tp1')::numeric when 'TP2' then (truth->'plan'->>'tp2')::numeric when 'SL' then (truth->'plan'->>'stop')::numeric end;
 if truth->>'allowed' is distinct from 'true' or truth->'plan' is distinct from proof->'plan' or truth->'event' is distinct from proof->'event' or truth->'state' is distinct from proof->'state'
  or payload->>'opportunity_id' is distinct from truth->'plan'->>'id' or payload->>'plan_hash' is distinct from truth->'plan'->'provenance'->>'planHash'
  or expected_level is null or expected_level<=0 or (truth->'event'->>'price')::numeric is distinct from expected_level
  or (truth->'event'->>'stateVersion')::integer is distinct from (truth->'state'->>'version')::integer then return false;end if;
 if milestone='TP1' then
  if truth->'state'->>'tp1Reached' is distinct from 'true'
   or (truth->'state'->>'tp1ReachedAt')::timestamptz is distinct from (truth->'event'->>'at')::timestamptz then return false;end if;
 else
  if truth->'state'->>'status' is distinct from 'CLOSED' or truth->'state'->>'closeReason' is distinct from milestone
   or (truth->'state'->>'closedAt')::timestamptz is distinct from (truth->'event'->>'at')::timestamptz then return false;end if;
  if milestone='TP2' and truth->'plan'->'management'->>'kind' is distinct from 'TP1_THEN_RUNNER' then return false;end if;
  if milestone='SL' and truth->'state'->>'tp1Reached'='true' and truth->'plan'->'management'->>'breakEvenAfterTp1'='true' then return false;end if;
 end if;
 select * into parent from public.ai_opportunity_events where id=p_source->'parent'->'payload'->>'event_id' and event_type='ACTIVE' and opportunity_id::text=payload->>'opportunity_id' and plan_hash=payload->>'plan_hash';
 if not found or p_source->'parent'->'payload'->>'opportunity_id' is distinct from payload->>'opportunity_id' or p_source->'parent'->'payload'->>'plan_hash' is distinct from payload->>'plan_hash'
  or (p_source->'parent'->>'occurred_at')::timestamptz is distinct from parent.occurred_at
  or (p_source->'event'->>'occurred_at')::timestamptz is distinct from (truth->'event'->>'at')::timestamptz
  or (truth->'event'->>'at')::timestamptz<parent.occurred_at
  or coalesce((parent.state->>'entryPrice')::numeric,0)<=0
  or (proof->'state'->>'entryPrice')::numeric is distinct from (parent.state->>'entryPrice')::numeric
  or proof->'state'->>'entryObservedAt' is null
  or (proof->'state'->>'entryObservedAt')::timestamptz is distinct from (parent.state->>'entryObservedAt')::timestamptz then return false;end if;
 if p_destination='free' and (truth->'free_sampled' is distinct from 'true'::jsonb or p_qualification is distinct from p_source) then return false;end if;
 return true;
exception when others then return false;
end$$;

create or replace function hashibot_private.subscriber_tp1_signal_key(p_source jsonb,p_destination text)
returns text language sql immutable set search_path='' as $$
 select (case when p_source#>>'{event,event_type}'='AI_OPPORTUNITY' then 'ai-v1:'||(p_source#>>'{event,payload,opportunity_id}')
  when p_destination='free' and p_source#>>'{event,event_key}' like '%:FREE_RESULT' then left(p_source#>>'{event,event_key}',-length(':FREE_RESULT'))
  else p_source#>>'{event,payload,setup_id}' end)
 ||case hashibot_private.subscriber_media_milestone(p_source) when 'TP2' then ':TP2' when 'STOP' then ':STOP' else '' end
$$;
alter table public.subscriber_tp1_media_reservations drop constraint subscriber_tp1_media_reservations_signal_key_check;
alter table public.subscriber_tp1_media_reservations add constraint subscriber_tp1_media_reservations_signal_key_check
 check(signal_key~'^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):[0-9]+(:(TP2|STOP))?$'
  or signal_key~'^ai-v1:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}(:(TP2|STOP))?$');


create or replace function hashibot_private.load_subscriber_free_tp1_qualification(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events;parent public.canonical_lifecycle_events;hit public.canonical_lifecycle_events;setup text;proof jsonb;
begin
 select * into e from public.canonical_lifecycle_events where id=p_event and event_type='VIP_FREE_SAMPLE' and customer_id is null
  and payload->>'kind'='RESULT' and payload->>'outcome' in('TP1','TP2','STOP') and event_key like '%:FREE_RESULT';
 if not found then return null;end if;setup:=left(e.event_key,-length(':FREE_RESULT'));
 select * into parent from public.canonical_lifecycle_events where event_key=setup||':CONFIRMED' and event_type='VIP_CONDITIONAL' and customer_id is null
  and left(id::text,12)=e.payload->>'reference' order by event_version desc limit 1;
 if not found then return null;end if;
 select * into hit from public.canonical_lifecycle_events where payload->>'setup_id'=setup and event_type in('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  and payload->>'outcome'=e.payload->>'outcome' and payload->>'symbol'=e.payload->>'symbol' and occurred_at=e.occurred_at and customer_id is null order by event_version desc limit 1;
 if not found then return null;end if;
 proof:=jsonb_build_object('event',hashibot_private.subscriber_media_event_snapshot(hit),'parent',hashibot_private.subscriber_media_event_snapshot(parent));
 if hashibot_private.subscriber_tp1_paid_proof(proof,hit.payload->>'channel') then return proof;end if;return null;
end$$;

create or replace function hashibot_private.enqueue_subscriber_lifecycle_media()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events; parent public.canonical_lifecycle_events;
 text_part public.canonical_telegram_delivery_parts; parent_part public.canonical_telegram_delivery_parts; snapshot jsonb;qualification jsonb;selected_signal_key text;selected_media_id uuid;
begin
 if new.status<>'sent' or old.status='sent' or new.entity_type<>'lifecycle_event' or new.customer_id is not null
  or new.destination not in('free','vip_crypto','vip_forex_gold') or new.event_type not in('VIP_FREE_SAMPLE','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  or not coalesce((select enabled from public.subscriber_media_settings where id),false) then return new;end if;
 select * into e from public.canonical_lifecycle_events where id=new.entity_id and event_type=new.event_type and event_version=new.event_version and customer_id is null;
 if not found or coalesce(e.payload->>'outcome','') not in('TP1','TP2','STOP') or e.occurred_at<clock_timestamp()-interval '2 hours' or e.occurred_at>clock_timestamp()+interval '1 minute' then return new;end if;
 if new.destination='free' then
  if e.event_type<>'VIP_FREE_SAMPLE' or e.payload->>'kind' is distinct from 'RESULT' or e.event_key not like '%:FREE_RESULT'
   or coalesce(e.payload->>'reference','')!~'^[a-f0-9-]{12}$' or coalesce(e.payload->>'outcome','') not in('TP1','TP2','STOP') then return new;end if;
  select * into parent from public.canonical_lifecycle_events where event_key=left(e.event_key,-length(':FREE_RESULT'))||':FREE_PREVIEW'
   and event_type='VIP_FREE_SAMPLE' and payload->>'kind'='PREVIEW' and payload->>'symbol'=e.payload->>'symbol'
   and payload->>'reference'=e.payload->>'reference' and customer_id is null order by event_version desc limit 1;
 else
  if e.payload->>'channel' is distinct from new.destination or e.event_type='VIP_FREE_SAMPLE' or coalesce(e.payload->>'outcome','') not in('TP1','TP2','STOP') then return new;end if;
  select * into parent from public.canonical_lifecycle_events where event_key=(e.payload->>'setup_id')||':CONFIRMED' and event_type='VIP_CONDITIONAL'
   and payload->>'channel'=new.destination and payload->'lifecycle'->>'parent_conditional_id'=e.payload->>'setup_id'
   and payload->'lifecycle'->>'signal_status'='CONFIRMED' and customer_id is null order by event_version desc limit 1;
 end if;
 if not found then return new;end if;
 select * into text_part from public.canonical_telegram_delivery_parts where publication_work_id=new.id and message_part=0 and state='DELIVERED'
  and telegram_chat_id~'^-?[0-9]{1,20}$' and telegram_message_id~'^[0-9]+$';
 if not found then return new;end if;
 select d.* into parent_part from public.canonical_telegram_delivery_parts d join public.signal_publication_work w on w.id=d.publication_work_id
  where w.entity_type='lifecycle_event' and w.entity_id=parent.id and w.event_version=parent.event_version and w.destination=new.destination and w.status='sent'
  and d.message_part=0 and d.state='DELIVERED' and d.telegram_chat_id=text_part.telegram_chat_id and d.telegram_message_id~'^[0-9]+$'
  order by d.created_at limit 1;
 if not found then return new;end if;
 snapshot:=jsonb_build_object('event',jsonb_build_object('id',e.id,'event_key',e.event_key,'event_type',e.event_type,'event_version',e.event_version,'occurred_at',e.occurred_at,'payload',e.payload),
  'parent',jsonb_build_object('id',parent.id,'event_key',parent.event_key,'event_type',parent.event_type,'event_version',parent.event_version,'occurred_at',parent.occurred_at,'payload',parent.payload));
 if new.destination='free' then qualification:=hashibot_private.load_subscriber_free_tp1_qualification(e.id);end if;
 if not hashibot_private.subscriber_tp1_media_eligible(snapshot,new.destination,qualification) then return new;end if;
 selected_signal_key:=hashibot_private.subscriber_tp1_signal_key(snapshot,new.destination);
 perform pg_advisory_xact_lock(hashtextextended('subscriber-tp1:'||selected_signal_key||':'||new.destination,0));
 if exists(select 1 from public.subscriber_tp1_media_reservations r where r.signal_key=selected_signal_key and r.destination=new.destination) then return new;end if;
 insert into public.subscriber_lifecycle_media(publication_work_id,event_id,parent_event_id,destination,telegram_chat_id,parent_delivery_id,text_delivery_id,parent_message_id,text_message_id,source_snapshot,source_hash,expires_at,tp1_qualification,tp1_qualification_hash)
 values(new.id,e.id,parent.id,new.destination,text_part.telegram_chat_id,parent_part.id,text_part.id,parent_part.telegram_message_id,text_part.telegram_message_id,snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),e.occurred_at+interval '2 hours',qualification,case when qualification is not null then encode(sha256(convert_to(qualification::text,'UTF8')),'hex') end)
 on conflict do nothing returning id into selected_media_id;
 if selected_media_id is not null then insert into public.subscriber_tp1_media_reservations(signal_key,destination,media_id) values(selected_signal_key,new.destination,selected_media_id);end if;
 return new;
exception when others then
 -- Optional work must not roll back text receipts or cause a duplicate text send.
 update public.signal_publication_work set subscriber_media_error='MEDIA_ENQUEUE_FAILED:'||sqlstate where id=new.id;
 return new;
end$$;

create or replace function hashibot_private.enqueue_ai_opportunity_tp1_media() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events;parent public.canonical_lifecycle_events;part public.canonical_telegram_delivery_parts;parent_part public.canonical_telegram_delivery_parts;truth jsonb;snapshot jsonb;qualification jsonb;key_value text;media_id uuid;
begin
 if new.status is distinct from 'sent' or old.status='sent' or new.entity_type<>'lifecycle_event' or new.customer_id is not null or new.event_type<>'AI_OPPORTUNITY' or new.destination not in('free','vip_crypto','vip_forex_gold') or not coalesce((select enabled from public.subscriber_media_settings where id),false) then return new;end if;
 select * into e from public.canonical_lifecycle_events where id=new.entity_id and event_type='AI_OPPORTUNITY' and event_version=new.event_version and payload->>'event_type' in('TP1','TP2','SL') and customer_id is null;
 if not found or e.occurred_at<clock_timestamp()-interval '2 hours' or e.occurred_at>clock_timestamp() then return new;end if;
 truth:=public.ai_opportunity_publication_truth(e.payload->>'event_id',new.destination);if truth->>'allowed' is distinct from 'true' then return new;end if;
 select c.* into parent from public.ai_opportunity_events a join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||a.id and c.event_type='AI_OPPORTUNITY' and c.event_version=1 where a.opportunity_id::text=e.payload->>'opportunity_id' and a.plan_hash=e.payload->>'plan_hash' and a.event_type='ACTIVE' and c.customer_id is null;
 if not found then return new;end if;
 select * into part from public.canonical_telegram_delivery_parts where publication_work_id=new.id and message_part=0 and state='DELIVERED' and telegram_chat_id~'^-?[0-9]{1,20}$' and telegram_message_id~'^[1-9][0-9]*$';
 if not found then return new;end if;
 select d.* into parent_part from public.canonical_telegram_delivery_parts d join public.signal_publication_work w on w.id=d.publication_work_id where w.entity_type='lifecycle_event' and w.entity_id=parent.id and w.event_type='AI_OPPORTUNITY' and w.event_version=parent.event_version and w.destination=new.destination and w.status='sent' and d.message_part=0 and d.state='DELIVERED' and d.telegram_chat_id=part.telegram_chat_id and d.telegram_message_id~'^[1-9][0-9]*$' order by d.created_at limit 1;
 if not found then return new;end if;
 snapshot:=jsonb_build_object('event',hashibot_private.subscriber_media_event_snapshot(e),'parent',hashibot_private.subscriber_media_event_snapshot(parent),'ai_origin',jsonb_build_object('plan',truth->'plan','event',truth->'event','state',truth->'state','free_sampled',truth->'free_sampled'));
 qualification:=case when new.destination='free' then snapshot else null end;
 if not hashibot_private.subscriber_tp1_media_eligible(snapshot,new.destination,qualification) then return new;end if;
 key_value:=hashibot_private.subscriber_tp1_signal_key(snapshot,new.destination);perform pg_advisory_xact_lock(hashtextextended('subscriber-tp1:'||key_value||':'||new.destination,0));
 if exists(select 1 from public.subscriber_tp1_media_reservations where signal_key=key_value and destination=new.destination) then return new;end if;
 insert into public.subscriber_lifecycle_media(publication_work_id,event_id,parent_event_id,destination,telegram_chat_id,parent_delivery_id,text_delivery_id,parent_message_id,text_message_id,source_snapshot,source_hash,expires_at,tp1_qualification,tp1_qualification_hash)
 values(new.id,e.id,parent.id,new.destination,part.telegram_chat_id,parent_part.id,part.id,parent_part.telegram_message_id,part.telegram_message_id,snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),e.occurred_at+interval '2 hours',qualification,case when qualification is not null then encode(sha256(convert_to(qualification::text,'UTF8')),'hex')end)on conflict do nothing returning id into media_id;
 if media_id is not null then insert into public.subscriber_tp1_media_reservations(signal_key,destination,media_id)values(key_value,new.destination,media_id);end if;
 return new;
exception when others then update public.signal_publication_work set subscriber_media_error='AI_MEDIA_ENQUEUE_FAILED:'||sqlstate where id=new.id;return new;
end$$;

create or replace function hashibot_private.enforce_telegram_media_content_policy() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare decision jsonb; reason text; media_category text; day_now date:=(clock_timestamp() at time zone 'Africa/Nairobi')::date;
begin
 if new.state not in('PENDING','RETRY','CLAIMED') then return new;end if;
 media_category:=case hashibot_private.subscriber_media_milestone(new.source_snapshot) when 'TP1' then 'tp1_images' else 'result_images' end;
 decision:=hashibot_private.check_telegram_content_policy(upper(new.destination),media_category);
 if tg_op='UPDATE' and old.state='SUPPRESSED' then reason:='TELEGRAM_MEDIA_ALREADY_SUPPRESSED';
 elsif decision->>'allowed' is distinct from 'true' then reason:=decision->>'reason';
 elsif not coalesce((select enabled from public.subscriber_media_settings where id),false) then reason:='TELEGRAM_MEDIA_DISABLED';
 elsif (new.source_snapshot->'event'->>'occurred_at')::timestamptz at time zone 'Africa/Nairobi' < day_now::timestamp then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';
 elsif media_category='tp1_images' and coalesce((select tp1_image_daily_cap from public.telegram_channel_content_policy where audience=upper(new.destination)),0)=0 then reason:='TELEGRAM_TP1_IMAGE_DAILY_CAP';
 elsif exists(select 1 from hashibot_private.telegram_content_discard_before d where d.audience=upper(new.destination) and d.category=media_category
  and new.created_at<=d.discarded_at) then reason:='TELEGRAM_MEDIA_DISCARDED_DURING_PAUSE';
 end if;
 if reason is not null then new.state:='SUPPRESSED';new.last_error:=reason;new.lease_token:=null;new.lease_expires_at:=null;new.updated_at:=clock_timestamp();end if;
 return new;
exception when others then
 new.state:='SUPPRESSED';new.last_error:='TELEGRAM_CONTENT_POLICY_UNAVAILABLE';new.lease_token:=null;new.lease_expires_at:=null;return new;
end$$;

create or replace function hashibot_private.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media;decision jsonb;reason text;cap integer;used integer;media_category text;
 day_now date;slot public.telegram_tp1_image_daily_slots;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('telegram-content-policy',0));
 day_now:=(clock_timestamp() at time zone 'Africa/Nairobi')::date;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if m.state='SUPPRESSED' then return jsonb_build_object('allowed',false,'reason',m.last_error);end if;
 if m.id is null or m.state<>'CLAIMED' or m.lease_token is distinct from p_lease or m.lease_expires_at<=clock_timestamp() then raise exception 'MEDIA_LEASE_LOST';end if;
 media_category:=case hashibot_private.subscriber_media_milestone(m.source_snapshot) when 'TP1' then 'tp1_images' else 'result_images' end;
 decision:=hashibot_private.check_telegram_content_policy(upper(m.destination),media_category);
 if decision->>'allowed' is distinct from 'true' then reason:=decision->>'reason';end if;
 if (m.source_snapshot->'event'->>'occurred_at')::timestamptz at time zone 'Africa/Nairobi' < day_now::timestamp then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';end if;
 if exists(select 1 from hashibot_private.telegram_content_discard_before d where d.audience=upper(m.destination) and d.category=media_category
  and m.created_at<=d.discarded_at) then reason:='TELEGRAM_MEDIA_DISCARDED_DURING_PAUSE';end if;
 -- TP1 only: share a cap across aliases for one physical room.
 if media_category='tp1_images' then
 perform pg_advisory_xact_lock(hashtextextended('telegram-tp1-images:'||m.telegram_chat_id||':'||day_now,0));
 select least(3,min(p.tp1_image_daily_cap)) into cap from public.telegram_channel_content_policy p join public.telegram_audience_configuration c using(audience) where c.chat_id=m.telegram_chat_id;
 select * into slot from public.telegram_tp1_image_daily_slots where media_id=m.id;
 if slot.media_id is not null and (slot.day<>day_now or slot.telegram_chat_id<>m.telegram_chat_id) then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';end if;
 select count(*) into used from public.telegram_tp1_image_daily_slots where telegram_chat_id=m.telegram_chat_id and day=day_now;
 if cap is null or cap=0 or (slot.media_id is null and used>=cap) then reason:='TELEGRAM_TP1_IMAGE_DAILY_CAP';end if;
 end if;
 if reason is not null then update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error=reason,lease_token=null,lease_expires_at=null,updated_at=clock_timestamp() where id=m.id;return jsonb_build_object('allowed',false,'reason',reason);end if;
 decision:=hashibot_private.begin_subscriber_media_send_before_channel_controls(p_id,p_lease,p_bucket,p_path,p_sha256);
 if decision->>'allowed'='true' and media_category='tp1_images' then insert into public.telegram_tp1_image_daily_slots(media_id,telegram_chat_id,day) values(m.id,m.telegram_chat_id,day_now) on conflict(media_id) do nothing;end if;
 return decision;
end$$;

create or replace function hashibot_private.discard_paused_subscriber_media() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if not new.enabled or not old.enabled then
  insert into hashibot_private.telegram_content_discard_before(audience,category,discarded_at)
  select audience,category,clock_timestamp() from public.telegram_channel_content_policy
  cross join unnest(array['tp1_images','result_images']) category
  on conflict(audience,category) do update set discarded_at=excluded.discarded_at;
  update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error='TELEGRAM_MEDIA_DISABLED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
   where state in('PENDING','RETRY','CLAIMED');
 end if;return new;
end$$;

-- Confirmations reply to public watches; target/stop updates reply to the confirmed signal.
create or replace function public.canonical_telegram_reply_target(p_identity text,p_destination text,p_chat_id text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare w public.signal_publication_work; e public.canonical_lifecycle_events;
 parent_ids uuid[]:='{}'; needs_parent boolean:=false; reference_key text; parent_message text; parent_chat text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select work.* into w from public.canonical_telegram_delivery_parts d join public.signal_publication_work work on work.id=d.publication_work_id
  where d.message_identity=p_identity and work.destination=p_destination and d.state='RESERVED' and work.status='processing'
   and work.lease_expires_at>now();
 if not found then raise exception 'PUBLICATION_LEASE_LOST';end if;
 if p_destination not in('free','vip','vip_crypto','vip_forex_gold') or w.entity_type<>'lifecycle_event' then
  return jsonb_build_object('required',false);end if;
 select c.* into e from public.canonical_lifecycle_events c
  where c.event_type=w.event_type and c.event_version=w.event_version
   and (c.id=w.entity_id or c.event_key||':'||w.destination=w.event_key) limit 1;
 if not found then raise exception 'CANONICAL_TRUTH_MISSING';end if;
 if e.event_type='AI_OPPORTUNITY' then
  if e.payload->>'event_type'='WATCH' then return jsonb_build_object('required',false);end if;
  needs_parent:=e.payload->>'event_type'<>'ACTIVE';
  select coalesce(array_agg(c.id order by c.occurred_at),'{}') into parent_ids from public.canonical_lifecycle_events c
   where c.event_type='AI_OPPORTUNITY' and c.payload->>'opportunity_id'=e.payload->>'opportunity_id'
    and c.payload->>'plan_hash'=e.payload->>'plan_hash'
    and c.payload->>'event_type'=case
     when e.payload->>'event_type'='ACTIVE' then 'WATCH'
     when e.payload->>'event_type' in('INVALIDATED','EXPIRED') and not exists(
      select 1 from public.canonical_lifecycle_events activated where activated.event_type='AI_OPPORTUNITY'
       and activated.payload->>'opportunity_id'=e.payload->>'opportunity_id' and activated.payload->>'plan_hash'=e.payload->>'plan_hash'
       and activated.payload->>'event_type'='ACTIVE' and activated.occurred_at<=e.occurred_at) then 'WATCH'
     else 'ACTIVE' end
    and c.id<>e.id and c.occurred_at<=e.occurred_at;
 elsif e.event_type='VIP_CONDITIONAL' then
  if e.payload#>>'{lifecycle,signal_status}'='CONDITIONAL' then return jsonb_build_object('required',false);end if;
  needs_parent:=e.payload#>>'{lifecycle,signal_status}'<>'CONFIRMED';
  reference_key:=coalesce(e.payload#>>'{lifecycle,parent_conditional_id}',e.payload->>'setup_id',e.payload#>>'{lifecycle,conditional_id}');
  select coalesce(array_agg(c.id order by c.occurred_at),'{}') into parent_ids from public.canonical_lifecycle_events c
   where c.event_type='VIP_CONDITIONAL' and c.payload#>>'{lifecycle,signal_status}'='CONDITIONAL'
    and (c.payload->>'setup_id'=reference_key or c.payload#>>'{lifecycle,conditional_id}'=reference_key)
    and c.id<>e.id and c.occurred_at<=e.occurred_at;
 elsif e.event_type in('VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT') then
  needs_parent:=true; reference_key:=e.payload->>'setup_id';
  select coalesce(array_agg(c.id order by c.occurred_at),'{}') into parent_ids from public.canonical_lifecycle_events c
   where c.event_type='VIP_CONDITIONAL' and c.payload#>>'{lifecycle,signal_status}'='CONFIRMED'
    and (c.payload->>'setup_id'=reference_key or c.payload#>>'{lifecycle,parent_conditional_id}'=reference_key
      or c.payload#>>'{lifecycle,conditional_id}'=reference_key) and c.occurred_at<=e.occurred_at;
 elsif e.event_type='VIP_FREE_SAMPLE' and e.payload->>'kind'<>'PREVIEW' then
  needs_parent:=true;
  select coalesce(array_agg(c.id),'{}') into parent_ids from public.canonical_lifecycle_events c
   where c.event_type='VIP_FREE_SAMPLE' and c.payload->>'kind'='PREVIEW'
    and c.event_key=regexp_replace(e.event_key,':FREE_RESULT$',':FREE_PREVIEW') and c.occurred_at<=e.occurred_at;
 elsif e.signal_id is not null and e.event_type in('SIGNAL_EXPIRED','SIGNAL_CANCELLED','SIGNAL_OUTCOME','TP1','BREAKEVEN','PROFIT_LOCK','TRAILING','TP2','STOP','TERMINAL_CLOSURE') then
  needs_parent:=true;parent_ids:=array[e.signal_id];
 end if;
 if cardinality(parent_ids)>0 then
  -- A plan already published for this audience cannot acquire a new root merely
  -- because its configured room changed. Same-room proof is now mandatory.
  if exists(select 1 from public.signal_publication_work parent join public.canonical_telegram_delivery_parts d on d.publication_work_id=parent.id
    where parent.entity_id=any(parent_ids) and parent.destination=p_destination and parent.status='sent'
     and d.message_part=0 and d.state='DELIVERED' and coalesce(d.first_delivered_message_id,d.telegram_message_id) is not null) then needs_parent:=true;end if;
  select coalesce(d.first_delivered_message_id,d.telegram_message_id),coalesce(d.first_delivered_chat_id,d.telegram_chat_id)
    into parent_message,parent_chat
   from public.signal_publication_work parent join public.canonical_telegram_delivery_parts d on d.publication_work_id=parent.id
   where parent.entity_id=any(parent_ids) and parent.destination=p_destination and parent.status='sent'
    and d.message_part=0 and d.state='DELIVERED'
    and coalesce(d.first_delivered_chat_id,d.telegram_chat_id)=p_chat_id
    and coalesce(d.first_delivered_message_id,d.telegram_message_id)~'^[1-9][0-9]{0,15}$'
   order by coalesce(d.first_delivered_at,d.created_at),d.created_at limit 1;
 end if;
 return jsonb_build_object('required',needs_parent,'reply_message_id',parent_message,'reply_chat_id',parent_chat);
end$$;


-- A delivered child may update only its actually delivered same-room WATCH.
-- This optional read proof never changes publication receipts or queues a trade.
create or replace function public.canonical_telegram_watch_status(p_work_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare w public.signal_publication_work;child public.canonical_lifecycle_events;
 source_event record;source_plan record;watch record;child_message text;child_chat text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select * into w from public.signal_publication_work where id=p_work_id and status='sent'
  and entity_type='lifecycle_event' and event_type='AI_OPPORTUNITY' and customer_id is null
  and destination in('free','vip_crypto','vip_forex_gold');
 if not found then return null;end if;
 select * into child from public.canonical_lifecycle_events where id=w.entity_id and event_type=w.event_type
  and event_version=w.event_version and customer_id is null;
 if not found or coalesce(child.payload->>'event_type','') not in('ACTIVE','INVALIDATED','EXPIRED') then return null;end if;
 select * into source_event from public.ai_opportunity_events where id=child.payload->>'event_id'
  and opportunity_id::text=child.payload->>'opportunity_id' and plan_hash=child.payload->>'plan_hash'
  and event_type=child.payload->>'event_type' and occurred_at=child.occurred_at;
 if not found then return null;end if;
 select * into source_plan from public.ai_opportunity_plans where id=source_event.opportunity_id
  and plan_hash=source_event.plan_hash and mode='PUBLISH';
 if not found or source_plan.plan->'provenance'->>'planHash' is distinct from source_event.plan_hash
  or source_event.event->>'type' is distinct from source_event.event_type then return null;end if;
 if w.destination<>'free' and w.destination is distinct from
  (case source_plan.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end) then return null;end if;
 select coalesce(d.first_delivered_message_id,d.telegram_message_id),coalesce(d.first_delivered_chat_id,d.telegram_chat_id)
 into child_message,child_chat from public.canonical_telegram_delivery_parts d
 join public.telegram_audience_configuration c on c.audience=upper(w.destination)
  and c.chat_id=coalesce(d.first_delivered_chat_id,d.telegram_chat_id) and c.enabled and c.bot_permission_verified_at is not null
 where d.publication_work_id=w.id and d.message_part=0 and d.state='DELIVERED'
  and coalesce(d.first_delivered_message_id,d.telegram_message_id)~'^[1-9][0-9]{0,15}$'
  and coalesce(d.first_delivered_chat_id,d.telegram_chat_id)~'^-?[0-9]{1,20}$'
 order by coalesce(d.first_delivered_at,d.created_at),d.created_at limit 1;
 if child_message is null then return null;end if;
 select coalesce(d.first_delivered_message_id,d.telegram_message_id) as message_id,
  coalesce(d.first_delivered_chat_id,d.telegram_chat_id) as chat_id,
  original.event as event,original.state as state
 into watch from public.ai_opportunity_events original
 join public.canonical_lifecycle_events e on e.event_type='AI_OPPORTUNITY' and e.customer_id is null
  and e.payload->>'event_id'=original.id and e.payload->>'event_type'='WATCH'
  and e.payload->>'opportunity_id'=source_event.opportunity_id::text and e.payload->>'plan_hash'=source_event.plan_hash
  and e.occurred_at=original.occurred_at
 join public.signal_publication_work parent on parent.entity_type='lifecycle_event' and parent.entity_id=e.id
  and parent.event_type=e.event_type and parent.event_version=e.event_version and parent.destination=w.destination and parent.status='sent'
  and parent.customer_id is null
 join public.canonical_telegram_delivery_parts d on d.publication_work_id=parent.id and d.message_part=0 and d.state='DELIVERED'
 where original.opportunity_id=source_event.opportunity_id and original.plan_hash=source_event.plan_hash and original.event_type='WATCH'
  and original.occurred_at<=source_event.occurred_at
  and coalesce(d.first_delivered_chat_id,d.telegram_chat_id)=child_chat
  and coalesce(d.first_delivered_message_id,d.telegram_message_id)~'^[1-9][0-9]{0,15}$'
 order by original.occurred_at,coalesce(d.first_delivered_at,d.created_at),d.created_at limit 1;
 if not found or watch.message_id=child_message then return null;end if;
 return jsonb_build_object('destination',w.destination,'chat_id',watch.chat_id,'message_id',watch.message_id,
  'child_message_id',child_message,'status',case source_event.event_type when 'ACTIVE' then 'CONFIRMED' when 'INVALIDATED' then 'CANCELLED' else 'EXPIRED' end,
  'changed_at',source_event.occurred_at,'plan',source_plan.plan,'event',source_event.event,
  'watch_event',watch.event,'watch_state',watch.state);
end$$;

-- All helper entry points remain service-only/private. No new public authority is introduced.
revoke all on function hashibot_private.subscriber_media_milestone(jsonb),
 hashibot_private.subscriber_tp1_paid_proof(jsonb,text),hashibot_private.subscriber_tp1_media_eligible_before_ai(jsonb,text,jsonb),
 hashibot_private.subscriber_tp1_media_eligible(jsonb,text,jsonb),hashibot_private.subscriber_tp1_signal_key(jsonb,text),
 hashibot_private.load_subscriber_free_tp1_qualification(uuid),hashibot_private.enqueue_subscriber_lifecycle_media(),
 hashibot_private.enqueue_ai_opportunity_tp1_media(),hashibot_private.enforce_telegram_media_content_policy(),
 hashibot_private.discard_paused_subscriber_media() from public,anon,authenticated;
revoke all on function public.canonical_telegram_reply_target(text,text,text) from public,anon,authenticated;
grant execute on function public.canonical_telegram_reply_target(text,text,text) to service_role;
revoke all on function public.canonical_telegram_watch_status(uuid) from public,anon,authenticated;
grant execute on function public.canonical_telegram_watch_status(uuid) to service_role;
-- Master media is enabled separately after the matching renderer is deployed.
commit;
