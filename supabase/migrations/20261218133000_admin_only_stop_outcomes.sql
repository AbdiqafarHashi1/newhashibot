-- Created by `supabase migration new admin_only_stop_outcomes` as 20261218105555.
-- Ordered after the existing 20261218132000 baseline before any deployment.
-- Delivery policy only: canonical outcomes, source plans and recap accounting stay intact.
begin;

create function hashibot_private.telegram_terminal_stop(p_event text,p_payload jsonb)
returns boolean language sql immutable set search_path='' as $$
 with stop_results as (select array['STOP','SL','STOP_LOSS','STOP_HIT','SL_HIT','RUNNER_STOP','TRAIL_STOP',
  'TRAILING_STOP','BREAK_EVEN_STOP','BREAKEVEN_STOP','BREAK_EVEN','BREAKEVEN',
  'STOP_FIRST_AMBIGUOUS_BAR','TRAIL_OR_INITIAL_STOP','TP1_THEN_BREAKEVEN_CONSERVATIVE']::text[] names)
 select coalesce(case
  when p_event='AI_OPPORTUNITY' then p_payload->>'event_type' in('SL','BREAK_EVEN')
  when p_event in('VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT')
   then p_payload->>'outcome'=any(names)
  when p_event='VIP_FREE_SAMPLE' then p_payload->>'kind'='RESULT' and p_payload->>'outcome'=any(names)
  when p_event='CONDITIONAL_SETUP' then p_payload#>>'{state,status}'='CLOSED'
   and p_payload#>>'{state,result}'=any(names)
  when p_event in('STOP','SL','STOP_LOSS') then true
  when p_event in('SIGNAL_OUTCOME','TERMINAL_CLOSURE') then exists(select 1 from unnest(array[
   p_payload->>'outcome',p_payload->>'result',p_payload->>'reason',p_payload->>'closeReason',p_payload->>'close_reason',p_payload->>'closure_reason',
   p_payload#>>'{details,outcome}',p_payload#>>'{details,result}',p_payload#>>'{details,reason}',
   p_payload#>>'{details,closeReason}',p_payload#>>'{details,close_reason}',p_payload#>>'{details,closure_reason}'
  ]) candidate where candidate=any(names))
  else false end,false) from stop_results
$$;
revoke all on function hashibot_private.telegram_terminal_stop(text,jsonb) from public,anon,authenticated,service_role;

update public.telegram_channel_content_policy
 set content=jsonb_set(content,'{stop_loss}',to_jsonb(audience='ADMIN')),
  version=version+1,updated_at=clock_timestamp();
update public.telegram_channel_content_policy set content=jsonb_set(content,'{result_images}','true'::jsonb)
 where audience='ADMIN';
alter table public.telegram_channel_content_policy add constraint telegram_stop_outcomes_admin_only
 check(audience='ADMIN' or content->'stop_loss'='false'::jsonb);
-- The first cutoff is also a no-backfill boundary. Later pauses retain the
-- existing discard semantics: resuming never resurrects suppressed outcomes.
insert into hashibot_private.telegram_content_discard_before(audience,category,discarded_at)
 select audience,'stop_loss',clock_timestamp() from public.telegram_channel_content_policy
 on conflict(audience,category) do update set discarded_at=excluded.discarded_at;

-- Preserve every existing provenance/source-use guard behind the new Admin view.
alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_admin_stops;
revoke all on function public.ai_opportunity_publication_truth_before_admin_stops(text,text) from public,anon,authenticated,service_role;

create function hashibot_private.admin_stop_source(p_event uuid,p_version integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e public.canonical_lifecycle_events;parent public.canonical_lifecycle_events;qualified public.canonical_lifecycle_events;
 truth jsonb;origin jsonb;source_destination text;receipt record;cutoff timestamptz;plan record;generic_parent boolean:=false;
begin
 select * into e from public.canonical_lifecycle_events where id=p_event and event_version=p_version and customer_id is null;
 if not found or not hashibot_private.telegram_terminal_stop(e.event_type,e.payload) then
  return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_SOURCE_REQUIRED');end if;
 select discarded_at into cutoff from hashibot_private.telegram_content_discard_before where audience='ADMIN' and category='stop_loss';
 if cutoff is null or e.created_at<cutoff or e.occurred_at<cutoff or e.occurred_at>clock_timestamp()+interval '1 minute'
  or exists(select 1 from public.canonical_lifecycle_events newer where newer.event_key=e.event_key and newer.event_version>e.event_version)
 then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_OLD_OR_SUPERSEDED');end if;
 if e.event_type='AI_OPPORTUNITY' then
  select * into plan from public.ai_opportunity_plans where id::text=e.payload->>'opportunity_id' and plan_hash=e.payload->>'plan_hash';
  if not found then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_SOURCE_REQUIRED');end if;
  source_destination:=case plan.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end;
  truth:=public.ai_opportunity_publication_truth_before_admin_stops(e.payload->>'event_id',source_destination);
  if truth->>'allowed' is distinct from 'true' or truth->'plan'->>'id' is distinct from e.payload->>'opportunity_id'
   or truth->'plan'->'provenance'->>'planHash' is distinct from e.payload->>'plan_hash'
   or truth->'event'->>'type' is distinct from e.payload->>'event_type'
   or (truth->'event'->>'at')::timestamptz is distinct from e.occurred_at
   or truth->'state'->>'status' is distinct from 'CLOSED'
   or truth->'state'->>'closeReason' is distinct from e.payload->>'event_type'
  then return jsonb_build_object('allowed',false,'reason',coalesce(truth->>'reason','ADMIN_STOP_SOURCE_UNPROVED'));end if;
  select c.* into parent from public.canonical_lifecycle_events c join public.ai_opportunity_events a
   on a.id=c.payload->>'event_id' and a.event_type='ACTIVE' and a.opportunity_id::text=e.payload->>'opportunity_id'
    and a.plan_hash=e.payload->>'plan_hash' and a.occurred_at=c.occurred_at
   where c.event_type='AI_OPPORTUNITY' and c.payload->>'event_type'='ACTIVE' and c.customer_id is null
    and c.payload->>'opportunity_id'=e.payload->>'opportunity_id' and c.payload->>'plan_hash'=e.payload->>'plan_hash'
    and c.occurred_at<=e.occurred_at order by c.occurred_at,c.event_version desc limit 1;
  origin:=jsonb_build_object('plan',truth->'plan','event',truth->'event','state',truth->'state','free_sampled',truth->'free_sampled');
 elsif e.event_type in('VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT') then
  source_destination:=e.payload->>'channel';
  if source_destination not in('vip_crypto','vip_forex_gold') then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_MARKET_REQUIRED');end if;
  select * into parent from public.canonical_lifecycle_events c where c.event_type='VIP_CONDITIONAL' and c.customer_id is null
   and c.event_key=(e.payload->>'setup_id')||':CONFIRMED' and c.payload->>'channel'=source_destination
   and c.payload#>>'{lifecycle,signal_status}'='CONFIRMED' and c.payload#>>'{lifecycle,parent_conditional_id}'=e.payload->>'setup_id'
   and c.payload#>>'{lifecycle,symbol}'=e.payload->>'symbol'
   and c.payload#>>'{lifecycle,direction}' in('LONG','SHORT')
   and (e.payload->>'direction' is null or c.payload#>>'{lifecycle,direction}'=e.payload->>'direction')
   and c.occurred_at<=e.occurred_at order by c.event_version desc limit 1;
 elsif e.event_type='VIP_FREE_SAMPLE' then
  -- A sampled public result refers back to the same primary canonical outcome;
  -- route that outcome once, not a second redacted copy with a second image.
  select * into qualified from public.canonical_lifecycle_events c where c.customer_id is null
   and c.event_type in('VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT')
   and c.payload->>'setup_id'=regexp_replace(e.event_key,':FREE_RESULT$','')
   and c.payload->>'outcome'=e.payload->>'outcome' and c.payload->>'symbol'=e.payload->>'symbol'
   and c.occurred_at=e.occurred_at order by c.event_version desc limit 1;
  if not found then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_PRIMARY_SOURCE_REQUIRED');end if;
  return hashibot_private.admin_stop_source(qualified.id,qualified.event_version);
 elsif e.event_type='CONDITIONAL_SETUP' then
  select * into parent from public.canonical_lifecycle_events c where c.event_type=e.event_type and c.customer_id is null
   and c.payload->>'setup_id'=e.payload->>'setup_id' and c.payload#>>'{state,status}'='ACTIVE'
   and c.payload#>>'{state,fillAt}'=e.payload#>>'{state,fillAt}' and c.occurred_at<=e.occurred_at
   order by c.occurred_at,c.event_version desc limit 1;
 else
  generic_parent:=e.signal_id is not null;
 end if;
 if parent.id is null and not generic_parent then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_ORIGINAL_SIGNAL_REQUIRED');end if;
 if parent.id is not null and exists(select 1 from public.canonical_lifecycle_events newer where newer.event_key=parent.event_key and newer.event_version>parent.event_version)
 then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_ORIGINAL_SUPERSEDED');end if;
 select w.destination,coalesce(d.first_delivered_chat_id,d.telegram_chat_id) as chat_id,
  coalesce(d.first_delivered_message_id,d.telegram_message_id) as message_id into receipt
 from public.signal_publication_work w join public.canonical_telegram_delivery_parts d on d.publication_work_id=w.id
 join public.telegram_audience_configuration cfg on cfg.audience=upper(w.destination)
  and cfg.chat_id=coalesce(d.first_delivered_chat_id,d.telegram_chat_id) and cfg.enabled and cfg.bot_permission_verified_at is not null
 where w.status='sent' and w.customer_id is null and w.destination in('free','vip_crypto','vip_forex_gold')
  and (source_destination is null or w.destination=source_destination)
  and ((not generic_parent and w.entity_type='lifecycle_event' and w.entity_id=parent.id and w.event_type=parent.event_type and w.event_version=parent.event_version)
   or (generic_parent and w.entity_type='signal' and w.entity_id=e.signal_id and w.event_type in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED') and w.created_at<=e.occurred_at))
  and d.message_part=0 and d.state='DELIVERED'
  and d.first_delivered_at is not null and d.first_delivered_at<=e.occurred_at
  and (parent.id is null or d.first_delivered_at>=parent.occurred_at)
  and coalesce(d.first_delivered_message_id,d.telegram_message_id)~'^[1-9][0-9]{0,15}$'
  and coalesce(d.first_delivered_chat_id,d.telegram_chat_id)~'^-[0-9]{5,20}$'
 order by case w.destination when 'free' then 1 else 0 end,coalesce(d.first_delivered_at,d.created_at),d.created_at limit 1;
 if not found then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_ORIGINAL_RECEIPT_REQUIRED');end if;
 return jsonb_build_object('allowed',true,'source_destination',receipt.destination,
  'source_signal_receipt',jsonb_build_object('destination',receipt.destination,'chat_id',receipt.chat_id,'message_id',receipt.message_id),
  'event',hashibot_private.subscriber_media_event_snapshot(e),
  'parent',case when parent.id is not null then hashibot_private.subscriber_media_event_snapshot(parent) else null end)
  ||case when origin is not null then jsonb_build_object('ai_origin',origin) else '{}'::jsonb end;
exception when others then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_SOURCE_UNAVAILABLE');
end$$;
revoke all on function hashibot_private.admin_stop_source(uuid,integer) from public,anon,authenticated,service_role;

create function public.canonical_admin_stop_source(p_work_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare w public.signal_publication_work;e public.canonical_lifecycle_events;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select * into w from public.signal_publication_work where id=p_work_id and destination='admin' and customer_id is null
  and entity_type='lifecycle_event' and (status='sent' or status='processing' and lease_expires_at>clock_timestamp());
 if not found then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_WORK_REQUIRED');end if;
 select * into e from public.canonical_lifecycle_events c where c.event_type=w.event_type and c.event_version=w.event_version
  and c.customer_id is null and (c.id=w.entity_id or c.signal_id=w.entity_id or c.execution_id=w.entity_id)
  and (c.id=w.entity_id or w.event_key=c.event_key||':'||w.destination);
 if not found then return jsonb_build_object('allowed',false,'reason','ADMIN_STOP_SOURCE_REQUIRED');end if;
 return hashibot_private.admin_stop_source(e.id,e.event_version);
end$$;
revoke all on function public.canonical_admin_stop_source(uuid) from public,anon,authenticated;
grant execute on function public.canonical_admin_stop_source(uuid) to service_role;

create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.canonical_lifecycle_events;proof jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_destination<>'admin' then return public.ai_opportunity_publication_truth_before_admin_stops(p_event_id,p_destination);end if;
 select * into e from public.canonical_lifecycle_events where event_type='AI_OPPORTUNITY' and payload->>'event_id'=p_event_id
  and payload->>'event_type' in('SL','BREAK_EVEN') and customer_id is null order by event_version desc limit 1;
 if not found then return public.ai_opportunity_publication_truth_before_admin_stops(p_event_id,p_destination);end if;
 proof:=hashibot_private.admin_stop_source(e.id,e.event_version);
 if proof->>'allowed' is distinct from 'true' then return proof;end if;
 return (proof->'ai_origin')||jsonb_build_object('allowed',true,'current_status','CLOSED',
  'source_destination',proof->'source_destination','source_signal_receipt',proof->'source_signal_receipt');
end$$;
revoke all on function public.ai_opportunity_publication_truth(text,text) from public,anon,authenticated;
grant execute on function public.ai_opportunity_publication_truth(text,text) to service_role;

-- The existing generic lifecycle lookup accidentally read the not-yet-filled
-- PL/pgSQL record e.event_key. Qualify the table columns while retaining the
-- exact event type/version, entity relation and destination-key checks.
do $repair$
declare definition text;original text:=$original$select * into e from public.canonical_lifecycle_events where event_type=w.event_type and event_version=w.event_version
   and (id=w.entity_id or signal_id=w.entity_id or execution_id=w.entity_id)
   and (w.event_key=e.event_key||':'||w.destination or id=w.entity_id) order by created_at desc limit 1;$original$;
begin
 select pg_get_functiondef('hashibot_private.telegram_work_content_policy_before_ai_opportunities(public.signal_publication_work,boolean)'::regprocedure) into definition;
 if position(original in definition)=0 then raise exception 'GENERIC_LIFECYCLE_POLICY_LOOKUP_CHANGED';end if;
 execute replace(definition,original,$replacement$select c.* into e from public.canonical_lifecycle_events c where c.event_type=w.event_type and c.event_version=w.event_version
   and (c.id=w.entity_id or c.signal_id=w.entity_id or c.execution_id=w.entity_id)
   and (w.event_key=c.event_key||':'||w.destination or c.id=w.entity_id) order by c.created_at desc limit 1;$replacement$);
end $repair$;

-- Gate public terminal outcomes independently of the broad break-even/trailing
-- controls, which still carry necessary nonterminal protection instructions.
alter function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean) rename to telegram_work_content_policy_before_admin_stops;
create function hashibot_private.telegram_work_content_policy(w public.signal_publication_work,p_prove_source boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.canonical_lifecycle_events;decision jsonb;proof jsonb;begin
 if w.entity_type='lifecycle_event' and w.destination in('free','vip','vip_crypto','vip_forex_gold','admin') and w.customer_id is null then
  select * into e from public.canonical_lifecycle_events c where c.event_type=w.event_type and c.event_version=w.event_version and c.customer_id is null
   and (c.id=w.entity_id or c.signal_id=w.entity_id or c.execution_id=w.entity_id)
   and (c.id=w.entity_id or w.event_key=c.event_key||':'||w.destination);
  if found and hashibot_private.telegram_terminal_stop(e.event_type,e.payload) then
   if w.destination<>'admin' then return jsonb_build_object('allowed',false,'reason','TELEGRAM_STOP_OUTCOME_ADMIN_ONLY');end if;
   decision:=hashibot_private.check_telegram_content_policy('ADMIN','stop_loss');
   if decision->>'allowed' is distinct from 'true' then return decision;end if;
   if p_prove_source then
    proof:=hashibot_private.admin_stop_source(e.id,e.event_version);
    if proof->>'allowed' is distinct from 'true' then return proof;end if;
   end if;
  end if;
 end if;
 return hashibot_private.telegram_work_content_policy_before_admin_stops(w,p_prove_source);
end$$;
revoke all on function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),
 hashibot_private.telegram_work_content_policy_before_admin_stops(public.signal_publication_work,boolean) from public,anon,authenticated,service_role;

create function hashibot_private.route_terminal_stop_to_admin() returns trigger
language plpgsql security definer set search_path='' as $$
declare e public.canonical_lifecycle_events;proof jsonb;cutoff timestamptz;begin
 if new.entity_type<>'lifecycle_event' or new.customer_id is not null or new.destination not in('free','vip','vip_crypto','vip_forex_gold') then return new;end if;
 select * into e from public.canonical_lifecycle_events c where c.event_type=new.event_type and c.event_version=new.event_version and c.customer_id is null
  and (c.id=new.entity_id or c.signal_id=new.entity_id or c.execution_id=new.entity_id)
  and (c.id=new.entity_id or new.event_key=c.event_key||':'||new.destination);
 if not found or not hashibot_private.telegram_terminal_stop(e.event_type,e.payload) then return new;end if;
 select discarded_at into cutoff from hashibot_private.telegram_content_discard_before where audience='ADMIN' and category='stop_loss';
 if cutoff is null or e.created_at<cutoff or e.occurred_at<cutoff or e.occurred_at>clock_timestamp()+interval '1 minute' then return new;end if;
 if e.event_type='VIP_FREE_SAMPLE' then
  proof:=hashibot_private.admin_stop_source(e.id,e.event_version);
  if proof->>'allowed' is distinct from 'true' then return new;end if;
  select * into e from public.canonical_lifecycle_events where id=(proof->'event'->>'id')::uuid;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('admin-stop:'||e.id::text||':'||e.event_version,0));
 if exists(select 1 from public.signal_publication_work where entity_type='lifecycle_event' and entity_id=e.id and event_type=e.event_type
  and event_version=e.event_version and destination='admin' and customer_id is null) then return new;end if;
 insert into public.signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)
 values('lifecycle_event',e.id,e.event_type,e.event_version,'admin',e.event_key||':admin','pending') on conflict do nothing;
 return new;
end$$;
revoke all on function hashibot_private.route_terminal_stop_to_admin() from public,anon,authenticated,service_role;
create trigger route_terminal_stop_to_admin after insert on public.signal_publication_work
 for each row execute function hashibot_private.route_terminal_stop_to_admin();

-- Block pending public stops without re-enqueuing old canonical history.
update public.signal_publication_work w set status=status
 where w.destination in('free','vip','vip_crypto','vip_forex_gold') and w.status in('pending','failed','processing')
  and exists(select 1 from public.canonical_lifecycle_events e where (e.id=w.entity_id or e.signal_id=w.entity_id or e.execution_id=w.entity_id)
   and (e.id=w.entity_id or w.event_key=e.event_key||':'||w.destination) and e.event_type=w.event_type
   and e.event_version=w.event_version and hashibot_private.telegram_terminal_stop(e.event_type,e.payload))
  and not exists(select 1 from public.canonical_telegram_delivery_parts d where d.publication_work_id=w.id
   and d.state='RESERVED' and d.dispatch_authorized_at is not null);

alter table public.subscriber_lifecycle_media drop constraint subscriber_lifecycle_media_destination_check;
alter table public.subscriber_lifecycle_media add constraint subscriber_lifecycle_media_destination_check
 check(destination in('free','vip_crypto','vip_forex_gold','admin'));
alter table public.subscriber_tp1_media_reservations drop constraint subscriber_tp1_media_reservations_destination_check;
alter table public.subscriber_tp1_media_reservations add constraint subscriber_tp1_media_reservations_destination_check
 check(destination in('free','vip_crypto','vip_forex_gold','admin'));

alter function hashibot_private.subscriber_tp1_media_eligible(jsonb,text,jsonb) rename to subscriber_tp1_media_eligible_before_admin_stops;
create function hashibot_private.subscriber_tp1_media_eligible(p_source jsonb,p_destination text,p_qualification jsonb default null)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare delivery jsonb:=p_source->'admin_stop_delivery';proof jsonb;w public.signal_publication_work;part public.canonical_telegram_delivery_parts;
begin
 if p_destination<>'admin' then
  if hashibot_private.telegram_terminal_stop(p_source#>>'{event,event_type}',p_source#>'{event,payload}') then return false;end if;
  return hashibot_private.subscriber_tp1_media_eligible_before_admin_stops(p_source,p_destination,p_qualification);
 end if;
 if hashibot_private.subscriber_media_milestone(p_source) is distinct from 'STOP' or delivery->>'schema' is distinct from 'admin-stop-delivery/v1'
  or p_qualification is not null then return false;end if;
 select * into w from public.signal_publication_work where id=(delivery->>'publication_work_id')::uuid and status='sent' and destination='admin'
  and customer_id is null and entity_type='lifecycle_event' and entity_id=(p_source#>>'{event,id}')::uuid
  and event_type=p_source#>>'{event,event_type}' and event_version=(p_source#>>'{event,event_version}')::integer;
 if not found then return false;end if;
 proof:=hashibot_private.admin_stop_source(w.entity_id,w.event_version);
 if proof->>'allowed' is distinct from 'true' or proof->'event' is distinct from p_source->'event'
  or proof->'parent' is distinct from p_source->'parent' or proof->'ai_origin' is distinct from p_source->'ai_origin'
  or proof->'source_signal_receipt' is distinct from p_source->'source_signal_receipt'
  or not hashibot_private.subscriber_tp1_media_eligible_before_admin_stops(p_source,proof->>'source_destination',null) then return false;end if;
 select d.* into part from public.canonical_telegram_delivery_parts d join public.telegram_audience_configuration cfg
  on cfg.audience='ADMIN' and cfg.chat_id=d.telegram_chat_id and cfg.enabled and cfg.bot_permission_verified_at is not null
  where d.id=(delivery->>'text_delivery_id')::uuid and d.publication_work_id=w.id and d.message_part=0 and d.state='DELIVERED'
   and d.telegram_chat_id=delivery->>'chat_id' and d.telegram_message_id=delivery->>'message_id'
   and d.telegram_chat_id~'^-[0-9]{5,20}$' and d.telegram_message_id~'^[1-9][0-9]{0,15}$';
 return found;
exception when others then return false;
end$$;
revoke all on function hashibot_private.subscriber_tp1_media_eligible(jsonb,text,jsonb),
 hashibot_private.subscriber_tp1_media_eligible_before_admin_stops(jsonb,text,jsonb) from public,anon,authenticated,service_role;

create function hashibot_private.enqueue_admin_stop_media() returns trigger
language plpgsql security definer set search_path='' as $$
declare proof jsonb;part public.canonical_telegram_delivery_parts;snapshot jsonb;key_value text;media_id uuid;at timestamptz;
begin
 if new.status is distinct from 'sent' or old.status='sent' or new.destination<>'admin' or new.entity_type<>'lifecycle_event'
  or new.customer_id is not null or not coalesce((select enabled from public.subscriber_media_settings where id),false) then return new;end if;
 proof:=hashibot_private.admin_stop_source(new.entity_id,new.event_version);
 if proof->>'allowed' is distinct from 'true' or hashibot_private.subscriber_media_milestone(proof) is distinct from 'STOP' then return new;end if;
 at:=(proof#>>'{event,occurred_at}')::timestamptz;
 if at<clock_timestamp()-interval '2 hours' or at>clock_timestamp() then return new;end if;
 select * into part from public.canonical_telegram_delivery_parts where publication_work_id=new.id and message_part=0 and state='DELIVERED'
  and telegram_chat_id~'^-[0-9]{5,20}$' and telegram_message_id~'^[1-9][0-9]{0,15}$' order by created_at limit 1;
 if not found then return new;end if;
 snapshot:=(proof-'allowed'-'source_destination')||jsonb_build_object('admin_stop_delivery',jsonb_build_object(
  'schema','admin-stop-delivery/v1','publication_work_id',new.id,'text_delivery_id',part.id,'chat_id',part.telegram_chat_id,'message_id',part.telegram_message_id));
 if not hashibot_private.subscriber_tp1_media_eligible(snapshot,'admin',null) then return new;end if;
 key_value:=hashibot_private.subscriber_tp1_signal_key(snapshot,'admin');
 perform pg_advisory_xact_lock(hashtextextended('subscriber-tp1:'||key_value||':admin',0));
 if exists(select 1 from public.subscriber_tp1_media_reservations where signal_key=key_value and destination='admin') then return new;end if;
 insert into public.subscriber_lifecycle_media(publication_work_id,event_id,parent_event_id,destination,telegram_chat_id,
  parent_delivery_id,text_delivery_id,parent_message_id,text_message_id,source_snapshot,source_hash,expires_at)
 values(new.id,new.entity_id,(snapshot#>>'{parent,id}')::uuid,'admin',part.telegram_chat_id,part.id,part.id,
  part.telegram_message_id,part.telegram_message_id,snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),at+interval '2 hours')
 on conflict do nothing returning id into media_id;
 if media_id is not null then insert into public.subscriber_tp1_media_reservations(signal_key,destination,media_id)values(key_value,'admin',media_id);end if;
 return new;
exception when others then update public.signal_publication_work set subscriber_media_error='ADMIN_STOP_MEDIA_ENQUEUE_FAILED:'||sqlstate where id=new.id;return new;
end$$;
revoke all on function hashibot_private.enqueue_admin_stop_media() from public,anon,authenticated,service_role;
create trigger enqueue_admin_stop_media after update of status on public.signal_publication_work
 for each row when(new.status='sent' and old.status is distinct from new.status) execute function hashibot_private.enqueue_admin_stop_media();
comment on column public.subscriber_lifecycle_media.parent_event_id is
 'Immutable original signal source event. Admin stop photos reply to their own same-room stop-text receipt; its IDs are proven by admin_stop_delivery.';

update public.subscriber_lifecycle_media m set state='SUPPRESSED',last_error='TELEGRAM_STOP_OUTCOME_ADMIN_ONLY',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where destination<>'admin' and state in('PENDING','RETRY','CLAIMED')
  and hashibot_private.telegram_terminal_stop(source_snapshot#>>'{event,event_type}',source_snapshot#>'{event,payload}');
update public.subscriber_lifecycle_media m set state='UNCERTAIN',last_error='STOP_ROUTING_CHANGED_DURING_SEND_RECONCILIATION_REQUIRED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where destination<>'admin' and state='SENDING'
  and hashibot_private.telegram_terminal_stop(source_snapshot#>>'{event,event_type}',source_snapshot#>'{event,payload}');
commit;
