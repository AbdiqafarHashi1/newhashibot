-- Read-only, service-only advisory checks for existing owner mirrors.
-- Neither result authorizes a trade. Keep account identifiers, financial
-- data and credentials out of diagnostic evidence and out of VIP plans.
create function public.owner_demo_preflight_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 with active as (
  select lower(a.provider) venue,
   exists(select 1 from public.execution_account_runtime_proof p
    where p.customer_id=a.customer_id and p.account_id=a.account_id
     and p.execution_instance_id=a.execution_instance_id and p.credential_ref=a.credential_ref
     and p.provider=a.provider and p.environment=a.environment and p.monitor_status='healthy'
     and p.observed_at between statement_timestamp()-interval '60 seconds' and statement_timestamp()
     and not exists(select 1 from public.account_signal_authorization_jobs j
      where j.execution_account_id=a.id and j.customer_id=a.customer_id and j.state='RECORDED'
       and j.dispatch_state='SENT' and j.updated_at>=p.observed_at)
   ) recent
  from public.connected_execution_accounts a
  where ((lower(a.provider)='bybit' and a.environment='demo') or (lower(a.provider)='binance' and a.environment='testnet'))
   and a.execution_enabled and a.runtime_control in ('START','RESUME')
   and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
 ) select jsonb_build_object(
  'bybit',case bool_and(recent) filter(where venue='bybit') when true then 'FRESH' when false then 'STALE' else 'INACTIVE' end,
  'binance',case bool_and(recent) filter(where venue='binance') when true then 'FRESH' when false then 'STALE' else 'INACTIVE' end
 ) into result from active;
 return result;
end$$;

-- Only the owner testnet authorization job for this published candidate
-- can reuse its validated public exchangeInfo filters. No shared cache writes.
create function public.owner_demo_preflight_rule(p_account uuid,p_signal uuid,p_symbol text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select c.admission#>'{preflight,binance,rule}' into result
 from public.connected_execution_accounts a
 join public.account_signal_authorization_jobs j on j.execution_account_id=a.id and j.customer_id=a.customer_id
   and j.signal_id=p_signal and j.policy_version=a.policy_version
 join public.ai_opportunity_plans o on o.id=j.signal_id and o.mode='PUBLISH' and o.status='ACTIVE'
 join hashibot_private.strategy_gpt_candidates c on c.opportunity_id=o.id
 where a.id=p_account and lower(a.provider)='binance' and a.environment='testnet'
  and a.execution_enabled and a.runtime_control in ('START','RESUME')
  and hashibot_private.ai_demo_signal_plan_allowed(a,o)
  and o.plan->>'origin'='STRATEGY_GPT' and o.plan->>'market'='crypto'
  and o.plan->>'sourceSymbol'=p_symbol and o.plan->>'symbol'=p_symbol
  and c.context_decision='APPROVE' and c.admission->'eligible'='true'::jsonb
  and c.admission#>>'{preflight,schema}'='demo-preflight/v1'
  and c.admission#>>'{preflight,binance,rule,environment}'='testnet'
  and c.admission#>>'{preflight,binance,rule,instrument,symbol}'=p_symbol
  and c.updated_at between statement_timestamp()-interval '60 seconds' and statement_timestamp();
 return result;
end$$;

revoke all on function public.owner_demo_preflight_status(),
 public.owner_demo_preflight_rule(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.owner_demo_preflight_status(),
 public.owner_demo_preflight_rule(uuid,uuid,text) to service_role;
