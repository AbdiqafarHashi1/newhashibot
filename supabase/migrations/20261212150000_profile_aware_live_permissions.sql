begin;
-- New explicit grants honor the selected mode. Previously issued grants retain
-- their original ceiling and expiry; no account risk, permission or START changes.
create function public.live_permission_risk_ceiling(p_mode text,p_consent_version text) returns numeric
language sql immutable set search_path=public,pg_temp as $$
 select case when p_consent_version='profile-aware-live/v2' then case upper(p_mode)
  when 'PERSONAL' then 5 when 'PROP_EVALUATION' then 2 when 'PROP_FUNDED' then 1 when 'PROP_INSTANT' then .35 else 0 end else .25 end;
$$;
revoke all on function public.live_permission_risk_ceiling(text,text) from public,anon,authenticated;
grant execute on function public.live_permission_risk_ceiling(text,text) to service_role;
alter table public.account_live_permissions drop constraint account_live_permissions_maximum_risk_pct_check;
alter table public.account_live_permissions add constraint account_live_permissions_maximum_risk_pct_check
 check(maximum_risk_pct>0 and maximum_risk_pct<=5 and (maximum_risk_pct<=.25 or consent_version='profile-aware-live/v2'));

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.authorize_customer_live_account(uuid,uuid,uuid,numeric,numeric,text)'::regprocedure);
 target:='p_maximum_risk_pct>.25';
 if position(target in definition)=0 then raise exception 'PROFILE_LIVE_GRANT_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'p_maximum_risk_pct>public.live_permission_risk_ceiling(a.account_mode,''profile-aware-live/v2'')');
 target:='until_at,''bounded-live/v1'')';
 if position(target in definition)=0 then raise exception 'PROFILE_LIVE_CONSENT_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'until_at,''profile-aware-live/v2'')');
 target:='expires_at=excluded.expires_at,revoked_at=null;';
 if position(target in definition)=0 then raise exception 'PROFILE_LIVE_RENEWAL_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'expires_at=excluded.expires_at,consent_version=excluded.consent_version,revoked_at=null;');
 execute definition;

 definition:=pg_get_functiondef('public.execution_environment_permitted(uuid)'::regprocedure);
 target:='and (p.policy_configuration->>''riskPerTradePct'')::numeric<=p.maximum_risk_pct';
 if position(target in definition)=0 then raise exception 'PROFILE_LIVE_CURRENT_SCOPE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,target||' and p.maximum_risk_pct<=public.live_permission_risk_ceiling(a.account_mode,p.consent_version)');
 execute definition;

 definition:=pg_get_functiondef('public.cell47_live_entry_authorized(uuid,text,numeric,numeric)'::regprocedure);
 target:='p.maximum_risk_pct not between .000001 and .25';
 if position(target in definition)=0 then raise exception 'PROFILE_CELL47_LIVE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'p.maximum_risk_pct not between .000001 and public.live_permission_risk_ceiling(a.account_mode,p.consent_version)');
 execute definition;

 definition:=pg_get_functiondef('public.admin_set_account_controls(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure);
 target:='(a.environment not in(''demo'',''testnet'') and not (coalesce(p_configuration->>''personalRiskProfile'',''STANDARD'')=''SMART_GROWTH'' and a.environment=''live''))';
 if position(target in definition)=0 then raise exception 'PROFILE_PERSONAL_CONTROLS_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'a.environment not in(''demo'',''testnet'',''live'')');
 definition:=replace(definition,'''PERSONAL_GROWTH_SANDBOX_REQUIRED''','''PERSONAL_RISK_ENVIRONMENT_REQUIRED''');
 execute definition;

 definition:=pg_get_functiondef('public.persist_house_money_decision(uuid,uuid,timestamp with time zone,jsonb)'::regprocedure);
 target:='(a.environment not in(''demo'',''testnet'') and not (profile=''SMART_GROWTH'' and a.environment=''live''))';
 if position(target in definition)=0 then raise exception 'PROFILE_PERSONAL_RISK_LEDGER_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'a.environment not in(''demo'',''testnet'',''live'')');
 definition:=replace(definition,'''PERSONAL_GROWTH_SANDBOX_REQUIRED''','''PERSONAL_RISK_ENVIRONMENT_REQUIRED''');
 execute definition;
end $patch$;
commit;
