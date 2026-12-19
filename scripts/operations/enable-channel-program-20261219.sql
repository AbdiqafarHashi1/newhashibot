-- REVIEWED TEMPLATE: bind every <...> value privately from the fresh,
-- explicitly approved account/configuration readback before execution.
-- Unbound UUID placeholders intentionally fail; never auto-select an account.
-- Keep the bound copy outside the public repository and preserve all guards.
-- Authorized owner request, 19 Dec 2026. Run only after the channel-program
-- migration and matching Edge package are deployed. No JWT/session impersonation.
-- This one-time guarded DML path is for the connected database administrator;
-- application workers use configure_signal_channel_program's service-role boundary.
begin;
do $$
declare p public.signal_editorial_program;actor constant uuid:='<APPROVED_ADMIN_OWNER_UUID>';
begin
 perform pg_advisory_xact_lock(hashtextextended('signal-editorial-program',0));
 select * into p from public.signal_editorial_program where id=1 for update;
 if p.version=3 and p.channel_program_enabled and p.execution_invitations_enabled and p.weekend_notes_enabled
  and p.channel_program_launch_at is not null and p.approved_by=actor then return;end if;
 if p.id is null or p.version<>2 or not p.enabled or p.approved_by is distinct from actor
  or p.approved_at is null or p.valid_until is null or p.valid_until<=clock_timestamp()
  or not exists(select 1 from public.profiles where id=actor and role='admin')
  or p.channel_program_enabled or p.execution_invitations_enabled or p.weekend_notes_enabled or p.channel_program_launch_at is not null then
  raise exception 'CHANNEL_PROGRAM_CHECKPOINT_CHANGED_REVIEW_REQUIRED';end if;
 if (select count(distinct chat_id) from public.telegram_audience_configuration where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') and enabled and bot_permission_verified_at is not null)<>3 then raise exception 'THREE_DISTINCT_VERIFIED_CHANNELS_REQUIRED';end if;
 update public.signal_editorial_program set channel_program_enabled=true,execution_invitations_enabled=true,weekend_notes_enabled=true,
  channel_program_launch_at=date_trunc('milliseconds',clock_timestamp()),version=version+1,approved_by=actor,approved_at=now(),updated_at=now()
  where id=1 and version=2 returning * into p;
 if p.version is distinct from 3 then raise exception 'CHANNEL_PROGRAM_CHECKPOINT_CHANGED_REVIEW_REQUIRED';end if;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(actor,'CHANNEL_PROGRAM_POLICY','ALL',
  to_jsonb(p)||jsonb_build_object('authorization','owner_request_20261219','activation','guarded_database_administrator'));
end$$;
commit;
select id,version,enabled,channel_program_enabled,execution_invitations_enabled,weekend_notes_enabled,channel_program_launch_at,valid_until
from public.signal_editorial_program where id=1;
