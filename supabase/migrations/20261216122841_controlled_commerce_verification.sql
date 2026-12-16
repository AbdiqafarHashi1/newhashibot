begin;

-- One named customer may verify one fixed-term checkout while public collection
-- stays disabled. These authorizations are not payment receipts or entitlements.
create table hashibot_private.commerce_verification_authorizations (
 id uuid primary key default gen_random_uuid(),
 customer_id uuid not null references auth.users(id) on delete cascade,
 authorized_by uuid not null references auth.users(id),
 provider text not null check(provider in('MPESA','PAYPAL')),
 environment text not null check(environment in('sandbox','production')),
 product_code text not null check(product_code in('VIP_SIGNALS','FOUNDING_AUTO_EXECUTION')),
 price_id uuid not null references public.commerce_product_prices(id),
 price_version integer not null,
 amount_minor bigint not null check(amount_minor>0 and amount_minor<=9007199254740991),
 currency text not null,
 term_days integer not null check(term_days in(7,30)),
 configuration_revision integer not null,
 execution_account_id uuid references public.connected_execution_accounts(id),
 idempotency_key text not null unique default ('verify.'||gen_random_uuid()::text),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '30 minutes'),
 revoked_at timestamptz,
 check(expires_at>created_at and expires_at<=created_at+interval '30 minutes'),
 check((product_code='VIP_SIGNALS' and execution_account_id is null)
    or(product_code='FOUNDING_AUTO_EXECUTION' and execution_account_id is not null and term_days=30))
);
alter table hashibot_private.commerce_verification_authorizations enable row level security;
revoke all on hashibot_private.commerce_verification_authorizations from public,anon,authenticated;
grant usage on schema hashibot_private to service_role;
grant all on hashibot_private.commerce_verification_authorizations to service_role;

alter table public.commerce_checkout_sessions add column verification_authorization_id uuid
 references hashibot_private.commerce_verification_authorizations(id);
create unique index commerce_one_checkout_per_verification on public.commerce_checkout_sessions(verification_authorization_id)
 where verification_authorization_id is not null;

create function hashibot_private.commerce_verification_valid(
 p_id uuid,p_customer uuid,p_provider text,p_product text,p_price uuid,p_revision integer,p_account uuid,p_key text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_customer then
  raise exception 'CUSTOMER_SCOPE_REQUIRED' using errcode='42501';
 end if;
 return exists(
  select 1 from hashibot_private.commerce_verification_authorizations g
  join public.hashibot_profiles owner_profile on owner_profile.id=g.authorized_by and owner_profile.role='admin'
  join auth.users owner_auth on owner_auth.id=owner_profile.id and owner_auth.email_confirmed_at is not null
    and owner_auth.deleted_at is null and (owner_auth.banned_until is null or owner_auth.banned_until<=now())
  join public.hashibot_profiles customer_profile on customer_profile.id=g.customer_id
  join auth.users customer_auth on customer_auth.id=customer_profile.id and customer_auth.email_confirmed_at is not null
    and customer_auth.deleted_at is null and (customer_auth.banned_until is null or customer_auth.banned_until<=now())
  join public.commerce_provider_configuration cfg on cfg.provider=g.provider and cfg.enabled=false
    and cfg.revision=g.configuration_revision and cfg.verified_revision=cfg.revision
    and g.product_code=any(cfg.verified_products)
  join public.commerce_product_prices price on price.id=g.price_id and price.active
    and price.provider=g.provider and price.product_code=g.product_code and price.version=g.price_version
    and price.amount_minor=g.amount_minor and price.currency=g.currency and price.fixed_period_days=g.term_days
    and price.billing_interval='fixed_period'
  join public.phase_h_products product on product.code=g.product_code and product.active
  where g.id=p_id and g.customer_id=p_customer and g.provider=p_provider and g.product_code=p_product
    and g.price_id=p_price and g.configuration_revision=p_revision
    and g.execution_account_id is not distinct from p_account and g.idempotency_key=p_key
    and g.revoked_at is null and g.expires_at>clock_timestamp()
    and (g.execution_account_id is null or exists(select 1 from public.connected_execution_accounts a
      where a.id=g.execution_account_id and a.customer_id=g.customer_id))
    and not exists(select 1 from public.commerce_product_prices newer where newer.active
      and newer.provider=price.provider and newer.product_code=price.product_code and newer.currency=price.currency
      and newer.fixed_period_days=price.fixed_period_days and newer.version>price.version)
 );
end$$;
revoke all on function hashibot_private.commerce_verification_valid(uuid,uuid,text,text,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function hashibot_private.commerce_verification_valid(uuid,uuid,text,text,uuid,integer,uuid,text) to service_role;

create function hashibot_private.create_commerce_verification_authorization(
 p_actor uuid,p_customer_email text,p_provider text,p_price uuid,p_revision integer,
 p_amount_minor bigint,p_currency text,p_term_days integer,p_account uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare customer uuid; customer_email text; price public.commerce_product_prices; cfg public.commerce_provider_configuration;settings jsonb;payment_environment text;
 result hashibot_private.commerce_verification_authorizations;
begin
 if auth.role() is distinct from 'service_role' or not exists(
  select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id
  where p.id=p_actor and p.role='admin' and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now())
 ) then raise exception 'CONFIRMED_HASHIBOT_ADMIN_REQUIRED' using errcode='42501';end if;
 select u.id,u.email into customer,customer_email from auth.users u join public.hashibot_profiles p on p.id=u.id
  where lower(u.email)=lower(btrim(p_customer_email)) and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now());
 if customer is null then raise exception 'CONFIRMED_HASHIBOT_CUSTOMER_REQUIRED';end if;
 select * into cfg from public.commerce_provider_configuration where provider=p_provider for share;
 if p_provider not in('MPESA','PAYPAL') or cfg.provider is null or cfg.enabled is distinct from false
   or cfg.revision is distinct from p_revision or cfg.verified_revision is distinct from cfg.revision then
  raise exception 'VERIFIED_PROVIDER_WITH_PUBLIC_COLLECTION_PAUSED_REQUIRED';
 end if;
 settings:=public.load_commerce_provider_configuration(p_provider);
 payment_environment:=coalesce(settings->>case when p_provider='MPESA' then 'DARAJA_ENVIRONMENT' else 'PAYPAL_ENVIRONMENT' end,'sandbox');
 if payment_environment not in('sandbox','production') then raise exception 'VERIFIED_PROVIDER_WITH_PUBLIC_COLLECTION_PAUSED_REQUIRED';end if;
 select * into price from public.commerce_product_prices where id=p_price and provider=p_provider and active for share;
 if price.id is null or price.amount_minor is distinct from p_amount_minor or price.currency is distinct from p_currency
   or price.fixed_period_days is distinct from p_term_days or price.billing_interval is distinct from 'fixed_period'
   or price.amount_minor<=0 or price.amount_minor>9007199254740991
   or not coalesce(price.product_code=any(cfg.verified_products),false)
   or not exists(select 1 from public.phase_h_products p where p.code=price.product_code and p.active)
   or not coalesce((price.provider='MPESA' and price.currency='KES' and price.amount_minor%100=0)
               or(price.provider='PAYPAL' and price.currency='USD'),false)
   or not coalesce((price.product_code='VIP_SIGNALS' and price.fixed_period_days in(7,30) and p_account is null)
               or(price.product_code='FOUNDING_AUTO_EXECUTION' and price.fixed_period_days=30 and p_account is not null),false)
 then raise exception 'EXACT_APPROVED_VERIFICATION_PRICE_REQUIRED';end if;
 if p_account is not null and not exists(select 1 from public.connected_execution_accounts a where a.id=p_account and a.customer_id=customer) then
  raise exception 'ACCOUNT_OWNERSHIP_MISMATCH';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('commerce-verification:'||customer::text,0));
 if exists(select 1 from public.commerce_checkout_sessions c where c.customer_id=customer
   and c.product_code=price.product_code and c.execution_account_id is not distinct from p_account
   and c.status in('CREATED','SLOT_RESERVED','PROVIDER_PENDING','ACTION_REQUIRED','REVIEW_REQUIRED')) then
  raise exception 'EXISTING_CHECKOUT_REQUIRES_REVIEW';
 end if;
 -- Repeated authorization clicks replace only unused permissions, never a payment.
 update hashibot_private.commerce_verification_authorizations g set revoked_at=now()
  where g.customer_id=customer and g.provider=p_provider and g.product_code=price.product_code
    and g.execution_account_id is not distinct from p_account and g.revoked_at is null
    and not exists(select 1 from public.commerce_checkout_sessions c where c.verification_authorization_id=g.id);
 insert into hashibot_private.commerce_verification_authorizations(customer_id,authorized_by,provider,environment,product_code,
  price_id,price_version,amount_minor,currency,term_days,configuration_revision,execution_account_id)
 values(customer,p_actor,p_provider,payment_environment,price.product_code,price.id,price.version,price.amount_minor,price.currency,
  price.fixed_period_days,cfg.revision,p_account) returning * into result;
 if not hashibot_private.commerce_verification_valid(result.id,customer,p_provider,price.product_code,price.id,cfg.revision,p_account,result.idempotency_key) then
  raise exception 'EXACT_APPROVED_VERIFICATION_PRICE_REQUIRED';
 end if;
 insert into public.commerce_audit_events(customer_id,actor_id,event_type,safe_metadata)
 values(customer,p_actor,'CONTROLLED_CHECKOUT_AUTHORIZED',jsonb_build_object('authorization_id',result.id,
  'provider',p_provider,'price_id',price.id,'amount_minor',price.amount_minor,'currency',price.currency,
  'expires_at',result.expires_at,'public_collection_enabled',false));
 return jsonb_build_object('state','CONTROLLED_CHECKOUT_AUTHORIZED','authorization_id',result.id,
  'customer_id',customer,'customer_email',customer_email,'provider',p_provider,'environment',payment_environment,'product_code',price.product_code,
  'price_id',price.id,'amount_minor',price.amount_minor,'currency',price.currency,'term_days',price.fixed_period_days,
  'expires_at',result.expires_at,'public_collection_enabled',false);
end$$;

create function public.create_commerce_verification_authorization(
 p_actor uuid,p_customer_email text,p_provider text,p_price uuid,p_revision integer,
 p_amount_minor bigint,p_currency text,p_term_days integer,p_account uuid default null
) returns jsonb language sql security invoker set search_path='' as $$
 select hashibot_private.create_commerce_verification_authorization(p_actor,p_customer_email,p_provider,p_price,p_revision,p_amount_minor,p_currency,p_term_days,p_account)
$$;

create function hashibot_private.validate_commerce_verification_authorization(
 p_id uuid,p_customer uuid,p_provider text,p_product text,p_price uuid,p_revision integer,p_account uuid,p_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 if not hashibot_private.commerce_verification_valid(p_id,p_customer,p_provider,p_product,p_price,p_revision,p_account,p_key) then
  raise exception 'CONTROLLED_CHECKOUT_NOT_AUTHORIZED' using errcode='42501';
 end if;
 return (select jsonb_build_object('authorized',true,'expires_at',g.expires_at)
   from hashibot_private.commerce_verification_authorizations g where g.id=p_id);
end$$;
create function public.validate_commerce_verification_authorization(
 p_id uuid,p_customer uuid,p_provider text,p_product text,p_price uuid,p_revision integer,p_account uuid,p_key text
) returns jsonb language sql security invoker set search_path='' as $$
 select hashibot_private.validate_commerce_verification_authorization(p_id,p_customer,p_provider,p_product,p_price,p_revision,p_account,p_key)
$$;

create function hashibot_private.my_commerce_verification_authorization(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g hashibot_private.commerce_verification_authorizations; co uuid;
begin
 if auth.uid() is null or not exists(select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id
   where p.id=auth.uid() and u.email_confirmed_at is not null and u.deleted_at is null
     and(u.banned_until is null or u.banned_until<=now())) then return null;end if;
 select * into g from hashibot_private.commerce_verification_authorizations where id=p_id and customer_id=auth.uid();
 if g.id is null then return null;end if;
 -- A completed or pending checkout is recovered through Billing, never paid twice.
 select id into co from public.commerce_checkout_sessions where verification_authorization_id=g.id and customer_id=auth.uid();
 if co is not null then return jsonb_build_object('checkout_id',co);end if;
 if not hashibot_private.commerce_verification_valid(g.id,auth.uid(),g.provider,g.product_code,g.price_id,g.configuration_revision,g.execution_account_id,g.idempotency_key) then return null;end if;
 return jsonb_build_object('authorization_id',g.id,'provider',g.provider,'environment',g.environment,'product_code',g.product_code,
  'amount_minor',g.amount_minor,'currency',g.currency,'term_days',g.term_days,'expires_at',g.expires_at,
  'execution_account_id',g.execution_account_id,'idempotency_key',g.idempotency_key);
end$$;
create function public.my_commerce_verification_authorization(p_id uuid) returns jsonb
language sql security invoker set search_path='' as $$select hashibot_private.my_commerce_verification_authorization(p_id)$$;

create function hashibot_private.revoke_commerce_verification_authorization(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id
   where p.id=p_actor and p.role='admin' and u.email_confirmed_at is not null and u.deleted_at is null
     and(u.banned_until is null or u.banned_until<=now())) then raise exception 'CONFIRMED_HASHIBOT_ADMIN_REQUIRED' using errcode='42501';end if;
 update hashibot_private.commerce_verification_authorizations set revoked_at=coalesce(revoked_at,now()) where id=p_id;
 return jsonb_build_object('state','CONTROLLED_CHECKOUT_REVOKED','authorization_id',p_id);
end$$;
create function public.revoke_commerce_verification_authorization(p_actor uuid,p_id uuid) returns jsonb
language sql security invoker set search_path='' as $$select hashibot_private.revoke_commerce_verification_authorization(p_actor,p_id)$$;

revoke all on function hashibot_private.create_commerce_verification_authorization(uuid,text,text,uuid,integer,bigint,text,integer,uuid),
 public.create_commerce_verification_authorization(uuid,text,text,uuid,integer,bigint,text,integer,uuid),
 hashibot_private.validate_commerce_verification_authorization(uuid,uuid,text,text,uuid,integer,uuid,text),
 public.validate_commerce_verification_authorization(uuid,uuid,text,text,uuid,integer,uuid,text),
 hashibot_private.revoke_commerce_verification_authorization(uuid,uuid),public.revoke_commerce_verification_authorization(uuid,uuid)
 from public,anon,authenticated;
grant execute on function hashibot_private.create_commerce_verification_authorization(uuid,text,text,uuid,integer,bigint,text,integer,uuid),
 public.create_commerce_verification_authorization(uuid,text,text,uuid,integer,bigint,text,integer,uuid),
 hashibot_private.validate_commerce_verification_authorization(uuid,uuid,text,text,uuid,integer,uuid,text),
 public.validate_commerce_verification_authorization(uuid,uuid,text,text,uuid,integer,uuid,text),
 hashibot_private.revoke_commerce_verification_authorization(uuid,uuid),public.revoke_commerce_verification_authorization(uuid,uuid)
 to service_role;
revoke all on function hashibot_private.my_commerce_verification_authorization(uuid),public.my_commerce_verification_authorization(uuid) from public,anon;
grant execute on function hashibot_private.my_commerce_verification_authorization(uuid),public.my_commerce_verification_authorization(uuid) to authenticated;

-- Recheck permission immediately before a native submission/capture. A browser
-- boolean, a stale permission, or an unrelated checkout cannot relax this gate.
create function hashibot_private.is_commerce_verification_checkout(p_checkout uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare c public.commerce_checkout_sessions;g hashibot_private.commerce_verification_authorizations;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED' using errcode='42501';end if;
 select * into c from public.commerce_checkout_sessions where id=p_checkout;
 select * into g from hashibot_private.commerce_verification_authorizations where id=c.verification_authorization_id;
 if g.id is null or c.amount_minor is distinct from g.amount_minor or c.currency is distinct from g.currency
   or c.price_version is distinct from g.price_version or c.billing_interval is distinct from 'fixed_period' then return false;end if;
 return hashibot_private.commerce_verification_valid(g.id,c.customer_id,c.provider,c.product_code,g.price_id,
  g.configuration_revision,c.execution_account_id,c.idempotency_key);
end$$;
revoke all on function hashibot_private.is_commerce_verification_checkout(uuid) from public,anon,authenticated;
grant execute on function hashibot_private.is_commerce_verification_checkout(uuid) to service_role;

create function hashibot_private.claim_controlled_commerce_submission(p_checkout_id uuid,p_customer_id uuid,p_attempt_id uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare c commerce_checkout_sessions;a commerce_payment_attempts;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from commerce_checkout_sessions where id=p_checkout_id and customer_id=p_customer_id for update;
 if not found or c.status not in('CREATED','SLOT_RESERVED') or c.expires_at<=now() then return false;end if;
 if c.verification_authorization_id is not null and not hashibot_private.is_commerce_verification_checkout(c.id) then
  raise exception 'CONTROLLED_CHECKOUT_NOT_AUTHORIZED';
 end if;
 if c.provider='MPESA' then
  select * into a from commerce_payment_attempts where id=p_attempt_id and checkout_session_id=c.id and customer_id=c.customer_id and provider='MPESA' for update;
  if not found or a.provider_state<>'STK_NOT_SENT' then return false;end if;
  update commerce_payment_attempts set provider_state='SUBMISSION_IN_PROGRESS',state='PENDING' where id=a.id;
 end if;
 update commerce_checkout_sessions set status='PROVIDER_PENDING' where id=c.id;return true;
end$$;
create or replace function public.claim_commerce_provider_submission(p_checkout_id uuid,p_customer_id uuid,p_attempt_id uuid default null)
returns boolean language sql security invoker set search_path='' as $$
 select hashibot_private.claim_controlled_commerce_submission(p_checkout_id,p_customer_id,p_attempt_id)
$$;

create function hashibot_private.claim_controlled_paypal_order_work(p_checkout_id uuid,p_customer_id uuid,p_action text,p_lease uuid,p_environment text,p_merchant_id text,p_client_id text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare co commerce_checkout_sessions;cfg commerce_provider_configuration;b commerce_paypal_orders;pr commerce_product_prices;settings jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_action not in('CREATE','CAPTURE') or p_lease is null then raise exception 'PAYPAL_WORK_ACTION_INVALID';end if;
 select * into co from commerce_checkout_sessions where id=p_checkout_id and customer_id=p_customer_id and provider='PAYPAL' for update;
 if co.id is null then raise exception 'PAYPAL_OWNED_CHECKOUT_REQUIRED';end if;
 select * into cfg from commerce_provider_configuration where provider='PAYPAL' for share;
 if cfg.provider is null or cfg.verified_revision is distinct from cfg.revision or not(co.product_code=any(cfg.verified_products)) then raise exception 'PAYPAL_CONFIGURATION_NOT_ENABLED';end if;
 if co.verification_authorization_id is not null then
  if not hashibot_private.is_commerce_verification_checkout(co.id) then raise exception 'CONTROLLED_CHECKOUT_NOT_AUTHORIZED';end if;
 elsif not cfg.enabled then raise exception 'PAYPAL_CONFIGURATION_NOT_ENABLED';end if;
 settings:=load_commerce_provider_configuration('PAYPAL');
 if p_environment is distinct from coalesce(settings->>'PAYPAL_ENVIRONMENT','sandbox') or p_merchant_id is distinct from settings->>'PAYPAL_MERCHANT_ID' or p_client_id is distinct from settings->>'PAYPAL_CLIENT_ID'
  or(p_environment='production' and coalesce(settings->>'PAYPAL_BUSINESS_APPROVED','false')<>'true') then raise exception 'PAYPAL_MERCHANT_CONFIGURATION_MISMATCH';end if;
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
  if(b.capture_started_at is null and co.expires_at<=now()) or b.capture_started_at<=now()-interval '6 hours' then raise exception 'PAYPAL_CAPTURE_WINDOW_CLOSED';end if;
  update commerce_paypal_orders set lease_token=p_lease,lease_until=now()+interval '2 minutes',capture_started_at=coalesce(capture_started_at,now()),state='CAPTURING' where checkout_id=co.id returning * into b;
 end if;
 return jsonb_build_object('claimed',true,'checkout',to_jsonb(co),'binding',to_jsonb(b));
end$$;
create or replace function public.claim_paypal_order_work(p_checkout_id uuid,p_customer_id uuid,p_action text,p_lease uuid,p_environment text,p_merchant_id text,p_client_id text) returns jsonb
language sql security invoker set search_path='' as $$
 select hashibot_private.claim_controlled_paypal_order_work(p_checkout_id,p_customer_id,p_action,p_lease,p_environment,p_merchant_id,p_client_id)
$$;
revoke all on function hashibot_private.claim_controlled_commerce_submission(uuid,uuid,uuid),public.claim_commerce_provider_submission(uuid,uuid,uuid),
 hashibot_private.claim_controlled_paypal_order_work(uuid,uuid,text,uuid,text,text,text),public.claim_paypal_order_work(uuid,uuid,text,uuid,text,text,text)
 from public,anon,authenticated;
grant execute on function hashibot_private.claim_controlled_commerce_submission(uuid,uuid,uuid),public.claim_commerce_provider_submission(uuid,uuid,uuid),
 hashibot_private.claim_controlled_paypal_order_work(uuid,uuid,text,uuid,text,text,text),public.claim_paypal_order_work(uuid,uuid,text,uuid,text,text,text)
 to service_role;

commit;
