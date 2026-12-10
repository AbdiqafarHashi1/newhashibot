-- A shadow scan uses the same arbitration decision with an isolated CAS and no outbox.
create table public.vip_engine_shadow_state (
  id integer primary key check (id = 1),
  version integer not null default 0,
  state jsonb not null default '{}'
);
insert into public.vip_engine_shadow_state(id) values (1);
create table public.vip_engine_shadow_batches (
  version integer primary key,
  observed_at timestamptz not null,
  events jsonb not null,
  reference_results jsonb not null
);
alter table public.vip_engine_shadow_state enable row level security;
alter table public.vip_engine_shadow_batches enable row level security;
revoke all on public.vip_engine_shadow_state, public.vip_engine_shadow_batches from public, anon, authenticated;
grant select on public.vip_engine_shadow_state, public.vip_engine_shadow_batches to service_role;

create function public.commit_vip_shadow_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare boundary bigint := (p_state->>'at')::bigint;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if boundary is null or boundary <= 0 or mod(boundary,900000) <> 0 or
     jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_results) is distinct from 'array' then
    raise exception 'VIP_SHADOW_BATCH_INVALID';
  end if;
  update vip_engine_shadow_state set version=version+1,state=p_state
    where id=1 and version=p_version and coalesce((state->>'at')::bigint,0)<=boundary;
  if not found then return false; end if;
  insert into vip_engine_shadow_batches values (p_version+1,to_timestamp(boundary/1000.0),p_events,p_results);
  return true;
end $$;
revoke all on function public.commit_vip_shadow_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_shadow_batch(integer,jsonb,jsonb,jsonb) to service_role;

-- Store the observation even if the initial Telegram send is pending or uncertain.
-- Only a receipt for the original audience can release the matching result.
create table public.vip_crypto_followups (
  event_id uuid primary key references public.canonical_lifecycle_events(id),
  parent_work_id uuid not null references public.signal_publication_work(id)
);
create index vip_crypto_followups_parent on public.vip_crypto_followups(parent_work_id);
alter table public.vip_crypto_followups enable row level security;
revoke all on public.vip_crypto_followups from public,anon,authenticated;

create function public.release_vip_crypto_followups(p_parent uuid)
returns void language sql security definer set search_path=public,pg_temp as $$
  insert into signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)
  select 'lifecycle_event',e.id,e.event_type,e.event_version,w.destination,e.event_key||':'||w.destination,'pending'
  from vip_crypto_followups f join canonical_lifecycle_events e on e.id=f.event_id
  join signal_publication_work w on w.id=f.parent_work_id
  where w.id=p_parent and w.status='sent' and exists (
    select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=w.id
      and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null
  ) on conflict(event_key) do nothing;
$$;
revoke all on function public.release_vip_crypto_followups(uuid) from public,anon,authenticated;

create function public.on_vip_crypto_parent_sent() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform release_vip_crypto_followups(new.id);
  return new;
end $$;
revoke all on function public.on_vip_crypto_parent_sent() from public,anon,authenticated;
create trigger vip_crypto_parent_sent after update of status on public.signal_publication_work
  for each row when (new.status='sent' and old.status is distinct from new.status and
    ((new.event_type='VIP_CONDITIONAL' and new.destination='vip_crypto') or
     (new.event_type='VIP_FREE_SAMPLE' and new.destination='free')))
  execute function public.on_vip_crypto_parent_sent();

create function public.record_vip_crypto_followup(p_parent_key text,p_key text,p_type text,p_at timestamptz,p_payload jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare parent_id uuid; result_id uuid;
begin
  select id into strict parent_id from signal_publication_work where event_key=p_parent_key for update;
  result_id:=enqueue_canonical_lifecycle_event(p_key,p_type,1,null,null,null,null,p_at,p_payload,array[]::text[]);
  insert into vip_crypto_followups values (result_id,parent_id) on conflict do nothing;
  perform release_vip_crypto_followups(parent_id);
end $$;
revoke all on function public.record_vip_crypto_followup(text,text,text,timestamptz,jsonb) from public,anon,authenticated;

alter function public.enqueue_vip_free_sample(text,timestamptz,jsonb) rename to enqueue_vip_free_sample_v1;
create function public.enqueue_vip_free_sample(p_event_key text,p_time timestamptz,p_payload jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare parent text := left(p_event_key,-length(':FREE_RESULT'));
begin
  if p_payload->>'kind'='RESULT' and right(p_event_key,length(':FREE_RESULT'))=':FREE_RESULT' and
    exists(select 1 from vip_free_samples where setup_id=parent and channel='vip_crypto') then
    perform record_vip_crypto_followup(parent||':FREE_PREVIEW:free',p_event_key,'VIP_FREE_SAMPLE',p_time,p_payload);
  else
    perform enqueue_vip_free_sample_v1(p_event_key,p_time,p_payload);
  end if;
end $$;
revoke all on function public.enqueue_vip_free_sample(text,timestamptz,jsonb) from public,anon,authenticated;

alter function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) rename to commit_vip_engine_batch_v1;
revoke all on function public.commit_vip_engine_batch_v1(integer,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.commit_vip_engine_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior jsonb; r jsonb; pos jsonb; next_pos jsonb; confirmation jsonb; setup text; finished bigint; level numeric;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into prior from vip_engine_state where id=1 and version=p_version for update;
  if not found then return false; end if;
  if not commit_vip_engine_batch_v1(p_version,p_state,p_events,p_results) then return false; end if;
  for r in select value from jsonb_array_elements(p_results) loop
    setup:=r->>'setupId';
    pos:=prior->'active'->setup;
    select payload->'lifecycle' into strict confirmation from canonical_lifecycle_events
      where event_key=setup||':CONFIRMED' and event_type='VIP_CONDITIONAL' and event_version=1;
    if confirmation->>'channel' <> 'vip_crypto' then continue; end if;
    finished:=(r->>'closedAt')::bigint;
    next_pos:=p_state->'active'->setup;
    if (pos->>'published')::boolean is distinct from true or (pos->>'primaryDone')::boolean is distinct from false
       or finished is null or mod(finished,900000)<>0 or (pos->>'lastAt')::bigint is null
       or finished<=(pos->>'lastAt')::bigint or finished>(p_state->>'at')::bigint
       or r->>'outcome' is null or r->>'outcome' not in ('TP1','STOP')
       or (next_pos is not null and ((next_pos->>'primaryDone')::boolean is distinct from true or r->>'outcome'<>'TP1')) then
      raise exception 'VIP_CRYPTO_REFERENCE_OUTCOME_INVALID';
    end if;
    level:=(case when r->>'outcome'='TP1' then confirmation->>'tp1' else confirmation->>'sl' end)::numeric;
    if level is null or level<=0 then raise exception 'VIP_CRYPTO_OUTCOME_LEVEL_REQUIRED'; end if;
    perform record_vip_crypto_followup(setup||':CONFIRMED:vip_crypto',setup||':PRIMARY_RESULT',
      'VIP_CRYPTO_REFERENCE_OUTCOME',to_timestamp(finished/1000.0),jsonb_build_object(
        'channel','vip_crypto','setup_id',setup,'symbol',confirmation->>'symbol',
        'direction',confirmation->>'direction','outcome',r->>'outcome','level',level));
  end loop;
  return true;
end $$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) to service_role;

-- Entitled viewers see the last delivered update for each setup, including closed losses.
create function public.my_crypto_vip_channel()
returns table(setup_id text,occurred_at timestamptz,status text,symbol text,direction text,
  entry numeric,stop_loss numeric,target1 numeric,target2 numeric,detail text,expires_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  with delivered as (
    select e.event_key,e.occurred_at,e.payload,e.payload->>'setup_id' as parent,
      coalesce(e.payload->'lifecycle'->>'signal_status',e.payload->>'outcome') as status
    from canonical_lifecycle_events e join signal_publication_work w on w.entity_id=e.id
    where auth.uid() is not null and has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_CRYPTO_REFERENCE_OUTCOME')
      and e.payload->>'channel'='vip_crypto' and w.entity_type='lifecycle_event' and w.destination='vip_crypto'
      and w.status='sent' and exists (select 1 from canonical_telegram_delivery_parts d where
        d.publication_work_id=w.id and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  ), latest as (
    select distinct on (parent) * from delivered order by parent,occurred_at desc,
      case status when 'CONDITIONAL' then 0 when 'CONFIRMED' then 1 else 2 end desc
  )
  select d.parent,d.occurred_at,d.status,plan->>'symbol',plan->>'direction',
    coalesce(plan->>'entry_price',plan->>'projected_entry')::numeric,(plan->>'sl')::numeric,
    (plan->>'tp1')::numeric,(plan->>'tp2')::numeric,
    coalesce(d.payload->'lifecycle'->>'cancel_reason',plan->>'trigger_condition'),
    (plan->>'expires_at')::timestamptz
  from latest d
  cross join lateral (
    select e.payload->'lifecycle' as plan from canonical_lifecycle_events e
    where e.event_key=d.parent||case when d.status in ('TP1','STOP','CONFIRMED') then ':CONFIRMED' else ':CONDITIONAL' end
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1
  ) source order by d.occurred_at desc,d.parent limit 12;
$$;
revoke all on function public.my_crypto_vip_channel() from public,anon;
grant execute on function public.my_crypto_vip_channel() to authenticated;
