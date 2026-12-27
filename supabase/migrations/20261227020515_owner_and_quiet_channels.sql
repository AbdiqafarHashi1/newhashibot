begin;
-- Do not promote stale records. Only future, verified confirmations for
-- the exact owner demo may be bound to the life of that connection.
do $change$
declare f regprocedure:='public.admin_bybit_policy(uuid,boolean,text,text)'::regprocedure;
 v text:=$s$clock_timestamp()+interval '7 days'$s$;
begin
 if (select md5(prosrc) from pg_proc where oid=f and prosecdef) is distinct from '73fb32292aee3d4da8f3a7174e408050'
 or position(v in pg_get_functiondef(f))=0 then raise exception 'BYBIT_POLICY_CHANGED';end if;
 execute replace(pg_get_functiondef(f),v,$s$case when a.environment='demo' and a.customer_id=auth.uid()
   and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
   then 'infinity'::timestamptz else clock_timestamp()+interval '7 days' end$s$);
 f:='hashibot_private.ai_market_allowed(public.connected_execution_accounts,text,text)'::regprocedure;
 if (select md5(prosrc) from pg_proc where oid=f) is distinct from '56c8c59a7f24f0b1a69ceaf0d5c111d3'
 or position('p.valid_until>clock_timestamp()' in pg_get_functiondef(f))=0 then raise exception 'BYBIT_MARKET_CHANGED';end if;
 execute replace(pg_get_functiondef(f),'p.valid_until>clock_timestamp()',$s$p.valid_until>clock_timestamp()
 and (isfinite(p.valid_until) or (a.environment='demo' and a.customer_id=p.verified_by
 and hashibot_private.ai_demo_signal_mirror_scope(a) is not null))$s$);
end $change$;
-- Reconnection already removes the permission. Removing the mirror itself
-- also destroys the owner's indefinite receipt, including on a later re-enable.
create function hashibot_private.retire_owner_evidence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.enabled and
    (new.customer_id,new.execution_instance_id,new.provider_account_identity) is not distinct from
    (old.customer_id,old.execution_instance_id,old.provider_account_identity) then return null;end if;
 delete from hashibot_private.ai_bybit_permissions where account_id=old.execution_account_id
 and environment='demo' and valid_until='infinity'::timestamptz;
 return null;
end $$;
revoke all on function hashibot_private.retire_owner_evidence() from public,anon,authenticated,service_role;
create trigger end_mirror_verification after delete or update of enabled,execution_instance_id,customer_id,provider_account_identity
 on hashibot_private.ai_demo_signal_mirrors for each row execute function hashibot_private.retire_owner_evidence();

-- Confirm an actual opening posted to this very room. Neither an outcome
-- nor a claim/failed delivery can buy editorial space in a different room.
create function hashibot_private.room_has_entry(room text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
 select 1 from public.signal_publication_work w
 join public.canonical_lifecycle_events e on e.id=w.entity_id
 join public.canonical_telegram_delivery_parts d on d.publication_work_id=w.id
 join public.telegram_audience_configuration a on a.audience=upper(w.destination) and a.enabled and a.chat_id=d.first_delivered_chat_id
 where w.destination=room and w.event_type='AI_OPPORTUNITY' and e.payload->>'event_type'='ACTIVE'
 and d.first_delivered_at between now()-interval '24 hours' and now() and d.first_delivered_message_id is not null)
$$;
revoke all on function hashibot_private.room_has_entry(text) from public,anon,authenticated,service_role;

-- Silence recurring promotions at generation and authorization. Disallow
-- filler even when an old queue or another channel agent bypasses scheduling.
do $guard$
declare f regprocedure:='hashibot_private.check_telegram_content_policy(text,text)'::regprocedure;
 key text:=$q$return jsonb_build_object('allowed',true,'version',p.version$q$;
begin
 -- The signal threads migration moved the policy into the inner function.
 -- Preserve the admin-only alert check at the original entry point.
 if (select md5(prosrc) from pg_proc where oid=f and prosecdef) is distinct from 'dc043832622c05e01849f65ab2e4a60d'
 then raise exception 'CHANNEL_POLICY_WRAPPER_CHANGED';end if;
 f:='hashibot_private.check_telegram_content_policy_before_signal_setup(text,text)'::regprocedure;
 if (select md5(prosrc) from pg_proc where oid=f and prosecdef) is distinct from 'e38cc871e455a6fb781c9b8ff6cde3e1'
 or position(key in pg_get_functiondef(f))=0 then raise exception 'CHANNEL_POLICY_CHANGED';end if;
 execute replace(pg_get_functiondef(f),key,$q$if p_audience in ('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') then
   if p_category in ('promotions','education','market_analysis','opportunity_watchlist','daily_recap')
      or (p_category='briefs' and p_audience<>'VIP_FOREX_GOLD') then
    return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_MUTED:'||p_category,'version',p.version);
   end if;
   if p_category='news' and (not hashibot_private.room_has_entry(lower(p_audience)) or exists(
      select 1 from public.telegram_editorial_slots s where s.destination=lower(p_audience)
       and s.content_type='NEWS_DIGEST' and s.granted_at>now()-interval '24 hours'
       and exists(select 1 from public.canonical_telegram_delivery_parts d where d.publication_work_id=s.work_id and d.first_delivered_at is not null)
     )) then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_MUTED:news','version',p.version);end if;
 end if;
 $q$||key);
 f:='public.reserve_editorial_channel_slot(uuid,uuid)'::regprocedure;
 key:=$q$if coalesce(e->>'content_id','') like 'channel-program:v1:invitation:%'$q$;
 if (select md5(prosrc) from pg_proc where oid=f) is distinct from 'f96d3646fea7f42514259c5c1e1cc158'
 or position(key in pg_get_functiondef(f))=0 then raise exception 'EDITORIAL_SCOPE_CHANGED';end if;
 execute replace(pg_get_functiondef(f),key,$q$if w.destination in ('free','vip_crypto','vip_forex_gold','vip') then
  perform pg_advisory_xact_lock(hashtextextended('editorial-spacing:'||w.destination,0));
  if coalesce(e->>'includes_invitation','false')<>'false' or not coalesce((
    (w.destination='vip_forex_gold' and e->>'content_type'='SESSION_BRIEF'
     and e->>'content_id' like 'channel-program:v1:weekend:forex-weekend:%:FRIDAY_CLOSE')
    or (e->>'content_type'='NEWS_DIGEST' and hashibot_private.room_has_entry(w.destination)
     and not exists(select 1 from public.telegram_editorial_slots s
       join public.signal_publication_work sw on sw.id=s.work_id
       join public.canonical_lifecycle_events se on se.id=sw.entity_id
       where s.destination=w.destination and s.content_type='NEWS_DIGEST' and s.work_id<>p_work and (
         s.granted_at>now_at-interval '24 hours' or (s.granted_at>now_at-interval '7 days'
         and lower(trim(se.payload#>>'{editorial,title}'))=lower(trim(e->>'title'))))))
    ),false) then return jsonb_build_object('allowed',false,'terminal',true,'reason','QUIET_CHANNEL_POLICY');end if;
 end if;
 $q$||key);
end $guard$;
commit;
