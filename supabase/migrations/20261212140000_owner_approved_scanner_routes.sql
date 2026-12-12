begin;
-- Complete approved scanner scope without changing scanner switches or starting accounts.
alter table public.conditional_signal_setups drop constraint conditional_signal_setups_symbol_check;
alter table public.conditional_signal_setups add constraint conditional_signal_setups_symbol_check check(symbol in(
 'BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','AVAXUSDT','LTCUSDT',
 'SUIUSDT','1000PEPEUSDT','APTUSDT','1000SHIBUSDT','SEIUSDT','NEARUSDT','UNIUSDT','BCHUSDT','AAVEUSDT','INJUSDT',
 'EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD','XAUUSD'));

-- Current immutable approval is checked again at durable admission and projection.
-- This grants no account entitlement, live permission, or historical qualification.
create function public.owner_approved_watch_release(p_state jsonb) returns jsonb
language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare r public.owner_approved_strategy_releases;f jsonb;c jsonb;p jsonb;begin
 if auth.role() is distinct from 'service_role' then return null;end if;
 c:=p_state#>'{origin,configuration}';p:=p_state#>'{origin,plan}';
 select * into r from public.owner_approved_strategy_releases where id::text=p#>>'{provenance,owner_approved_release_id}'
  and state='APPROVED' and authority='OWNER_APPROVED_EXTERNAL_TEST' and release_version='2026-12-12'
  and source_reference='owner-directive/phases-1-3-customer-availability/2026-12-12'
  and performance_status='EXTERNAL_TEST_REPORTED_NOT_INDEPENDENTLY_VERIFIED';
 if not found then return null;end if;
 f:=r.immutable_configuration#>'{strategies,0}';
 if r.strategy_id is distinct from p_state->>'strategy' or r.strategy_version is distinct from p_state#>>'{origin,version}'
  or r.market is distinct from upper(p_state->>'market') or jsonb_array_length(r.immutable_configuration->'strategies')<>1
  or not (r.products ?| array['CRYPTO_PERSONAL','FOREX_PERSONAL','FOREX_PROP'])
  or p#>>'{identity,strategy_id}' is distinct from r.strategy_id or p#>>'{identity,strategy_version}' is distinct from r.strategy_version
  or p#>>'{provenance,measured_release_id}' is not null or p#>>'{provenance,owner_approved_release_version}' is distinct from r.release_version
  or p#>>'{provenance,owner_approved_configuration_hash}' is distinct from r.configuration_hash
  or c->>'config_source' is distinct from 'owner_approved_release:'||r.id::text||':'||r.release_version||':'||r.configuration_hash
  or c->'owner_approved_release' is distinct from jsonb_build_object('id',r.id::text,'version',r.release_version,'configuration_hash',r.configuration_hash)
  or c->>'enabled' is distinct from 'true' or f->>'enabled' is distinct from 'true'
  or f->>'id' is distinct from r.strategy_id or f->>'version' is distinct from r.strategy_version
  or f->'minScore' is distinct from c->'min_score' or f->'minRiskReward' is distinct from c->'min_rr'
  or f->'maxBarsInTrade' is distinct from c->'max_bars_in_trade'
  or f->'symbols' is distinct from c->'allowed_symbols' or f->'timeframes' is distinct from c->'allowed_timeframes'
  or not coalesce(f->'symbols' ? (p_state->>'symbol'),false) or not coalesce(f->'timeframes' ? (p_state->>'timeframe'),false)
  or f->'parameters' is distinct from c->'params' or f->'parameters' is distinct from p#>'{provenance,evaluated_parameters}'
  or coalesce(c#>>'{params,entry_engine_version}','1')<>'1' then return null;end if;
 return to_jsonb(r);
end$$;
revoke all on function public.owner_approved_watch_release(jsonb) from public,anon,authenticated;
grant execute on function public.owner_approved_watch_release(jsonb) to service_role;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.project_conditional_execution(text)'::regprocedure);
 target:='select to_jsonb(r) into release from strategy_release_candidates r where r.id::text=plan->''provenance''->>''measured_release_id'' and r.strategy_id=s->>''strategy'' and r.state=''PROMOTED'';';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_PROJECTION_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if plan#>>'{provenance,owner_approved_release_id}' is not null then
  release:=public.owner_approved_watch_release(s);
 else
  select to_jsonb(r) into release from strategy_release_candidates r where r.id::text=plan->'provenance'->>'measured_release_id' and r.strategy_id=s->>'strategy' and r.state='PROMOTED';
 end if;
 $replacement$);
 definition:=replace(definition,'''CURRENT_MEASURED_EXECUTION_RELEASE_REQUIRED''','''CURRENT_STRATEGY_EXECUTION_AUTHORITY_REQUIRED''');
 execute definition;

 definition:=pg_get_functiondef('public.commit_conditional_signal_setup(jsonb,integer,text)'::regprocedure);
 target:='p_state#>>''{origin,configuration,config_source}'' like ''measured_release:%'' and p_state#>''{origin,configuration,params,entry_engine_version}''=''1''::jsonb';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_IMMEDIATE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'(('||target||') or public.owner_approved_watch_release(p_state) is not null)');
 target:='if p_state ? ''origin'' then';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_ADMISSION_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$replacement$
 if p_expected_version=0 and p_state#>>'{origin,plan,provenance,owner_approved_release_id}' is not null
  and public.owner_approved_watch_release(p_state) is null then raise exception 'CURRENT_OWNER_APPROVED_WATCH_RELEASE_REQUIRED';end if;
 if p_state ? 'origin' then
 $replacement$);
 -- Execute account candidates through their account route. VIP uses its existing
 -- separately approved 21-strategy publication catalog and delivery acknowledgements.
 target:='if p_expected_version=0 and (p_state->>''score'')::numeric>=80 then';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_FREE_SAMPLE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if p_expected_version=0 and p_state#>>''{origin,plan,provenance,owner_approved_release_id}'' is null and (p_state->>''score'')::numeric>=80 then');
 target:='destinations:=case when st=''DATA_GAP'' then array[''admin''] when sample then array[vip,''free''] else array[vip] end;';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_DESTINATIONS_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,target||$replacement$
 if p_state#>>'{origin,plan,provenance,owner_approved_release_id}' is not null then destinations:=array['admin'];end if;
 $replacement$);
 target:='p_state#>''{origin,configuration,params,entry_engine_version}''=''1''::jsonb and coalesce(public.project_conditional_execution(k)->>''state'',''BLOCKED'')<>''PROJECTED''';
 if position(target in definition)=0 then raise exception 'OWNER_SCANNER_PROJECTION_CHECK_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'(p_state#>''{origin,configuration,params,entry_engine_version}''=''1''::jsonb or p_state#>>''{origin,plan,provenance,owner_approved_release_id}'' is not null) and coalesce(public.project_conditional_execution(k)->>''state'',''BLOCKED'')<>''PROJECTED''');
 execute definition;
end $patch$;
commit;
