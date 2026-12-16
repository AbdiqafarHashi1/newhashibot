import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {paypalDatabase,PAYPAL_OWNER as OWNER,PAYPAL_OTHER as CUSTOMER} from './support/paypalDatabase.mjs';

const BEIRUT='33333333-3333-4333-8333-333333333333';

async function fixture(){
 const f=await paypalDatabase(),{db}=f;
 await db.exec(`create schema hashibot_private;grant usage on schema hashibot_private to authenticated;
  alter table auth.users add email text,add email_confirmed_at timestamptz,add deleted_at timestamptz,add banned_until timestamptz;
  update auth.users set email=case when id='${OWNER}' then 'owner@example.test' else 'fresh@example.test' end,email_confirmed_at=now();
  insert into auth.users(id,email,email_confirmed_at) values('${BEIRUT}','beirut@example.test',now());
  create table public.hashibot_profiles(id uuid primary key,role text);
  insert into public.hashibot_profiles values('${OWNER}','admin'),('${CUSTOMER}','user');
  alter table phase_h_products add active boolean not null default true;
 `);
 await f.configure();
 await db.query("select save_commerce_provider_configuration($1,'MPESA',$2)",[OWNER,JSON.stringify({DARAJA_CONSUMER_KEY:'fixture',DARAJA_CONSUMER_SECRET:'fixture',DARAJA_SHORT_CODE:'123456',DARAJA_PASSKEY:'fixture',DARAJA_ENVIRONMENT:'production'})]);
 await db.query("select control_commerce_provider_configuration($1,'MPESA',1,'VERIFIED',array['VIP_SIGNALS','FOUNDING_AUTO_EXECUTION'])",[OWNER]);
 await db.exec(`update commerce_provider_configuration set enabled=false;update commerce_product_prices set configured=false;
  insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values
  ('VIP_SIGNALS','KES',120000,'fixed_period','MPESA',1,false,7),('FOUNDING_AUTO_EXECUTION','KES',250000,'fixed_period','MPESA',1,false,30);`);
 const files=(await readdir('supabase/migrations')).filter(n=>n.endsWith('_controlled_commerce_verification.sql'));
 assert.equal(files.length,1);await db.exec(await readFile(`supabase/migrations/${files[0]}`,'utf8'));
 const price=async(provider='MPESA',product='VIP_SIGNALS')=>(await db.query('select * from commerce_product_prices where provider=$1 and product_code=$2 and active',[provider,product])).rows[0];
 const authorize=async({actor=OWNER,email='fresh@example.test',provider='MPESA',product='VIP_SIGNALS',account=null,patch={}}={})=>{
  const p=await price(provider,product),a={actor,email,provider,price:p?.id,revision:1,amount:p?.amount_minor,currency:p?.currency,days:p?.fixed_period_days,account,...patch};
  const result=(await db.query('select create_commerce_verification_authorization($1,$2,$3,$4,$5,$6,$7,$8,$9) value',[a.actor,a.email,a.provider,a.price,a.revision,a.amount,a.currency,a.days,a.account])).rows[0].value;
  return (await db.query('select * from hashibot_private.commerce_verification_authorizations where id=$1',[result.authorization_id])).rows[0];
 };
 const validate=async(g,patch={})=>{
  const a={id:g.id,customer:g.customer_id,provider:g.provider,product:g.product_code,price:g.price_id,revision:g.configuration_revision,account:g.execution_account_id,key:g.idempotency_key,...patch};
  return (await db.query('select validate_commerce_verification_authorization($1,$2,$3,$4,$5,$6,$7,$8) value',[a.id,a.customer,a.provider,a.product,a.price,a.revision,a.account,a.key])).rows[0].value;
 };
 const checkout=async(g)=>{
  return (await db.query(`insert into commerce_checkout_sessions(customer_id,product_code,provider,currency,amount_minor,price_version,billing_interval,
   execution_account_id,idempotency_key,status,safe_return_url,expires_at,verification_authorization_id)
   values($1,$2,$3,$4,$5,$6,'fixed_period',$7,$8,'CREATED','https://hashibot.app/payment/result',least(now()+interval '15 minutes',$9),$10) returning *`,
   [g.customer_id,g.product_code,g.provider,g.currency,g.amount_minor,g.price_version,g.execution_account_id,g.idempotency_key,g.expires_at,g.id])).rows[0];
 };
 const paused=async()=>{
  assert.equal((await db.query('select count(*)::int n from commerce_provider_configuration where enabled')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from commerce_product_prices where configured')).rows[0].n,0);
 };
 return {...f,price,authorize,validate,controlledCheckout:checkout,paused};
}

test('only a confirmed HashiBot admin can authorize an enrolled confirmed customer, and permission grants no access',async()=>{
 const f=await fixture();try{
  await assert.rejects(f.authorize({actor:CUSTOMER}),/CONFIRMED_HASHIBOT_ADMIN_REQUIRED/);
  await assert.rejects(f.authorize({email:'beirut@example.test'}),/CONFIRMED_HASHIBOT_CUSTOMER_REQUIRED/);
  await f.db.query('update auth.users set email_confirmed_at=null where id=$1',[CUSTOMER]);
  await assert.rejects(f.authorize(),/CONFIRMED_HASHIBOT_CUSTOMER_REQUIRED/);
  await f.db.query('update auth.users set email_confirmed_at=now() where id=$1',[CUSTOMER]);
  const g=await f.authorize();assert.equal((await f.validate(g)).authorized,true);
  for(const table of ['commerce_payment_attempts','commerce_subscriptions','phase_h_entitlements','telegram_fulfillment_requests'])assert.equal((await f.db.query(`select count(*)::int n from ${table}`)).rows[0].n,0);
  await f.paused();
  await f.db.exec("set role authenticated;select set_config('request.jwt.claim.role','authenticated',false)");
  await assert.rejects(f.db.query('select validate_commerce_verification_authorization($1,$2,$3,$4,$5,$6,$7,$8)',[g.id,CUSTOMER,g.provider,g.product_code,g.price_id,1,null,g.idempotency_key]),/permission denied/);
  await assert.rejects(f.db.query('select * from hashibot_private.commerce_verification_authorizations'),/permission denied/);
 }finally{await f.db.close();}
});

test('authorization is exact to customer, provider, product, price, amount, revision, account and one attempt',async()=>{
 const f=await fixture();try{
  for(const patch of [{revision:2},{amount:120001},{currency:'USD'},{days:30},{provider:'PAYPAL'}])await assert.rejects(f.authorize({patch}),/VERIFIED_PROVIDER|EXACT_APPROVED/);
  const g=await f.authorize();
  for(const patch of [{customer:OWNER},{provider:'PAYPAL'},{product:'FOUNDING_AUTO_EXECUTION'},{price:crypto.randomUUID()},{revision:2},{account:crypto.randomUUID()},{key:'new-payment-key'}])await assert.rejects(f.validate(g,patch),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await f.db.query('update commerce_product_prices set amount_minor=amount_minor+100 where id=$1',[g.price_id]);
  await assert.rejects(f.validate(g),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await f.db.query('update commerce_product_prices set amount_minor=amount_minor-100 where id=$1',[g.price_id]);
  await f.controlledCheckout(g);
  await assert.rejects(f.controlledCheckout({...g,idempotency_key:'changed-after-permission'}),/commerce_one_checkout_per_verification/);
  await assert.rejects(f.authorize(),/EXISTING_CHECKOUT_REQUIRES_REVIEW/);
  await f.paused();
 }finally{await f.db.close();}
});

test('expired, revoked, reconfigured, publicly enabled or unenrolled permissions cannot start collection',async()=>{
 const f=await fixture();try{
  const g=await f.authorize();
  await f.db.query("update hashibot_private.commerce_verification_authorizations set created_at=now()-interval '31 minutes',expires_at=now()-interval '1 minute' where id=$1",[g.id]);
  await assert.rejects(f.validate(g),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  const next=await f.authorize();
  await f.db.query('select revoke_commerce_verification_authorization($1,$2)',[OWNER,next.id]);
  await assert.rejects(f.validate(next),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  const current=await f.authorize();
  await f.db.exec("update commerce_provider_configuration set revision=2 where provider='MPESA'");
  await assert.rejects(f.validate(current),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await f.db.exec("update commerce_provider_configuration set revision=1,enabled=true where provider='MPESA'");
  await assert.rejects(f.validate(current),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await assert.rejects(f.authorize(),/PUBLIC_COLLECTION_PAUSED_REQUIRED/);
  await f.db.exec("update commerce_provider_configuration set enabled=false where provider='MPESA'");
  await f.db.query('delete from hashibot_profiles where id=$1',[CUSTOMER]);
  await assert.rejects(f.validate(current),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await f.paused();
 }finally{await f.db.close();}
});

test('the customer link exposes only its named authorization and recovers the original checkout',async()=>{
 const f=await fixture();try{
  const g=await f.authorize();
  await f.db.exec(`set role authenticated;select set_config('request.jwt.claim.role','authenticated',false);select set_config('request.jwt.claim.sub','${OWNER}',false)`);
  assert.equal((await f.db.query('select my_commerce_verification_authorization($1) value',[g.id])).rows[0].value,null);
  await f.db.exec(`select set_config('request.jwt.claim.sub','${CUSTOMER}',false)`);
  const own=(await f.db.query('select my_commerce_verification_authorization($1) value',[g.id])).rows[0].value;
  assert.equal(own.authorization_id,g.id);assert.equal(own.idempotency_key,g.idempotency_key);assert.equal(own.environment,'production');
  await f.db.exec("reset role;select set_config('request.jwt.claim.role','service_role',false)");
  const co=await f.controlledCheckout(g);
  await f.db.exec(`set role authenticated;select set_config('request.jwt.claim.role','authenticated',false);select set_config('request.jwt.claim.sub','${CUSTOMER}',false)`);
  assert.deepEqual((await f.db.query('select my_commerce_verification_authorization($1) value',[g.id])).rows[0].value,{checkout_id:co.id});
 }finally{await f.db.close();}
});

test('M-Pesa rechecks the authorization immediately before submission and records payment through the normal entitlement processor',async()=>{
 const f=await fixture();try{
  const g=await f.authorize(),co=await f.controlledCheckout(g);
  const attempt=(await f.db.query(`insert into commerce_payment_attempts(checkout_session_id,customer_id,provider,amount_minor,currency,provider_state,state,idempotency_key)
   values($1,$2,'MPESA',120000,'KES','STK_NOT_SENT','CREATED',$3) returning id`,[co.id,CUSTOMER,g.idempotency_key+'.mpesa'])).rows[0].id;
  await f.db.query('select revoke_commerce_verification_authorization($1,$2)',[OWNER,g.id]);
  await assert.rejects(f.db.query('select claim_commerce_provider_submission($1,$2,$3)',[co.id,CUSTOMER,attempt]),/CONTROLLED_CHECKOUT_NOT_AUTHORIZED/);
  await f.db.query('update hashibot_private.commerce_verification_authorizations set revoked_at=null where id=$1',[g.id]);
  assert.equal((await f.db.query('select claim_commerce_provider_submission($1,$2,$3) value',[co.id,CUSTOMER,attempt])).rows[0].value,true);
  const eventId=crypto.randomUUID(),n={schemaVersion:'phase-i/1',provider:'MPESA',providerEventId:eventId,providerEventType:'fixture-source',providerPaymentId:'FIXTURE-RECEIPT',checkoutId:co.id,customerReference:CUSTOMER,productReference:'VIP_SIGNALS',amountMinor:120000,currency:'KES',paymentStatus:'SUCCEEDED',occurredAt:new Date().toISOString(),verified:true,safeEvidence:{sandbox:false,status_query_confirmed:true}};
  await f.db.query("insert into commerce_payment_events(provider,external_event_id,event_type,signature_verified,processing_state,payload_hash,normalized_event) values('MPESA',$1,'fixture-source',true,'RECEIVED','fixture',$2)",[eventId,JSON.stringify(n)]);
  assert.equal((await f.db.query("select process_canonical_commerce_event('MPESA',$1) value",[eventId])).rows[0].value.state,'PROCESSED');
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,1);
  await f.paused();
 }finally{await f.db.close();}
});

test('PayPal permits only its scoped fixed-term order while public checkout stays off and preserves normal receipt fulfillment',async()=>{
 const f=await fixture();try{
  const g=await f.authorize({provider:'PAYPAL'}),co=await f.controlledCheckout(g);
  const ordinary=await f.checkout({customer:OWNER});
  await assert.rejects(f.claim(ordinary),/PAYPAL_CONFIGURATION_NOT_ENABLED/);
  const binding=await f.bind(co);
  const event=await f.queued(co,binding);assert.equal((await event.process()).state,'PROCESSED');
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,1);
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,1);
  assert.equal((await f.db.query('select external_reference from commerce_subscriptions')).rows[0].external_reference,null,'one-off capture does not create a recurring provider membership');
  await f.paused();
  // Existing public checkout behavior is retained when explicitly enabled later.
  await f.enable();assert.equal((await f.claim(ordinary)).claimed,true);
 }finally{await f.db.close();}
});
