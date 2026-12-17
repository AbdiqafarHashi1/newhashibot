begin;

-- HashiBot Signal Mode only. No account, schedule, allowance or market is enabled.
create table hashibot_private.signal_forex_connection (
 id boolean primary key default true check(id),
 secret_id uuid not null, revision integer not null default 1 check(revision>0),
 verified_revision integer, verified_at timestamptz, identity jsonb not null default '{}',
 last_error text, updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
alter table hashibot_private.signal_forex_connection enable row level security;
revoke all on hashibot_private.signal_forex_connection from public,anon,authenticated;
grant select on hashibot_private.signal_forex_connection to service_role;

create function public.load_hashibot_signal_forex_connection() returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_forex_connection; values_json jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select * into c from hashibot_private.signal_forex_connection where id;
 if not found then return null;end if;
 select decrypted_secret::jsonb into values_json from vault.decrypted_secrets where id=c.secret_id;
 if values_json is null then raise exception 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE';end if;
 return jsonb_build_object('revision',c.revision,'verified_revision',c.verified_revision,'verified_at',c.verified_at,
  'identity',c.identity,'last_error',c.last_error,'values',values_json);
end$$;

create function hashibot_private.assert_signal_forex_change_safe(p_token_only_rotation boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare item record; entry record; bucket text; symbol_value text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_RUNTIME_SETTINGS'));
 -- Serialize with scanner admission and lifecycle commits during this short owner action.
 lock table public.scanner_resource_lease,public.ai_opportunity_runs,public.ai_opportunity_plans,
  public.conditional_signal_setups,public.vip_engine_state,public.vip_engine_shadow_state,public.vip_native_signal_state
  in share row exclusive mode;
 perform 1 from public.scanner_config where id=1 for share;
 if exists(select 1 from public.scanner_config where id=1 and is_enabled is true
   and scan_forex_enabled is not false and signal_enable_forex is not false)
  and (not exists(select 1 from hashibot_private.signal_runtime_settings where id)
   or exists(select 1 from hashibot_private.signal_runtime_settings where id and lane<>'OFF' and 'forex'=any(markets))) then
  raise exception 'SIGNAL_FOREX_PAUSE_SCANNING_FIRST';end if;
 if exists(select 1 from public.scanner_resource_lease where expires_at>clock_timestamp()) then
  raise exception 'SIGNAL_FOREX_SCANNER_RUN_IN_PROGRESS';end if;
 if exists(select 1 from public.ai_opportunity_runs r where r.status='PENDING' and r.expires_at>clock_timestamp()
  and exists(select 1 from jsonb_array_elements(coalesce(r.input->'observations','[]'))o where o->>'channel'='vip_forex_gold')) then
  raise exception 'SIGNAL_FOREX_SOURCE_RUN_IN_PROGRESS';end if;
 -- The private caller derives this from the locked prior Vault values. Replacing
 -- only an expired token preserves the exact account and price source so open
 -- plans can resume after the new revision is verified. No browser override exists.
 if p_token_only_rotation is true then return;end if;
 if exists(select 1 from public.ai_opportunity_plans where status in('WATCH','ARMED','ACTIVE') and plan->>'market'='forex')
  or exists(select 1 from public.conditional_signal_setups where market='forex' and status in('WAITING','ARMED','ACTIVE')) then
  raise exception 'SIGNAL_FOREX_OPEN_SIGNALS_MUST_FINISH';end if;
 for item in select state from public.vip_engine_state union all select state from public.vip_engine_shadow_state
  union all select state from public.vip_native_signal_state loop
  foreach bucket in array array['positions','watches','pending','active','signalPending','conditionals'] loop
   if coalesce(item.state->bucket,'null') in('null'::jsonb,'{}'::jsonb,'[]'::jsonb) then continue;end if;
   if jsonb_typeof(item.state->bucket)<>'object' then raise exception 'SIGNAL_FOREX_STATE_INSPECTION_REQUIRED';end if;
   for entry in select * from jsonb_each(item.state->bucket) loop
    symbol_value:=coalesce(entry.value->>'symbol',entry.value#>>'{plan,symbol}',entry.key);
    if symbol_value !~ 'USDT$' then raise exception 'SIGNAL_FOREX_OPEN_SIGNALS_MUST_FINISH';end if;
   end loop;
  end loop;
 end loop;
end$$;

create function public.save_hashibot_signal_forex_connection(p_actor uuid,p_expected_revision integer,p_values jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_forex_connection; prior jsonb:='{}'; merged jsonb; item record; ref uuid; token_only_rotation boolean;
 allowed text[]:=array['SIGNAL_FOREX_PROVIDER','OANDA_SIGNAL_ENVIRONMENT','OANDA_SIGNAL_FEED_ID','OANDA_SIGNAL_TOKEN','OANDA_SIGNAL_ACCOUNT_ID','MT5_MARKET_DATA_FEED_ID'];
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 if p_expected_revision is null or p_expected_revision<0 or jsonb_typeof(p_values) is distinct from 'object'
  or octet_length(p_values::text)>4000 then raise exception 'SIGNAL_FOREX_FIELDS_INVALID';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_FOREX_CONNECTION'));
 select * into c from hashibot_private.signal_forex_connection where id for update;
 if coalesce(c.revision,0)<>p_expected_revision then raise exception 'SIGNAL_FOREX_CHANGED_RELOAD_REQUIRED';end if;
 if c.id is not null then select decrypted_secret::jsonb into prior from vault.decrypted_secrets where id=c.secret_id;
  if prior is null then raise exception 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE';end if;end if;
 merged:=prior;
 for item in select * from jsonb_each(p_values) loop
  if not(item.key=any(allowed)) or jsonb_typeof(item.value)<>'string' or length(item.value#>>'{}')>1024 then raise exception 'SIGNAL_FOREX_FIELDS_INVALID';end if;
  if nullif(btrim(item.value#>>'{}'),'') is not null then merged:=merged||jsonb_build_object(item.key,btrim(item.value#>>'{}'));end if;
 end loop;
 if coalesce(merged->>'SIGNAL_FOREX_PROVIDER','') not in('oanda','mt5') then raise exception 'SIGNAL_FOREX_FIELDS_INVALID';end if;
 if merged->>'SIGNAL_FOREX_PROVIDER'='oanda' then
  if coalesce(merged->>'OANDA_SIGNAL_ENVIRONMENT','') not in('practice','live')
   or coalesce(merged->>'OANDA_SIGNAL_FEED_ID','') !~ '^[A-Za-z0-9_.-]{1,100}$'
   or coalesce(merged->>'OANDA_SIGNAL_ACCOUNT_ID','') !~ '^[0-9][0-9-]{5,63}$'
   or length(coalesce(merged->>'OANDA_SIGNAL_TOKEN','')) not between 20 and 1024
   or coalesce(merged->>'OANDA_SIGNAL_TOKEN','') !~ '^[A-Za-z0-9_-]+$' then raise exception 'SIGNAL_FOREX_FIELDS_INVALID';end if;
 else
  if coalesce(merged->>'MT5_MARKET_DATA_FEED_ID','') !~ '^[A-Za-z0-9_.-]{1,100}$' then raise exception 'SIGNAL_FOREX_FIELDS_INVALID';end if;
 end if;
 if c.id is not null and merged=prior then return jsonb_build_object('state','UNCHANGED','revision',c.revision);end if;
 token_only_rotation:=c.id is true and prior->>'SIGNAL_FOREX_PROVIDER'='oanda'
  and (merged-'OANDA_SIGNAL_TOKEN')=(prior-'OANDA_SIGNAL_TOKEN')
  and merged->>'OANDA_SIGNAL_TOKEN' is distinct from prior->>'OANDA_SIGNAL_TOKEN';
 perform hashibot_private.assert_signal_forex_change_safe(token_only_rotation);
 if c.id is null then
  ref:=vault.create_secret(merged::text,'hashibot_signal_forex','HashiBot server-only Forex analysis connection');
  insert into hashibot_private.signal_forex_connection(id,secret_id,updated_by) values(true,ref,p_actor) returning * into c;
 else
  perform vault.update_secret(c.secret_id,merged::text);
  update hashibot_private.signal_forex_connection set revision=revision+1,verified_revision=null,verified_at=null,
   identity='{}',last_error=null,updated_by=p_actor,updated_at=now() where id returning * into c;
 end if;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_FOREX_CONNECTION_SAVED','ADMIN',
  jsonb_build_object('provider',merged->>'SIGNAL_FOREX_PROVIDER','revision',c.revision));
 return jsonb_build_object('state','SAVED','revision',c.revision);
end$$;

create function public.record_hashibot_signal_forex_verification(p_actor uuid,p_revision integer,p_verified boolean,p_identity jsonb,p_error text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_forex_connection; values_json jsonb; expected_identity text; item record; symbols jsonb;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 if p_revision is null or p_verified is null or jsonb_typeof(p_identity) is distinct from 'object'
  or octet_length(p_identity::text)>1600 or p_error is not null and p_error not in(
   'SIGNAL_FOREX_CREDENTIALS_REQUIRED','SIGNAL_FOREX_KEY_REJECTED','SIGNAL_FOREX_ACCOUNT_NOT_AUTHORIZED',
   'SIGNAL_FOREX_INSTRUMENTS_UNAVAILABLE','SIGNAL_FOREX_CHECK_FAILED','SIGNAL_FOREX_MT5_FEED_UNAVAILABLE',
   'SIGNAL_FOREX_FIELDS_INVALID') then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_FOREX_CONNECTION'));
 select * into c from hashibot_private.signal_forex_connection where id for update;
 if not found or c.revision<>p_revision then raise exception 'SIGNAL_FOREX_CHANGED_RELOAD_REQUIRED';end if;
 select decrypted_secret::jsonb into values_json from vault.decrypted_secrets where id=c.secret_id;
 if values_json is null then raise exception 'SIGNAL_FOREX_SETTINGS_UNAVAILABLE';end if;
 expected_identity:=(values_json->>'SIGNAL_FOREX_PROVIDER')||':'||
  case when values_json->>'SIGNAL_FOREX_PROVIDER'='oanda' then (values_json->>'OANDA_SIGNAL_ENVIRONMENT')||':'||(values_json->>'OANDA_SIGNAL_FEED_ID')
   else values_json->>'MT5_MARKET_DATA_FEED_ID' end;
 for item in select * from jsonb_each(p_identity) loop
  if item.key not in('provider','environment','feed_identity','available_symbols','missing_symbols') then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
  if item.key in('available_symbols','missing_symbols') then
   if jsonb_typeof(item.value)<>'array' or jsonb_array_length(item.value)>14 then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
   for symbols in select value from jsonb_array_elements(item.value) loop
    if jsonb_typeof(symbols)<>'string' or (symbols#>>'{}') not in('XAUUSD','XAGUSD','EURUSD','GBPUSD','USDJPY','GBPJPY','AUDUSD','USDCAD','EURJPY','USDCHF','NZDUSD','EURGBP','AUDJPY','GBPCHF') then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
   end loop;
  elsif jsonb_typeof(item.value)<>'string' then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
 end loop;
 if p_identity->>'provider' is distinct from values_json->>'SIGNAL_FOREX_PROVIDER'
  or p_identity->>'feed_identity' is distinct from expected_identity
  or (values_json->>'SIGNAL_FOREX_PROVIDER'='oanda' and p_identity->>'environment' is distinct from values_json->>'OANDA_SIGNAL_ENVIRONMENT')
  or (values_json->>'SIGNAL_FOREX_PROVIDER'='mt5' and p_identity?'environment')
  or jsonb_typeof(p_identity->'available_symbols') is distinct from 'array'
  or jsonb_typeof(p_identity->'missing_symbols') is distinct from 'array'
  or (p_verified and (p_error is not null or p_identity->'missing_symbols' is distinct from '[]'::jsonb))
  or (not p_verified and p_error is null)
  or (p_verified and values_json->>'SIGNAL_FOREX_PROVIDER'='oanda' and not
   (p_identity->'available_symbols' @> '["XAUUSD","EURUSD","GBPUSD","USDJPY","AUDUSD","USDCAD"]'::jsonb))
  then raise exception 'SIGNAL_FOREX_VERIFICATION_INVALID';end if;
 update hashibot_private.signal_forex_connection set verified_revision=case when p_verified then revision else null end,
  verified_at=case when p_verified then now() else null end,identity=p_identity,last_error=p_error,updated_at=now() where id returning * into c;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_FOREX_CONNECTION_CHECKED','ADMIN',
  jsonb_build_object('revision',p_revision,'verified',p_verified,'error',p_error));
 return jsonb_build_object('state',case when p_verified then 'VERIFIED' else 'CHECK_FAILED' end,'revision',c.revision,
  'verified_at',c.verified_at,'identity',c.identity,'last_error',c.last_error);
end$$;

revoke all on function hashibot_private.assert_signal_forex_change_safe(boolean),public.load_hashibot_signal_forex_connection(),
 public.save_hashibot_signal_forex_connection(uuid,integer,jsonb),public.record_hashibot_signal_forex_verification(uuid,integer,boolean,jsonb,text) from public,anon,authenticated;
grant execute on function public.load_hashibot_signal_forex_connection(),public.save_hashibot_signal_forex_connection(uuid,integer,jsonb),
 public.record_hashibot_signal_forex_verification(uuid,integer,boolean,jsonb,text) to service_role;
commit;
