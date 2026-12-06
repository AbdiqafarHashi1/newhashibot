-- Fan out scanner confirmations only to compatible account modes and providers.
create or replace function public.enqueue_production_account_authorizations() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare added integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  update account_signal_authorization_jobs j
    set state='RECORDED',last_error='SIGNAL_NO_LONGER_EXECUTABLE',updated_at=clock_timestamp()
    from signals s
    where s.id=j.signal_id and j.state='PENDING'
      and (s.expires_at<=clock_timestamp() or s.status not in('waiting','active'));

  insert into account_signal_authorization_jobs(customer_id,execution_account_id,signal_id,policy_version)
    select a.customer_id,a.id,s.id,a.policy_version
    from connected_execution_accounts a
    join signals s on (
      (upper(a.provider) in ('BINANCE','BYBIT') and a.account_mode='PERSONAL' and s.market_type='crypto')
      or
      (s.market_type='forex' and (
        (upper(a.provider) in ('MT5','MT5_PERSONAL') and a.account_mode='PERSONAL')
        or (upper(a.provider) in ('MT5','MT5_PROP') and a.account_mode in ('PROP_EVALUATION','PROP_FUNDED'))
      ))
    )
    where a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME')
      and a.policy_profile_id is not null and a.policy_version is not null
      and public.execution_environment_permitted(a.id) is true
      and s.mode_slug='conditional_execution'
      and exists(select 1 from conditional_execution_links l where l.signal_id=s.id and l.state='PROJECTED')
      and s.source='scanner' and s.signal_identity is not null and s.status='active' and s.expires_at>now()
    on conflict(execution_account_id,signal_id,policy_version) do nothing;
  get diagnostics added=row_count;
  return added;
end;
$$;
