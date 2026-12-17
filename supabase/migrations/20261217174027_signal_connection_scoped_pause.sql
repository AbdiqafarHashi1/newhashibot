begin;

-- Keep bot-wide permission invalidation compatible with safe-update enforcement.
-- Only rooms with posting enabled or saved permission proof need resetting.
-- CREATE OR REPLACE preserves the existing owner, grants and service-role boundary.
create or replace function public.save_hashibot_signal_connection(p_actor uuid,p_service text,p_expected_revision integer,p_values jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_service_connections; merged jsonb:='{}'; prior jsonb:='{}'; item record; allowed text[]; ref uuid;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 if p_service is null or p_service not in('OPENAI','TELEGRAM') or p_expected_revision is null or p_expected_revision<0
  or jsonb_typeof(p_values) is distinct from 'object' or octet_length(p_values::text)>5000 then raise exception 'SIGNAL_CONNECTION_FIELDS_INVALID';end if;
 allowed:=case p_service when 'OPENAI' then array['OPENAI_API_KEY'] else array['TELEGRAM_BOT_TOKEN','TELEGRAM_WEBHOOK_SECRET','TELEGRAM_WORKER_SECRET'] end;
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_CONNECTION:'||p_service));
 select * into c from hashibot_private.signal_service_connections where service=p_service for update;
 if coalesce(c.revision,0)<>p_expected_revision then raise exception 'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED';end if;
 if c.service is not null then select decrypted_secret::jsonb into prior from vault.decrypted_secrets where id=c.secret_id;
  if prior is null then raise exception 'SIGNAL_CONNECTIONS_UNAVAILABLE';end if;end if;
 merged:=prior;
 for item in select * from jsonb_each(p_values) loop
  if not(item.key=any(allowed)) or jsonb_typeof(item.value)<>'string' or length(item.value#>>'{}')>1024 then raise exception 'SIGNAL_CONNECTION_FIELDS_INVALID';end if;
  if nullif(btrim(item.value#>>'{}'),'') is not null then merged:=merged||jsonb_build_object(item.key,btrim(item.value#>>'{}'));end if;
 end loop;
 if p_service='OPENAI' and (coalesce(merged->>'OPENAI_API_KEY','') !~ '^[A-Za-z0-9_.-]+$'
  or length(coalesce(merged->>'OPENAI_API_KEY','')) not between 20 and 1024) then raise exception 'SIGNAL_CONNECTION_FIELDS_INVALID';end if;
 if p_service='TELEGRAM' then
  if coalesce(merged->>'TELEGRAM_BOT_TOKEN','') !~ '^[0-9]{5,20}:[A-Za-z0-9_-]{20,200}$' then raise exception 'SIGNAL_CONNECTION_FIELDS_INVALID';end if;
  if nullif(merged->>'TELEGRAM_WEBHOOK_SECRET','') is null then merged:=merged||jsonb_build_object('TELEGRAM_WEBHOOK_SECRET',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));end if;
  if nullif(merged->>'TELEGRAM_WORKER_SECRET','') is null then merged:=merged||jsonb_build_object('TELEGRAM_WORKER_SECRET',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''));end if;
  if (merged->>'TELEGRAM_WEBHOOK_SECRET') !~ '^[A-Za-z0-9_-]+$' or length(merged->>'TELEGRAM_WEBHOOK_SECRET') not between 32 and 256
   or (merged->>'TELEGRAM_WORKER_SECRET') !~ '^[A-Za-z0-9_-]+$' or length(merged->>'TELEGRAM_WORKER_SECRET') not between 32 and 256 then raise exception 'SIGNAL_CONNECTION_FIELDS_INVALID';end if;
 end if;
 if c.service is not null and merged=prior then return jsonb_build_object('state','UNCHANGED','service',p_service,'revision',c.revision);end if;
 if c.service is null then
  ref:=vault.create_secret(merged::text,'hashibot_signal_'||lower(p_service),'HashiBot server-only Signal Mode connection');
  insert into hashibot_private.signal_service_connections(service,secret_id,updated_by) values(p_service,ref,p_actor) returning * into c;
 else
  perform vault.update_secret(c.secret_id,merged::text);
  update hashibot_private.signal_service_connections set revision=revision+1,verified_revision=null,verified_at=null,
   identity='{}',last_error=null,updated_by=p_actor,updated_at=now() where service=p_service returning * into c;
 end if;
 -- Explicit key replacement requires a new verification and fresh budget approval.
 if p_service='OPENAI' then update public.ai_generation_budget_policy set enabled=false,updated_by=p_actor,updated_at=now() where id=1;
 elsif p_service='TELEGRAM' and prior->>'TELEGRAM_BOT_TOKEN' is distinct from merged->>'TELEGRAM_BOT_TOKEN' then
  update public.telegram_audience_configuration set enabled=false,bot_permission_verified_at=null,updated_at=now()
   where enabled is true or bot_permission_verified_at is not null;
  update public.phase_o_destinations set enabled=false,permission_verified_at=null,configuration_state='UNCONFIGURED' where platform='TELEGRAM';
 end if;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'SIGNAL_CONNECTION_SAVED','ADMIN',jsonb_build_object('service',p_service,'revision',c.revision));
 return jsonb_build_object('state','SAVED','service',p_service,'revision',c.revision);
end$$;

commit;
