import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';
import {commerceSchema} from './support/commerceSchema.mjs';

const CUSTOMER='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
const DAY=86_400_000;

async function repairSql(){
 const files=(await readdir('supabase/migrations')).filter(name=>name.endsWith('_daraja_fixed_term_execution_access.sql'));
 assert.equal(files.length,1,'the additive Daraja migration must be present exactly once');
 return readFile(`supabase/migrations/${files[0]}`,'utf8');
}

async function fixture({upgrade=true}={}){
 const db=new PGlite();
 await db.exec(accountSchema);
 await commerceSchema(db);
 // Install the actual latest predecessor over the same source table definitions
 // used by the other commerce SQL tests. Provider transport remains a fixture.
 await db.exec(`
  alter table phase_h_products add capacity integer,add name text;
  alter table founding_slot_reservations add checkout_session_id uuid,add created_at timestamptz default now(),add terms_version text;
  create table conditional_signal_setups(updated_at timestamptz,state jsonb);
  create table strategy_release_candidates(state text);
  create table scanner_runs(status text,finished_at timestamptz);
  create table customer_system_certification_runs(provider text,execution_account_id uuid,customer_id uuid,status text,protection_state text,completed_at timestamptz,last_provider_evidence jsonb);
  create table account_closed_provider_outcomes(id uuid,customer_id uuid,execution_account_id uuid);
  create table commerce_provider_configuration(provider text,revision integer,verified_revision integer,verified_products text[],verified_at timestamptz,enabled boolean,updated_at timestamptz);
  insert into profiles values('${CUSTOMER}','admin'),('${OTHER}','user');
  insert into commerce_provider_configuration values('MPESA',1,1,array['VIP_SIGNALS','FOUNDING_AUTO_EXECUTION'],now(),true,now());
 `);
 await db.exec(await readFile('supabase/migrations/20261030182256_execution_commerce_launch.sql','utf8'));
 if(upgrade)await db.exec(await repairSql());
 await db.exec(`insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values
  ('VIP_SIGNALS','KES',350000,'fixed_period','MPESA',1,true,30),
  ('VIP_SIGNALS','KES',120000,'fixed_period','MPESA',2,true,7),
  ('VIP_SIGNALS','USD',2900,'month','WHOP',1,true,null);`);
 await db.query('select configure_execution_kes_price($1,2500)',[CUSTOMER]);
 // Configuration/verification has its own SQL tests. Simulate its verified
 // server price result so this suite exercises payment-to-access behavior.
 await db.exec("update commerce_product_prices set configured=true where product_code='FOUNDING_AUTO_EXECUTION' and provider='MPESA'");
 const paidAt=new Date(Date.now()-60_000).toISOString();
 const account=async(customer=CUSTOMER)=>{
  const id=crypto.randomUUID();
  await db.query("insert into connected_execution_accounts(id,customer_id,provider,environment,account_id,credential_ref) values($1,$2,'bybit','demo',$3,'fixture')",[id,customer,`fixture-${id}`]);
  return id;
 };
 const checkout=async({product='VIP_SIGNALS',provider='MPESA',currency=provider==='MPESA'?'KES':'USD',amount=provider==='MPESA'?120000:2900,version=provider==='MPESA'?2:1,accountId=null,reserve=true}={})=>{
  const co=(await db.query(`insert into commerce_checkout_sessions(customer_id,product_code,provider,currency,amount_minor,price_version,billing_interval,idempotency_key,status,safe_return_url,expires_at,execution_account_id)
   values($1,$2,$3,$4,$5,$6,$7,$8,'CREATED','https://hashibot.app/payment/result',now()+interval '1 hour',$9) returning *`,
   [CUSTOMER,product,provider,currency,amount,version,provider==='MPESA'?'fixed_period':'month',crypto.randomUUID(),accountId])).rows[0];
  if(product==='FOUNDING_AUTO_EXECUTION'&&reserve){
   const slot=(await db.query("select r.* from reserve_founding_slot($1,$2,now()+interval '1 hour') r",[CUSTOMER,co.id])).rows[0];
   await db.query("update commerce_checkout_sessions set founding_reservation_id=$2,status='SLOT_RESERVED' where id=$1",[co.id,slot.id]);
   co.founding_reservation_id=slot.id;
  }
  return co;
 };
 const queued=async(co,{id=crypto.randomUUID(),paymentId=id,patch={},signed=true}={})=>{
  const n={schemaVersion:'phase-i/1',provider:co.provider,providerEventId:id,providerEventType:'fixture',providerPaymentId:paymentId,checkoutId:co.id,customerReference:CUSTOMER,productReference:co.product_code,
   amountMinor:Number(co.amount_minor),currency:co.currency,paymentStatus:'SUCCEEDED',occurredAt:paidAt,verified:true,periodEnd:null,
   safeEvidence:{sandbox:false,status_query_confirmed:co.provider==='MPESA',source_lookup_confirmed:co.provider==='WHOP'},...patch};
  await db.query("insert into commerce_payment_events(provider,external_event_id,event_type,signature_verified,processing_state,payload_hash,normalized_event) values($1,$2,'fixture',$3,'RECEIVED','fixture-hash',$4)",[co.provider,id,signed,JSON.stringify(n)]);
  return {id,n,process:async()=>(await db.query('select process_canonical_commerce_event($1,$2) value',[co.provider,id])).rows[0].value};
 };
 const count=async table=>Number((await db.query(`select count(*)::int n from ${table}`)).rows[0].n);
 return {db,paidAt,account,checkout,queued,count};
}

test('actual Daraja execution payment fails on its predecessor and activates atomically after the additive repair',async()=>{
 const f=await fixture({upgrade:false});
 try{
  const a=await f.account();
  const co=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,accountId:a});
  const event=await f.queued(co);
  await assert.rejects(event.process(),/MPESA_PRODUCT_NOT_APPROVED/);
  assert.equal(await f.count('phase_h_entitlements'),0);
  assert.equal(await f.count('commerce_subscriptions'),0);
  assert.equal(await f.count('commerce_payment_attempts'),0);
  await f.db.exec(await repairSql());
  assert.equal((await event.process()).state,'PROCESSED');
  const entitlement=(await f.db.query('select * from phase_h_entitlements')).rows[0];
  assert.equal(entitlement.execution_account_id,a);
  assert.equal(entitlement.state,'ACTIVE');
  assert.equal((new Date(entitlement.valid_until)-new Date(f.paidAt))/DAY,30);
  assert.equal(await f.count('execution_entitlement_bindings'),1);
  assert.equal((await event.process()).state,'DUPLICATE_PROCESSED');
  const duplicate=await f.queued(co,{paymentId:event.id});
  assert.equal((await duplicate.process()).state,'DUPLICATE_PAYMENT');
  assert.equal(await f.count('commerce_payment_attempts'),1);
  assert.equal(await f.count('telegram_fulfillment_requests'),1);
  assert.equal(new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until).getTime(),new Date(entitlement.valid_until).getTime());
 }finally{await f.db.close()}
});

test('Daraja VIP honors seven/thirty-day server price versions, including a paid checkout superseded by a newer price',async()=>{
 const f=await fixture();
 try{
  const seven=await f.checkout();
  await f.db.exec("update commerce_product_prices set active=false,configured=false where provider='MPESA' and product_code='VIP_SIGNALS' and version=2;insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values('VIP_SIGNALS','KES',150000,'fixed_period','MPESA',3,true,7)");
  const first=await f.queued(seven);await first.process();
  let ent=(await f.db.query('select * from phase_h_entitlements')).rows[0];
  assert.equal((new Date(ent.valid_until)-new Date(ent.valid_from))/DAY,7);
  const thirty=await f.checkout({amount:350000,version:1});
  await(await f.queued(thirty)).process();
  ent=(await f.db.query('select * from phase_h_entitlements')).rows[0];
  assert.equal((new Date(ent.valid_until)-new Date(ent.valid_from))/DAY,37);
  const oldRefund=await f.queued(seven,{paymentId:first.id,patch:{paymentStatus:'REFUNDED',caseType:'REFUND'}});
  assert.equal((await oldRefund.process()).state,'HISTORICAL_PAYMENT_CHANGE_RECORDED');
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');
 }finally{await f.db.close()}
});

test('execution one-off renewals keep account scope, reuse its active slot and preserve other accounts',async()=>{
 const f=await fixture();
 try{
  const [a,b]=await Promise.all([f.account(),f.account()]);
  const purchase=accountId=>f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,accountId});
  const first=await purchase(a),second=await purchase(b);
  const firstEvent=await f.queued(first);await firstEvent.process();
  await(await f.queued(second)).process();
  const renewal=await purchase(a);
  assert.equal(renewal.founding_reservation_id,first.founding_reservation_id);
  assert.notEqual(renewal.founding_reservation_id,second.founding_reservation_id);
  await(await f.queued(renewal)).process();
  const ent=(await f.db.query('select execution_account_id,valid_until from phase_h_entitlements order by execution_account_id')).rows;
  assert.equal(ent.length,2);
  assert.equal((new Date(ent.find(x=>x.execution_account_id===a).valid_until)-new Date(f.paidAt))/DAY,60);
  assert.equal((new Date(ent.find(x=>x.execution_account_id===b).valid_until)-new Date(f.paidAt))/DAY,30);
  assert.equal(await f.count('execution_entitlement_bindings'),2);
  assert.equal((await f.db.query("select count(*)::int n from founding_slot_reservations where state='ACTIVE'")).rows[0].n,2);
  const oldRefund=await f.queued(first,{paymentId:firstEvent.id,patch:{paymentStatus:'REFUNDED',caseType:'REFUND'}});
  assert.equal((await oldRefund.process()).state,'HISTORICAL_PAYMENT_CHANGE_RECORDED');
  assert.equal((await f.db.query("select count(*)::int n from execution_entitlement_bindings where state='ACTIVE'")).rows[0].n,2);
 }finally{await f.db.close()}
});

test('changing payment method extends active paid access and does not restore revoked time',async()=>{
 const f=await fixture();
 try{
  const whop=await f.checkout({provider:'WHOP'});
  await(await f.queued(whop,{patch:{periodEnd:new Date(new Date(f.paidAt).getTime()+30*DAY).toISOString()}})).process();
  const seven=await f.checkout();await(await f.queued(seven)).process();
  assert.equal((new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until)-new Date(f.paidAt))/DAY,37);
  await f.db.exec("update phase_h_entitlements set state='SUSPENDED';update commerce_subscriptions set status='DISPUTED'");
  const renewal=await f.checkout();await(await f.queued(renewal)).process();
  const sub=(await f.db.query("select current_period_end from commerce_subscriptions where provider='MPESA'")).rows[0];
  assert.equal((new Date(sub.current_period_end)-new Date(f.paidAt))/DAY,7);
  assert.equal((new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until)-new Date(f.paidAt))/DAY,7);
 }finally{await f.db.close()}
});

test('execution repurchase after refund binds the new paid reservation without restoring refunded days',async()=>{
 const f=await fixture();
 try{
  const accountId=await f.account();
  const purchase=()=>f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,accountId});
  const first=await purchase(),firstEvent=await f.queued(first);await firstEvent.process();
  await(await f.queued(first,{paymentId:firstEvent.id,patch:{paymentStatus:'REFUNDED',caseType:'REFUND'}})).process();
  assert.equal((await f.db.query('select state from execution_entitlement_bindings')).rows[0].state,'REVOKED');
  const second=await purchase();
  assert.notEqual(second.founding_reservation_id,first.founding_reservation_id);
  await(await f.queued(second)).process();
  const ent=(await f.db.query('select * from phase_h_entitlements')).rows[0];
  const binding=(await f.db.query('select * from execution_entitlement_bindings')).rows[0];
  assert.equal(ent.founding_reservation_id,second.founding_reservation_id);
  assert.equal(binding.founding_reservation_id,second.founding_reservation_id);
  assert.equal(binding.entitlement_id,ent.id);
  assert.equal(binding.state,'ACTIVE');
  assert.equal((new Date(ent.valid_until)-new Date(f.paidAt))/DAY,30);
  assert.equal((await f.db.query("select count(*)::int n from founding_slot_reservations where state='ACTIVE'")).rows[0].n,1);
 }finally{await f.db.close()}
});

test('sandbox, missing verification and mismatched payment evidence never grant paid access',async()=>{
 const f=await fixture();
 try{
  const cases=[
   {safeEvidence:{sandbox:true,status_query_confirmed:true}},
   {safeEvidence:{status_query_confirmed:true}},
   {safeEvidence:{sandbox:false,status_query_confirmed:false}},
   {verified:false},
   {provider:'WHOP'},
   {customerReference:OTHER},
   {productReference:'FOUNDING_AUTO_EXECUTION'},
   {amountMinor:120001},
   {currency:'USD'},
  ];
  for(const patch of cases){
   const co=await f.checkout(),event=await f.queued(co,{patch});
   assert.equal((await event.process()).state,'REVIEW_REQUIRED',JSON.stringify(patch));
   assert.equal(await f.count('phase_h_entitlements'),0);
   assert.equal(await f.count('execution_entitlement_bindings'),0);
  }
  const co=await f.checkout(),unsigned=await f.queued(co,{signed:false});
  await assert.rejects(unsigned.process(),/UNVERIFIED_OR_INVALID_EVENT/);
  assert.equal(await f.count('commerce_payment_attempts'),0);
  assert.equal(await f.count('telegram_fulfillment_requests'),0);
 }finally{await f.db.close()}
});

test('unapproved or absent fixed terms and missing/foreign execution accounts fail before access',async()=>{
 const f=await fixture();
 try{
  for(const [version,days] of [[10,null],[11,1],[12,31]]){
   await f.db.query("insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values('VIP_SIGNALS','KES',120000,'fixed_period','MPESA',$1,true,$2)",[version,days]);
   const co=await f.checkout({version});
   await assert.rejects((await f.queued(co)).process(),/MPESA_PRODUCT_NOT_APPROVED/);
  }
  const a=await f.account();
  await f.db.exec("insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values('FOUNDING_AUTO_EXECUTION','KES',250000,'fixed_period','MPESA',2,true,7)");
  const short=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:2,accountId:a});
  await assert.rejects((await f.queued(short)).process(),/MPESA_PRODUCT_NOT_APPROVED/);
  const missing=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,reserve:false});
  await assert.rejects((await f.queued(missing)).process(),/EXECUTION_ACCOUNT_REQUIRED/);
  const foreign=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,accountId:await f.account(OTHER),reserve:false});
  await assert.rejects(f.db.query("select reserve_founding_slot($1,$2,now()+interval '1 hour')",[CUSTOMER,foreign.id]),/ACCOUNT_OWNERSHIP_MISMATCH/);
  await assert.rejects((await f.queued(foreign)).process(),/ACCOUNT_OWNERSHIP_MISMATCH/);
  assert.equal(await f.count('phase_h_entitlements'),0);
  assert.equal(await f.count('execution_entitlement_bindings'),0);
  assert.equal(await f.count('commerce_payment_attempts'),0);
  const accountId=await f.account();
  await f.db.query("insert into execution_entitlement_bindings(customer_id,entitlement_id,execution_account_id,state) values($1,gen_random_uuid(),$2,'REVOKED')",[OTHER,accountId]);
  const conflict=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',amount:250000,version:1,accountId});
  await assert.rejects((await f.queued(conflict)).process(),/ACCOUNT_ENTITLEMENT_BINDING_MISMATCH/);
  assert.equal(await f.count('phase_h_entitlements'),0);
  assert.equal(await f.count('commerce_payment_attempts'),0);
  assert.equal((await f.db.query('select state from execution_entitlement_bindings')).rows[0].state,'REVOKED');
 }finally{await f.db.close()}
});

test('canonical payment and capacity RPCs remain unavailable to public and customer roles',async()=>{
 const f=await fixture();
 try{
  const co=await f.checkout(),event=await f.queued(co);
  for(const role of ['anon','authenticated']){
   await f.db.exec(`set role ${role}`);
   await assert.rejects(event.process(),/permission denied/);
   await assert.rejects(f.db.query("select reserve_founding_slot($1,$2,now()+interval '1 hour')",[CUSTOMER,co.id]),/permission denied/);
   await f.db.exec('reset role');
  }
 }finally{await f.db.close()}
});
