-- Customer selection is independent of performance qualification. Entry
-- authority still requires current account ownership, grants and native proof.
-- This migration never starts an account or grants live permission.
create function public.cell47_live_entry_authorized(p_account uuid,p_engine text,p_equity numeric,p_risk_pct numeric)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;p account_live_permissions;
begin
 if auth.role() is distinct from 'service_role' then return false;end if;
 select * into a from connected_execution_accounts where id=p_account;
 if not found or a.environment not in('demo','live') then return false;end if;
 if p_equity is null or p_equity::text in('NaN','Infinity','-Infinity') or p_equity<=0
  or p_risk_pct is null or p_risk_pct::text in('NaN','Infinity','-Infinity') or p_risk_pct<=0
  or public.execution_environment_permitted(a.id) is distinct from true then return false;end if;
 if a.environment='demo' then return true;end if;
 select * into p from account_live_permissions where execution_account_id=a.id and customer_id=a.customer_id
  and revoked_at is null and expires_at>clock_timestamp() and authorized_at<=clock_timestamp();
 if not found or p.maximum_equity is null or p.maximum_equity::text in('NaN','Infinity','-Infinity') or p.maximum_equity<=0 or p_equity>p.maximum_equity
  or p.maximum_risk_pct is null or p.maximum_risk_pct::text in('NaN','Infinity','-Infinity') or p.maximum_risk_pct not between .000001 and .25 or p_risk_pct>p.maximum_risk_pct
  or p.policy_version is distinct from a.policy_version
  or p.policy_configuration is distinct from (jsonb_build_object('preset',a.policy_preset)||coalesce(a.policy_overrides->'policy_configuration','{}'::jsonb)) then return false;end if;
 return exists(select 1 from customer_system_certification_runs c where c.id=p.certification_run_id
  and c.execution_account_id=p.demo_account_id and c.customer_id=a.customer_id and c.status='PASSED'
  and c.protection_state='VERIFIED' and c.strategy_id=p_engine and c.strategy_version='cell47/v1');
exception when others then return false;
end $$;
revoke all on function public.cell47_live_entry_authorized(uuid,text,numeric,numeric) from public,anon,authenticated;
grant execute on function public.cell47_live_entry_authorized(uuid,text,numeric,numeric) to service_role;

create function public.cell47_customer_selection_valid(p_rules jsonb,p_account uuid,p_customer uuid,p_provider text,p_environment text,p_actor uuid)
returns boolean language plpgsql immutable as $$
declare s jsonb;mode text;allowed jsonb;native jsonb:='["C1_FVG","C2_DONCHIAN","C6_EMA20_50_PULLBACK"]';
begin
 s:=p_rules->'strategy_selection';
 if s is null then return true;end if; -- Original profile with no explicit new selection.
 mode:=case when p_rules->>'demo_product'='INSTANT' then 'PROP_INSTANT' when p_rules->>'account_stage'='FUNDED' then 'PROP_FUNDED' else 'PROP_EVALUATION' end;
 if s->>'schema' is distinct from 'cell47-account-selection/v1' or s->>'customer_id' is distinct from p_customer::text
  or s->>'execution_account_id' is distinct from p_account::text or s->>'provider' is distinct from upper(p_provider)
  or s->>'environment' is distinct from p_environment or s->>'mode' is distinct from mode
  or s->>'selected_by' is distinct from p_actor::text or s->>'availability_authority' is distinct from 'OWNER_APPROVED_EXTERNAL_TEST'
  or jsonb_typeof(p_rules->'strategy_lineup') is distinct from 'array' or jsonb_array_length(p_rules->'strategy_lineup') not between 1 and 7
  or (select count(distinct x) from jsonb_array_elements_text(p_rules->'strategy_lineup') x)<>jsonb_array_length(p_rules->'strategy_lineup') then return false;end if;
 if upper(p_provider)='MT5_PROP' and p_environment in('demo','live') and p_rules->>'firm_profile' in('CFT_2STEP','BRIGHT_2STEP') and mode<>'PROP_INSTANT' then allowed:=native;
 elsif upper(p_provider)='BYBIT' and p_environment='demo' and p_rules->>'firm_profile'='HYRO_BYBIT_2STEP' then
  if mode='PROP_INSTANT' and p_rules->>'account_stage' is distinct from 'FUNDED' then return false;end if;
  allowed:=native||case mode
   when 'PROP_EVALUATION' then '["crypto.custom-evaluation-compression-v1","crypto.custom-evaluation-break-retest-v1","crypto.custom-evaluation-breakout-v2","crypto.custom-evaluation-retest-v2"]'::jsonb
   when 'PROP_FUNDED' then '["crypto.custom-funded-value-pullback-v1","crypto.custom-funded-exhaustion-v1","crypto.custom-funded-pullback-v2","crypto.custom-funded-reclaim-v2"]'::jsonb
   when 'PROP_INSTANT' then '["crypto.custom-instant-range-reclaim-v1","crypto.custom-instant-trend-retest-v1","crypto.custom-instant-reversal-v2","crypto.custom-instant-retest-v2"]'::jsonb
   else '[]'::jsonb end;
 else return false;end if;
 return not exists(select 1 from jsonb_array_elements_text(p_rules->'strategy_lineup') x where not allowed ? x);
exception when others then return false;
end $$;
revoke all on function public.cell47_customer_selection_valid(jsonb,uuid,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.cell47_customer_selection_valid(jsonb,uuid,uuid,text,text,uuid) to service_role;

do $patch$
declare definition text;target text;
begin
 definition:=pg_get_functiondef('public.admin_set_cell47_account_controls(uuid,uuid,uuid,jsonb)'::regprocedure);
 target:='approved:=p_rules||jsonb_build_object';
 if position(target in definition)=0 then raise exception 'CELL47_CUSTOMER_SELECTION_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$selection$
 if public.cell47_customer_selection_valid(p_rules,a.id,a.customer_id,a.provider,a.environment,p_actor) is distinct from true then raise exception 'CELL47_CUSTOMER_SELECTION_SCOPE_REQUIRED';end if;
 -- Bybit uses its native PERSONAL account record; the approved profile owns
 -- evaluation/funded/Instant stage accounting.
 if upper(a.provider)='BYBIT' then next_mode:='PERSONAL';end if;
 approved:=p_rules||jsonb_build_object$selection$);
 execute definition;

 definition:=pg_get_functiondef('public.enqueue_cell47_mt5_entry(uuid,jsonb)'::regprocedure);
 target:='budget:=(p_payload->>''authorized_risk_amount'')::numeric;';
 if position(target in definition)=0 then raise exception 'CELL47_LIVE_ENQUEUE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||$authority$
 if public.cell47_live_entry_authorized(a.id,i.signal->>'engine',s.equity,risk_pct) is distinct from true then raise exception 'CELL47_CURRENT_LIVE_PERMISSION_REQUIRED';end if;
 $authority$);
 execute definition;

 definition:=pg_get_functiondef('public.claim_cell47_mt5_command(uuid,uuid,text,text)'::regprocedure);
 target:='and d.policy_version=a.policy_version and public.execution_environment_permitted(a.id)';
 if position(target in definition)=0 then raise exception 'CELL47_LIVE_CLAIM_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||$authority$
 and (a.environment<>'live' or public.cell47_live_entry_authorized(a.id,i.signal->>'engine',
  (select s.equity from mt5_account_snapshots s where s.account_id=m.id and s.owner_id=a.customer_id and s.bridge_id=m.bridge_id
    and s.terminal_authenticated and s.currency='USD' and s.read_status->>'positions'='true' and s.read_status->>'orders'='true'
    and s.captured_at between clock_timestamp()-interval '45 seconds' and clock_timestamp() order by s.captured_at desc limit 1),d.authorized_risk_pct))
 $authority$);
 execute definition;

 -- Position reduction uses existing cycle and owned-ticket evidence, including
 -- when an entry grant has expired. No new entry is authorized by this path.
 definition:=pg_get_functiondef('public.queue_cell47_mt5_harvest(uuid,uuid)'::regprocedure);
 target:='provider=''MT5_PROP'' and environment=''demo''';
 if position(target in definition)=0 then raise exception 'CELL47_CUSTOMER_HARVEST_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'provider=''MT5_PROP'' and environment in(''demo'',''live'')');
 execute definition;
end $patch$;
