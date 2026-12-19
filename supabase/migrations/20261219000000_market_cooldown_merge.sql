-- A receipt from an older/partial worker cannot erase a provider's active
-- cooldown. Merge under the UPSERT's row lock; no application-side read/write
-- race or provider limit change is needed. An expired hold can recover normally.
create or replace function public.save_ai_market_context(p_windows jsonb,p_health jsonb) returns void language plpgsql security definer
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
   on conflict(venue) do update set observed=excluded.observed,
    status=case when coalesce((ai_market_health.receipt->>'blockedUntil')::bigint,0)>extract(epoch from excluded.observed)*1000
      then case when 'UNAVAILABLE' in(ai_market_health.status,excluded.status) then 'UNAVAILABLE' else 'DEGRADED' end
      else excluded.status end,
    receipt=case when coalesce((ai_market_health.receipt->>'blockedUntil')::bigint,0)>extract(epoch from excluded.observed)*1000
      then excluded.receipt||jsonb_build_object(
       'blockedUntil',greatest(coalesce((ai_market_health.receipt->>'blockedUntil')::bigint,0),coalesce((excluded.receipt->>'blockedUntil')::bigint,0)),
       'failures',greatest(coalesce((ai_market_health.receipt->>'failures')::bigint,0),coalesce((excluded.receipt->>'failures')::bigint,0)),
       'reason',case when coalesce((ai_market_health.receipt->>'blockedUntil')::bigint,0)>=coalesce((excluded.receipt->>'blockedUntil')::bigint,0)
         then ai_market_health.receipt->'reason' else excluded.receipt->'reason' end,
       'lastGood',greatest(coalesce((ai_market_health.receipt->>'lastGood')::bigint,0),coalesce((excluded.receipt->>'lastGood')::bigint,0)),
       'status',case when 'UNAVAILABLE' in(ai_market_health.status,excluded.status) then 'UNAVAILABLE' else 'DEGRADED' end)
      else excluded.receipt end,
    calls=ai_market_health.calls+excluded.calls,weight=ai_market_health.weight+excluded.weight;
 end loop;
end$$;
revoke all on function public.save_ai_market_context(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.save_ai_market_context(jsonb,jsonb) to service_role;
