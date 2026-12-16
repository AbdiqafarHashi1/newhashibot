-- Optional PayPal Standard hosted checkout. This migration enables no collection,
-- credentials, schedules, Telegram publication, or trading. Existing Whop history stays intact.

alter table public.commerce_product_prices drop constraint commerce_product_prices_provider_check;
alter table public.commerce_product_prices add constraint commerce_product_prices_provider_check check(provider in('WHOP','MPESA','PAYPAL'));
alter table public.commerce_checkout_sessions drop constraint commerce_checkout_sessions_provider_check;
alter table public.commerce_checkout_sessions add constraint commerce_checkout_sessions_provider_check check(provider in('WHOP','MPESA','PAYPAL'));
alter table public.commerce_payment_attempts drop constraint commerce_payment_attempts_provider_check;
alter table public.commerce_payment_attempts add constraint commerce_payment_attempts_provider_check check(provider in('WHOP','MPESA','PAYPAL'));
alter table public.commerce_payment_events drop constraint commerce_payment_events_provider_check;
alter table public.commerce_payment_events add constraint commerce_payment_events_provider_check check(provider in('WHOP','MPESA','PAYPAL'));
alter table public.commerce_provider_configuration drop constraint commerce_provider_configuration_provider_check;
alter table public.commerce_provider_configuration add constraint commerce_provider_configuration_provider_check check(provider in('WHOP','MPESA','PAYPAL'));

-- Reuse the existing approved USD thirty-day prices as disabled one-off offers.
-- A seven-day USD price is intentionally not invented; the owner can set it below.
insert into public.commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,active,configured,fixed_period_days)
 select distinct on(product_code) product_code,'USD',amount_minor,'fixed_period','PAYPAL',1,true,false,30
 from public.commerce_product_prices
 where provider='WHOP' and currency='USD' and active and amount_minor>0
  and product_code in('VIP_SIGNALS','FOUNDING_AUTO_EXECUTION')
 order by product_code,version desc
 on conflict(product_code,currency,provider,version) do nothing;

create or replace function public.save_commerce_provider_configuration(p_actor uuid,p_provider text,p_values jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare c commerce_provider_configuration;merged jsonb:='{}';entry record;allowed text[];secret uuid;env_key text;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_SERVICE_REQUIRED';end if;
 if p_provider not in('WHOP','MPESA','PAYPAL') or jsonb_typeof(p_values)<>'object' or octet_length(p_values::text)>20000 then raise exception 'PROVIDER_CONFIGURATION_INVALID';end if;
 allowed:=case p_provider
  when 'WHOP' then array['WHOP_API_KEY','WHOP_COMPANY_ID','WHOP_WEBHOOK_SECRET','WHOP_VIP_PLAN_ID','WHOP_EXECUTION_PLAN_ID','WHOP_ENVIRONMENT']
  when 'PAYPAL' then array['PAYPAL_CLIENT_ID','PAYPAL_CLIENT_SECRET','PAYPAL_MERCHANT_ID','PAYPAL_WEBHOOK_ID','PAYPAL_ENVIRONMENT','PAYPAL_BUSINESS_APPROVED']
  else array['DARAJA_CONSUMER_KEY','DARAJA_CONSUMER_SECRET','DARAJA_SHORT_CODE','DARAJA_PASSKEY','DARAJA_CALLBACK_URL','DARAJA_ENVIRONMENT','DARAJA_TRANSACTION_TYPE','DARAJA_PARTY_B'] end;
 env_key:=case p_provider when 'WHOP' then 'WHOP_ENVIRONMENT' when 'PAYPAL' then 'PAYPAL_ENVIRONMENT' else 'DARAJA_ENVIRONMENT' end;
 perform pg_advisory_xact_lock(hashtext('COMMERCE_CONFIG:'||p_provider));
 select * into c from commerce_provider_configuration where provider=p_provider for update;
 if found then merged:=load_commerce_provider_configuration(p_provider);end if;
 for entry in select * from jsonb_each(p_values) loop
  if not(entry.key=any(allowed)) or jsonb_typeof(entry.value)<>'string' or length(entry.value#>>'{}')>4096 then raise exception 'PROVIDER_FIELD_NOT_ALLOWED';end if;
  if nullif(trim(entry.value#>>'{}'),'') is not null then merged:=merged||jsonb_build_object(entry.key,trim(entry.value#>>'{}'));end if;
 end loop;
 if coalesce(merged->>env_key,'sandbox') not in('sandbox','production') then raise exception 'PROVIDER_ENVIRONMENT_INVALID';end if;
 if p_provider='PAYPAL' and coalesce(merged->>'PAYPAL_BUSINESS_APPROVED','false') not in('true','false') then raise exception 'PAYPAL_APPROVAL_FLAG_INVALID';end if;
 if c.provider is null then secret:=vault.create_secret(merged::text,'hashibot_commerce_'||lower(p_provider),'HashiBot server-only commerce configuration');
  insert into commerce_provider_configuration(provider,secret_id,updated_by) values(p_provider,secret,p_actor) returning * into c;
 else perform vault.update_secret(c.secret_id,merged::text);update commerce_provider_configuration set revision=revision+1,verified_revision=null,verified_products='{}',verified_at=null,enabled=false,updated_by=p_actor,updated_at=now() where provider=p_provider returning * into c;end if;
 update commerce_product_prices set configured=false where provider=p_provider;
 return jsonb_build_object('provider',c.provider,'revision',c.revision,'enabled',false);
end$$;

create function public.configure_paypal_price(p_actor uuid,p_product text,p_days integer,p_amount_minor bigint) returns jsonb
language plpgsql security definer set search_path=public as $$
declare next_version integer;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_SERVICE_REQUIRED';end if;
 if p_amount_minor is null or p_amount_minor<=0 or p_amount_minor>9007199254740991 or not coalesce((p_product='VIP_SIGNALS' and p_days in(7,30)) or(p_product='FOUNDING_AUTO_EXECUTION' and p_days=30),false) then raise exception 'PAYPAL_APPROVED_PRICE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtext('COMMERCE_CONFIG:PAYPAL'));
 select coalesce(max(version),0)+1 into next_version from commerce_product_prices where provider='PAYPAL' and product_code=p_product and currency='USD';
 update commerce_product_prices set active=false,configured=false where provider='PAYPAL' and product_code=p_product and currency='USD' and fixed_period_days=p_days and active;
 insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,active,configured,fixed_period_days)
  values(p_product,'USD',p_amount_minor,'fixed_period','PAYPAL',next_version,true,false,p_days);
 update commerce_provider_configuration set revision=revision+1,verified_revision=null,verified_products='{}',verified_at=null,enabled=false,updated_by=p_actor,updated_at=now() where provider='PAYPAL';
 update commerce_product_prices set configured=false where provider='PAYPAL';
 return jsonb_build_object('state','PRICE_SAVED_CHECKOUT_DISABLED','product',p_product,'term_days',p_days,'amount_minor',p_amount_minor,'currency','USD','version',next_version);
end$$;

-- Immutable server checkout identity and durable work leases survive missing browser returns,
-- callbacks and provider acknowledgements. This private table contains no payer data or secrets.
create table public.commerce_paypal_orders(
 checkout_id uuid primary key references public.commerce_checkout_sessions(id),
 environment text not null check(environment in('sandbox','production')),
 merchant_id text not null,client_id text not null,configuration_revision integer not null,
 fixed_period_days integer not null check(fixed_period_days in(7,30)),
 order_id text,capture_id text,state text not null default 'CREATING',
 created_at timestamptz not null default now(),capture_started_at timestamptz,
 lease_token uuid,lease_until timestamptz,last_checked_at timestamptz,
 next_reconcile_at timestamptz not null default now(),last_error text,
 adverse_review_at timestamptz,adverse_review_event_id text,adverse_review_status text
  check(adverse_review_status is null or adverse_review_status in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED')),
 unique(environment,order_id),unique(environment,capture_id),
 check(order_id is null or order_id ~ '^[A-Za-z0-9-]{3,100}$'),
 check(capture_id is null or capture_id ~ '^[A-Za-z0-9-]{3,100}$')
);
create index commerce_paypal_orders_due on public.commerce_paypal_orders(environment,next_reconcile_at);
alter table public.commerce_paypal_orders enable row level security;
revoke all on public.commerce_paypal_orders from public,anon,authenticated;
grant all on public.commerce_paypal_orders to service_role;

create table public.commerce_paypal_notifications(
 environment text not null check(environment in('sandbox','production')),
 merchant_id text not null,client_id text not null,event_id text not null,
 event_type text not null,event_at timestamptz not null,resource_id text not null,
 state text not null default 'RECEIVED' check(state in('RECEIVED','PROCESSED')),
 received_at timestamptz not null default now(),next_reconcile_at timestamptz not null default now(),last_error text,
 primary key(environment,merchant_id,client_id,event_id)
);
create index commerce_paypal_notifications_due on public.commerce_paypal_notifications(environment,state,next_reconcile_at);
alter table public.commerce_paypal_notifications enable row level security;
revoke all on public.commerce_paypal_notifications from public,anon,authenticated;
grant all on public.commerce_paypal_notifications to service_role;

create function public.claim_paypal_order_work(p_checkout_id uuid,p_customer_id uuid,p_action text,p_lease uuid,p_environment text,p_merchant_id text,p_client_id text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare co commerce_checkout_sessions;cfg commerce_provider_configuration;b commerce_paypal_orders;pr commerce_product_prices;settings jsonb;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_action not in('CREATE','CAPTURE') or p_lease is null then raise exception 'PAYPAL_WORK_ACTION_INVALID';end if;
 select * into co from commerce_checkout_sessions where id=p_checkout_id and customer_id=p_customer_id and provider='PAYPAL' for update;
 if co.id is null then raise exception 'PAYPAL_OWNED_CHECKOUT_REQUIRED';end if;
 select * into cfg from commerce_provider_configuration where provider='PAYPAL' for share;
 if cfg.provider is null or not cfg.enabled or cfg.verified_revision is distinct from cfg.revision or not(co.product_code=any(cfg.verified_products)) then raise exception 'PAYPAL_CONFIGURATION_NOT_ENABLED';end if;
 settings:=load_commerce_provider_configuration('PAYPAL');
 if p_environment is distinct from coalesce(settings->>'PAYPAL_ENVIRONMENT','sandbox') or p_merchant_id is distinct from settings->>'PAYPAL_MERCHANT_ID' or p_client_id is distinct from settings->>'PAYPAL_CLIENT_ID'
  or (p_environment='production' and coalesce(settings->>'PAYPAL_BUSINESS_APPROVED','false')<>'true') then raise exception 'PAYPAL_MERCHANT_CONFIGURATION_MISMATCH';end if;
 select * into pr from commerce_product_prices where product_code=co.product_code and provider='PAYPAL' and currency=co.currency and version=co.price_version and amount_minor=co.amount_minor;
 if pr.id is null or co.currency<>'USD' or pr.billing_interval is distinct from 'fixed_period' or co.amount_minor<=0 or co.amount_minor>9007199254740991
  or not coalesce((co.product_code='VIP_SIGNALS' and pr.fixed_period_days in(7,30)) or(co.product_code='FOUNDING_AUTO_EXECUTION' and pr.fixed_period_days=30 and co.execution_account_id is not null),false) then raise exception 'PAYPAL_APPROVED_PRICE_REQUIRED';end if;
 if co.execution_account_id is not null and not exists(select 1 from connected_execution_accounts where id=co.execution_account_id and customer_id=co.customer_id for update) then raise exception 'ACCOUNT_OWNERSHIP_MISMATCH';end if;
 select * into b from commerce_paypal_orders where checkout_id=co.id for update;
 if b.checkout_id is null then
  if p_action<>'CREATE' or co.status not in('CREATED','SLOT_RESERVED') or co.expires_at<=now() then raise exception 'PAYPAL_CREATE_NOT_ELIGIBLE';end if;
  insert into commerce_paypal_orders(checkout_id,environment,merchant_id,client_id,configuration_revision,fixed_period_days)
   values(co.id,p_environment,p_merchant_id,p_client_id,cfg.revision,pr.fixed_period_days) returning * into b;
 end if;
 if b.environment<>p_environment or b.merchant_id<>p_merchant_id or b.client_id<>p_client_id or b.configuration_revision<>cfg.revision or b.fixed_period_days<>pr.fixed_period_days then raise exception 'PAYPAL_ORDER_CONFIGURATION_CHANGED';end if;
 if b.lease_until>now() or co.status in('COMPLETED','CANCELLED','FAILED') or b.state in('UNPAID_CLOSED','REFUNDED','REVERSED','DISPUTED') then return jsonb_build_object('claimed',false);end if;
 if p_action='CREATE' then
  if b.order_id is not null then return jsonb_build_object('claimed',false);end if;
  if co.expires_at<=now() or b.created_at<=now()-interval '6 hours' then raise exception 'PAYPAL_CREATE_REPLAY_WINDOW_CLOSED';end if;
  update commerce_checkout_sessions set status='PROVIDER_PENDING' where id=co.id and status in('CREATED','SLOT_RESERVED');
  update commerce_paypal_orders set lease_token=p_lease,lease_until=now()+interval '2 minutes',state='CREATING' where checkout_id=co.id returning * into b;
 else
  if b.order_id is null or b.capture_id is not null then return jsonb_build_object('claimed',false);end if;
  if (b.capture_started_at is null and co.expires_at<=now()) or b.capture_started_at<=now()-interval '6 hours' then raise exception 'PAYPAL_CAPTURE_WINDOW_CLOSED';end if;
  update commerce_paypal_orders set lease_token=p_lease,lease_until=now()+interval '2 minutes',capture_started_at=coalesce(capture_started_at,now()),state='CAPTURING' where checkout_id=co.id returning * into b;
 end if;
 return jsonb_build_object('claimed',true,'checkout',to_jsonb(co),'binding',to_jsonb(b));
end$$;

create function public.bind_paypal_order_source(p_checkout_id uuid,p_environment text,p_merchant_id text,p_client_id text,p_order_id text,p_capture_id text default null,p_action_url text default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare co commerce_checkout_sessions;b commerce_paypal_orders;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_order_id is null or p_order_id !~ '^[A-Za-z0-9-]{3,100}$' or(p_capture_id is not null and p_capture_id !~ '^[A-Za-z0-9-]{3,100}$') then raise exception 'PAYPAL_SOURCE_ID_REQUIRED';end if;
 select * into co from commerce_checkout_sessions where id=p_checkout_id and provider='PAYPAL' for update;
 select * into b from commerce_paypal_orders where checkout_id=co.id for update;
 if b.checkout_id is null or b.environment is distinct from p_environment or b.merchant_id is distinct from p_merchant_id or b.client_id is distinct from p_client_id then raise exception 'PAYPAL_BOUND_CHECKOUT_REQUIRED';end if;
 if (b.order_id is not null and b.order_id<>p_order_id) or(co.external_reference is not null and co.external_reference<>p_order_id) or(b.capture_id is not null and p_capture_id is not null and b.capture_id<>p_capture_id) then raise exception 'PAYPAL_NATIVE_ID_CONFLICT';end if;
 if p_action_url is not null and p_action_url !~ (case when p_environment='production' then '^https://www[.]paypal[.]com/checkoutnow[?]' else '^https://www[.]sandbox[.]paypal[.]com/checkoutnow[?]' end) then raise exception 'PAYPAL_APPROVAL_URL_INVALID';end if;
 update commerce_paypal_orders set order_id=p_order_id,capture_id=coalesce(capture_id,p_capture_id) where checkout_id=co.id;
 update commerce_checkout_sessions set external_reference=p_order_id,provider_action_url=coalesce(provider_action_url,p_action_url) where id=co.id;
 -- Late acknowledgements never downgrade a paid, refunded or revoked checkout.
 return jsonb_build_object('state','BOUND_SOURCE_VERIFIED','checkout_id',co.id);
end$$;

-- Source-verified evidence and its adverse capture hold commit together, under
-- the same checkout/order locks used by canonical fulfillment. A resolved dispute
-- can be the first notification; review-only evidence must not disappear between
-- inbox insertion and a concurrent ordinary COMPLETED source lookup.
create function public.record_paypal_commerce_event(p_event jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare co commerce_checkout_sessions;b commerce_paypal_orders;ev commerce_payment_events;review text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_event->>'schemaVersion' is distinct from 'phase-i/1' or p_event->>'provider' is distinct from 'PAYPAL'
  or coalesce((p_event->>'verified')::boolean,false)=false
  or coalesce((p_event->'safeEvidence'->>'source_lookup_confirmed')::boolean,false)=false
  or nullif(p_event->>'providerEventId','') is null or nullif(p_event->>'payloadHash','') is null
  then raise exception 'PAYPAL_VERIFIED_INBOX_REQUIRED';end if;
 review:=case when coalesce((p_event->'safeEvidence'->>'sandbox')::boolean,true) then 'SANDBOX_NO_PAID_ACCESS'
  when coalesce((p_event->>'reconciliationRequired')::boolean,true) then 'PAYPAL_SOURCE_REVIEW_REQUIRED' end;
 -- Match canonical lock order: event, checkout, order. A failed source binding
 -- rolls back this uncommitted insertion together with every other change.
 insert into commerce_payment_events(provider,external_event_id,event_type,signature_verified,processing_state,review_reason,payload_hash,normalized_event)
  values('PAYPAL',p_event->>'providerEventId',p_event->>'providerEventType',true,
   case when review is null then 'RECEIVED' else 'REVIEW_REQUIRED' end,review,p_event->>'payloadHash',p_event)
  on conflict(provider,external_event_id) do nothing;
 select * into ev from commerce_payment_events where provider='PAYPAL' and external_event_id=p_event->>'providerEventId' for update;
 select * into co from commerce_checkout_sessions where id=(p_event->>'checkoutId')::uuid and provider='PAYPAL' for update;
 select * into b from commerce_paypal_orders where checkout_id=co.id for update;
 if co.id is null or b.checkout_id is null or b.capture_id is null
  or p_event->>'customerReference' is distinct from co.customer_id::text
  or p_event->>'productReference' is distinct from co.product_code
  or (p_event->>'amountMinor')::bigint is distinct from co.amount_minor
  or p_event->>'currency' is distinct from co.currency
  or p_event->>'providerCheckoutId' is distinct from b.order_id
  or p_event->>'providerPaymentId' is distinct from b.capture_id
  or co.external_reference is distinct from b.order_id
  or p_event->'safeEvidence'->>'merchant_id' is distinct from b.merchant_id
  or p_event->'safeEvidence'->>'order_id' is distinct from b.order_id
  or p_event->'safeEvidence'->>'capture_id' is distinct from b.capture_id
  or (p_event->'safeEvidence'->>'sandbox')::boolean is distinct from (b.environment='sandbox')
  or coalesce((p_event->'safeEvidence'->>'one_off')::boolean,false)=false
  then raise exception 'PAYPAL_INBOX_LINEAGE_MISMATCH';end if;
 if ev.normalized_event->>'checkoutId' is distinct from co.id::text
  or ev.normalized_event->>'providerPaymentId' is distinct from b.capture_id
  or ev.normalized_event->>'providerCheckoutId' is distinct from b.order_id then
  raise exception 'PAYPAL_EVENT_IDENTITY_CONFLICT';
 end if;
 if b.environment='production' and p_event->>'paymentStatus' in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') then
  update commerce_paypal_orders set
   adverse_review_at=coalesce(adverse_review_at,clock_timestamp()),
   adverse_review_event_id=coalesce(adverse_review_event_id,p_event->>'providerEventId'),
   adverse_review_status=coalesce(adverse_review_status,p_event->>'paymentStatus') where checkout_id=co.id;
 end if;
 -- No automatic path clears this capture-bound marker. Reviewing one payment
 -- does not affect another capture, another account or an already applied term.
 return jsonb_build_object('state',case when review is null then 'RECORDED' else 'REVIEW_REQUIRED' end,'reason',review);
end$$;

revoke all on function public.save_commerce_provider_configuration(uuid,text,jsonb),public.configure_paypal_price(uuid,text,integer,bigint),public.claim_paypal_order_work(uuid,uuid,text,uuid,text,text,text),public.bind_paypal_order_source(uuid,text,text,text,text,text,text),public.record_paypal_commerce_event(jsonb) from public,anon,authenticated;
grant execute on function public.save_commerce_provider_configuration(uuid,text,jsonb),public.configure_paypal_price(uuid,text,integer,bigint),public.claim_paypal_order_work(uuid,uuid,text,uuid,text,text,text),public.bind_paypal_order_source(uuid,text,text,text,text,text,text),public.record_paypal_commerce_event(jsonb) to service_role;

-- Extend the preceding Daraja repair without changing its account/slot protections.
create or replace function public.process_canonical_commerce_event(p_provider text,p_event_id text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare
 paypal_bound commerce_paypal_orders; approved_price commerce_product_prices; ev commerce_payment_events; n jsonb; co commerce_checkout_sessions; pay commerce_payment_attempts; sub commerce_subscriptions; ent phase_h_entitlements; res founding_slot_reservations;
 event_status text; event_time timestamptz; period_end timestamptz; prior_state text; action text; tg_action text; case_kind text; grace_days integer:=3; slot_no integer;
begin
 if current_user not in ('postgres','service_role','supabase_admin') then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 select * into ev from commerce_payment_events where provider=p_provider and external_event_id=p_event_id for update;
 if ev.id is null then raise exception 'EVENT_NOT_FOUND'; end if;
 if ev.processing_state='PROCESSED' then return jsonb_build_object('state','DUPLICATE_PROCESSED','event_id',p_event_id); end if;
 if not ev.signature_verified or ev.processing_state in('REJECTED','DEAD_LETTER') then raise exception 'UNVERIFIED_OR_INVALID_EVENT'; end if;
 n:=ev.normalized_event;
 if n is null or n->>'schemaVersion'<>'phase-i/1' or n->>'provider'<>p_provider or n->>'providerEventId'<>p_event_id or coalesce((n->>'verified')::boolean,false)=false then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='NORMALIZED_EVIDENCE_INVALID',processing_attempts=processing_attempts+1 where id=ev.id;
  insert into commerce_manual_reviews(reason_code,status) values('NORMALIZED_EVIDENCE_INVALID','OPEN'); return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 if coalesce((n->'safeEvidence'->>'sandbox')::boolean,true) or not(coalesce((n->'safeEvidence'->>'source_lookup_confirmed')::boolean,false) or coalesce((n->'safeEvidence'->>'status_query_confirmed')::boolean,false)) then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='LIVE_SOURCE_VERIFICATION_REQUIRED' where id=ev.id;return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 update commerce_payment_events set processing_state='PROCESSING' ,processing_attempts=processing_attempts+1 where id=ev.id;
 begin event_time:=(n->>'occurredAt')::timestamptz; exception when others then event_time:=null; end;
 if event_time is null or event_time>now()+interval '5 minutes' then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='EVENT_TIME_INVALID' where id=ev.id;insert into commerce_manual_reviews(reason_code,status) values('EVENT_TIME_INVALID','OPEN');return jsonb_build_object('state','REVIEW_REQUIRED');end if;
 begin select * into co from commerce_checkout_sessions where id=(n->>'checkoutId')::uuid for update; exception when others then co.id:=null; end;
 if co.id is null then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='CHECKOUT_NOT_FOUND' where id=ev.id;insert into commerce_manual_reviews(reason_code,status) values('PROVIDER_PAYMENT_WITHOUT_CHECKOUT','OPEN');return jsonb_build_object('state','REVIEW_REQUIRED');end if;
 -- Canonical checkout truth wins over provider/client ambiguity.
 if co.provider<>p_provider or ((n->>'customerReference') is not null and n->>'customerReference'<>co.customer_id::text) or ((n->>'productReference') is not null and n->>'productReference'<>co.product_code)
   or (n->>'amountMinor') is null or (n->>'amountMinor')::bigint<>co.amount_minor or n->>'currency'<>co.currency then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='CANONICAL_EVIDENCE_MISMATCH' where id=ev.id;
  update commerce_checkout_sessions set status='REVIEW_REQUIRED' where id=co.id;
  insert into commerce_manual_reviews(customer_id,checkout_session_id,reason_code,status) values(co.customer_id,co.id,'CANONICAL_EVIDENCE_MISMATCH','OPEN');return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 if not exists(select 1 from commerce_product_prices pr where pr.product_code=co.product_code and pr.provider=co.provider and pr.currency=co.currency and pr.version=co.price_version and pr.amount_minor=co.amount_minor) then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PRICE_VERSION_MISMATCH' where id=ev.id;update commerce_checkout_sessions set status='REVIEW_REQUIRED' where id=co.id;insert into commerce_manual_reviews(customer_id,checkout_session_id,reason_code) values(co.customer_id,co.id,'PRICE_VERSION_MISMATCH');return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 if co.product_code='FOUNDING_AUTO_EXECUTION' and co.execution_account_id is null then raise exception 'EXECUTION_ACCOUNT_REQUIRED';end if;
 if co.execution_account_id is not null and not exists(select 1 from connected_execution_accounts a where a.id=co.execution_account_id and a.customer_id=co.customer_id for update) then raise exception 'ACCOUNT_OWNERSHIP_MISMATCH'; end if;
 -- PayPal can grant only against the native capture saved on this immutable order.
 -- An uncharged decline/cancel must never apply grace to a different paid renewal.
 if p_provider='PAYPAL' then
  select * into paypal_bound from commerce_paypal_orders where checkout_id=co.id for update;
  if paypal_bound.checkout_id is null or paypal_bound.environment<>'production'
   or paypal_bound.order_id is distinct from n->>'providerCheckoutId'
   or paypal_bound.capture_id is null or paypal_bound.capture_id is distinct from n->>'providerPaymentId'
   or co.external_reference is distinct from paypal_bound.order_id
   or n->>'customerReference' is distinct from co.customer_id::text
   or n->>'productReference' is distinct from co.product_code
   or n->'safeEvidence'->>'merchant_id' is distinct from paypal_bound.merchant_id
   or n->'safeEvidence'->>'order_id' is distinct from paypal_bound.order_id
   or n->'safeEvidence'->>'capture_id' is distinct from paypal_bound.capture_id
   or coalesce((n->'safeEvidence'->>'one_off')::boolean,false)=false then
   update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PAYPAL_CAPTURE_BINDING_REQUIRED' where id=ev.id;
   return jsonb_build_object('state','REVIEW_REQUIRED');
  end if;
  -- Also latch source-bound adverse evidence here for existing/reconciled inbox
  -- items. Do this before a review-only return, even without a payment attempt.
  if n->>'paymentStatus' in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') then
   update commerce_paypal_orders set
    adverse_review_at=coalesce(adverse_review_at,clock_timestamp()),
    adverse_review_event_id=coalesce(adverse_review_event_id,p_event_id),
    adverse_review_status=coalesce(adverse_review_status,n->>'paymentStatus')
    where checkout_id=co.id returning * into paypal_bound;
  end if;
  if coalesce((n->>'reconciliationRequired')::boolean,true)
   or n->>'paymentStatus' not in('SUCCEEDED','REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') then
   update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PAYPAL_CAPTURE_BINDING_REQUIRED' where id=ev.id;
   return jsonb_build_object('state','REVIEW_REQUIRED');
  end if;
 end if;
 event_status:=n->>'paymentStatus'; case_kind:=n->>'caseType';
 -- Stable payment identity prevents a second event from extending the same payment twice.
 if n->>'providerPaymentId' is not null then select * into pay from commerce_payment_attempts where provider=p_provider and external_reference=n->>'providerPaymentId' for update; end if;
 -- An adverse PayPal event may arrive before the first completed-capture
 -- notification. A later COMPLETED source lookup cannot erase an open dispute
 -- or reverse a refund and grant access for that same capture.
 if p_provider='PAYPAL' and pay.id is not null and pay.access_applied_at is null
  and pay.state in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') and event_status='SUCCEEDED' then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PAYPAL_ADVERSE_CAPTURE_REQUIRES_REVIEW' where id=ev.id;
  return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 if pay.id is not null and pay.access_applied_at is not null and event_status='SUCCEEDED' then update commerce_payment_events set processing_state='PROCESSED',processed_at=now() where id=ev.id;return jsonb_build_object('state','DUPLICATE_PAYMENT','payment_id',pay.id);end if;
 if p_provider='PAYPAL' and event_status='SUCCEEDED' and paypal_bound.adverse_review_at is not null then
  update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PAYPAL_ADVERSE_CAPTURE_REQUIRES_REVIEW' where id=ev.id;
  return jsonb_build_object('state','REVIEW_REQUIRED');
 end if;
 if pay.id is null then insert into commerce_payment_attempts(checkout_session_id,customer_id,provider,external_reference,amount_minor,currency,provider_state,state,confirmed_at,safe_evidence,idempotency_key,provider_event_id,reconciliation_state)
 values(co.id,co.customer_id,p_provider,n->>'providerPaymentId',co.amount_minor,co.currency,n->>'providerState',case when event_status='SUCCEEDED' then 'SUCCEEDED' when event_status in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') then event_status when event_status in('FAILED','CANCELLED','EXPIRED') then event_status else 'PENDING' end,case when event_status='SUCCEEDED' then event_time end,coalesce(n->'safeEvidence','{}'),p_provider||':'||p_event_id,p_event_id,case when coalesce((n->>'reconciliationRequired')::boolean,false) then 'REQUIRED' else 'NOT_REQUIRED' end) returning * into pay;
 else update commerce_payment_attempts set provider_state=n->>'providerState',state=case when event_status='SUCCEEDED' then 'SUCCEEDED' when event_status in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED','FAILED','CANCELLED','EXPIRED') then event_status else state end,confirmed_at=case when event_status='SUCCEEDED' then coalesce(confirmed_at,event_time) else confirmed_at end where id=pay.id returning * into pay;end if;
 select * into sub from commerce_subscriptions where customer_id=co.customer_id and product_code=co.product_code and provider=p_provider and execution_account_id is not distinct from co.execution_account_id and status not in('EXPIRED','CANCELLED','REFUNDED') order by current_period_end desc nulls last limit 1 for update;
 select * into ent from phase_h_entitlements where customer_id=co.customer_id and product_code=co.product_code and execution_account_id is not distinct from co.execution_account_id order by created_at desc limit 1 for update;
 -- A refund of an older payment is historical evidence, not authority to revoke a later paid renewal.
 if event_status in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED') and ent.id is not null and ent.source_payment_id is distinct from pay.id then
  insert into commerce_refund_disputes(payment_id,provider,provider_reference,amount_minor,currency,case_type,state,evidence_at,entitlement_action,admin_review_required)
  values(pay.id,p_provider,p_event_id,co.amount_minor,co.currency,coalesce(case_kind,'REFUND'),event_status,event_time,'HISTORICAL_ONLY',true) on conflict(provider,provider_reference) do nothing;
  update commerce_payment_events set processing_state='PROCESSED',processed_at=now() where id=ev.id;return jsonb_build_object('state','HISTORICAL_PAYMENT_CHANGE_RECORDED','payment_id',pay.id);
 end if;
 -- Founding capacity is preflighted before subscription or entitlement activation. Review commits evidence only.
 if event_status='SUCCEEDED' and co.product_code='FOUNDING_AUTO_EXECUTION' then
  perform pg_advisory_xact_lock(hashtext('FOUNDING_AUTO_EXECUTION'));select * into res from founding_slot_reservations where id=co.founding_reservation_id for update;
  if res.id is null or res.customer_id<>co.customer_id or (res.execution_account_id is not null and res.execution_account_id<>co.execution_account_id) then raise exception 'FOUNDING_RESERVATION_MISMATCH';end if;
  if res.state<>'ACTIVE' and res.expires_at<=event_time and exists(select 1 from founding_slot_reservations x where x.slot_number=res.slot_number and x.id<>res.id and x.state in('RESERVED','ACTIVE')) then
   select gs into slot_no from generate_series(1,30) gs where not exists(select 1 from founding_slot_reservations x where x.slot_number=gs and x.state in('RESERVED','ACTIVE')) order by gs limit 1;
   if slot_no is null then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='LATE_PAYMENT_CAPACITY_EXHAUSTED' where id=ev.id;update commerce_payment_attempts set state='REVIEW_REQUIRED' where id=pay.id;update commerce_checkout_sessions set status='REVIEW_REQUIRED' where id=co.id;insert into commerce_manual_reviews(customer_id,checkout_session_id,payment_id,reason_code) values(co.customer_id,co.id,pay.id,'LATE_PAYMENT_CAPACITY_EXHAUSTED');return jsonb_build_object('state','REVIEW_REQUIRED');end if;
   update founding_slot_reservations set slot_number=slot_no,state='RESERVED',released_at=null where id=res.id;
  end if;
 end if;
 if event_status<>'SUCCEEDED' and event_status<>'PENDING' and (sub.id is null or ent.id is null) then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='LIFECYCLE_TARGET_NOT_FOUND' where id=ev.id;insert into commerce_manual_reviews(customer_id,checkout_session_id,payment_id,reason_code) values(co.customer_id,co.id,pay.id,'LIFECYCLE_TARGET_NOT_FOUND');return jsonb_build_object('state','REVIEW_REQUIRED');end if;
 if event_status='SUCCEEDED' then
  if p_provider='MPESA' then
   -- A paid checkout keeps its immutable price version even when a later price
   -- replaces it. Availability/configuration gates apply before STK submission.
   select * into approved_price from commerce_product_prices
    where product_code=co.product_code and provider='MPESA' and currency=co.currency
     and version=co.price_version and amount_minor=co.amount_minor for share;
   if approved_price.product_code is null or co.currency is distinct from 'KES'
    or approved_price.billing_interval is distinct from 'fixed_period'
    or co.amount_minor<=0 or co.amount_minor%100<>0
    or not coalesce(
     (co.product_code='VIP_SIGNALS' and approved_price.fixed_period_days in(7,30))
     or (co.product_code='FOUNDING_AUTO_EXECUTION' and approved_price.fixed_period_days=30 and co.execution_account_id is not null),false)
    then raise exception 'MPESA_PRODUCT_NOT_APPROVED';end if;
   -- Renewals can change payment method. Extend paid, active access without
   -- restoring revoked/suspended time or consuming a second account slot.
   period_end:=greatest(event_time,
    case when sub.status in('ACTIVE','CANCEL_AT_PERIOD_END') then sub.current_period_end end,
    case when ent.state='ACTIVE' then ent.valid_until end)
    +make_interval(days=>approved_price.fixed_period_days);
  elsif p_provider='PAYPAL' then
   select * into approved_price from commerce_product_prices
    where product_code=co.product_code and provider='PAYPAL' and currency=co.currency
     and version=co.price_version and amount_minor=co.amount_minor for share;
   if approved_price.id is null or co.currency is distinct from 'USD'
    or approved_price.billing_interval is distinct from 'fixed_period'
    or co.amount_minor<=0 or co.amount_minor>9007199254740991
    or approved_price.fixed_period_days is distinct from paypal_bound.fixed_period_days
    or not coalesce((co.product_code='VIP_SIGNALS' and approved_price.fixed_period_days in(7,30))
     or(co.product_code='FOUNDING_AUTO_EXECUTION' and approved_price.fixed_period_days=30 and co.execution_account_id is not null),false)
    then raise exception 'PAYPAL_PRODUCT_NOT_APPROVED';end if;
   -- PayPal Standard sells a single fixed term. The server price, not a fabricated
   -- recurring billing period or browser return, determines access expiry.
   period_end:=greatest(event_time,
    case when sub.status in('ACTIVE','CANCEL_AT_PERIOD_END') then sub.current_period_end end,
    case when ent.state='ACTIVE' then ent.valid_until end)
    +make_interval(days=>approved_price.fixed_period_days);
  else begin period_end:=(n->>'periodEnd')::timestamptz;exception when others then period_end:=null;end;if period_end is null or period_end<=event_time then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='VERIFIED_PERIOD_REQUIRED' where id=ev.id;update commerce_payment_attempts set state='REVIEW_REQUIRED' where id=pay.id;insert into commerce_manual_reviews(customer_id,checkout_session_id,payment_id,reason_code) values(co.customer_id,co.id,pay.id,'VERIFIED_PERIOD_REQUIRED');return jsonb_build_object('state','REVIEW_REQUIRED');end if;period_end:=greatest(coalesce(sub.current_period_end,event_time),period_end);end if;
  prior_state:=coalesce(sub.status,'PENDING');
  if sub.id is null then insert into commerce_subscriptions(customer_id,product_code,provider,execution_account_id,external_reference,status,current_period_start,current_period_end,amount_minor,currency,price_version,renewal_count,last_verified_payment_id,next_expected_payment,entitlement_state) values(co.customer_id,co.product_code,p_provider,co.execution_account_id,n->>'providerSubscriptionId',case when coalesce((n->>'cancelAtPeriodEnd')::boolean,false) then 'CANCEL_AT_PERIOD_END' else 'ACTIVE' end,event_time,period_end,co.amount_minor,co.currency,co.price_version,0,pay.id,period_end,'ACTIVE') returning * into sub;
  else update commerce_subscriptions set external_reference=coalesce(n->>'providerSubscriptionId',external_reference),status=case when coalesce((n->>'cancelAtPeriodEnd')::boolean,false) then 'CANCEL_AT_PERIOD_END' else 'ACTIVE' end,cancel_at_period_end=coalesce((n->>'cancelAtPeriodEnd')::boolean,false),current_period_start=coalesce(current_period_start,event_time),current_period_end=period_end,grace_end=null,renewal_count=renewal_count+1,last_verified_payment_id=pay.id,next_expected_payment=period_end,entitlement_state='ACTIVE' where id=sub.id returning * into sub;end if;
  update commerce_subscriptions set cancel_at_period_end=coalesce((n->>'cancelAtPeriodEnd')::boolean,false) where id=sub.id;
  if co.product_code='FOUNDING_AUTO_EXECUTION' then update founding_slot_reservations set state='ACTIVE',activated_at=coalesce(activated_at,event_time),expires_at=null,execution_account_id=co.execution_account_id where id=res.id;end if;
  if ent.id is null then insert into phase_h_entitlements(customer_id,product_code,state,source,external_reference,valid_from,valid_until,account_limit,feature_permissions,source_subscription_id,source_payment_id,execution_account_id,founding_reservation_id,granted_at,grant_reason,commercial_version) values(co.customer_id,co.product_code,'ACTIVE','VERIFIED_'||p_provider,n->>'providerPaymentId',event_time,period_end,case when co.product_code='FOUNDING_AUTO_EXECUTION' then 1 else 0 end,case when co.product_code='VIP_SIGNALS' then '{"vip_signals":true}'::jsonb else '{"execution":true}'::jsonb end,sub.id,pay.id,co.execution_account_id,co.founding_reservation_id,event_time,'VERIFIED_PAYMENT','phase-i/1') returning * into ent;
  else update phase_h_entitlements set state='ACTIVE',source='VERIFIED_'||p_provider,external_reference=n->>'providerPaymentId',valid_from=coalesce(valid_from,event_time),valid_until=case when state='ACTIVE' then greatest(coalesce(valid_until,event_time),period_end) else period_end end,source_subscription_id=sub.id,source_payment_id=pay.id,execution_account_id=coalesce(execution_account_id,co.execution_account_id),founding_reservation_id=coalesce(co.founding_reservation_id,founding_reservation_id),granted_at=coalesce(granted_at,event_time),revoked_at=null,revoke_reason=null where id=ent.id returning * into ent;end if;
  if co.product_code='FOUNDING_AUTO_EXECUTION' then insert into execution_entitlement_bindings(customer_id,entitlement_id,execution_account_id,founding_reservation_id,state,activated_at) values(co.customer_id,ent.id,co.execution_account_id,co.founding_reservation_id,'ACTIVE',event_time) on conflict(execution_account_id) do update set entitlement_id=excluded.entitlement_id,founding_reservation_id=excluded.founding_reservation_id,state='ACTIVE',activated_at=coalesce(execution_entitlement_bindings.activated_at,event_time),revoked_at=null where execution_entitlement_bindings.customer_id=co.customer_id;
   if not found then raise exception 'ACCOUNT_ENTITLEMENT_BINDING_MISMATCH';end if;
   update founding_slot_reservations set entitlement_id=ent.id where id=co.founding_reservation_id;end if;
  tg_action:=case when prior_state in('EXPIRED','SUSPENDED','REFUNDED','DISPUTED') then 'RESTORE' else 'ADD' end;if prior_state='ACTIVE' then tg_action:=null;end if;
  if tg_action is not null then insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key) values(co.customer_id,ent.id,co.product_code,case when co.product_code='VIP_SIGNALS' then 'VIP' else 'EXECUTION_CUSTOMER' end,tg_action,ent.id::text||':'||tg_action||':'||sub.current_period_start::text) on conflict(idempotency_key) do nothing;end if;
  update commerce_payment_attempts set access_applied_at=coalesce(access_applied_at,now()) where id=pay.id;update commerce_checkout_sessions set status='COMPLETED',completed_at=coalesce(completed_at,event_time) where id=co.id;action:='PAYMENT_ACCESS_ACTIVATED';
 elsif event_status='CANCEL_AT_PERIOD_END' then update commerce_subscriptions set status=case when coalesce((n->>'cancelAtPeriodEnd')::boolean,false) then 'CANCEL_AT_PERIOD_END' else 'ACTIVE' end,cancel_at_period_end=coalesce((n->>'cancelAtPeriodEnd')::boolean,false) where id=sub.id;action:='CANCELLATION_UPDATED';
 elsif event_status='FAILED' then update commerce_subscriptions set status='GRACE',grace_end=least(coalesce(current_period_end,now())+make_interval(days=>grace_days),now()+make_interval(days=>grace_days)),entitlement_state='GRACE' where id=sub.id;update phase_h_entitlements set state='GRACE',valid_until=(select grace_end from commerce_subscriptions where id=sub.id) where id=ent.id;action:='PAYMENT_FAILED_GRACE';
 elsif event_status in('REFUNDED','PARTIALLY_REFUNDED','DISPUTED','CHARGEBACK','REVERSED','EXPIRED','CANCELLED') then
  if event_status='PARTIALLY_REFUNDED' then update commerce_payment_events set processing_state='REVIEW_REQUIRED',review_reason='PARTIAL_REFUND_POLICY_REVIEW' where id=ev.id;insert into commerce_manual_reviews(customer_id,checkout_session_id,payment_id,reason_code) values(co.customer_id,co.id,pay.id,'PARTIAL_REFUND_POLICY_REVIEW');return jsonb_build_object('state','REVIEW_REQUIRED');end if;
  if event_status in('REFUNDED','DISPUTED','CHARGEBACK','REVERSED') then insert into commerce_refund_disputes(payment_id,provider,provider_reference,amount_minor,currency,case_type,state,evidence_at,entitlement_action,admin_review_required) values(pay.id,p_provider,coalesce(n->>'providerEventId',p_event_id),co.amount_minor,co.currency,coalesce(case_kind,event_status),event_status,event_time,'SUSPEND',event_status in('DISPUTED','CHARGEBACK')) on conflict(provider,provider_reference) do nothing;end if;
  update commerce_subscriptions set status=case when event_status='CANCELLED' then 'CANCELLED' when event_status='EXPIRED' then 'EXPIRED' when event_status='REFUNDED' then 'REFUNDED' else 'DISPUTED' end,entitlement_state='SUSPENDED',cancelled_at=case when event_status='CANCELLED' then event_time else cancelled_at end,expired_at=case when event_status='EXPIRED' then event_time else expired_at end where id=sub.id;
  update phase_h_entitlements set state=case when event_status in('EXPIRED','CANCELLED','REFUNDED','REVERSED') then 'EXPIRED' else 'SUSPENDED' end,revoked_at=event_time,revoke_reason=event_status where id=ent.id;update execution_entitlement_bindings set state=case when event_status='EXPIRED' then 'EXPIRED' else 'REVOKED' end,revoked_at=event_time where entitlement_id=ent.id and state='ACTIVE';
  if event_status in('EXPIRED','CANCELLED','REFUNDED','REVERSED') then update founding_slot_reservations set state='RELEASED',released_at=event_time where id=co.founding_reservation_id and state='ACTIVE';end if;
  tg_action:=case when event_status in('EXPIRED','CANCELLED','REFUNDED','REVERSED') then 'REMOVE' else 'SUSPEND' end;insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key) values(co.customer_id,ent.id,co.product_code,case when co.product_code='VIP_SIGNALS' then 'VIP' else 'EXECUTION_CUSTOMER' end,tg_action,ent.id::text||':'||tg_action||':'||p_event_id) on conflict(idempotency_key) do nothing;action:='ACCESS_'||tg_action;
 else action:='PAYMENT_PENDING';end if;
 insert into commerce_audit_events(customer_id,event_type,checkout_session_id,payment_id,safe_metadata) values(co.customer_id,action,co.id,pay.id,jsonb_build_object('provider',p_provider,'provider_event_id',p_event_id,'product_code',co.product_code,'payment_state',event_status));
 update commerce_payment_events set processing_state='PROCESSED',processed_at=now(),safe_error=null where id=ev.id;return jsonb_build_object('state','PROCESSED','payment_id',pay.id,'subscription_id',sub.id,'entitlement_id',ent.id);
end $$;


revoke all on function public.process_canonical_commerce_event(text,text) from public,anon,authenticated;
grant execute on function public.process_canonical_commerce_event(text,text) to service_role;
