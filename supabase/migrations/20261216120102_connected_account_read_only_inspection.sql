begin;

-- A paused account needs signed observational reads before activation. Keep the
-- execution credential RPC's enabled guard unchanged. This separate server-only
-- boundary reads one immutable, fully pinned identity and changes no state.
create or replace function public.inspect_execution_account_credentials(
 p_customer_id uuid,p_provider text,p_account_id text,p_environment text,
 p_execution_instance_id uuid,p_credential_ref text,p_execution_scope_key text
) returns table(api_key text,api_secret text)
language plpgsql stable security definer set search_path=public,vault,pg_temp as $$
declare matched integer;secret_id uuid;secret_text text;material jsonb;
begin
 if auth.role() is distinct from 'service_role' then
  raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';
 end if;
 if p_customer_id is null or p_execution_instance_id is null
   or p_provider not in('binance','bybit') or p_provider is null
   or p_environment not in('testnet','demo','live') or p_environment is null
   or nullif(btrim(p_account_id),'') is null or p_account_id<>btrim(p_account_id)
   or strpos(p_account_id,':')>0 or nullif(btrim(p_credential_ref),'') is null
   or p_credential_ref<>btrim(p_credential_ref)
   or p_execution_scope_key is distinct from p_customer_id::text||':'||p_provider||':'||p_account_id||':'||p_execution_instance_id::text then
  raise exception 'INSPECTION_ACCOUNT_PINS_REQUIRED' using errcode='22023';
 end if;
 select count(*) into matched from public.connected_execution_accounts a
  where a.customer_id=p_customer_id and a.provider=p_provider and a.account_id=p_account_id
    and a.environment=p_environment and a.execution_instance_id=p_execution_instance_id
    and a.credential_ref=p_credential_ref;
 if matched<>1 then raise exception 'INSPECTION_ACCOUNT_SCOPE_REQUIRED' using errcode='42501';end if;
 begin secret_id:=p_credential_ref::uuid;
 exception when invalid_text_representation then raise exception 'INSPECTION_CREDENTIAL_REFERENCE_INVALID' using errcode='22023';end;
 select count(*) into matched from vault.decrypted_secrets where id=secret_id;
 if matched<>1 then raise exception 'INSPECTION_CREDENTIAL_UNAVAILABLE';end if;
 select decrypted_secret into secret_text from vault.decrypted_secrets where id=secret_id;
 begin material:=secret_text::jsonb;
 exception when invalid_text_representation then raise exception 'INSPECTION_CREDENTIAL_MALFORMED';end;
 if jsonb_typeof(material->'api_key') is distinct from 'string'
   or jsonb_typeof(material->'api_secret') is distinct from 'string'
   or nullif(btrim(material->>'api_key'),'') is null
   or nullif(btrim(material->>'api_secret'),'') is null then
  raise exception 'INSPECTION_CREDENTIAL_UNAVAILABLE';
 end if;
 return query select material->>'api_key',material->>'api_secret';
end;
$$;
revoke all on function public.inspect_execution_account_credentials(uuid,text,text,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.inspect_execution_account_credentials(uuid,text,text,text,uuid,text,text) to service_role;
comment on function public.inspect_execution_account_credentials(uuid,text,text,text,uuid,text,text) is
 'Server-only exact-account credential inspection for authenticated read-only provider proof; does not authorize entries or alter any activation control.';

notify pgrst,'reload schema';
commit;
