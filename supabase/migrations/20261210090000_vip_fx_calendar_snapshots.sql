-- Sealed scanner inputs. The database receipt clock determines the earliest possible use.
create table public.vip_fx_calendar_snapshots (
  batch_at timestamptz primary key,
  received_at timestamptz not null default clock_timestamp(),
  source_as_of timestamptz,
  available boolean not null,
  events jsonb not null check (jsonb_typeof(events) = 'array'),
  check (not available or source_as_of is not null)
);
alter table public.vip_fx_calendar_snapshots enable row level security;
revoke all on public.vip_fx_calendar_snapshots from public, anon, authenticated;
grant select, insert on public.vip_fx_calendar_snapshots to service_role;
