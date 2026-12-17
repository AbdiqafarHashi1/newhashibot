begin;

-- Resolve replies from acknowledged canonical receipts, never from browser input.
-- A changed room cannot reuse an old room's message id.
create function public.canonical_telegram_reply_target(p_identity text,p_destination text,p_chat_id text) returns jsonb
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
    and c.payload->>'plan_hash'=e.payload->>'plan_hash' and c.payload->>'event_type' in('WATCH','ACTIVE')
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
   where c.event_type='VIP_CONDITIONAL' and c.payload#>>'{lifecycle,signal_status}' in('CONDITIONAL','CONFIRMED')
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
revoke all on function public.canonical_telegram_reply_target(text,text,text) from public,anon,authenticated;
grant execute on function public.canonical_telegram_reply_target(text,text,text) to service_role;

create function public.canonical_telegram_edit_allowed(p_identity text,p_destination text,p_chat_id text,p_message_id text) returns boolean
language plpgsql stable security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 return exists(select 1 from public.canonical_telegram_delivery_parts current_part
  join public.signal_publication_work current_work on current_work.id=current_part.publication_work_id
  join public.signal_publication_work prior on prior.entity_type=current_work.entity_type and prior.entity_id=current_work.entity_id
   and prior.destination=current_work.destination and prior.event_version<current_work.event_version
  join public.canonical_telegram_delivery_parts receipt on receipt.publication_work_id=prior.id and receipt.message_part=current_part.message_part
  where current_part.message_identity=p_identity and current_part.state='RESERVED' and current_part.operation='EDIT'
   and current_part.edited_from_message_id=p_message_id and current_work.destination=p_destination
   and current_work.status='processing' and current_work.lease_expires_at>now()
   and receipt.state='DELIVERED' and receipt.telegram_message_id=p_message_id
   and receipt.telegram_chat_id=p_chat_id and coalesce(receipt.first_delivered_chat_id,receipt.telegram_chat_id)=p_chat_id);
end$$;
revoke all on function public.canonical_telegram_edit_allowed(text,text,text,text) from public,anon,authenticated;
grant execute on function public.canonical_telegram_edit_allowed(text,text,text,text) to service_role;

-- A content toggle never authorizes operational diagnostics in subscriber rooms.
alter function hashibot_private.check_telegram_content_policy(text,text) rename to check_telegram_content_policy_before_signal_setup;
create function hashibot_private.check_telegram_content_policy(p_audience text,p_category text) returns jsonb
language plpgsql stable security definer set search_path='' as $$begin
 if p_category='admin_alerts' and p_audience is distinct from 'ADMIN' then
  return jsonb_build_object('allowed',false,'reason','OPERATIONS_ALERTS_ADMIN_ONLY');end if;
 return hashibot_private.check_telegram_content_policy_before_signal_setup(p_audience,p_category);
end$$;
revoke all on function hashibot_private.check_telegram_content_policy(text,text),hashibot_private.check_telegram_content_policy_before_signal_setup(text,text) from public,anon,authenticated;
grant execute on function hashibot_private.check_telegram_content_policy(text,text) to service_role;
commit;
