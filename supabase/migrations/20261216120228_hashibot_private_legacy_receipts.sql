begin;

-- Financial history is not a customer or access projection. There is deliberately
-- no FK to auth.users/public.profiles and no public or customer-facing reader.
create schema if not exists hashibot_private;
create table if not exists hashibot_private.legacy_financial_receipts (
  source_table text not null check (source_table in ('customer_subscriptions','access_requests')),
  source_id uuid not null,
  archived_at timestamptz not null default clock_timestamp(),
  reset_batch text not null,
  original_record jsonb not null,
  payment_verification text not null default 'LEGACY_DECLARATION_NOT_PROVIDER_VERIFIED',
  obligation_review text not null default 'RECORDED_TERM_EXPIRED_NO_RECURRING_PROVIDER_REFERENCE',
  access_granted boolean not null default false check (access_granted = false),
  primary key (source_table, source_id)
);
alter table hashibot_private.legacy_financial_receipts enable row level security;
revoke all on table hashibot_private.legacy_financial_receipts from public, anon, authenticated;
grant select, insert on table hashibot_private.legacy_financial_receipts to service_role;
comment on table hashibot_private.legacy_financial_receipts is
 'Restricted legacy financial evidence. Never grants product access, never joins active customer counts, and is excluded from runtime retention.';

commit;
