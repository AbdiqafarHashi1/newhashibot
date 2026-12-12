-- Manual collection is a separate, explicitly reviewed payment rail. It never impersonates a Daraja callback.
create schema if not exists hashibot_private;
revoke all on schema hashibot_private from public, anon;
grant usage on schema hashibot_private to authenticated;

create table public.commerce_manual_payment_settings (
 id boolean primary key default true check(id), enabled boolean not null default false,
 recipient_phone text not null check(recipient_phone ~ '^0[17][0-9]{8}$'),
 updated_at timestamptz not null default now(), updated_by uuid references auth.users(id)
);
insert into public.commerce_manual_payment_settings(id,enabled,recipient_phone) values(true,false,'0748895225');
alter table public.commerce_manual_payment_settings enable row level security;
create policy manual_settings_read on public.commerce_manual_payment_settings for select to anon,authenticated using(true);
revoke all on public.commerce_manual_payment_settings from public,anon,authenticated;
grant select on public.commerce_manual_payment_settings to anon,authenticated;
grant all on public.commerce_manual_payment_settings to service_role;

create table public.commerce_manual_payments (
 id uuid primary key default gen_random_uuid(),
 public_reference text not null unique default ('HBM-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))),
 customer_id uuid not null references auth.users(id), price_id uuid not null references public.commerce_product_prices(id),
 product_code text not null references public.phase_h_products(code), execution_account_id uuid references public.connected_execution_accounts(id),
 amount_minor bigint not null check(amount_minor>0), currency text not null check(currency='KES'),
 term_days integer not null check(term_days in(7,30)), recipient_phone text not null,
 receipt_reference text not null check(receipt_reference ~ '^[A-Z0-9]{8,20}$'),
 payer_name text not null check(length(payer_name) between 2 and 100), payer_phone text not null check(payer_phone ~ '^254[17][0-9]{8}$'),
 claimed_paid_at timestamptz not null, customer_note text not null default '' check(length(customer_note)<=500),
 status text not null default 'PENDING' check(status in('PENDING','APPROVED','REJECTED')),
 submitted_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references auth.users(id),
 review_note text, verified_paid_at timestamptz, checkout_id uuid references public.commerce_checkout_sessions(id),
 payment_id uuid references public.commerce_payment_attempts(id), entitlement_id uuid references public.phase_h_entitlements(id),
 check((product_code='VIP_SIGNALS' and execution_account_id is null) or (product_code='FOUNDING_AUTO_EXECUTION' and execution_account_id is not null and term_days=30)),
 check(status<>'APPROVED' or (reviewed_by is not null and verified_paid_at is not null and payment_id is not null and entitlement_id is not null))
);
-- A rejected typo can be resubmitted; a pending or approved receipt cannot be claimed twice.
create unique index manual_mpesa_unique_receipt on public.commerce_manual_payments(receipt_reference) where status in('PENDING','APPROVED');
create index manual_mpesa_customer_history on public.commerce_manual_payments(customer_id,submitted_at desc);
create index manual_mpesa_review_queue on public.commerce_manual_payments(status,submitted_at);
alter table public.commerce_manual_payments enable row level security;
create policy manual_payment_owner_read on public.commerce_manual_payments for select to authenticated
 using(customer_id=(select auth.uid()) or (select public.is_admin()));
revoke all on public.commerce_manual_payments from public,anon,authenticated;
grant select on public.commerce_manual_payments to authenticated;
grant all on public.commerce_manual_payments to service_role;

-- Privileged implementations are outside the exposed API schema. Public wrappers are invokers.
create function hashibot_private.manual_mpesa_options(p_account uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare cfg commerce_manual_payment_settings; prices jsonb; a connected_execution_accounts; execution_ready boolean:=false;
begin
 select * into cfg from commerce_manual_payment_settings where id;
 if p_account is not null then
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED';end if;
  select * into a from connected_execution_accounts where id=p_account and customer_id=auth.uid();
  if a.id is null then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
  execution_ready:=coalesce((market_sales_readiness()->'execution_providers') ? upper(a.provider),false);
 end if;
 select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into prices from (
  select distinct on(p.product_code,p.fixed_period_days) p.id,p.product_code,p.amount_minor,p.currency,p.fixed_period_days,p.version
  from commerce_product_prices p join phase_h_products product on product.code=p.product_code
  where p.active and product.active and p.provider='MPESA' and p.currency='KES' and p.amount_minor>0 and p.amount_minor%100=0
   and ((p.product_code='VIP_SIGNALS' and p.fixed_period_days in(7,30)) or (p.product_code='FOUNDING_AUTO_EXECUTION' and p.fixed_period_days=30 and execution_ready))
  order by p.product_code,p.fixed_period_days,p.version desc
 ) x;
 return jsonb_build_object('enabled',coalesce(cfg.enabled,false),'recipient_phone',cfg.recipient_phone,'prices',prices);
end$$;
revoke all on function hashibot_private.manual_mpesa_options(uuid) from public,anon;
grant usage on schema hashibot_private to anon;
grant execute on function hashibot_private.manual_mpesa_options(uuid) to anon,authenticated;
create function public.manual_mpesa_options(p_execution_account_id uuid default null) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$select hashibot_private.manual_mpesa_options(p_execution_account_id)$$;
revoke all on function public.manual_mpesa_options(uuid) from public;
grant execute on function public.manual_mpesa_options(uuid) to anon,authenticated;

create function hashibot_private.submit_manual_mpesa_payment(p_price uuid,p_receipt text,p_payer_name text,p_payer_phone text,p_paid_at timestamptz,p_note text,p_account uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=auth.uid(); cfg commerce_manual_payment_settings; price commerce_product_prices; prior commerce_manual_payments; receipt text:=upper(trim(p_receipt)); phone text:=regexp_replace(p_payer_phone,'[^0-9]','','g'); result commerce_manual_payments;
begin
 if actor is null or not exists(select 1 from profiles where id=actor) then raise exception 'AUTHENTICATION_REQUIRED';end if;
 if receipt is null or receipt !~ '^[A-Z0-9]{8,20}$' then raise exception 'VALID_MPESA_REFERENCE_REQUIRED';end if;
 if phone like '0%' then phone:='254'||substr(phone,2);end if;
 if phone is null or phone !~ '^254[17][0-9]{8}$' or length(trim(coalesce(p_payer_name,''))) not between 2 and 100 then raise exception 'PAYER_DETAILS_REQUIRED';end if;
 if p_paid_at is null or p_paid_at>now()+interval '5 minutes' or p_paid_at<now()-interval '30 days' or length(coalesce(p_note,''))>500 then raise exception 'VALID_PAYMENT_DATE_AND_NOTE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-customer:'||actor::text,0));
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-ref:'||receipt,0));
 select * into prior from commerce_manual_payments where receipt_reference=receipt and status in('PENDING','APPROVED');
 if prior.id is not null then
  if prior.customer_id<>actor or prior.price_id<>p_price or prior.execution_account_id is distinct from p_account then raise exception 'REFERENCE_ALREADY_SUBMITTED';end if;
  return jsonb_build_object('state',prior.status,'id',prior.id,'public_reference',prior.public_reference,'reused',true);
 end if;
 if exists(select 1 from commerce_payment_attempts where provider='MPESA' and upper(external_reference)=receipt) then raise exception 'REFERENCE_ALREADY_RECORDED';end if;
 if (select count(*) from commerce_manual_payments where customer_id=actor and status='PENDING')>=5 or (select count(*) from commerce_manual_payments where customer_id=actor and submitted_at>now()-interval '1 day')>=10 then raise exception 'REVIEW_PENDING_CONTACT_SUPPORT';end if;
 select * into cfg from commerce_manual_payment_settings where id;
 if cfg.enabled is distinct from true then raise exception 'MANUAL_PAYMENTS_PAUSED';end if;
 select * into price from commerce_product_prices where id=p_price and active and provider='MPESA' and currency='KES' and amount_minor>0 and amount_minor%100=0;
 if price.id is null or not exists(select 1 from jsonb_array_elements(hashibot_private.manual_mpesa_options(p_account)->'prices') item where item->>'id'=p_price::text) then raise exception 'CURRENT_APPROVED_PRICE_REQUIRED';end if;
 if (price.product_code='VIP_SIGNALS' and p_account is not null) or (price.product_code='FOUNDING_AUTO_EXECUTION' and p_account is null) then raise exception 'PRODUCT_ACCOUNT_SCOPE_INVALID';end if;
 insert into commerce_manual_payments(customer_id,price_id,product_code,execution_account_id,amount_minor,currency,term_days,recipient_phone,receipt_reference,payer_name,payer_phone,claimed_paid_at,customer_note)
 values(actor,price.id,price.product_code,p_account,price.amount_minor,'KES',price.fixed_period_days,cfg.recipient_phone,receipt,trim(p_payer_name),phone,p_paid_at,trim(coalesce(p_note,''))) returning * into result;
 insert into commerce_audit_events(customer_id,actor_id,event_type,safe_metadata) values(actor,actor,'MANUAL_MPESA_SUBMITTED',jsonb_build_object('manual_payment_id',result.id,'public_reference',result.public_reference,'product_code',price.product_code,'amount_minor',price.amount_minor,'verified_payment',false));
 return jsonb_build_object('state','PENDING','id',result.id,'public_reference',result.public_reference,'reused',false);
end$$;
revoke all on function hashibot_private.submit_manual_mpesa_payment(uuid,text,text,text,timestamptz,text,uuid) from public,anon;
grant execute on function hashibot_private.submit_manual_mpesa_payment(uuid,text,text,text,timestamptz,text,uuid) to authenticated;
create function public.submit_manual_mpesa_payment(p_price_id uuid,p_receipt_reference text,p_payer_name text,p_payer_phone text,p_paid_at timestamptz,p_note text default '',p_execution_account_id uuid default null) returns jsonb
language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.submit_manual_mpesa_payment(p_price_id,p_receipt_reference,p_payer_name,p_payer_phone,p_paid_at,p_note,p_execution_account_id)$$;
revoke all on function public.submit_manual_mpesa_payment(uuid,text,text,text,timestamptz,text,uuid) from public,anon;
grant execute on function public.submit_manual_mpesa_payment(uuid,text,text,text,timestamptz,text,uuid) to authenticated;

create function hashibot_private.review_manual_mpesa_payment(p_id uuid,p_decision text,p_reference text,p_amount_minor bigint,p_paid_at timestamptz,p_note text,p_recipient_confirmed boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=auth.uid(); claim commerce_manual_payments; price commerce_product_prices; co commerce_checkout_sessions; pay commerce_payment_attempts; sub commerce_subscriptions; ent phase_h_entitlements; slot founding_slot_reservations; period_start timestamptz; period_end timestamptz; slot_number integer; audience text;
begin
 if actor is null or not exists(select 1 from profiles where id=actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if p_decision not in('APPROVE','REJECT') or p_decision is null or length(trim(coalesce(p_note,''))) not between 10 and 500 then raise exception 'REVIEW_DECISION_AND_REASON_REQUIRED';end if;
 select * into claim from commerce_manual_payments where id=p_id for update;
 if claim.id is null then raise exception 'PAYMENT_REQUEST_NOT_FOUND';end if;
 if claim.status<>'PENDING' then
  if (claim.status='APPROVED' and p_decision='APPROVE') or (claim.status='REJECTED' and p_decision='REJECT') then return jsonb_build_object('state',claim.status,'public_reference',claim.public_reference,'payment_id',claim.payment_id,'entitlement_id',claim.entitlement_id,'reused',true);end if;
  raise exception 'PAYMENT_ALREADY_REVIEWED';
 end if;
 if p_decision='REJECT' then
  update commerce_manual_payments set status='REJECTED',reviewed_by=actor,reviewed_at=now(),review_note=trim(p_note) where id=claim.id;
  insert into commerce_audit_events(customer_id,actor_id,event_type,safe_metadata) values(claim.customer_id,actor,'MANUAL_MPESA_REJECTED',jsonb_build_object('manual_payment_id',claim.id,'reason',trim(p_note),'verified_payment',false));
  return jsonb_build_object('state','REJECTED','public_reference',claim.public_reference);
 end if;
 if p_recipient_confirmed is distinct from true or upper(trim(coalesce(p_reference,'')))<>claim.receipt_reference or p_amount_minor is distinct from claim.amount_minor then raise exception 'MATCHED_RECIPIENT_REFERENCE_AND_AMOUNT_REQUIRED';end if;
 if p_paid_at is null or p_paid_at>now()+interval '5 minutes' or p_paid_at<claim.submitted_at-interval '30 days' then raise exception 'VERIFIED_PAYMENT_DATE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-customer:'||claim.customer_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-ref:'||claim.receipt_reference,0));
 if exists(select 1 from commerce_payment_attempts where provider='MPESA' and upper(external_reference)=claim.receipt_reference) then raise exception 'REFERENCE_ALREADY_RECORDED';end if;
 select * into price from commerce_product_prices where id=claim.price_id;
 if price.id is null or price.product_code<>claim.product_code or price.amount_minor<>claim.amount_minor or price.currency<>'KES' or price.provider<>'MPESA' or price.fixed_period_days<>claim.term_days then raise exception 'PAYMENT_PRICE_LINEAGE_INVALID';end if;
 if claim.execution_account_id is not null and not exists(select 1 from connected_execution_accounts where id=claim.execution_account_id and customer_id=claim.customer_id for update) then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 select * into sub from commerce_subscriptions where customer_id=claim.customer_id and product_code=claim.product_code and provider='MPESA' and execution_account_id is not distinct from claim.execution_account_id and status not in('CANCELLED','EXPIRED','REFUNDED') order by current_period_end desc nulls last limit 1 for update;
 select e.* into ent from phase_h_entitlements e where e.customer_id=claim.customer_id and e.product_code=claim.product_code and e.execution_account_id is not distinct from claim.execution_account_id
 order by (e.state in('ACTIVE','GRACE') and e.revoked_at is null and e.valid_from<=now() and e.valid_until>now() and (
  exists(select 1 from commerce_payment_attempts previous where previous.id=e.source_payment_id and previous.customer_id=claim.customer_id and previous.state='SUCCEEDED' and previous.safe_evidence->>'sandbox'='false')
  or (e.source='OWNER_MANUAL_30D' and exists(select 1 from release1_manual_vip_grants g where g.entitlement_id=e.id and g.customer_id=claim.customer_id and g.revoked_at is null and g.granted_at<=now() and g.valid_until>now()))
 )) desc nulls last,e.valid_until desc nulls last,e.created_at desc limit 1 for update;
 -- Paid time starts at approval (or after an existing current grant), never while the receipt waits for review.
 period_start:=now();
 period_end:=greatest(now(),case when sub.status in('ACTIVE','GRACE','CANCEL_AT_PERIOD_END') and exists(
  select 1 from commerce_payment_attempts previous where previous.id=sub.last_verified_payment_id and previous.customer_id=claim.customer_id and previous.state='SUCCEEDED' and previous.safe_evidence->>'sandbox'='false'
 ) then sub.current_period_end end,
  case when ent.state in('ACTIVE','GRACE') and ent.revoked_at is null and ent.valid_from<=now() and (
   exists(select 1 from commerce_payment_attempts previous where previous.id=ent.source_payment_id and previous.customer_id=claim.customer_id and previous.state='SUCCEEDED' and previous.safe_evidence->>'sandbox'='false')
   or (ent.source='OWNER_MANUAL_30D' and exists(select 1 from release1_manual_vip_grants g where g.entitlement_id=ent.id and g.customer_id=claim.customer_id and g.revoked_at is null and g.granted_at<=now() and g.valid_until>now()))
  ) then ent.valid_until end)+make_interval(days=>claim.term_days);
 insert into commerce_checkout_sessions(customer_id,product_code,provider,currency,amount_minor,price_version,billing_interval,execution_account_id,idempotency_key,status,safe_return_url,expires_at,completed_at)
 values(claim.customer_id,claim.product_code,'MPESA','KES',claim.amount_minor,price.version,price.billing_interval,claim.execution_account_id,'manual:'||claim.id,'COMPLETED','/app/billing',now(),now()) returning * into co;
 insert into commerce_payment_attempts(checkout_session_id,customer_id,provider,external_reference,amount_minor,currency,provider_state,state,confirmed_at,safe_evidence,idempotency_key,access_applied_at)
 values(co.id,claim.customer_id,'MPESA',claim.receipt_reference,claim.amount_minor,'KES','MANUALLY_VERIFIED','SUCCEEDED',p_paid_at,jsonb_build_object('sandbox',false,'verification_method','ADMIN_MANUAL_MPESA','manual_payment_id',claim.id,'verified_by',actor,'verified_at',now(),'recipient_phone',claim.recipient_phone,'provider_api_verified',false),'manual:'||claim.id,now()) returning * into pay;
 if claim.product_code='FOUNDING_AUTO_EXECUTION' then
  perform pg_advisory_xact_lock(hashtext('FOUNDING_AUTO_EXECUTION'));
  select * into slot from founding_slot_reservations where customer_id=claim.customer_id and execution_account_id=claim.execution_account_id and state='ACTIVE' limit 1 for update;
  if slot.id is null then
   update founding_slot_reservations set state='EXPIRED',released_at=now() where state='RESERVED' and expires_at<=now();
   select n into slot_number from generate_series(1,30) n where not exists(select 1 from founding_slot_reservations f where f.slot_number=n and f.state in('RESERVED','ACTIVE')) order by n limit 1;
   if slot_number is null then raise exception 'EXECUTION_CAPACITY_REVIEW_REQUIRED';end if;
   insert into founding_slot_reservations(customer_id,execution_account_id,slot_number,state,terms_version,checkout_session_id,activated_at) values(claim.customer_id,claim.execution_account_id,slot_number,'ACTIVE','2026.09',co.id,now()) returning * into slot;
  end if;
  update commerce_checkout_sessions set founding_reservation_id=slot.id where id=co.id;
 end if;
 if sub.id is null then
  insert into commerce_subscriptions(customer_id,product_code,provider,execution_account_id,status,current_period_start,current_period_end,amount_minor,currency,price_version,last_verified_payment_id,next_expected_payment,entitlement_state)
  values(claim.customer_id,claim.product_code,'MPESA',claim.execution_account_id,'ACTIVE',period_start,period_end,claim.amount_minor,'KES',price.version,pay.id,period_end,'ACTIVE') returning * into sub;
 else
  update commerce_subscriptions set status='ACTIVE',current_period_end=period_end,grace_end=null,cancel_at_period_end=false,amount_minor=claim.amount_minor,currency='KES',price_version=price.version,renewal_count=renewal_count+1,last_verified_payment_id=pay.id,next_expected_payment=period_end,entitlement_state='ACTIVE' where id=sub.id returning * into sub;
 end if;
 if ent.id is null then
  insert into phase_h_entitlements(customer_id,product_code,state,source,external_reference,valid_from,valid_until,account_limit,feature_permissions,source_subscription_id,source_payment_id,execution_account_id,founding_reservation_id,granted_at,grant_reason,commercial_version)
  values(claim.customer_id,claim.product_code,'ACTIVE','VERIFIED_MANUAL_MPESA',claim.receipt_reference,period_start,period_end,case when claim.execution_account_id is null then 0 else 1 end,case when claim.product_code='VIP_SIGNALS' then '{"vip_signals":true}'::jsonb else '{"execution":true}'::jsonb end,sub.id,pay.id,claim.execution_account_id,slot.id,now(),'ADMIN_VERIFIED_PAYMENT','phase-i/1') returning * into ent;
 else
  update phase_h_entitlements set state='ACTIVE',source='VERIFIED_MANUAL_MPESA',external_reference=claim.receipt_reference,valid_from=least(coalesce(valid_from,period_start),period_start),valid_until=period_end,source_subscription_id=sub.id,source_payment_id=pay.id,founding_reservation_id=coalesce(slot.id,founding_reservation_id),revoked_at=null,revoke_reason=null,grant_reason='ADMIN_VERIFIED_PAYMENT',updated_at=now() where id=ent.id returning * into ent;
 end if;
 if claim.execution_account_id is not null then
  insert into execution_entitlement_bindings(customer_id,entitlement_id,execution_account_id,founding_reservation_id,state,activated_at) values(claim.customer_id,ent.id,claim.execution_account_id,slot.id,'ACTIVE',now())
  on conflict(execution_account_id) do update set entitlement_id=excluded.entitlement_id,founding_reservation_id=excluded.founding_reservation_id,state='ACTIVE',revoked_at=null where execution_entitlement_bindings.customer_id=excluded.customer_id;
  update founding_slot_reservations set entitlement_id=ent.id where id=slot.id;
 end if;
 foreach audience in array (case when claim.product_code='VIP_SIGNALS' then array['VIP_CRYPTO','VIP_FOREX_GOLD'] else array['EXECUTION_CUSTOMER'] end) loop
  insert into telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key,entitlement_version) values(claim.customer_id,ent.id,claim.product_code,audience,'ADD','manual-payment:'||claim.id||':'||audience,ent.updated_at) on conflict(idempotency_key) do nothing;
 end loop;
 update commerce_manual_payments set status='APPROVED',reviewed_by=actor,reviewed_at=now(),review_note=trim(p_note),verified_paid_at=p_paid_at,checkout_id=co.id,payment_id=pay.id,entitlement_id=ent.id where id=claim.id;
 insert into commerce_audit_events(customer_id,actor_id,event_type,checkout_session_id,payment_id,safe_metadata) values(claim.customer_id,actor,'MANUAL_MPESA_PAYMENT_VERIFIED',co.id,pay.id,jsonb_build_object('manual_payment_id',claim.id,'public_reference',claim.public_reference,'entitlement_id',ent.id,'valid_until',period_end,'reason',trim(p_note),'verification_method','ADMIN_MANUAL_MPESA','provider_api_verified',false));
 return jsonb_build_object('state','APPROVED','public_reference',claim.public_reference,'payment_id',pay.id,'entitlement_id',ent.id,'valid_until',period_end,'reused',false);
end$$;
revoke all on function hashibot_private.review_manual_mpesa_payment(uuid,text,text,bigint,timestamptz,text,boolean) from public,anon;
grant execute on function hashibot_private.review_manual_mpesa_payment(uuid,text,text,bigint,timestamptz,text,boolean) to authenticated;
create function public.review_manual_mpesa_payment(p_request_id uuid,p_decision text,p_receipt_reference text,p_amount_minor bigint,p_paid_at timestamptz,p_note text,p_recipient_confirmed boolean default false) returns jsonb
language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.review_manual_mpesa_payment(p_request_id,p_decision,p_receipt_reference,p_amount_minor,p_paid_at,p_note,p_recipient_confirmed)$$;
revoke all on function public.review_manual_mpesa_payment(uuid,text,text,bigint,timestamptz,text,boolean) from public,anon;
grant execute on function public.review_manual_mpesa_payment(uuid,text,text,bigint,timestamptz,text,boolean) to authenticated;

create function hashibot_private.set_manual_mpesa_enabled(p_enabled boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$begin
 if auth.uid() is null or not exists(select 1 from profiles where id=auth.uid() and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is null then raise exception 'ENABLED_STATE_REQUIRED';end if;
 update commerce_manual_payment_settings set enabled=p_enabled,updated_at=now(),updated_by=auth.uid() where id;
 insert into commerce_audit_events(actor_id,event_type,safe_metadata) values(auth.uid(),'MANUAL_MPESA_COLLECTION_UPDATED',jsonb_build_object('enabled',p_enabled));
 return jsonb_build_object('enabled',p_enabled);
end$$;
revoke all on function hashibot_private.set_manual_mpesa_enabled(boolean) from public,anon;
grant execute on function hashibot_private.set_manual_mpesa_enabled(boolean) to authenticated;
create function public.set_manual_mpesa_enabled(p_enabled boolean) returns jsonb language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.set_manual_mpesa_enabled(p_enabled)$$;
revoke all on function public.set_manual_mpesa_enabled(boolean) from public,anon;
grant execute on function public.set_manual_mpesa_enabled(boolean) to authenticated;

-- A legacy trial must never lend its expiry to a different, verified payment.
-- Project one entitlement and its own evidence, rather than validating any row
-- while displaying the longest raw entitlement belonging to that customer.
create function hashibot_private.my_release1_customer_subscription() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare e phase_h_entitlements;p commerce_payment_attempts;g release1_manual_vip_grants;paid boolean;courtesy boolean;active boolean;expiry timestamptz;
begin
 if auth.uid() is null then return null;end if;
 select candidate.* into e from phase_h_entitlements candidate
 left join commerce_payment_attempts payment on payment.id=candidate.source_payment_id and payment.customer_id=candidate.customer_id
 left join release1_manual_vip_grants grant_record on grant_record.entitlement_id=candidate.id and grant_record.customer_id=candidate.customer_id
 where candidate.customer_id=auth.uid() and candidate.product_code='VIP_SIGNALS'
 order by (candidate.state in('ACTIVE','GRACE') and candidate.revoked_at is null and candidate.valid_from<=now() and candidate.valid_until>now() and (
  (candidate.source<>'OWNER_MANUAL_30D' and payment.state='SUCCEEDED' and payment.safe_evidence->>'sandbox'='false') or
  (candidate.source='OWNER_MANUAL_30D' and grant_record.revoked_at is null and grant_record.granted_at<=now() and grant_record.valid_until>now())
 )) desc nulls last,
 ((payment.state='SUCCEEDED' and payment.safe_evidence->>'sandbox'='false') or (candidate.source='OWNER_MANUAL_30D' and grant_record.id is not null and grant_record.revoked_at is null)) desc nulls last,
 candidate.valid_until desc nulls last,candidate.created_at desc limit 1;
 if e.id is null then return null;end if;
 select * into p from commerce_payment_attempts where id=e.source_payment_id and customer_id=e.customer_id;
 select * into g from release1_manual_vip_grants where entitlement_id=e.id and customer_id=e.customer_id;
 paid:=coalesce(e.source<>'OWNER_MANUAL_30D' and p.state='SUCCEEDED' and p.safe_evidence->>'sandbox'='false',false);
 courtesy:=coalesce(e.source='OWNER_MANUAL_30D' and g.id is not null and g.revoked_at is null and g.granted_at<=now(),false);
 expiry:=case when courtesy then least(e.valid_until,g.valid_until) else e.valid_until end;
 active:=coalesce(e.state in('ACTIVE','GRACE') and e.revoked_at is null and e.valid_from<=now() and expiry>now() and (paid or courtesy),false);
 return jsonb_build_object('id',e.id,'user_id',e.customer_id,'package_name','VIP Signals','product_slug','crypto_signal_room','package_id',null,
  'access_status',case when active then 'active' when expiry<=now() then 'expired' else 'suspended' end,
  'payment_status',case when courtesy then 'manual_access' when paid then 'paid' else 'pending' end,
  'amount_paid',case when paid then p.amount_minor/100.0 else null end,'currency',case when paid then p.currency else null end,
  'payment_method',case when paid then p.provider else e.source end,'starts_at',e.valid_from,'expires_at',expiry,'created_at',e.created_at,'updated_at',e.updated_at,
  'verified_commerce',paid,'manual_access',courtesy);
end$$;
revoke all on function hashibot_private.my_release1_customer_subscription() from public,anon;
grant execute on function hashibot_private.my_release1_customer_subscription() to authenticated;
create or replace function public.my_release1_customer_subscription() returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$select hashibot_private.my_release1_customer_subscription()$$;
revoke all on function public.my_release1_customer_subscription() from public,anon;
grant execute on function public.my_release1_customer_subscription() to authenticated;
