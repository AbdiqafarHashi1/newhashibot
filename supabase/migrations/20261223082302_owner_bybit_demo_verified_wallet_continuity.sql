-- Keep the existing service-only function, ownership, ACL, source of balances and thresholds.
-- The additional evidence path is confined to the previously approved owner Bybit demo.
do $verify$
begin
 if (select md5(prosrc) from pg_catalog.pg_proc where oid='public.track_current_provider_risk(uuid,uuid)'::regprocedure and prosecdef)
   is distinct from '49beb30c4b902146e86dd49c4f2d3626'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='public.ai_bybit_usdt_finance(jsonb)'::regprocedure)
   is distinct from '3b38a1179ab9dcfdce89872f0e59b52b'
 or (select md5(prosrc) from pg_catalog.pg_proc where oid='hashibot_private.ai_demo_signal_mirror_scope(public.connected_execution_accounts)'::regprocedure)
   is distinct from 'a1185afdd09246e4a8f22cc01b7ac1e2'
 then raise exception 'DEMO_WALLET_COVERAGE_DEFINITION_CHANGED'; end if;
end
$verify$;
CREATE OR REPLACE FUNCTION public.track_current_provider_risk(p_customer uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a connected_execution_accounts;proof jsonb;raw jsonb;observed timestamptz;balance_value numeric;equity_value numeric;currency_value text;flat boolean;prior account_observed_risk_tracking;result account_observed_risk_tracking;day_value date;reset_zone text; demo_wallet_complete boolean:=false;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if not((upper(a.provider)='BINANCE' and upper(a.environment) in('TESTNET','LIVE'))or(upper(a.provider) in('BYBIT','MT5_PERSONAL','MT5_PROP')and upper(a.environment) in('DEMO','LIVE')))then return jsonb_build_object('state','SANDBOX_REQUIRED');end if;
 if upper(a.provider) like 'MT5_%' then
  select to_jsonb(s) into proof from mt5_account_snapshots s where s.account_id::text=a.provider_account_identity and s.owner_id=a.customer_id order by s.captured_at desc limit 1;
  if upper(proof->'terminal_identity'->>'provider_environment') is distinct from upper(a.environment) then return jsonb_build_object('state','OBSERVED_DEMO_TERMINAL_REQUIRED');end if;
  raw:=proof;observed:=(proof->>'captured_at')::timestamptz;balance_value:=nullif(raw->>'balance','')::numeric;equity_value:=nullif(raw->>'equity','')::numeric;currency_value:=raw->>'currency';
  flat:=raw->'read_status'->>'positions'='true' and raw->'read_status'->>'orders'='true' and raw->>'terminal_authenticated'='true' and jsonb_array_length(raw->'positions')=0 and jsonb_array_length(raw->'orders')=0;
 else
  select to_jsonb(s) into proof from execution_account_runtime_proof s where s.customer_id=a.customer_id and s.account_id=a.account_id and s.provider=a.provider and s.execution_instance_id=a.execution_instance_id and s.credential_ref=a.credential_ref and upper(s.environment)=upper(a.environment) and s.monitor_status='healthy' order by s.observed_at desc limit 1;
  raw:=proof->'account_state';observed:=(proof->>'observed_at')::timestamptz;flat:=raw->>'flat_verified'='true';
  if upper(a.provider)='BINANCE' then balance_value:=nullif(raw->>'account_total_wallet_balance','')::numeric;equity_value:=nullif(raw->>'account_total_margin_balance','')::numeric;currency_value:=raw->>'provider_account_currency';
  
 elsif a.policy_overrides?'ai_execution' then
  balance_value:=(public.ai_bybit_usdt_finance(raw)->>'balance')::numeric;
  equity_value:=(public.ai_bybit_usdt_finance(raw)->>'equity')::numeric;
  currency_value:=public.ai_bybit_usdt_finance(raw)->>'currency';
 else balance_value:=nullif(raw->>'account_wallet_balance','')::numeric;equity_value:=nullif(raw->>'account_equity','')::numeric;currency_value:=raw->>'account_currency';end if;
 
 end if;
 if observed is null or observed>clock_timestamp()+interval '5 seconds' or observed<clock_timestamp()-interval '60 seconds' or balance_value is null or equity_value is null or balance_value<=0 or equity_value<=0 or balance_value in('NaN'::numeric,'Infinity'::numeric) or equity_value in('NaN'::numeric,'Infinity'::numeric) or nullif(currency_value,'') is null then return jsonb_build_object('state','CURRENT_FINANCIAL_OBSERVATION_REQUIRED');end if;
 reset_zone:=case when upper(a.provider)='MT5_PROP' then a.policy_overrides->'approved_prop_rules'->>'reset_timezone' else 'UTC' end;
 if reset_zone is null or not exists(select 1 from pg_timezone_names where name=reset_zone) then return jsonb_build_object('state','APPROVED_PROP_RESET_TIMEZONE_REQUIRED');end if;
 day_value:=timezone(reset_zone,observed)::date;select * into prior from account_observed_risk_tracking where execution_account_id=a.id for update;
 if not found then
  if flat is distinct from true then return jsonb_build_object('state','FLAT_INITIAL_OBSERVATION_REQUIRED');end if;
  insert into account_observed_risk_tracking values(a.id,a.customer_id,currency_value,balance_value,observed,greatest(balance_value,equity_value),day_value,balance_value,greatest(balance_value,equity_value),balance_value,equity_value,observed,coalesce(proof->>'id',a.id::text||':'||observed::text),'OBSERVED',reset_zone) returning * into result;
 else
  if prior.reset_timezone<>reset_zone then return jsonb_build_object('state','PROP_RESET_TIMEZONE_RECONCILIATION_REQUIRED');end if;
  if prior.currency<>currency_value then return jsonb_build_object('state','ACCOUNT_CURRENCY_RECONCILIATION_REQUIRED');end if;
  if observed<prior.last_observed_at then return jsonb_build_object('state','OBSERVATION_ORDER_RECONCILIATION_REQUIRED');end if;
  -- On a fresh return to flat, a degraded row monitor can still have
  -- saved the complete signed USDT wallet series. Never clear an earlier
  -- gap. Use these samples only if all historical balances and peaks hold.
  if a.provider='bybit' and a.environment='demo' and a.account_mode='PERSONAL'
    and prior.continuity_state='OBSERVED' and prior.reset_timezone='UTC' and prior.currency='USDT'
    and prior.customer_id=a.customer_id and prior.tracking_day=(prior.last_observed_at at time zone 'UTC')::date
    and observed>prior.last_observed_at+interval '180 seconds'
    and observed<=prior.last_observed_at+interval '24 hours'
    and flat is true and raw @> '{"native_reads":{"positions":true,"orders":true}}'::jsonb
    and raw#>>'{bybit_snapshot,schema}'='bybit-signed-account-snapshot/v1'
    and raw#>'{bybit_snapshot,positions}'='[]'::jsonb and raw#>'{bybit_snapshot,orders}'='[]'::jsonb
    and proof->>'execution_scope_key'=a.customer_id::text||':bybit:'||a.account_id||':'||a.execution_instance_id::text
  then
   if hashibot_private.ai_demo_signal_mirror_scope(a)->>'mode'='SAMPLE_ALL_PUBLISHED'
     and (hashibot_private.ai_demo_signal_mirror_scope(a)->>'approvedAt')::timestamptz<=prior.last_observed_at
     and not exists(select from public.crypto_account_execution_truth t where t.execution_account_id=a.id
          and t.customer_id=a.customer_id and t.lifecycle_state not in ('CLOSED','REJECTED'))
   then
    begin
     with readings as materialized (
       select case when pg_input_is_valid(h.metadata#>>'{bybit_snapshot,observed_at}','timestamptz')
                     then (h.metadata#>>'{bybit_snapshot,observed_at}')::timestamptz end as moment,
              case when h.metadata#>>'{bybit_snapshot,wallet,_bybit_response_time}' ~ '^[0-9]{13}$'
                     then (h.metadata#>>'{bybit_snapshot,wallet,_bybit_response_time}')::numeric end as wallet_ms,
              h.started_at, h.completed_at, public.ai_bybit_usdt_finance(h.metadata->'bybit_snapshot') as fin,
              (h.success is false and h.errors::jsonb=jsonb_build_array(h.errors::jsonb->>0)
               and h.errors::jsonb->>0 ~ '^AI_ROW_RECONCILIATION_REQUIRED:[A-Z0-9]{2,20}USDT:AI_NATIVE_TRIGGER_MISMATCH$'
               and h.metadata#>>'{bybit_snapshot,schema}'='bybit-signed-account-snapshot/v1') as verified_error
       from public.execution_monitor_heartbeats h
       where h.provider='bybit' and h.environment='demo' and h.monitor_status='degraded'
         and h.customer_id=a.customer_id and h.account_id=a.account_id and h.execution_instance_id=a.execution_instance_id
         and h.execution_scope_key=a.customer_id::text||':bybit:'||a.account_id||':'||a.execution_instance_id::text
         and h.credential_ref=a.credential_ref and h.started_at>prior.last_observed_at and h.started_at<observed
     ), samples as (
       select *, (fin->>'balance')::numeric as wb, (fin->>'equity')::numeric as we,
           lag(moment,1,prior.last_observed_at) over(order by moment) as preceding_time from readings
     )
     select coalesce(count(*)>0 and count(distinct moment)=count(*) and count(distinct wallet_ms)=count(*)
        and bool_and(coalesce(verified_error and moment between started_at and completed_at
           and moment>preceding_time and moment<=preceding_time+interval '180 seconds'
           and moment<observed and extract(epoch from moment)*1000-wallet_ms between 0 and 5000
           and fin->>'currency'='USDT' and wb>0 and we>0 and wb<'Infinity'::numeric and we<'Infinity'::numeric,false))
        and observed-max(moment)<=interval '180 seconds'
        and (array_agg(wb order by moment desc))[1]=balance_value
        and max(greatest(wb,we))<=greatest(prior.total_peak_equity,balance_value,equity_value)
        and (prior.tracking_day=day_value or coalesce((array_agg(wb order by moment desc)
               filter(where (moment at time zone 'UTC')::date<day_value))[1],prior.last_balance)=prior.last_balance)
        and coalesce(max(greatest(wb,we)) filter(where (moment at time zone 'UTC')::date=day_value),0)
              <= greatest(case when prior.tracking_day=day_value then prior.daily_peak_equity else prior.last_balance end,balance_value,equity_value),false)
     into demo_wallet_complete from samples;
    exception when data_exception then
     demo_wallet_complete:=false;
    end;
   end if;
  end if;
  update account_observed_risk_tracking set total_peak_equity=greatest(total_peak_equity,balance_value,equity_value),tracking_day=day_value,
   daily_starting_balance=case when tracking_day=day_value then daily_starting_balance else last_balance end,
   daily_peak_equity=case when tracking_day=day_value then greatest(daily_peak_equity,balance_value,equity_value) else greatest(last_balance,balance_value,equity_value) end,
   last_balance=balance_value,last_equity=equity_value,last_observed_at=observed,source_reference=coalesce(proof->>'id',a.id::text||':'||observed::text),
   continuity_state=case when observed>last_observed_at+interval '180 seconds' and demo_wallet_complete is not true then 'GAP_RECONCILIATION_REQUIRED' else continuity_state end
  where execution_account_id=a.id returning * into result;
 end if;
 return jsonb_build_object('state',case when result.continuity_state='OBSERVED' then 'READY' else result.continuity_state end,'tracking',to_jsonb(result),'proof',proof);
end$function$;
do $verify$
begin
 if has_function_privilege('anon','public.track_current_provider_risk(uuid,uuid)','EXECUTE')
 or has_function_privilege('authenticated','public.track_current_provider_risk(uuid,uuid)','EXECUTE')
 or not has_function_privilege('service_role','public.track_current_provider_risk(uuid,uuid)','EXECUTE')
 then raise exception 'DEMO_WALLET_RPC_PRIVILEGE_DRIFT';end if;
end
$verify$;
