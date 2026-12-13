import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';
import {commerceSchema} from './support/commerceSchema.mjs';

const assistedMigration='supabase/migrations/20261213023622_assisted_manual_payment_onboarding.sql';

const customer='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const admin='33333333-3333-4333-8333-333333333333';
const migration='supabase/migrations/20261212204322_manual_mpesa_verified_commerce.sql';
async function fixture({assisted=false}={}) {
 const db=new PGlite();
 await db.exec(accountSchema); await commerceSchema(db);
 const original=await readFile('supabase/migrations/20260927120000_phase_i_commerce_payment_truth.sql','utf8');
 await db.exec(original.match(/create unique index commerce_provider_payment_ref[^;]+;/)[0]);
 const latestProcessor=await readFile('supabase/migrations/20261030182256_execution_commerce_launch.sql','utf8');
 await db.exec(latestProcessor.match(/create or replace function public\.process_canonical_commerce_event\([\s\S]*?\$\$;/)[0]);
 await db.exec(`alter table phase_h_products add active boolean not null default true;
  alter table founding_slot_reservations add checkout_session_id uuid,add created_at timestamptz default now(),add terms_version text;
  alter table telegram_fulfillment_requests add entitlement_version timestamptz;
  create table customer_subscriptions(user_id uuid,product_slug text,access_status text,payment_status text,revoked_at timestamptz,starts_at timestamptz,created_at timestamptz,expires_at timestamptz);
  create function market_sales_readiness() returns jsonb language sql stable as $$select '{"analysis_ready":true,"execution_providers":["BYBIT"]}'::jsonb$$;
  create or replace function is_admin() returns boolean language sql stable security definer set search_path=public,pg_temp as $$select exists(select 1 from profiles where id=auth.uid() and role='admin')$$;
  grant usage on schema public to anon,authenticated;
  alter table auth.users add email text,add email_confirmed_at timestamptz,add is_anonymous boolean default false,add created_at timestamptz default now();
  alter table profiles add full_name text;
  insert into auth.users(id) values('${admin}');
  update auth.users set email=case id when '${customer}' then 'payer@example.test' when '${other}' then 'other@example.test' else 'owner@example.test' end,email_confirmed_at=now();
  insert into profiles(id,role) values('${customer}','user'),('${other}','user'),('${admin}','admin');
  insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,fixed_period_days) values('VIP_SIGNALS','KES',120000,'fixed_period','MPESA',2,7),('VIP_SIGNALS','KES',350000,'fixed_period','MPESA',1,30);`);
 const release=await readFile('supabase/migrations/20261030012342_release1_four_hour_guide_and_manual_vip.sql','utf8');
 await db.exec(release.match(/create table public\.release1_manual_vip_grants\([\s\S]*?\n\);/)[0]);
 for(const name of ['has_product_entitlement','my_release1_customer_subscription']) {
  await db.exec(release.match(new RegExp('create or replace function public\\.'+name+'\\([\\s\\S]*?end\\$\\$;'))[0]);
 }
 await db.exec(await readFile(migration,'utf8'));
 if(assisted)await db.exec(await readFile(assistedMigration,'utf8'));
 const prices=(await db.query('select id,fixed_period_days from commerce_product_prices')).rows;
 const as=async(id,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[id??'',role]);await db.exec(`set role ${role}`);};
 await as(admin);
 assert.equal((await db.query('select manual_mpesa_options(null) value')).rows[0].value.enabled,false,'manual collection starts paused until the owner completes setup');
 assert.equal((await db.query('select set_manual_mpesa_enabled(true) value')).rows[0].value.enabled,true);
 await db.exec('reset role');
 const submit=async(reference='UK12345678',days=7,account=null,priceId)=>{
  const price=priceId??prices.find(p=>p.fixed_period_days===days).id;
  return (await db.query('select submit_manual_mpesa_payment($1,$2,$3,$4,now()-interval \'2 minutes\',$5,$6) value',[price,reference,'Customer Name','0712345678','',account])).rows[0].value;
 };
 const approve=async(id,reference='UK12345678',amount=120000,confirmed=true)=>(await db.query("select review_manual_mpesa_payment($1,'APPROVE',$2,$3,now()-interval '2 minutes','Matched the recipient statement and sender', $4) value",[id,reference,amount,confirmed])).rows[0].value;
 return {db,as,submit,approve,prices};
}

test('a receipt is pending evidence; only the authenticated admin can create canonical paid VIP once',async()=>{
 const {db,as,submit,approve}=await fixture();
 try {
  await db.query("insert into phase_h_entitlements(customer_id,product_code,state,source,valid_from,valid_until) values($1,'VIP_SIGNALS','TRIAL','NOT_CONFIGURED',now(),'2099-01-01')",[customer]);
  await db.query("insert into commerce_subscriptions(customer_id,product_code,provider,status,current_period_start,current_period_end,amount_minor,currency,price_version) values($1,'VIP_SIGNALS','MPESA','ACTIVE',now(),'2099-01-01',120000,'KES',2)",[customer]);
  await as(null,'anon');await assert.rejects(submit(),/permission denied/);
  await as(customer);const request=await submit();assert.equal(request.state,'PENDING');
  assert.equal((await submit()).id,request.id);
  assert.equal((await db.query("select has_product_entitlement($1,'crypto_signal_room',now()) active",[customer])).rows[0].active,false);
  await assert.rejects(approve(request.id),/ADMIN_REQUIRED/);
  await assert.rejects(db.query("update commerce_manual_payments set status='APPROVED' where id=$1",[request.id]),/permission denied/);
  await as(other);assert.equal((await db.query('select * from commerce_manual_payments')).rows.length,0);
  await assert.rejects(submit(),/REFERENCE_ALREADY_SUBMITTED/);
  await as(admin);await assert.rejects(approve(request.id,'UK12345678',100),/MATCHED_RECIPIENT_REFERENCE_AND_AMOUNT_REQUIRED/);
  await assert.rejects(approve(request.id,'UK12345678',120000,false),/MATCHED_RECIPIENT_REFERENCE_AND_AMOUNT_REQUIRED/);
  const approved=await approve(request.id);assert.equal(approved.state,'APPROVED');
  const repeated=await approve(request.id);assert.equal(repeated.reused,true);assert.equal(repeated.payment_id,approved.payment_id);
  await as(customer);
  const projection=(await db.query('select my_release1_customer_subscription() value')).rows[0].value;
  assert.equal(projection.payment_status,'paid');assert.equal(projection.manual_access,false);assert.equal(projection.verified_commerce,true);
  assert.equal(projection.access_status,'active');assert.equal(projection.amount_paid,1200);
  assert.ok(Math.abs((Date.parse(projection.expires_at)-Date.now())/86400000-7)<0.01,'an unverified legacy VIP trial cannot inflate a paid seven-day term');
  await db.exec('reset role');
  await db.query("insert into phase_h_entitlements(customer_id,product_code,state,source,valid_from,valid_until) values($1,'VIP_SIGNALS','SUSPENDED','LEGACY_TRIAL_NOT_VERIFIED',now(),'2099-01-01')",[customer]);
  await as(customer);const mixed=(await db.query('select my_release1_customer_subscription() value')).rows[0].value;
  assert.equal(mixed.id,projection.id);assert.equal(mixed.expires_at,projection.expires_at);assert.equal(mixed.amount_paid,1200);
  await db.exec('reset role');
  const payment=(await db.query('select * from commerce_payment_attempts')).rows[0];
  assert.equal(payment.safe_evidence.verification_method,'ADMIN_MANUAL_MPESA');assert.equal(payment.safe_evidence.provider_api_verified,false);
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from commerce_subscriptions')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from release1_manual_vip_grants')).rows[0].n,0);
  assert.deepEqual((await db.query('select audience from telegram_fulfillment_requests order by audience')).rows.map(x=>x.audience),['VIP_CRYPTO','VIP_FOREX_GOLD']);
  assert.equal((await db.query("select count(*)::int n from commerce_audit_events where event_type='MANUAL_MPESA_PAYMENT_VERIFIED'")).rows[0].n,1);
 } finally {await db.close();}
});

test('manual and Daraja payment identity cannot apply the same receipt twice',async()=>{
 const {db,as,submit,approve}=await fixture();
 try {
  await as(customer);const request=await submit();await as(admin);const approved=await approve(request.id);
  await db.exec('reset role');
  const checkout=(await db.query("insert into commerce_checkout_sessions(customer_id,product_code,provider,currency,amount_minor,price_version,billing_interval,idempotency_key,status,safe_return_url,expires_at) values($1,'VIP_SIGNALS','MPESA','KES',120000,2,'fixed_period','daraja-fixture','ACTION_REQUIRED','/app/billing',now()+interval '1 hour') returning id",[customer])).rows[0].id;
  await assert.rejects(db.query("insert into commerce_payment_attempts(checkout_session_id,customer_id,provider,external_reference,amount_minor,currency,state,idempotency_key) values($1,$2,'MPESA','UK12345678',120000,'KES','SUCCEEDED','concurrent-daraja-fixture')",[checkout,customer]),/commerce_provider_payment_ref/);
  const event={schemaVersion:'phase-i/1',provider:'MPESA',providerEventId:'daraja-event-fixture',providerPaymentId:'UK12345678',checkoutId:checkout,customerReference:customer,productReference:'VIP_SIGNALS',amountMinor:120000,currency:'KES',paymentStatus:'SUCCEEDED',occurredAt:new Date().toISOString(),verified:true,safeEvidence:{sandbox:false,source_lookup_confirmed:true}};
  await db.query("insert into commerce_payment_events(provider,external_event_id,event_type,signature_verified,processing_state,payload_hash,normalized_event) values('MPESA','daraja-event-fixture','stk.callback',true,'RECEIVED','fixture',$1)",[JSON.stringify(event)]);
  const result=(await db.query("select process_canonical_commerce_event('MPESA','daraja-event-fixture') value")).rows[0].value;
  assert.equal(result.state,'DUPLICATE_PAYMENT');assert.equal(result.payment_id,approved.payment_id);
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);
  assert.equal((await db.query('select current_period_end from commerce_subscriptions')).rows[0].current_period_end.toISOString(),new Date(approved.valid_until).toISOString());
 } finally {await db.close();}
});

test('separate verified receipts renew exactly the purchased term and rejection never grants access',async()=>{
 const {db,as,submit,approve}=await fixture();
 try {
  await as(customer);const first=await submit();await as(admin);const a=await approve(first.id);
  await as(customer);const second=await submit('UK22345678',30);await as(admin);const b=await approve(second.id,'UK22345678',350000);
  assert.equal(Math.round((Date.parse(b.valid_until)-Date.parse(a.valid_until))/86400000),30);
  await as(other);const rejected=await submit('UK32345678');await as(admin);
  const rejection=(await db.query("select review_manual_mpesa_payment($1,'REJECT',null,null,null,'Reference was absent from recipient statement',false) value",[rejected.id])).rows[0].value;
  assert.equal(rejection.state,'REJECTED');await assert.rejects(approve(rejected.id,'UK32345678'),/PAYMENT_ALREADY_REVIEWED/);
  await as(other);assert.equal((await db.query("select has_product_entitlement($1,'crypto_signal_room',now()) active",[other])).rows[0].active,false);
  await as(admin);await db.query('select set_manual_mpesa_enabled(false)');await as(other);
  await assert.rejects(submit('UK42345678'),/MANUAL_PAYMENTS_PAUSED/);
 } finally {await db.close();}
});

test('execution manual collection needs a real configured price and exact owned account; approval does not start trading',async()=>{
 const {db,as,submit,approve}=await fixture();
 try {
  const account=crypto.randomUUID(),foreign=crypto.randomUUID();
  await db.query("insert into connected_execution_accounts(id,customer_id,provider,environment,credential_ref,account_id,account_mode,execution_enabled) values($1,$2,'bybit','demo','fixture','owned','PERSONAL',false),($3,$4,'bybit','demo','fixture','foreign','PERSONAL',false)",[account,customer,foreign,other]);
  await as(customer);let options=(await db.query('select manual_mpesa_options($1) value',[account])).rows[0].value;
  assert.equal(options.prices.some(p=>p.product_code==='FOUNDING_AUTO_EXECUTION'),false);
  await assert.rejects(db.query('select manual_mpesa_options($1)',[foreign]),/ACCOUNT_OWNERSHIP_REQUIRED/);
  await db.exec('reset role');
  const price=(await db.query("insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,fixed_period_days) values('FOUNDING_AUTO_EXECUTION','KES',250000,'fixed_period','MPESA',1,30) returning id")).rows[0].id;
  await as(customer);options=(await db.query('select manual_mpesa_options($1) value',[account])).rows[0].value;assert.equal(options.prices.find(p=>p.id===price).amount_minor,250000);
  await assert.rejects(submit('UK52345678',30,null,price),/CURRENT_APPROVED_PRICE_REQUIRED/);
  const request=await submit('UK52345678',30,account,price);await as(admin);await approve(request.id,'UK52345678',250000);
  await db.exec('reset role');
  assert.equal((await db.query('select execution_enabled from connected_execution_accounts where id=$1',[account])).rows[0].execution_enabled,false);
  assert.equal((await db.query('select execution_account_id from execution_entitlement_bindings')).rows[0].execution_account_id,account);
  assert.equal((await db.query("select count(*)::int n from founding_slot_reservations where state='ACTIVE'")).rows[0].n,1);
 } finally {await db.close();}
});

async function assistedRecord(db,price,options={}) {
 const args=['payer@example.test',customer,price,'WA12345678','Customer Name','0712345678','WhatsApp payment intake','@unverified_handle',null];
 for(const [key,index] of Object.entries({email:0,customerId:1,reference:3,contact:7,account:8}))if(key in options)args[index]=options[key];
 return (await db.query("select record_assisted_manual_payment($1,$2,$3,$4,$5,$6,now()-interval '2 minutes',$7,$8,$9) value",args)).rows[0].value;
}

test('assisted lookup and receipt intake require a current administrator and never grant access',async()=>{
 const {db,as,approve,prices}=await fixture({assisted:true});const price=prices.find(p=>p.fixed_period_days===7).id;
 try {
  await as(null,'anon');await assert.rejects(db.query("select admin_manual_customer('payer@example.test')"),/permission denied/);
  await as(customer);await assert.rejects(db.query("select admin_manual_customer('payer@example.test')"),/ADMIN_REQUIRED/);await assert.rejects(assistedRecord(db,price),/ADMIN_REQUIRED/);
  await as(admin);
  const lookup=(await db.query("select admin_manual_customer(' Payer@example.test ') value")).rows[0].value;
  assert.equal(lookup.customer_id,customer);assert.equal(lookup.state,'CONFIRMED');assert.equal(lookup.prices.length,2);
  assert.equal((await db.query("select admin_manual_customer('missing@example.test') value")).rows[0].value.state,'MISSING');
  await assert.rejects(assistedRecord(db,price,{email:'missing@example.test'}),/CUSTOMER_ACCOUNT_NOT_FOUND/);
  await assert.rejects(assistedRecord(db,price,{customerId:other}),/CUSTOMER_IDENTITY_CHANGED/);
  const pending=await assistedRecord(db,price);assert.equal(pending.state,'PENDING');assert.equal((await assistedRecord(db,price)).id,pending.id);
  await assert.rejects(assistedRecord(db,price,{email:'other@example.test',customerId:other}),/REFERENCE_ALREADY_SUBMITTED/);
  const row=(await db.query('select * from commerce_manual_payments where id=$1',[pending.id])).rows[0];
  assert.equal(row.submission_channel,'OWNER_WHATSAPP');assert.equal(row.submitted_by,admin);assert.equal(row.recipient_phone,'0748895235');assert.equal(row.telegram_contact,'@unverified_handle');
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,0);
  await as(admin);await assert.rejects(approve(pending.id,'WA12345678',120000,false),/MATCHED_RECIPIENT_REFERENCE_AND_AMOUNT_REQUIRED/);
  const approved=await approve(pending.id,'WA12345678');assert.equal(approved.state,'APPROVED');
  await as(customer);const projection=(await db.query('select my_release1_customer_subscription() value')).rows[0].value;assert.equal(projection.payment_status,'paid');assert.equal(projection.verified_commerce,true);
  await as(other);assert.equal((await db.query('select count(*)::int n from commerce_manual_payments')).rows[0].n,0);
 } finally {await db.close();}
});

test('unconfirmed account payment approval rolls back all paid records until customer confirms email',async()=>{
 const {db,as,approve,prices}=await fixture({assisted:true});const price=prices.find(p=>p.fixed_period_days===7).id;
 try {
  await db.query('update auth.users set email_confirmed_at=null where id=$1',[customer]);await as(admin);
  assert.equal((await db.query("select admin_manual_customer('payer@example.test') value")).rows[0].value.state,'UNCONFIRMED');
  const pending=await assistedRecord(db,price);
  await assert.rejects(approve(pending.id,'WA12345678'),/CUSTOMER_CONFIRMATION_REQUIRED/);
  await db.exec('reset role');
  for(const table of ['commerce_checkout_sessions','commerce_payment_attempts','commerce_subscriptions','phase_h_entitlements','telegram_fulfillment_requests'])assert.equal((await db.query(`select count(*)::int n from ${table}`)).rows[0].n,0,`${table} rolls back`);
  assert.equal((await db.query('select status from commerce_manual_payments')).rows[0].status,'PENDING');
  await db.query('update auth.users set email_confirmed_at=now() where id=$1',[customer]);await as(admin);assert.equal((await approve(pending.id,'WA12345678')).state,'APPROVED');
 } finally {await db.close();}
});

test('correcting active recipient preserves old claims and permits owner intake of an existing transfer while collection is paused',async()=>{
 const {db,as,submit,prices}=await fixture();
 try {
  await as(customer);const old=await submit();await db.exec('reset role');await db.exec(await readFile(assistedMigration,'utf8'));
  assert.equal((await db.query('select recipient_phone from commerce_manual_payments where id=$1',[old.id])).rows[0].recipient_phone,'0748895225');
  assert.equal((await db.query('select recipient_phone from commerce_manual_payment_settings')).rows[0].recipient_phone,'0748895235');
  await as(admin);await db.query('select set_manual_mpesa_enabled(false)');
  assert.equal((await assistedRecord(db,prices.find(p=>p.fixed_period_days===7).id)).state,'PENDING');
  await as(customer);await assert.rejects(submit('UK82345678'),/MANUAL_PAYMENTS_PAUSED/);
 } finally {await db.close();}
});

test('service invitation reservations are fenced, customer-only, and never create paid authority',async()=>{
 const {db,as}=await fixture({assisted:true});
 try {
  await as(admin);await assert.rejects(db.query('select reserve_assisted_customer_invite($1,$2,$3)',[admin,'new@example.test','New Customer']),/permission denied/);
  await db.exec('reset role');await db.query("select set_config('request.jwt.claim.role','service_role',false)");
  await assert.rejects(db.query('select reserve_assisted_customer_invite($1,$2,$3)',[customer,'new@example.test','New Customer']),/ADMIN_REQUIRED/);
  const call=()=>db.query('select reserve_assisted_customer_invite($1,$2,$3) value',[admin,'New@example.test','New Customer']);
  const first=(await call()).rows[0].value;assert.equal(first.state,'RESERVED');assert.equal((await call()).rows[0].value.state,'INVITATION_PENDING');
  assert.equal((await db.query('select reserve_assisted_customer_invite($1,$2,$3) value',[admin,'payer@example.test','Existing Customer'])).rows[0].value.state,'ALREADY_REGISTERED');
  await assert.rejects(db.query('select complete_assisted_customer_invite($1,$2,true)',[first.invitation_id,admin]),/CUSTOMER_INVITATION_IDENTITY_INVALID/);
  const invited='44444444-4444-4444-8444-444444444444';await db.query('insert into auth.users(id,email) values($1,$2)',[invited,'new@example.test']);await db.query("insert into profiles(id,role) values($1,'user')",[invited]);
  assert.equal((await db.query('select complete_assisted_customer_invite($1,$2,true) value',[first.invitation_id,invited])).rows[0].value.state,'INVITED');
  assert.equal((await db.query('select email_confirmed_at from auth.users where id=$1',[invited])).rows[0].email_confirmed_at,null);
  assert.equal((await db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,0);
  await as(customer);assert.equal((await db.query('select count(*)::int n from assisted_customer_invitations')).rows[0].n,0);
 } finally {await db.close();}
});
