-- Correct the active collection destination without rewriting historical claims.
update public.commerce_manual_payment_settings set recipient_phone='0748895235',updated_at=now() where id=true;

alter table public.commerce_manual_payments
 add column submission_channel text not null default 'CUSTOMER_PORTAL' check(submission_channel in('CUSTOMER_PORTAL','OWNER_WHATSAPP')),
 add column submitted_by uuid references auth.users(id),
 add column telegram_contact text not null default '' check(length(telegram_contact)<=160);
update public.commerce_manual_payments set submitted_by=customer_id where submitted_by is null;

-- A statement approval is atomic with paid access. Unconfirmed emails cannot
-- receive a paid grant, including receipts entered through the customer portal.
create function hashibot_private.require_manual_payment_confirmed_customer() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.status='APPROVED' and (tg_op='INSERT' or old.status<>'APPROVED') and not exists(
  select 1 from auth.users u join profiles p on p.id=u.id
  where u.id=new.customer_id and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
 ) then raise exception 'CUSTOMER_CONFIRMATION_REQUIRED';end if;
 return new;
end$$;
revoke all on function hashibot_private.require_manual_payment_confirmed_customer() from public,anon,authenticated;
create trigger manual_payment_confirmed_customer before insert or update of status on public.commerce_manual_payments
 for each row execute function hashibot_private.require_manual_payment_confirmed_customer();

create function hashibot_private.admin_manual_customer(p_email text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare target auth.users; accounts jsonb; prices jsonb;
begin
 if auth.uid() is null or not exists(select 1 from profiles where id=auth.uid() and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if length(trim(coalesce(p_email,''))) not between 3 and 254 or trim(p_email)!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'CUSTOMER_EMAIL_REQUIRED';end if;
 select * into target from auth.users where lower(email)=lower(trim(p_email)) and not coalesce(is_anonymous,false) order by created_at limit 1;
 if target.id is null then return jsonb_build_object('state','MISSING');end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'label',coalesce(nullif(a.display_label,''),a.account_id),'provider',a.provider) order by a.id),'[]'::jsonb) into accounts
 from connected_execution_accounts a where a.customer_id=target.id;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.product_code,x.fixed_period_days),'[]'::jsonb) into prices from (
  select distinct on(p.product_code,p.fixed_period_days) p.id,p.product_code,p.amount_minor,p.currency,p.fixed_period_days,p.version
  from commerce_product_prices p join phase_h_products product on product.code=p.product_code
  where p.active and product.active and p.provider='MPESA' and p.currency='KES' and p.amount_minor>0 and p.amount_minor%100=0
  and ((p.product_code='VIP_SIGNALS' and p.fixed_period_days in(7,30)) or (p.product_code='FOUNDING_AUTO_EXECUTION' and p.fixed_period_days=30 and exists(
   select 1 from connected_execution_accounts a where a.customer_id=target.id and (market_sales_readiness()->'execution_providers')?upper(a.provider)
  ))) order by p.product_code,p.fixed_period_days,p.version desc
 )x;
 return jsonb_build_object('state',case when target.email_confirmed_at is not null then 'CONFIRMED' else 'UNCONFIRMED' end,
  'customer_id',target.id,'email',target.email,'full_name',(select full_name from profiles where id=target.id),'accounts',accounts,'prices',prices);
end$$;
revoke all on function hashibot_private.admin_manual_customer(text) from public,anon;
grant execute on function hashibot_private.admin_manual_customer(text) to authenticated;
create function public.admin_manual_customer(p_email text) returns jsonb language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.admin_manual_customer(p_email)$$;
revoke all on function public.admin_manual_customer(text) from public,anon;
grant execute on function public.admin_manual_customer(text) to authenticated;

create function hashibot_private.record_assisted_manual_payment(p_email text,p_customer_id uuid,p_price_id uuid,p_receipt_reference text,p_payer_name text,p_payer_phone text,p_paid_at timestamptz,p_note text,p_telegram_contact text,p_execution_account_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=auth.uid(); target jsonb; price commerce_product_prices; cfg commerce_manual_payment_settings; existing commerce_manual_payments; claim commerce_manual_payments;
 ref text:=upper(trim(coalesce(p_receipt_reference,''))); phone text:=regexp_replace(coalesce(p_payer_phone,''),'[^0-9]','','g');
begin
 target:=hashibot_private.admin_manual_customer(p_email);
 if target->>'state'='MISSING' then raise exception 'CUSTOMER_ACCOUNT_NOT_FOUND';end if;
 if p_customer_id is null or p_customer_id::text is distinct from target->>'customer_id' then raise exception 'CUSTOMER_IDENTITY_CHANGED';end if;
 if ref!~'^[A-Z0-9]{8,20}$' then raise exception 'VALID_MPESA_REFERENCE_REQUIRED';end if;
 if phone~'^0[17][0-9]{8}$' then phone:='254'||substr(phone,2);end if;
 if phone!~'^254[17][0-9]{8}$' or length(trim(coalesce(p_payer_name,''))) not between 2 and 100 then raise exception 'PAYER_DETAILS_REQUIRED';end if;
 if p_paid_at is null or p_paid_at>now()+interval '5 minutes' or p_paid_at<now()-interval '30 days' or length(coalesce(p_note,''))>500 then raise exception 'VALID_PAYMENT_DATE_AND_NOTE_REQUIRED';end if;
 if length(coalesce(p_telegram_contact,''))>160 or coalesce(p_telegram_contact,'')~'[[:cntrl:]]' then raise exception 'TELEGRAM_CONTACT_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-customer:'||p_customer_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('manual-payment-ref:'||ref,0));
 select * into existing from commerce_manual_payments where receipt_reference=ref and status in('PENDING','APPROVED');
 if existing.id is not null then
  if existing.customer_id<>p_customer_id or existing.price_id<>p_price_id or existing.execution_account_id is distinct from p_execution_account_id then raise exception 'REFERENCE_ALREADY_SUBMITTED';end if;
  return jsonb_build_object('state',existing.status,'id',existing.id,'public_reference',existing.public_reference,'reused',true);
 end if;
 if exists(select 1 from commerce_payment_attempts where provider='MPESA' and upper(external_reference)=ref) then raise exception 'REFERENCE_ALREADY_RECORDED';end if;
 if (select count(*) from commerce_manual_payments where customer_id=p_customer_id and status='PENDING')>=5 or (select count(*) from commerce_manual_payments where customer_id=p_customer_id and submitted_at>now()-interval '1 day')>=10 then raise exception 'REVIEW_PENDING_CONTACT_SUPPORT';end if;
 select * into cfg from commerce_manual_payment_settings where id=true;
 -- Owner may still record an already-received transfer while new collection is
 -- paused. This creates pending evidence only; price and statement gates remain.
 select * into price from commerce_product_prices where id=p_price_id;
 if not exists(select 1 from jsonb_array_elements(target->'prices') p where p->>'id'=p_price_id::text) then raise exception 'CURRENT_APPROVED_PRICE_REQUIRED';end if;
 if price.product_code='VIP_SIGNALS' and p_execution_account_id is not null or price.product_code='FOUNDING_AUTO_EXECUTION' and p_execution_account_id is null then raise exception 'PRODUCT_ACCOUNT_SCOPE_INVALID';end if;
 if p_execution_account_id is not null and not exists(select 1 from connected_execution_accounts a where a.id=p_execution_account_id and a.customer_id=p_customer_id and (market_sales_readiness()->'execution_providers')?upper(a.provider)) then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 insert into commerce_manual_payments(customer_id,price_id,product_code,execution_account_id,amount_minor,currency,term_days,recipient_phone,receipt_reference,payer_name,payer_phone,claimed_paid_at,customer_note,submission_channel,submitted_by,telegram_contact)
 values(p_customer_id,price.id,price.product_code,p_execution_account_id,price.amount_minor,price.currency,price.fixed_period_days,cfg.recipient_phone,ref,trim(p_payer_name),phone,p_paid_at,trim(coalesce(p_note,'')),'OWNER_WHATSAPP',actor,trim(coalesce(p_telegram_contact,''))) returning * into claim;
 insert into commerce_audit_events(customer_id,actor_id,event_type,safe_metadata) values(p_customer_id,actor,'ASSISTED_MANUAL_MPESA_RECORDED',jsonb_build_object('manual_payment_id',claim.id,'submission_channel','OWNER_WHATSAPP','verified_payment',false,'telegram_identity_verified',false));
 return jsonb_build_object('state','PENDING','id',claim.id,'public_reference',claim.public_reference,'reused',false);
end$$;
revoke all on function hashibot_private.record_assisted_manual_payment(text,uuid,uuid,text,text,text,timestamptz,text,text,uuid) from public,anon;
grant execute on function hashibot_private.record_assisted_manual_payment(text,uuid,uuid,text,text,text,timestamptz,text,text,uuid) to authenticated;
create function public.record_assisted_manual_payment(p_email text,p_customer_id uuid,p_price_id uuid,p_receipt_reference text,p_payer_name text,p_payer_phone text,p_paid_at timestamptz,p_note text,p_telegram_contact text,p_execution_account_id uuid default null) returns jsonb
language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.record_assisted_manual_payment(p_email,p_customer_id,p_price_id,p_receipt_reference,p_payer_name,p_payer_phone,p_paid_at,p_note,p_telegram_contact,p_execution_account_id)$$;
revoke all on function public.record_assisted_manual_payment(text,uuid,uuid,text,text,text,timestamptz,text,text,uuid) from public,anon;
grant execute on function public.record_assisted_manual_payment(text,uuid,uuid,text,text,text,timestamptz,text,text,uuid) to authenticated;

-- Invitation reservations fence concurrent duplicate sends and ambiguous API
-- outcomes. They contain no credentials or invitation tokens.
create table public.assisted_customer_invitations(
 id uuid primary key default gen_random_uuid(),email text not null,full_name text not null,
 actor_id uuid not null references auth.users(id),customer_id uuid references auth.users(id),
 state text not null check(state in('RESERVED','SENT','FAILED')),created_at timestamptz not null default now(),
 completed_at timestamptz,safe_error text
);
create index assisted_customer_invitation_email on public.assisted_customer_invitations(email,created_at desc);
alter table public.assisted_customer_invitations enable row level security;
revoke all on public.assisted_customer_invitations from public,anon,authenticated;
grant select on public.assisted_customer_invitations to authenticated;
create policy admin_invitation_read on public.assisted_customer_invitations for select to authenticated using(public.is_admin());
grant all on public.assisted_customer_invitations to service_role;

create function hashibot_private.reserve_assisted_customer_invite(p_actor uuid,p_email text,p_name text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare target auth.users; receipt uuid; email_value text:=lower(trim(coalesce(p_email,'')));
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if length(email_value) not between 3 and 254 or email_value!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(trim(coalesce(p_name,''))) not between 2 and 100 then raise exception 'CUSTOMER_DETAILS_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-invite-actor:'||p_actor::text,0));
 perform pg_advisory_xact_lock(hashtextextended('customer-invite:'||email_value,0));
 select * into target from auth.users where lower(email)=email_value and not coalesce(is_anonymous,false) order by created_at limit 1;
 if target.id is not null then return jsonb_build_object('state',case when target.email_confirmed_at is not null then 'ALREADY_REGISTERED' else 'AWAITING_CONFIRMATION' end,'customer_id',target.id);end if;
 if exists(select 1 from assisted_customer_invitations where email=email_value and created_at>now()-interval '15 minutes') then return jsonb_build_object('state','INVITATION_PENDING');end if;
 if (select count(*) from assisted_customer_invitations where actor_id=p_actor and created_at>now()-interval '1 hour')>=20 then raise exception 'INVITATION_RATE_LIMIT';end if;
 insert into assisted_customer_invitations(email,full_name,actor_id,state) values(email_value,trim(p_name),p_actor,'RESERVED') returning id into receipt;
 return jsonb_build_object('state','RESERVED','invitation_id',receipt);
end$$;
create function hashibot_private.complete_assisted_customer_invite(p_id uuid,p_customer_id uuid,p_success boolean) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt assisted_customer_invitations;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into receipt from assisted_customer_invitations where id=p_id for update;
 if receipt.id is null then raise exception 'INVITATION_NOT_FOUND';end if;
 if receipt.state<>'RESERVED' then return jsonb_build_object('state',receipt.state);end if;
 if p_success and not exists(select 1 from auth.users u join profiles p on p.id=u.id where u.id=p_customer_id and lower(u.email)=receipt.email and p.role='user') then raise exception 'CUSTOMER_INVITATION_IDENTITY_INVALID';end if;
 update assisted_customer_invitations set state=case when p_success then 'SENT' else 'FAILED' end,customer_id=case when p_success then p_customer_id else null end,completed_at=now(),safe_error=case when p_success then null else 'INVITATION_SERVICE_UNAVAILABLE' end where id=p_id;
 insert into commerce_audit_events(customer_id,actor_id,event_type,safe_metadata) values(case when p_success then p_customer_id else null end,receipt.actor_id,'ASSISTED_CUSTOMER_INVITATION',jsonb_build_object('invitation_id',p_id,'sent',p_success,'paid_access_granted',false));
 return jsonb_build_object('state',case when p_success then 'INVITED' else 'UNAVAILABLE' end);
end$$;
revoke all on function hashibot_private.reserve_assisted_customer_invite(uuid,text,text),hashibot_private.complete_assisted_customer_invite(uuid,uuid,boolean) from public,anon,authenticated;
grant usage on schema hashibot_private to service_role;
grant execute on function hashibot_private.reserve_assisted_customer_invite(uuid,text,text),hashibot_private.complete_assisted_customer_invite(uuid,uuid,boolean) to service_role;
create function public.reserve_assisted_customer_invite(p_actor uuid,p_email text,p_name text) returns jsonb language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.reserve_assisted_customer_invite(p_actor,p_email,p_name)$$;
create function public.complete_assisted_customer_invite(p_id uuid,p_customer_id uuid,p_success boolean) returns jsonb language sql security invoker set search_path=public,pg_temp as $$select hashibot_private.complete_assisted_customer_invite(p_id,p_customer_id,p_success)$$;
revoke all on function public.reserve_assisted_customer_invite(uuid,text,text),public.complete_assisted_customer_invite(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.reserve_assisted_customer_invite(uuid,text,text),public.complete_assisted_customer_invite(uuid,uuid,boolean) to service_role;
