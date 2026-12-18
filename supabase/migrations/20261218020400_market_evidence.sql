-- Commercial use remains unavailable without an endpoint-specific owner receipt.
-- No authorization for Vision, OKX, spot, an execution venue or a public relay.
create table hashibot_private.ai_market_rights(
 venue text primary key check(venue in('BYBIT','BINANCE')), reference text not null check(length(reference) between 6 and 120),
 valid_until timestamptz not null, approved_by uuid not null
);
create table hashibot_private.ai_market_windows(
 key text primary key check(key~'^(BYBIT|BINANCE):[A-Z0-9]{3,24}:(5m|15m|1h|4h|1d)$'),
 snapshot jsonb not null check(jsonb_array_length(snapshot->'rows')=61)
);
create table hashibot_private.ai_market_health(
 venue text primary key check(venue in('BYBIT','BINANCE')), observed timestamptz not null,
 status text not null check(status in('PRIMARY_HEALTHY','FALLBACK_HEALTHY','DEGRADED','UNAVAILABLE')),receipt jsonb not null,
 calls bigint not null,weight bigint not null
);
alter table hashibot_private.ai_market_rights enable row level security;
alter table hashibot_private.ai_market_windows enable row level security;
alter table hashibot_private.ai_market_health enable row level security;
revoke all on hashibot_private.ai_market_rights,hashibot_private.ai_market_windows,hashibot_private.ai_market_health from public,anon,authenticated,service_role;

create function public.ai_market_context(p_symbols text[]) returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$
begin
 if auth.role() is distinct from 'service_role' or cardinality(p_symbols)>8 then raise exception 'MARKET_SCOPE_INVALID';end if;
 return jsonb_build_object('rights',(select jsonb_object_agg(venue,valid_until>clock_timestamp()) from ai_market_rights),
 'health',(select jsonb_object_agg(venue,receipt) from ai_market_health),
 'windows',(select jsonb_object_agg(key,snapshot) from ai_market_windows where split_part(key,':',2)=any(p_symbols)));
end$$;
create function public.save_ai_market_context(p_windows jsonb,p_health jsonb) returns void language plpgsql security definer
set search_path=pg_catalog,public,hashibot_private as $$
declare v text;item jsonb;
begin
 if auth.role() is distinct from 'service_role' or octet_length(p_windows::text)>800000 then raise exception 'MARKET_SCOPE_INVALID';end if;
 for v,item in select * from jsonb_each(p_windows) loop
  if exists(select 1 from ai_opportunity_roster where source_symbol=split_part(v,':',2)) then
   insert into ai_market_windows values(v,item) on conflict(key) do update set snapshot=excluded.snapshot
    where (ai_market_windows.snapshot->>'open')::bigint<(excluded.snapshot->>'open')::bigint;
  end if;
 end loop;
 for v,item in select * from jsonb_each(p_health) loop
  insert into ai_market_health values(v,clock_timestamp(),item->>'status',item,
    (select coalesce(sum(value::int),0) from jsonb_each_text(item->'calls')),(item->>'weight')::int)
   on conflict(venue) do update set observed=excluded.observed,status=excluded.status,receipt=excluded.receipt,
    calls=ai_market_health.calls+excluded.calls,weight=ai_market_health.weight+excluded.weight;
 end loop;
end$$;
revoke all on function public.ai_market_context(text[]),public.save_ai_market_context(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ai_market_context(text[]),public.save_ai_market_context(jsonb,jsonb) to service_role;

create or replace function pg_temp.patch_original(fn regprocedure,needle text,replacement text) returns void
language plpgsql as $$
declare def text:=pg_get_functiondef(fn);
begin
 if position(needle in def)=0 then raise exception 'MARKET_PATCH_MISSING: % %',fn,needle;end if;
 execute replace(def,needle,replacement);
end$$;
select pg_temp.patch_original('hashibot_private.ai_paid_demand_guard()',
 'd:=public.ai_consumer_profile_demand',
 $s$if (select bybit_first from ai_opportunity_program where id=1) and
   (not exists(select 1 from ai_market_rights where venue='BYBIT' and valid_until>clock_timestamp())
    or (r.input?'analysisOnly' and (r.mode<>'SHADOW' or not exists(select 1 from ai_market_rights where venue='BINANCE' and valid_until>clock_timestamp()))))
 then raise exception 'MARKET_COMMERCIAL_PERMISSION_REQUIRED';end if;
 d:=public.ai_consumer_profile_demand$s$);
select pg_temp.patch_original('public.admin_original_status()',
 $s$'workers',(select$s$,
 $s$'model',(select model from phase_o_agent_configurations where role='CONTENT_PROOF' and provider='openai'),
 'sources',(select jsonb_agg(jsonb_build_object('venue',k,'licensed',coalesce(r.valid_until>clock_timestamp(),false),
 'status',h.status,'observed',h.observed,'calls',h.calls,'weight',h.weight,'reason',h.receipt->>'reason',
 'lastGood',h.receipt->'lastGood','endpoints',h.receipt->'calls')) from unnest(array['BYBIT','BINANCE']) k
 left join ai_market_health h on h.venue=k left join ai_market_rights r on r.venue=k),
 'workers',(select$s$);

-- Use the owner's lower-cost configured OpenAI model for Bybit discovery only.
-- Other operations keep their existing tier. No automatic escalation on errors.
select pg_temp.patch_original('public.reserve_ai_generation(text,text,text,text,text,text,text,integer,integer,uuid,uuid)',
 $s$p_model_tier='deep' and p_max_output_tokens<=program.max_output_tokens$s$,
 $s$p_model_tier=case when program.bybit_first then 'routine' else 'deep' end and p_max_output_tokens<=program.max_output_tokens$s$);

-- A permission can expire while a conditional plan is watching. Keep
-- existing management and delivered lifecycle threads independent of entry.
select pg_temp.patch_original('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$and o.mode='PUBLISH'$s$,
 $s$and (not o.plan?'decision' or exists(select 1 from hashibot_private.ai_market_rights
      where venue='BYBIT' and valid_until>clock_timestamp()))
 and o.mode='PUBLISH'$s$);
select pg_temp.patch_original('public.ai_opportunity_publication_truth(text,text)',
 $s$if r->>'allowed' is distinct from 'true' or p_destination='free'$s$,
 $s$if r->>'allowed'='true' and r#>>'{plan,decision,schema}'='bybit-decision/v1'
   and (r#>>'{event,type}'='WATCH' or (r#>>'{event,type}'='ACTIVE' and r#>>'{plan,decision,entryKind}'='IMMEDIATE'))
   and not exists(select 1 from ai_market_rights where venue='BYBIT' and valid_until>clock_timestamp())
 then return jsonb_build_object('allowed',false,'reason','MARKET_COMMERCIAL_PERMISSION_REQUIRED');end if;
 if r->>'allowed' is distinct from 'true' or p_destination='free'$s$);
