-- Subscriber routing and observed price milestones. No activation, provider call or execution change.
create or replace function public.reconcile_release1_vip_memberships() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed integer;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('release1-vip-membership-sweep',0));
 update phase_h_entitlements set state='EXPIRED',updated_at=clock_timestamp()
 where product_code='VIP_SIGNALS' and state in('ACTIVE','TRIAL','GRACE') and valid_until<=clock_timestamp();
 -- Poll invite acceptance and voluntary departures, including completed jobs. A five-minute bucket bounds retries.
 insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key,entitlement_version)
 select e.customer_id,e.id,e.product_code,c.audience,
 case when public.has_product_entitlement(e.customer_id,'crypto_signal_room',now()) then 'RESTORE' else 'REMOVE' end,
 'release1:sweep:'||e.id||':'||c.audience||':'||floor(extract(epoch from now())/300)::text,e.updated_at
 from phase_h_entitlements e join telegram_audience_configuration c on c.product_code=e.product_code and c.enabled and c.audience in('VIP_CRYPTO','VIP_FOREX_GOLD')
 where e.product_code='VIP_SIGNALS' and exists(select 1 from telegram_links l where l.user_id=e.customer_id and l.telegram_user_id is not null)
 and not exists(select 1 from telegram_fulfillment_requests f where f.entitlement_id=e.id and f.audience=c.audience and f.status in('PENDING','CLAIMED','FAILED','READY_FOR_CONFIGURATION'))
 on conflict(idempotency_key) do nothing;
 get diagnostics changed=row_count;return changed;
end$$;
revoke all on function public.reconcile_release1_vip_memberships() from public,anon,authenticated;
grant execute on function public.reconcile_release1_vip_memberships() to service_role;

create or replace function public.consume_telegram_link_token(p_token_hash text,p_telegram_user_id bigint,p_username text,p_display_name text) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare t telegram_onboarding_tokens; lid uuid; prior_identity bigint; prior_access text; begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 if p_telegram_user_id is null or p_telegram_user_id<=0 then raise exception 'TELEGRAM_IDENTITY_INVALID';end if;
 select * into t from telegram_onboarding_tokens where token_hash=p_token_hash for update;
 if t.id is null or t.used_at is not null or t.replaced_at is not null then raise exception 'TOKEN_INVALID_OR_REPLAYED'; end if;
 if t.expires_at<=now() then raise exception 'TOKEN_EXPIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('telegram:'||p_telegram_user_id::text,0));
 if exists(select 1 from telegram_links where telegram_user_id=p_telegram_user_id and user_id<>t.user_id) then raise exception 'TELEGRAM_IDENTITY_ALREADY_BOUND'; end if;
 select id,telegram_user_id,access_state into lid,prior_identity,prior_access from telegram_links where user_id=t.user_id order by updated_at desc limit 1 for update;
 if prior_identity is not null and prior_identity<>p_telegram_user_id and (prior_access in('healthy','invite_sent') or exists(select 1 from telegram_memberships where telegram_link_id=lid and state not in('REMOVED','SUSPENDED'))) then raise exception 'REMOVE_PREVIOUS_TELEGRAM_ACCESS_BEFORE_RELINK';end if;
 if lid is null then insert into telegram_links(user_id,telegram_user_id,telegram_username,telegram_display_name,status,product_slug,access_state,updated_at) values(t.user_id,p_telegram_user_id,left(coalesce(p_username,''),64),left(coalesce(p_display_name,''),128),'connected','PHASE_J','linked',now()) returning id into lid;
 else update telegram_links set telegram_user_id=p_telegram_user_id,telegram_username=left(coalesce(p_username,''),64),telegram_display_name=left(coalesce(p_display_name,''),128),status='connected',product_slug='PHASE_J',access_state='linked',updated_at=now() where id=lid; end if;
 update telegram_onboarding_tokens set used_at=now() where id=t.id;
 insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key,entitlement_version)
 select e.customer_id,e.id,e.product_code,a.audience,'ADD','phase5:link:'||lid||':'||e.id||':'||a.audience,e.updated_at
 from phase_h_entitlements e cross join lateral unnest(case e.product_code
   when 'FREE_SIGNALS' then array['FREE'] when 'VIP_SIGNALS' then array['VIP_CRYPTO','VIP_FOREX_GOLD']
   when 'FOUNDING_AUTO_EXECUTION' then array['EXECUTION_CUSTOMER'] else array[]::text[] end) a(audience)
 where e.customer_id=t.user_id and e.state in('ACTIVE','TRIAL','GRACE') and e.valid_from<=now()
   and (e.valid_until>now() or e.product_code='FREE_SIGNALS' and e.valid_until is null)
 on conflict(idempotency_key) do nothing;
 insert into commerce_audit_events(customer_id,event_type,safe_metadata) values(t.user_id,'TELEGRAM_IDENTITY_LINKED',jsonb_build_object('link_id',lid));
 return jsonb_build_object('customer_id',t.user_id,'link_id',lid);
end $$;
revoke all on function public.consume_telegram_link_token(text,bigint,text,text) from public,anon,authenticated; grant execute on function public.consume_telegram_link_token(text,bigint,text,text) to service_role;


-- Retain the existing release/CAS/primary-outcome contract. Optional runner milestones
-- are separate price observations and never enter the primary performance calculation.
alter function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) rename to commit_vip_price_primary_batch;
revoke all on function public.commit_vip_price_primary_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;

create function public.commit_vip_engine_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior public.vip_engine_state%rowtype; primary_results jsonb; r jsonb; old_position jsonb;
 plan jsonb; setup text; destination text; observed jsonb; finished bigint; direction_sign integer;
 target numeric; stop numeric; level numeric; adverse numeric; favorable numeric; prior_primary boolean; primary_active_before boolean; payload jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into strict prior from public.vip_engine_state where id=1 for update;
 if prior.version<>p_version then return false;end if;
 if jsonb_typeof(p_results) is distinct from 'array' then raise exception 'VIP_RUNNER_RESULTS_INVALID';end if;
 select coalesce(jsonb_agg(value order by n),'[]') into primary_results
 from jsonb_array_elements(p_results) with ordinality as q(value,n)
 where coalesce(value->>'outcome','') not in('TP2','RUNNER_STOP');
 if not public.commit_vip_price_primary_batch(p_version,p_state,p_events,primary_results) then return false;end if;
 for r in select value from jsonb_array_elements(p_results) where value->>'outcome' in('TP2','RUNNER_STOP') loop
  setup:=r->>'setupId';old_position:=prior.state->'active'->setup;
  select e.payload->'lifecycle' into plan from canonical_lifecycle_events e
    where e.event_key=setup||':CONFIRMED' and e.event_type='VIP_CONDITIONAL';
  destination:=plan->>'channel';observed:=r->'observedBar';finished:=(r->>'closedAt')::bigint;
  if old_position is null or plan is null or old_position->>'published' is distinct from 'true'
     or old_position ? 'expiresAt' or old_position ? 'entryWindow'
     or coalesce(plan->>'management','') in('FULL_TARGET','DAILY_SPOT_TRAIL','NATIVE_REFERENCE')
     or destination not in('vip_crypto','vip_forex_gold') or destination is null
     or old_position->>'symbol' is distinct from plan->>'symbol'
     or old_position->>'strategy' is distinct from plan->>'strategy_id'
     or old_position->>'direction' is distinct from plan->>'direction'
     or coalesce(p_state->'active' ? setup,false)
     or finished is null or finished<=(old_position->>'lastAt')::bigint or finished>(p_state->>'at')::bigint
     or jsonb_typeof(observed) is distinct from 'object'
     or exists(select 1 from unnest(array['at','open','high','low','close']) k where jsonb_typeof(observed->k) is distinct from 'number')
     or (observed->>'at')::bigint<>finished
     or jsonb_typeof(r->'exitPrice') is distinct from 'number'
     or (select count(*) from jsonb_array_elements(p_results) q where q->>'setupId'=setup and q->>'outcome' in('TP2','RUNNER_STOP'))<>1
  then raise exception 'VIP_RUNNER_OBSERVATION_INVALID';end if;
  direction_sign:=case plan->>'direction' when 'LONG' then 1 when 'SHORT' then -1 end;
  target:=(plan->>'tp2')::numeric;stop:=(plan->>'entry_price')::numeric;level:=(r->>'exitPrice')::numeric;
  prior_primary:=coalesce((old_position->>'primaryDone')::boolean,false);
  -- A catch-up pass may observe TP1 and a runner exit on different closed bars.
  -- Only an earlier bar activates entry-stop protection; same-bar ordering is unknown.
  primary_active_before:=prior_primary or exists(select 1 from jsonb_array_elements(primary_results) q
    where q->>'setupId'=setup and q->>'outcome'='TP1' and (q->>'closedAt')::bigint<finished);
  adverse:=direction_sign*case direction_sign when 1 then (observed->>'low')::numeric else (observed->>'high')::numeric end;
  favorable:=direction_sign*case direction_sign when 1 then (observed->>'high')::numeric else (observed->>'low')::numeric end;
  if direction_sign is null or target is null or stop is null or target<=0 or stop<=0 or level<=0
     or direction_sign*(target-(plan->>'tp1')::numeric)<=0
     or direction_sign*((plan->>'tp1')::numeric-stop)<=0
     or direction_sign*(stop-(plan->>'sl')::numeric)<=0
     or (plan->>'tp1')::numeric is distinct from (old_position->'targets'->>'tp1')::numeric
     or (plan->>'sl')::numeric is distinct from (old_position->'targets'->>'sl')::numeric
     or target is distinct from (old_position->'targets'->>'tp2')::numeric
     or stop is distinct from (old_position->>'entry')::numeric
     or (observed->>'low')::numeric<=0
     or (observed->>'low')::numeric>least((observed->>'open')::numeric,(observed->>'close')::numeric)
     or (observed->>'high')::numeric<greatest((observed->>'open')::numeric,(observed->>'close')::numeric)
     or (not prior_primary and not exists(select 1 from jsonb_array_elements(primary_results) q
       where q->>'setupId'=setup and q->>'outcome'='TP1' and (q->>'closedAt')::bigint<=finished))
     or (r->>'outcome'='TP2' and (level<>target or favorable<direction_sign*target
       or adverse<=direction_sign*case when primary_active_before then stop else (plan->>'sl')::numeric end))
     or (r->>'outcome'='RUNNER_STOP' and (not primary_active_before or level<>stop or adverse>direction_sign*stop))
  then raise exception 'VIP_RUNNER_OBSERVATION_INVALID';end if;
  payload:=jsonb_build_object('channel',destination,'setup_id',setup,'symbol',plan->>'symbol',
    'strategy_id',plan->>'strategy_id','direction',plan->>'direction','outcome',r->>'outcome',
    'level',level,'price_basis',plan->>'price_basis','observed_bar',observed,'observation_only',true);
  if destination='vip_forex_gold' then payload:=payload||jsonb_build_object('kind','BID_CHART_REFERENCE');end if;
  perform public.record_vip_crypto_followup(setup||':CONFIRMED:'||destination,setup||':RUNNER_RESULT',
    case destination when 'vip_crypto' then 'VIP_CRYPTO_REFERENCE_OUTCOME' else 'VIP_FX_REFERENCE_RESULT' end,
    to_timestamp(finished/1000.0),payload);
 end loop;
 return true;
end $$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) to service_role;

-- A delayed Forex confirmation releases only its own recorded runner update, and
-- only after the same-channel first message has a real Telegram message receipt.
create trigger vip_forex_runner_parent_sent after update of status on public.signal_publication_work
 for each row when(new.status='sent' and old.status is distinct from new.status
   and new.event_type='VIP_CONDITIONAL' and new.destination='vip_forex_gold')
 execute function public.on_vip_crypto_parent_sent();

-- Customer site projects the same acknowledged prices. Runner observations never rescore a trade.
create or replace function public.my_crypto_vip_channel()
returns table(setup_id text,occurred_at timestamptz,status text,symbol text,direction text,
  entry numeric,stop_loss numeric,target1 numeric,target2 numeric,detail text,expires_at timestamptz,
  entry_low numeric,entry_high numeric,exit_by timestamptz,outcome_price numeric, track text, expected_holding text, management text, entry_expires_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  with delivered as (
    select e.occurred_at,e.payload,e.payload->>'setup_id' as parent,
      coalesce(e.payload->'lifecycle'->>'signal_status',e.payload->>'outcome') as status
    from canonical_lifecycle_events e join signal_publication_work w on w.entity_id=e.id
    where auth.uid() is not null and has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT','VIP_NATIVE_REFERENCE_RESULT') and e.payload->>'channel'='vip_crypto'
      and w.entity_type='lifecycle_event' and w.destination='vip_crypto' and w.status='sent'
      and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=w.id
        and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  ), latest as (
    select distinct on (parent) * from delivered order by parent,occurred_at desc,
      case status when 'CONDITIONAL' then 0 when 'CONFIRMED' then 1 when 'TP2' then 3 when 'RUNNER_STOP' then 3 else 2 end desc
  )
  select d.parent,d.occurred_at,d.status,plan->>'symbol',plan->>'direction',
    coalesce(plan->>'entry_price',plan->>'projected_entry')::numeric,(plan->>'sl')::numeric,
    (plan->>'tp1')::numeric,(plan->>'tp2')::numeric,coalesce(d.payload->'lifecycle'->>'cancel_reason',plan->>'trigger_condition'),
    (plan->>'expires_at')::timestamptz,(plan->>'entry_low')::numeric,(plan->>'entry_high')::numeric,
    (plan->>'exit_by')::timestamptz,(d.payload->>'level')::numeric,plan->>'track',plan->>'expected_holding',plan->>'management',(plan->>'entry_expires_at')::timestamptz
  from latest d cross join lateral (
    select e.payload->'lifecycle' as plan from canonical_lifecycle_events e
    where e.event_key=d.parent||case when d.status in ('CONDITIONAL','CANCELLED') then ':CONDITIONAL' else ':CONFIRMED' end
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1
  ) source order by d.occurred_at desc,d.parent limit 12;
$$;
create or replace function public.my_forex_vip_activity()
returns table(setup_id text, occurred_at timestamptz, detail jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
  select setup_id, occurred_at, detail from (
    select distinct on (e.payload->>'setup_id') e.payload->>'setup_id' as setup_id, e.occurred_at,
      case when e.event_type in ('VIP_FX_REFERENCE_RESULT','VIP_NATIVE_REFERENCE_RESULT') then jsonb_build_object(
        'signal_status',e.payload->>'outcome','symbol',e.payload->>'symbol','direction',e.payload->>'direction',
        'strategy_id',e.payload->>'strategy_id','track',e.payload->>'track','expected_holding',e.payload->>'expected_holding','basis','BID_CHART_REFERENCE',
        'price_basis',coalesce(e.payload->>'price_basis',cp.payload#>>'{lifecycle,price_basis}'),
        'exit_price',coalesce(e.payload->'level',e.payload->'exit_price',case e.payload->>'outcome' when 'TP1' then cp.payload#>'{lifecycle,tp1}' when 'STOP' then cp.payload#>'{lifecycle,sl}' end))
      else jsonb_strip_nulls(jsonb_build_object('signal_status',e.payload#>>'{lifecycle,signal_status}',
        'symbol',e.payload#>>'{lifecycle,symbol}','direction',e.payload#>>'{lifecycle,direction}',
        'strategy_id',e.payload#>>'{lifecycle,strategy_id}','trigger_condition',e.payload#>>'{lifecycle,trigger_condition}',
        'cancel_reason',e.payload#>>'{lifecycle,cancel_reason}','entry',coalesce(e.payload#>'{lifecycle,entry_price}',e.payload#>'{lifecycle,projected_entry}'),
        'track',e.payload#>>'{lifecycle,track}','expected_holding',e.payload#>>'{lifecycle,expected_holding}',
        'entry_window',e.payload#>'{lifecycle,entry_window}', 'entry_low',e.payload#>'{lifecycle,entry_low}', 'entry_high',e.payload#>'{lifecycle,entry_high}', 'entry_expires_at',e.payload#>'{lifecycle,entry_expires_at}', 'exit_by',e.payload#>'{lifecycle,exit_by}', 'management',e.payload#>'{lifecycle,management}', 'sl',e.payload#>'{lifecycle,sl}','tp1',e.payload#>'{lifecycle,tp1}','tp2',e.payload#>'{lifecycle,tp2}',
        'price_basis',e.payload#>>'{lifecycle,price_basis}','expiry_candles',e.payload#>'{lifecycle,expiry_candles}','observation',e.payload#>>'{lifecycle,observation}')) end as detail
    from public.canonical_lifecycle_events e
    left join public.canonical_lifecycle_events cp on cp.event_key=(e.payload->>'setup_id')||':CONFIRMED' and cp.event_type='VIP_CONDITIONAL' and cp.event_version=1
    join public.signal_publication_work w on w.entity_id=e.id and w.entity_type='lifecycle_event'
      and w.event_version=e.event_version and w.event_type=e.event_type and w.destination='vip_forex_gold' and w.status='sent' and vip_first_part_received(w.id)
    where auth.uid() is not null and public.has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_FX_REFERENCE_RESULT','VIP_NATIVE_REFERENCE_RESULT') and e.payload->>'channel'='vip_forex_gold'
      and e.customer_id is null and e.account_id is null and e.occurred_at<=now()
    order by e.payload->>'setup_id', e.occurred_at desc,
      case when e.payload->>'outcome' in('TP2','RUNNER_STOP') then 3 when e.event_type in ('VIP_FX_REFERENCE_RESULT','VIP_NATIVE_REFERENCE_RESULT') then 2 when e.payload#>>'{lifecycle,signal_status}'='CONDITIONAL' then 0 else 1 end desc, e.id
  ) acknowledged order by occurred_at desc,setup_id limit 20;
$$;
create or replace function public.vip_signal_forward_performance()
returns table(strategy_id text, version text, confirmations bigint, outcomes bigint, scored bigint,
  net_r numeric, profit_factor numeric, customer_confirmations bigint, customer_outcomes bigint, unresolved bigint, customer_scored bigint, customer_net_r numeric, customer_pf numeric, last_seen timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  with recent as materialized (
    select version,observed_at,events,reference_results from vip_engine_shadow_batches where is_admin() and observed_at>=now()-interval '30 days' union all select version,observed_at,events,reference_results from vip_native_signal_batches where is_admin() and observed_at>=now()-interval '30 days'
  ), private_events as (
    select e->>'strategy_id' id,e->>'strategy_version' v,count(*) n,max(observed_at) last_seen
    from recent cross join lateral jsonb_array_elements(events) e where e->>'signal_status'='CONFIRMED' group by 1,2
  ), private_results as (
    select r->>'strategy' id,r->>'version' v,count(*) filter(where r->>'outcome'<>'UNRESOLVED') n,count(*) filter(where r->>'outcome'='UNRESOLVED') missing,count(r->>'netR') scored,sum((r->>'netR')::numeric) net,
      sum(greatest((r->>'netR')::numeric,0))/nullif(-sum(least((r->>'netR')::numeric,0)),0) pf,max(observed_at) last_seen
    from recent cross join lateral jsonb_array_elements(reference_results) r where r->>'outcome' not in('TRAIL_UPDATE','TP2','RUNNER_STOP') group by 1,2
  ), customer as (
    select plan.payload#>>'{lifecycle,strategy_id}' id,plan.payload#>>'{lifecycle,strategy_version}' v,
      count(*) filter(where e.event_type='VIP_CONDITIONAL') entries,count(*) filter(where e.event_type<>'VIP_CONDITIONAL' and e.payload->>'outcome'<>'UNRESOLVED') exits,
      count(*) filter(where e.payload->>'outcome'='UNRESOLVED') missing,
      count(e.payload->>'net_r') scored,sum((e.payload->>'net_r')::numeric) net,
      sum(greatest((e.payload->>'net_r')::numeric,0))/nullif(-sum(least((e.payload->>'net_r')::numeric,0)),0) pf,max(e.occurred_at) last_seen
    from canonical_lifecycle_events e join canonical_lifecycle_events plan on plan.event_key=(e.payload->>'setup_id')||':CONFIRMED'
      and plan.event_type='VIP_CONDITIONAL' and plan.event_version=1
    where is_admin() and e.occurred_at>=now()-interval '30 days' and e.payload->>'observation_only' is distinct from 'true' and
      (e.event_type='VIP_CONDITIONAL' and e.payload#>>'{lifecycle,signal_status}'='CONFIRMED'
       or e.event_type in ('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT','VIP_NATIVE_REFERENCE_RESULT') and e.payload->>'outcome'<>'TRAIL_UPDATE')
      and exists(select 1 from signal_publication_work w join canonical_telegram_delivery_parts d on d.publication_work_id=w.id
        where w.entity_id=e.id and w.destination=e.payload->>'channel' and w.status='sent' and w.entity_type='lifecycle_event'
          and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null) group by 1,2
  )
  select s.strategy_id,s.version,coalesce(t.n,0),coalesce(r.n,0),coalesce(r.scored,0),r.net,r.pf,
    coalesce(c.entries,0),coalesce(c.exits,0),coalesce(r.missing,0)+coalesce(c.missing,0),coalesce(c.scored,0),c.net,c.pf,greatest(t.last_seen,r.last_seen,c.last_seen)
  from vip_signal_strategy_controls s left join private_events t on (s.strategy_id,s.version)=(t.id,t.v)
    left join private_results r on (s.strategy_id,s.version)=(r.id,r.v) left join customer c on (s.strategy_id,s.version)=(c.id,c.v)
  where is_admin() order by 1;
$$;


