-- Native source-rule references use the existing five-minute scanner lease.
-- Separate clock only: subscriber events still go through the canonical channel outbox.
create table public.vip_native_signal_state (
 mode text primary key check (mode in ('PUBLISH','SHADOW')),
 version integer not null default 0,
 state jsonb not null default '{"at":0,"positions":{},"lastSignal":{},"watches":{}}',
 updated_at timestamptz not null default now()
);
alter table public.vip_native_signal_state enable row level security;
revoke all on public.vip_native_signal_state from public,anon,authenticated,service_role;
grant select on public.vip_native_signal_state to service_role;
insert into public.vip_native_signal_state(mode) values ('PUBLISH'),('SHADOW');
create table public.vip_native_signal_batches(
 version integer primary key, observed_at timestamptz not null,
 events jsonb not null, reference_results jsonb not null
);
alter table public.vip_native_signal_batches enable row level security;
revoke all on public.vip_native_signal_batches from public,anon,authenticated,service_role;
grant select on public.vip_native_signal_batches to service_role;
create table public.vip_native_release_reviews(
 id bigint generated always as identity primary key, strategy_id text not null,
 version text not null, symbols text[] not null, evidence text not null,
 actor uuid not null, reviewed_at timestamptz not null default now()
);
alter table public.vip_native_release_reviews enable row level security;
revoke all on public.vip_native_release_reviews from public,anon,authenticated,service_role;
grant select on public.vip_native_release_reviews to authenticated;
create policy native_review_admin_read on public.vip_native_release_reviews for select to authenticated using ((select public.is_admin()));
with ids(id) as (values ('EXT-SPOT-UniversalMACD'),('EXT-SPOT-PowerTower'),('EXT-SPOT-ADXMomentum'),('EXT-SPOT-Supertrend'),('EXT-SPOT-MultiMa'),('EXT-SPOT-ReinforcedAverageStrategy')),
scopes(id,symbols) as (
 select id,array['BTCUSDT','ETHUSDT','SOLUSDT','PEPEUSDT','XRPUSDT','DOGEUSDT','SUIUSDT','ADAUSDT','AAVEUSDT','TAOUSDT','BNBUSDT','LINKUSDT','AVAXUSDT','LTCUSDT','BCHUSDT'] from ids
 union all select 'FX-EXT-GOLD-MOMENTUM',array['XAUUSD']
 union all select 'FX-EXT-GOLD-VWAP',array['XAUUSD']
 union all select 'FX-EXT-GOLD-SBR',array['XAUUSD']
 union all select 'FX-EXT-STOCH',array['XAUUSD']
 union all select 'FX-EXT-LONDON',array['USDJPY']
 union all select 'FX-EXT-LONDON-M5',array['USDJPY']
 union all select 'FX-EXT-SR-RETEST',array['GBPUSD','EURUSD','USDJPY','AUDUSD']
)
insert into public.vip_signal_strategy_controls(strategy_id,release_status,reviewed_symbols,enabled_symbols,evidence_ref)
select id,'PRIVATE',symbols,symbols,'docs/research/external-strategies/SOURCES.md' from scopes;

-- An explicit owner review, not an inferred backtest pass. Narrow symbol scope only;
-- promotion does not turn publication on or change any existing release.
create function public.review_native_vip_strategy(p_id text,p_version text,p_symbols text[],p_evidence text,p_updated_at timestamptz)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.vip_signal_strategy_controls%rowtype;
begin
 if auth.uid() is null or not coalesce(is_admin(),false) then raise exception 'ADMIN_REQUIRED'; end if;
 if p_id not in ('EXT-SPOT-UniversalMACD','EXT-SPOT-PowerTower','EXT-SPOT-ADXMomentum','EXT-SPOT-Supertrend','EXT-SPOT-MultiMa','EXT-SPOT-ReinforcedAverageStrategy','FX-EXT-STOCH','FX-EXT-LONDON','FX-EXT-LONDON-M5','FX-EXT-SR-RETEST','FX-EXT-GOLD-MOMENTUM','FX-EXT-GOLD-VWAP','FX-EXT-GOLD-SBR')
    then raise exception 'NATIVE_REVIEW_SCOPE'; end if;
 select * into r from vip_signal_strategy_controls where strategy_id=p_id and version=p_version for update;
 if not found or r.updated_at is distinct from p_updated_at then raise exception 'SIGNAL_CONFIGURATION_CHANGED'; end if;
 if r.release_status='REJECTED' or p_symbols is null or cardinality(p_symbols)=0 or array_position(p_symbols,null) is not null
   or not (p_symbols <@ r.reviewed_symbols and p_symbols <@ r.enabled_symbols) or length(trim(coalesce(p_evidence,'')))<20 or length(p_evidence)>2000
   then raise exception 'NATIVE_REVIEW_EVIDENCE_REQUIRED'; end if;
 insert into vip_native_release_reviews(strategy_id,version,symbols,evidence,actor) values(p_id,p_version,p_symbols,trim(p_evidence),auth.uid());
 update vip_signal_strategy_controls set release_status='ELIGIBLE',publication_symbols=p_symbols,publication_enabled=false,
   updated_at=clock_timestamp(),updated_by=auth.uid() where strategy_id=p_id and version=p_version;
end $$;
revoke all on function public.review_native_vip_strategy(text,text,text[],text,timestamptz) from public,anon,service_role;
grant execute on function public.review_native_vip_strategy(text,text,text[],text,timestamptz) to authenticated;

create function public.commit_native_vip_signal_batch(p_mode text,p_version integer,p_state jsonb,p_events jsonb,p_results jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior jsonb; e jsonb; r jsonb; p jsonb; kind text; setup text; strategy text; sym text; channel_name text;
  position_key text; parent uuid; preview uuid; observed timestamptz; boundary bigint; closed bigint; px numeric; entry numeric; initial numeric; direction text; outcome text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 if p_mode not in ('PUBLISH','SHADOW') or jsonb_typeof(p_state->'positions') is distinct from 'object'
   or jsonb_typeof(p_state->'watches') is distinct from 'object' or jsonb_typeof(p_state->'lastSignal') is distinct from 'object'
   or jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_results) is distinct from 'array'
   then raise exception 'NATIVE_BATCH_INVALID'; end if;
 boundary:=(p_state->>'at')::bigint;
 if boundary is null or boundary<=0 or mod(boundary,300000)<>0 then raise exception 'NATIVE_CLOCK'; end if;
 select state into prior from vip_native_signal_state where mode=p_mode and version=p_version for update;
 if not found then return false; end if;
 if boundary<=coalesce((prior->>'at')::bigint,0) then return false; end if;
 if p_mode='SHADOW' then
   if jsonb_array_length(p_events)>0 or jsonb_array_length(p_results)>0 then
     insert into vip_native_signal_batches values(p_version+1,to_timestamp(boundary/1000.0),p_events,p_results);
   end if;
 else
   for e in select value from jsonb_array_elements(p_events) loop
     kind:=e->>'signal_status';strategy:=e->>'strategy_id';sym:=e->>'symbol';direction:=e->>'direction';
     channel_name:=case when strategy like 'EXT-SPOT-%' then 'vip_crypto' else 'vip_forex_gold' end;
     setup:=coalesce(e->>'conditional_id',e->>'parent_conditional_id');
     observed:=(e->>'timestamp_utc')::timestamptz;position_key:=strategy||':'||sym;
     if kind not in ('CONDITIONAL','CONFIRMED','CANCELLED') or kind is null or
        strategy not in ('EXT-SPOT-UniversalMACD','EXT-SPOT-PowerTower','EXT-SPOT-ADXMomentum','EXT-SPOT-Supertrend','EXT-SPOT-MultiMa','EXT-SPOT-ReinforcedAverageStrategy','FX-EXT-STOCH','FX-EXT-LONDON','FX-EXT-LONDON-M5','FX-EXT-SR-RETEST','FX-EXT-GOLD-MOMENTUM','FX-EXT-GOLD-VWAP','FX-EXT-GOLD-SBR') or
        e->>'management' is distinct from 'NATIVE_REFERENCE' or e->>'channel' is distinct from channel_name
        or e->>'strategy_version' is distinct from '1.0.0' or direction not in ('LONG','SHORT') or direction is null
        or observed is distinct from to_timestamp(boundary/1000.0) or e ? 'grade'
        or (channel_name='vip_crypto' and (direction<>'LONG' or e->>'instrument' is distinct from 'SPOT'))
        or (channel_name='vip_forex_gold' and e->>'instrument' is distinct from 'FX_BID')
        or setup is null or setup !~ ('^vip-v1:'||strategy||':'||sym||':'||direction||':[0-9]+$')
        or not coalesce((e->>'entry_low')::numeric>0 and (e->>'entry_high')::numeric>(e->>'entry_low')::numeric
          and (e->>'sl')::numeric>0 and
          (direction='LONG' and (e->>'sl')::numeric<(e->>'entry_low')::numeric
           or direction='SHORT' and (e->>'sl')::numeric>(e->>'entry_high')::numeric)
          and (not(e ? 'tp1') or e->>'tp1'=e->>'tp2' and
            (direction='LONG' and (e->>'tp1')::numeric>(e->>'entry_high')::numeric
             or direction='SHORT' and (e->>'tp1')::numeric>0 and (e->>'tp1')::numeric<(e->>'entry_low')::numeric)),false)
        then raise exception 'NATIVE_SIGNAL_TERMS_INVALID'; end if;
     if kind in ('CONDITIONAL','CONFIRMED') then
       perform 1 from vip_signal_strategy_controls where strategy_id=strategy for share;
       if not vip_signal_can_publish(strategy,e->>'strategy_version',sym) then raise exception 'NATIVE_PUBLICATION_REVIEW_REQUIRED'; end if;
     end if;
     if kind<>'CONDITIONAL' and (not exists(select 1 from canonical_lifecycle_events x where x.event_key=setup||':CONDITIONAL' and x.event_type='VIP_CONDITIONAL'
         and x.payload#>>'{lifecycle,strategy_id}'=strategy and x.payload#>>'{lifecycle,symbol}'=sym)
         or exists(select 1 from canonical_lifecycle_events x where x.event_key in (setup||':CONFIRMED',setup||':CANCELLED')))
       then raise exception 'NATIVE_PARENT_INVALID'; end if;
     if kind='CONFIRMED' then
       p:=p_state#>array['positions',position_key];
       entry:=(e->>'entry_price')::numeric;
       if not coalesce(p->>'id'=setup and p->>'strategy'=strategy and p->>'symbol'=sym and p->>'direction'=direction
         and (p->>'entry')::numeric=entry and (p->>'initialStop')::numeric=(e->>'sl')::numeric
         and (p->>'openedAt')::bigint=boundary and entry between (e->>'entry_low')::numeric and (e->>'entry_high')::numeric
         and (e->>'entry_expires_at')::timestamptz=observed+interval '5 minutes',false) then raise exception 'NATIVE_CONFIRMATION_INVALID'; end if;
     elsif kind='CANCELLED' and coalesce(prior#>>array['watches',position_key,'id'],'')<>setup then
       raise exception 'NATIVE_CANCEL_INVALID';
     end if;
     parent:=enqueue_canonical_lifecycle_event(setup||':'||kind,'VIP_CONDITIONAL',1,null,null,null,null,observed,
       jsonb_build_object('lifecycle',e,'channel',channel_name,'setup_id',setup),array[channel_name]);
     if kind='CONFIRMED' then
       insert into vip_free_samples(sample_day,channel,setup_id,signal_event_id)
         values((observed at time zone 'Africa/Nairobi')::date,channel_name,setup,parent) on conflict do nothing;
       if found then perform enqueue_vip_free_sample(setup||':FREE_PREVIEW',observed,
         jsonb_build_object('kind','PREVIEW','symbol',sym,'direction',direction,'reference',left(parent::text,12))); end if;
     end if;
   end loop;
   for r in select value from jsonb_array_elements(p_results) loop
     strategy:=r->>'strategy';sym:=r->>'symbol';setup:=r->>'setupId';outcome:=r->>'outcome';closed:=(r->>'closedAt')::bigint;px:=(r->>'exitPrice')::numeric;
     position_key:=strategy||':'||sym;p:=prior#>array['positions',position_key];
     channel_name:=p->>'channel';direction:=p->>'direction';entry:=(p->>'entry')::numeric;initial:=(p->>'initialStop')::numeric;
     if not coalesce(p->>'id'=setup and p->>'strategy'=strategy and p->>'symbol'=sym and r->>'version'='1.0.0'
       and r->>'management'='NATIVE_REFERENCE' and r->>'channel'=channel_name and r->>'direction'=direction
       and closed>(p->>'lastAt')::bigint and closed<=boundary and mod(closed,300000)=0
       and (outcome in ('TP1','STOP','REGIME_EXIT','TIME_EXIT','TRAIL_UPDATE') and px>0
         or outcome='UNRESOLVED' and closed=boundary and px is null and not (r ? 'netR')
           and r->>'reason' in ('MISSING_REFERENCE_BARS','MISSING_INDICATOR_HISTORY')
           and (p->>'gapSince')::bigint+3600000<=closed)
       and (outcome='TRAIL_UPDATE' and channel_name='vip_crypto' and px>(p->>'stop')::numeric and (p_state#>>array['positions',position_key,'stop'])::numeric=px
         or outcome<>'TRAIL_UPDATE' and coalesce(p_state#>>array['positions',position_key,'id'],'')<>setup),false)
       then raise exception 'NATIVE_OUTCOME_INVALID'; end if;
     observed:=to_timestamp(closed/1000.0);
     -- Use the existing receipt-gated follow-up relation, with the actual parent audience.
     perform record_vip_crypto_followup(setup||':CONFIRMED:'||channel_name,
       setup||case when outcome='TRAIL_UPDATE' then ':TRAIL:'||closed else ':PRIMARY_RESULT' end,
       'VIP_NATIVE_REFERENCE_RESULT',observed,jsonb_strip_nulls(jsonb_build_object(
       'channel',channel_name,'setup_id',setup,'symbol',sym,'strategy_id',strategy,'strategy_version','1.0.0','direction',direction,
       'outcome',outcome,'level',px,'entry',entry,'initial_stop',initial,'net_r',r->'netR','reason',r->>'reason')));
     if outcome<>'TRAIL_UPDATE' then
       select signal_event_id into preview from vip_free_samples where setup_id=setup and channel=channel_name;
       if found then perform enqueue_vip_free_sample(setup||':FREE_RESULT',observed,jsonb_build_object(
         'kind','RESULT','symbol',sym,'outcome',case when channel_name='vip_forex_gold' and outcome='TIME_EXIT' then 'TIME' else outcome end,'reference',left(preview::text,12))); end if;
     end if;
   end loop;
 end if;
 update vip_native_signal_state set version=version+1,state=p_state,updated_at=clock_timestamp() where mode=p_mode and version=p_version;
 return true;
end $$;
revoke all on function public.commit_native_vip_signal_batch(text,integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_native_vip_signal_batch(text,integer,jsonb,jsonb,jsonb) to service_role;

-- Preserve the existing canonical checks and admit only the reviewed native management contract.
create or replace function public.vip_crypto_entry_released(p_setup text,p_status text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from canonical_lifecycle_events e
   where p_status in ('CONDITIONAL','CONFIRMED') and e.event_key=p_setup||':'||p_status and e.event_type='VIP_CONDITIONAL'
     and e.payload->>'channel'='vip_crypto'
     and vip_signal_can_publish(e.payload#>>'{lifecycle,strategy_id}',e.payload#>>'{lifecycle,strategy_version}',e.payload#>>'{lifecycle,symbol}')
     and (e.payload#>>'{lifecycle,management}'='DAILY_SPOT_TRAIL' or vip_crypto_bracket_released(p_setup,p_status)
       or (e.payload#>>'{lifecycle,management}'='NATIVE_REFERENCE' and e.payload#>>'{lifecycle,strategy_id}' like 'EXT-SPOT-%')));
$$;
-- The native follow-up table uses the same delivery receipt protocol for both channels.
create trigger vip_native_forex_parent_sent after update of status on public.signal_publication_work
 for each row when (new.status='sent' and old.status is distinct from new.status and new.event_type='VIP_CONDITIONAL' and new.destination='vip_forex_gold')
 execute function public.on_vip_crypto_parent_sent();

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
      case status when 'CONDITIONAL' then 0 when 'CONFIRMED' then 1 else 2 end desc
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
        'strategy_id',e.payload->>'strategy_id','track',e.payload->>'track','expected_holding',e.payload->>'expected_holding','basis','BID_CHART_REFERENCE') || case when e.event_type='VIP_NATIVE_REFERENCE_RESULT' then jsonb_build_object('exit_price',e.payload->'level') else '{}'::jsonb end
        || case when e.payload->>'outcome'='TIME' then jsonb_build_object('exit_price',e.payload->'exit_price') else '{}'::jsonb end
      else jsonb_strip_nulls(jsonb_build_object('signal_status',e.payload#>>'{lifecycle,signal_status}',
        'symbol',e.payload#>>'{lifecycle,symbol}','direction',e.payload#>>'{lifecycle,direction}',
        'strategy_id',e.payload#>>'{lifecycle,strategy_id}','trigger_condition',e.payload#>>'{lifecycle,trigger_condition}',
        'cancel_reason',e.payload#>>'{lifecycle,cancel_reason}','entry',coalesce(e.payload#>'{lifecycle,entry_price}',e.payload#>'{lifecycle,projected_entry}'),
        'track',e.payload#>>'{lifecycle,track}','expected_holding',e.payload#>>'{lifecycle,expected_holding}',
        'entry_window',e.payload#>'{lifecycle,entry_window}', 'entry_low',e.payload#>'{lifecycle,entry_low}', 'entry_high',e.payload#>'{lifecycle,entry_high}', 'entry_expires_at',e.payload#>'{lifecycle,entry_expires_at}', 'exit_by',e.payload#>'{lifecycle,exit_by}', 'management',e.payload#>'{lifecycle,management}', 'sl',e.payload#>'{lifecycle,sl}','tp1',e.payload#>'{lifecycle,tp1}','tp2',e.payload#>'{lifecycle,tp2}',
        'expiry_candles',e.payload#>'{lifecycle,expiry_candles}','observation',e.payload#>>'{lifecycle,observation}')) end as detail
    from public.canonical_lifecycle_events e
    join public.signal_publication_work w on w.entity_id=e.id and w.entity_type='lifecycle_event'
      and w.event_version=e.event_version and w.event_type=e.event_type and w.destination='vip_forex_gold' and w.status='sent' and vip_first_part_received(w.id)
    where auth.uid() is not null and public.has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_FX_REFERENCE_RESULT','VIP_NATIVE_REFERENCE_RESULT') and e.payload->>'channel'='vip_forex_gold'
      and e.customer_id is null and e.account_id is null and e.occurred_at<=now()
    order by e.payload->>'setup_id', e.occurred_at desc,
      case when e.event_type in ('VIP_FX_REFERENCE_RESULT','VIP_NATIVE_REFERENCE_RESULT') then 2 when e.payload#>>'{lifecycle,signal_status}'='CONDITIONAL' then 0 else 1 end desc, e.id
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
    from recent cross join lateral jsonb_array_elements(reference_results) r where r->>'outcome'<>'TRAIL_UPDATE' group by 1,2
  ), customer as (
    select plan.payload#>>'{lifecycle,strategy_id}' id,plan.payload#>>'{lifecycle,strategy_version}' v,
      count(*) filter(where e.event_type='VIP_CONDITIONAL') entries,count(*) filter(where e.event_type<>'VIP_CONDITIONAL' and e.payload->>'outcome'<>'UNRESOLVED') exits,
      count(*) filter(where e.payload->>'outcome'='UNRESOLVED') missing,
      count(e.payload->>'net_r') scored,sum((e.payload->>'net_r')::numeric) net,
      sum(greatest((e.payload->>'net_r')::numeric,0))/nullif(-sum(least((e.payload->>'net_r')::numeric,0)),0) pf,max(e.occurred_at) last_seen
    from canonical_lifecycle_events e join canonical_lifecycle_events plan on plan.event_key=(e.payload->>'setup_id')||':CONFIRMED'
      and plan.event_type='VIP_CONDITIONAL' and plan.event_version=1
    where is_admin() and e.occurred_at>=now()-interval '30 days' and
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


-- Owner-directed publication configuration (2026-12-11).
-- Approval means the owner authorizes publication, not reproduced historical profitability.
-- Migration is a privileged deployment operation; do not impersonate an authenticated admin.
-- The global scanner/Telegram deployment switches and delivery authorization remain intact.
create or replace function public.commit_vip_engine_batch_core(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior jsonb; r jsonb; e jsonb; pos jsonb; plan jsonb; sample_id uuid;
  setup text; finished bigint; deadline bigint; level numeric; side integer; legacy_results jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into prior from vip_engine_state where id=1 and version=p_version for update;
  if not found then return false; end if;
  if jsonb_typeof(p_results) is distinct from 'array' then raise exception 'VIP_BATCH_INVALID'; end if;
  for e in select value from jsonb_array_elements(p_events) loop
    if e->>'signal_status' in ('CONDITIONAL','CONFIRMED') and e->>'channel'='vip_crypto' then
      if e ? 'grade' or e->>'management' is distinct from 'FULL_TARGET' or
         not vip_signal_can_publish(e->>'strategy_id',e->>'strategy_version',e->>'symbol') or
         not exists(select 1 from vip_crypto_signal_releases where strategy_id=e->>'strategy_id') then
        raise exception 'VIP_SIGNAL_MODE_RELEASE_REQUIRED';
      end if;
      side := case e->>'direction' when 'LONG' then 1 when 'SHORT' then -1 end;
      if side is null or not (e ?& array['entry_low','entry_high','sl','tp1','tp2','exit_by']) or
         not coalesce((e->>'entry_low')::numeric > 0 and (e->>'entry_low')::numeric <= (e->>'entry_high')::numeric and
           (e->>'sl')::numeric > 0 and (e->>'tp1')::numeric > 0 and (e->>'tp1')::numeric = (e->>'tp2')::numeric and
           side*((e->>'entry_low')::numeric-(e->>'sl')::numeric)>0 and side*((e->>'entry_high')::numeric-(e->>'sl')::numeric)>0 and
           side*((e->>'tp1')::numeric-(e->>'entry_low')::numeric)>0 and side*((e->>'tp1')::numeric-(e->>'entry_high')::numeric)>0 and
           (e->>'exit_by')::timestamptz > (e->>'timestamp_utc')::timestamptz,false) then
        raise exception 'VIP_SIGNAL_TERMS_INVALID';
      end if;
      if e->>'signal_status'='CONFIRMED' and not coalesce(
        (e->>'entry_price')::numeric between (e->>'entry_low')::numeric and (e->>'entry_high')::numeric and
        (e->>'exit_by')::timestamptz=(e->>'timestamp_utc')::timestamptz+case e->>'strategy_id' when 'CR-EMA-SCALP' then interval '60 minutes' when 'swing_continuation' then interval '6 days' else interval '24 hours' end,false) then
        raise exception 'VIP_SIGNAL_CONFIRMATION_INVALID';
      end if;
    end if;
  end loop;
  select coalesce(jsonb_agg(value),'[]'::jsonb) into legacy_results from jsonb_array_elements(p_results)
    where not coalesce((prior->'active'->(value->>'setupId')) ? 'expiresAt',false);
  if not commit_vip_engine_batch_v2(p_version,p_state,p_events,legacy_results) then return false; end if;
  for r in select value from jsonb_array_elements(p_results)
      where (prior->'active'->(value->>'setupId')) ? 'expiresAt' loop
    setup:=r->>'setupId';
    pos:=prior->'active'->setup;
    select payload->'lifecycle' into strict plan from canonical_lifecycle_events
      where event_key=setup||':CONFIRMED' and event_type='VIP_CONDITIONAL' and event_version=1;
    finished:=(r->>'closedAt')::bigint;
    deadline:=(pos->>'expiresAt')::bigint;
    level:=(r->>'exitPrice')::numeric;
    side:=case plan->>'direction' when 'LONG' then 1 else -1 end;
    if plan->>'management' is distinct from 'FULL_TARGET' or plan->>'channel' is distinct from 'vip_crypto' or
       (pos->>'published')::boolean is distinct from true or (pos->>'primaryDone')::boolean is distinct from false or
       p_state->'active'->setup is not null or finished is null or mod(finished,900000)<>0 or
       finished <= (pos->>'lastAt')::bigint or finished > (p_state->>'at')::bigint or
       deadline is distinct from (extract(epoch from (plan->>'exit_by')::timestamptz)*1000)::bigint or finished > deadline or
       level is null or level <= 0 or r->>'outcome' is null or r->>'outcome' not in ('TP1','STOP','TIME_EXIT') or
       (r->>'outcome'='TP1' and level<>(plan->>'tp1')::numeric) or
       (r->>'outcome'='STOP' and side*(level-(plan->>'sl')::numeric)>0) or
       (r->>'outcome'='TIME_EXIT' and (finished<>deadline or side*(level-(plan->>'sl')::numeric)<=0
         or side*((plan->>'tp1')::numeric-level)<=0)) then
      raise exception 'VIP_SIGNAL_REFERENCE_OUTCOME_INVALID';
    end if;
    perform record_vip_crypto_followup(setup||':CONFIRMED:vip_crypto',setup||':PRIMARY_RESULT',
      'VIP_CRYPTO_REFERENCE_OUTCOME',to_timestamp(finished/1000.0),jsonb_build_object(
        'channel','vip_crypto','setup_id',setup,'symbol',plan->>'symbol','direction',plan->>'direction',
        'outcome',r->>'outcome','level',level,'strategy_version',plan->>'strategy_version',
        'net_r',(side*(level-(plan->>'entry_price')::numeric)-.0008*(level+(plan->>'entry_price')::numeric))/
          nullif(abs((plan->>'entry_price')::numeric-(plan->>'sl')::numeric),0)));
    select signal_event_id into sample_id from vip_free_samples where setup_id=setup and channel='vip_crypto';
    if found then
      perform enqueue_vip_free_sample(setup||':FREE_RESULT',to_timestamp(finished/1000.0),jsonb_build_object(
        'kind','RESULT','symbol',plan->>'symbol','outcome',r->>'outcome','reference',left(sample_id::text,12)));
    end if;
  end loop;
  return true;
end $$;

insert into public.vip_crypto_signal_releases(strategy_id,evidence_ref) values
 ('CR-EMA-SCALP','docs/research/external-strategies/OWNER-PUBLICATION.md'),
 ('swing_continuation','docs/research/external-strategies/OWNER-PUBLICATION.md')
on conflict(strategy_id) do update set evidence_ref=excluded.evidence_ref;
with legacy(id,symbols) as (values
 ('crypto.daily-ema-trend',array['ETHUSDT']),('basis_shock',array['AAVEUSDT']),('spot_breadth',array['DOGEUSDT']),
 ('FX-GOLD-H1-MOMENTUM',array['XAUUSD']),('swing_continuation',array['SOLUSDT']),('CR-EMA-SCALP',array['SOLUSDT']),
 ('FX-H1-PULLBACK',array['GBPUSD','USDJPY']),('FX-BALANCE',array['XAUUSD'])),
scope as (
 select id,symbols from legacy
 union all select strategy_id,reviewed_symbols from public.vip_signal_strategy_controls
 where strategy_id in ('EXT-SPOT-UniversalMACD','EXT-SPOT-PowerTower','EXT-SPOT-ADXMomentum','EXT-SPOT-Supertrend','EXT-SPOT-MultiMa','EXT-SPOT-ReinforcedAverageStrategy',
 'FX-EXT-STOCH','FX-EXT-LONDON','FX-EXT-LONDON-M5','FX-EXT-SR-RETEST','FX-EXT-GOLD-MOMENTUM','FX-EXT-GOLD-VWAP','FX-EXT-GOLD-SBR')
)
update public.vip_signal_strategy_controls r set release_status='ELIGIBLE',enabled_symbols=s.symbols,publication_symbols=s.symbols,
 publication_enabled=true,shadow_enabled=false,evidence_ref='docs/research/external-strategies/OWNER-PUBLICATION.md',
 updated_at=clock_timestamp(),updated_by=null
from scope s where r.strategy_id=s.id and r.version='1.0.0' and r.release_status<>'REJECTED' and s.symbols<@r.reviewed_symbols;


create or replace function public.my_crypto_free_sample()
returns table(reference text, symbol text, direction text, confirmed_at timestamptz, outcome text, closed_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select preview.payload->>'reference', preview.payload->>'symbol', preview.payload->>'direction', preview.occurred_at,
    closed.outcome, closed.occurred_at
  from public.vip_free_samples s
  join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW'
    and preview.event_type='VIP_FREE_SAMPLE' and preview.payload->>'kind'='PREVIEW'
  join public.signal_publication_work pw on pw.entity_type='lifecycle_event' and pw.entity_id=preview.id
    and pw.event_version=preview.event_version and pw.destination='free' and pw.status='sent' and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=pw.id and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  left join lateral (
    select r.payload->>'outcome' as outcome,r.occurred_at from public.canonical_lifecycle_events r
    join public.signal_publication_work rw on rw.entity_type='lifecycle_event' and rw.entity_id=r.id
      and rw.event_version=r.event_version and rw.destination='free' and rw.status='sent' and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=rw.id and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
    where r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'kind'='RESULT' and r.payload->>'reference'=preview.payload->>'reference'
      and r.payload->>'outcome' in ('TP1','STOP','TIME_EXIT','TRAIL_STOP','REGIME_EXIT','UNRESOLVED') and r.occurred_at<=now()
  ) closed on true
  where s.channel='vip_crypto' and preview.occurred_at<=now() and auth.uid() is not null
  order by s.sample_day desc limit 1;
$$;


create or replace function public.my_forex_free_sample()
returns table(reference text, symbol text, direction text, confirmed_at timestamptz, outcome text, closed_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select preview.payload->>'reference', preview.payload->>'symbol', preview.payload->>'direction', preview.occurred_at,
    closed.outcome, closed.occurred_at
  from public.vip_free_samples s
  join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW'
    and preview.event_type='VIP_FREE_SAMPLE' and preview.payload->>'kind'='PREVIEW'
  join public.signal_publication_work pw on pw.entity_type='lifecycle_event' and pw.entity_id=preview.id
    and pw.event_version=preview.event_version and pw.destination='free' and pw.status='sent' and vip_first_part_received(pw.id)
  left join lateral (
    select r.payload->>'outcome' as outcome,r.occurred_at from public.canonical_lifecycle_events r
    join public.signal_publication_work rw on rw.entity_type='lifecycle_event' and rw.entity_id=r.id
      and rw.event_version=r.event_version and rw.destination='free' and rw.status='sent' and vip_first_part_received(rw.id)
    where r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'kind'='RESULT' and r.payload->>'reference'=preview.payload->>'reference'
      and r.payload->>'outcome' in ('TP1','STOP','TIME','UNRESOLVED') and r.occurred_at<=now()
  ) closed on true
  where s.channel='vip_forex_gold' and preview.occurred_at<=now() and auth.uid() is not null
  order by s.sample_day desc limit 1;
$$;
