-- Public signup creates customer profiles only. Admin assignment is a server operation.
alter table public.profiles enable row level security;
drop policy if exists "Bootstrap claim first admin" on public.profiles;
drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile" on public.profiles for insert to authenticated
 with check ((select auth.uid())=id and role='user');

-- RLS protects rows; column privileges separately protect the role and identity.
revoke insert,update,delete on public.profiles from public,anon,authenticated;
grant insert(id,email,full_name,role) on public.profiles to authenticated;
grant update(full_name,updated_at) on public.profiles to authenticated;
revoke execute on function public.no_admin_exists() from public,anon,authenticated;

grant insert,update on public.profiles to service_role;
grant insert on public.audit_logs to service_role;
grant select(id,email,email_confirmed_at,raw_user_meta_data) on auth.users to service_role;

-- Only the service-side bootstrap handler may call this atomic, one-owner operation.
-- The handler also binds the authenticated caller to OWNER_BOOTSTRAP_USER_ID.
create or replace function public.bootstrap_configured_owner(p_user_id uuid)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare u record;
begin
 if current_user <> 'service_role' then raise exception 'SERVICE_REQUIRED';end if;
 lock table public.profiles in share row exclusive mode;
 select id,email,raw_user_meta_data into u from auth.users where id=p_user_id and email_confirmed_at is not null;
 if not found then raise exception 'VERIFIED_OWNER_REQUIRED';end if;
 if exists(select 1 from profiles where id=p_user_id and role='admin') then
  return jsonb_build_object('state','ALREADY_ADMIN');
 end if;
 if exists(select 1 from profiles where role='admin') then raise exception 'OWNER_BOOTSTRAP_CLOSED';end if;
 insert into profiles(id,email,full_name,role) values(u.id,u.email,coalesce(u.raw_user_meta_data->>'full_name',''),'admin')
 on conflict(id) do update set role='admin',updated_at=now();
 insert into audit_logs(actor_user_id,action,entity_type,entity_id,metadata)
 values(u.id,'configured_owner_bootstrap','profiles',u.id,jsonb_build_object('verified_owner',true));
 return jsonb_build_object('state','OWNER_ACTIVATED');
end$$;
revoke all on function public.bootstrap_configured_owner(uuid) from public,anon,authenticated;
grant execute on function public.bootstrap_configured_owner(uuid) to service_role;
