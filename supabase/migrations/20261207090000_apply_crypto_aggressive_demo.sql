create function public.admin_apply_crypto_aggressive_demo(
  p_actor uuid, p_customer uuid, p_account uuid, p_policy_version text,
  p_expected_configuration jsonb, p_configuration jsonb
) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  account public.connected_execution_accounts%rowtype;
  strategy_ids constant jsonb := '["crypto.launch-trend-pullback-48-1.5-5"]';
begin
  if auth.role() is distinct from 'service_role'
     or not exists(select 1 from public.profiles where id=p_actor and role='admin') then
    raise exception 'ADMIN_REQUIRED';
  end if;

  select * into account from public.connected_execution_accounts
    where id=p_account and customer_id=p_customer for update;
  if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED'; end if;
  if not coalesce(account.account_mode='PERSONAL' and (
      (upper(account.provider)='BINANCE' and account.environment='testnet')
      or (upper(account.provider)='BYBIT' and account.environment='demo')), false) then
    raise exception 'CRYPTO_AGGRESSIVE_DEMO_ACCOUNT_REQUIRED';
  end if;
  if account.policy_version is distinct from p_policy_version
     or account.policy_overrides->'policy_configuration' is distinct from p_expected_configuration then
    raise exception 'ACCOUNT_CONFIGURATION_CHANGED_RELOAD';
  end if;
  if not coalesce(p_configuration @> '{
    "personalRiskProfile":"GROWTH_2PCT","houseMoney":"house-money/v1",
    "riskPerTradePct":2,"concurrentCryptoGuard":true,"maxLeverage":10,
    "maxConcurrentPositions":1,"maxDailyDrawdownPct":6,"maxTotalDrawdownPct":20,
    "maxCorrelatedRiskPct":4.5
  }'::jsonb, false)
     or p_configuration->'allowedSymbols' is distinct from '["BTCUSDT","ETHUSDT","SOLUSDT"]'::jsonb then
    raise exception 'EXACT_CRYPTO_AGGRESSIVE_DEMO_LIMITS_REQUIRED';
  end if;

  perform public.admin_set_account_controls(p_actor,p_customer,p_account,p_configuration,null);
  perform public.admin_set_account_strategies(p_actor,p_customer,p_account,
    coalesce(p_expected_configuration->'allowedStrategies','[]'::jsonb),strategy_ids);
  return jsonb_build_object('strategies',strategy_ids,'executionEnabled',false,'certification','REQUIRED');
end;
$$;

revoke all on function public.admin_apply_crypto_aggressive_demo(uuid,uuid,uuid,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.admin_apply_crypto_aggressive_demo(uuid,uuid,uuid,text,jsonb,jsonb)
  to service_role;
