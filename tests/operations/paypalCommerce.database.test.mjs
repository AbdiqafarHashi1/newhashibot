import {test} from 'node:test';
import assert from 'node:assert/strict';
import {paypalDatabase,PAYPAL_OWNER,PAYPAL_OTHER,paypalSettings} from './support/paypalDatabase.mjs';
const DAY=86400000;

test('PayPal migration is disabled by default, versions one-off prices and keeps credentials service-only',async()=>{
 const f=await paypalDatabase();try{
  assert.deepEqual((await f.db.query("select configured,fixed_period_days from commerce_product_prices where provider='PAYPAL'")).rows,[{configured:false,fixed_period_days:30},{configured:false,fixed_period_days:30}]);
  const co=await f.checkout();await assert.rejects(f.claim(co),/CONFIGURATION_NOT_ENABLED/);
  await f.configure();await f.claim(co);
  await f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',7,900)",[PAYPAL_OWNER]);
  assert.equal((await f.db.query("select enabled from commerce_provider_configuration where provider='PAYPAL'")).rows[0].enabled,false);
  await assert.rejects(f.db.query("select configure_paypal_price($1,'FOUNDING_AUTO_EXECUTION',7,10000)",[PAYPAL_OWNER]),/APPROVED_PRICE/);
  await assert.rejects(f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',30,0)",[PAYPAL_OWNER]),/APPROVED_PRICE/);
  await assert.rejects(f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',30,100)",[PAYPAL_OTHER]),/ADMIN_SERVICE/);
  await f.enable();await assert.rejects(f.claim(co),/CONFIGURATION_CHANGED/);
  await f.db.exec("set role authenticated;set request.jwt.claim.role='authenticated'");
  for(const table of ['commerce_paypal_orders','commerce_paypal_notifications','commerce_provider_configuration'])await assert.rejects(f.db.query(`select * from ${table}`),/permission denied/);
  await assert.rejects(f.db.query("select load_commerce_provider_configuration('PAYPAL')"),/permission denied/);
  await assert.rejects(f.claim(co),/permission denied/);
 }finally{await f.db.close()}
});

test('PayPal work claims bind merchant/environment/customer and serialize retries inside the documented retention window',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();const co=await f.checkout(),lease=crypto.randomUUID();assert.equal((await f.claim(co,'CREATE',lease)).claimed,true);
  assert.equal((await f.claim(co)).claimed,false);
  await assert.rejects(f.claim({...co,customer_id:PAYPAL_OTHER}),/OWNED_CHECKOUT/);
  await assert.rejects(f.db.query("select claim_paypal_order_work($1,$2,'CREATE',$3,'sandbox','MERCHANTFIXTURE','client-fixture')",[co.id,co.customer_id,crypto.randomUUID()]),/MERCHANT_CONFIGURATION/);
  await f.db.query("update commerce_paypal_orders set lease_until=now()-interval '1 second' where checkout_id=$1",[co.id]);
  assert.equal((await f.claim(co)).claimed,true);
  await f.db.query("select bind_paypal_order_source($1,'production','MERCHANTFIXTURE','client-fixture','ORDER-A',null,'https://www.paypal.com/checkoutnow?token=ORDER-A')",[co.id]);
  await f.db.query("update commerce_paypal_orders set lease_until=null where checkout_id=$1",[co.id]);
  assert.equal((await f.claim(co,'CAPTURE')).claimed,true);
  await f.db.query("update commerce_checkout_sessions set expires_at=now()-interval '1 minute' where id=$1",[co.id]);
  await f.db.query("update commerce_paypal_orders set lease_until=null where checkout_id=$1",[co.id]);
  assert.equal((await f.claim(co,'CAPTURE')).claimed,true,'a previously started capture may safely retry with the same request ID');
  await f.db.query("update commerce_paypal_orders set lease_until=null,capture_started_at=now()-interval '7 hours' where checkout_id=$1",[co.id]);
  await assert.rejects(f.claim(co,'CAPTURE'),/CAPTURE_WINDOW_CLOSED/);
  const expired=await f.checkout({expires:new Date(Date.now()-1000).toISOString()});await assert.rejects(f.claim(expired),/CREATE_NOT_ELIGIBLE/);
  await assert.rejects(f.db.query("select bind_paypal_order_source($1,'production','MERCHANTFIXTURE','client-fixture','ORDER-B',null,null)",[co.id]),/NATIVE_ID_CONFLICT/);
 }finally{await f.db.close()}
});

test('only completed bound captures activate one fixed term; duplicate events and late acknowledgements cannot repeat or downgrade access',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();const co=await f.checkout(),binding=await f.bind(co),event=await f.queued(co,binding);
  assert.equal((await event.process()).state,'PROCESSED');
  let ent=(await f.db.query('select * from phase_h_entitlements')).rows[0];assert.equal(new Date(ent.valid_until).getTime()-Date.parse(event.n.occurredAt),30*DAY);
  assert.equal((await event.process()).state,'DUPLICATE_PROCESSED');assert.equal((await (await f.queued(co,binding)).process()).state,'DUPLICATE_PAYMENT');
  await f.db.query("select bind_paypal_order_source($1,'production','MERCHANTFIXTURE','client-fixture',$2,$3,null)",[co.id,binding.order_id,binding.capture_id]);
  assert.equal((await f.db.query('select status from commerce_checkout_sessions where id=$1',[co.id])).rows[0].status,'COMPLETED');
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,1);
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,1);
  const futurePrice=await f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',30,3500)",[PAYPAL_OWNER]);assert.ok(futurePrice.rows.length);
  // The captured checkout remains tied to its historical inactive price version.
  assert.equal((await (await f.queued(co,binding)).process()).state,'DUPLICATE_PAYMENT');
 }finally{await f.db.close()}
});

test('seven-day paid checkout retains its original term after repricing and can renew across MPESA without losing time',async()=>{
 const f=await paypalDatabase();try{
  await f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',7,900)",[PAYPAL_OWNER]);await f.configure();
  const co=await f.checkout({amount:900,version:2,days:7}),bound=await f.bind(co);await f.db.query("select configure_paypal_price($1,'VIP_SIGNALS',7,1100)",[PAYPAL_OWNER]);
  const event=await f.queued(co,bound);assert.equal((await event.process()).state,'PROCESSED');
  const end=(await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until;assert.equal(new Date(end).getTime()-Date.parse(event.n.occurredAt),7*DAY);
  await f.db.exec("insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values('VIP_SIGNALS','KES',120000,'fixed_period','MPESA',1,true,7)");
  const mpesa=await f.checkout({provider:'MPESA',amount:120000}),mEvent=await f.queued(mpesa,{capture_id:'MPESA-ONE'},{patch:{safeEvidence:{sandbox:false,status_query_confirmed:true}}});
  assert.equal((await mEvent.process()).state,'PROCESSED');assert.equal(new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until).getTime(),new Date(end).getTime()+7*DAY);
  await f.enable();const next=await f.checkout({amount:2900,version:1}),nextBound=await f.bind(next);assert.equal((await (await f.queued(next,nextBound)).process()).state,'PROCESSED');
  assert.equal(new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until).getTime(),new Date(end).getTime()+37*DAY);
 }finally{await f.db.close()}
});

test('execution renewals reuse one account slot; refund of an older payment cannot revoke a later renewal or another account',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();const firstAccount=await f.account(),secondAccount=await f.account();
  const co=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',accountId:firstAccount}),binding=await f.bind(co),paid=await f.queued(co,binding);await paid.process();
  const renewal=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',accountId:firstAccount});assert.equal(renewal.founding_reservation_id,co.founding_reservation_id);
  const renewed=await f.bind(renewal);await (await f.queued(renewal,renewed)).process();
  const other=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',accountId:secondAccount}),otherBound=await f.bind(other);await (await f.queued(other,otherBound)).process();
  assert.equal((await f.db.query("select count(*)::int n from founding_slot_reservations where state='ACTIVE'")).rows[0].n,2);
  assert.equal((await (await f.queued(co,binding,{paymentStatus:'REFUNDED'})).process()).state,'HISTORICAL_PAYMENT_CHANGE_RECORDED');
  assert.equal((await f.db.query("select count(*)::int n from phase_h_entitlements where state='ACTIVE'")).rows[0].n,2);
  await (await f.queued(renewal,renewed,{paymentStatus:'REVERSED'})).process();
  const states=(await f.db.query('select execution_account_id,state from phase_h_entitlements')).rows;
  assert.equal(states.find(row=>row.execution_account_id===firstAccount).state,'EXPIRED');assert.equal(states.find(row=>row.execution_account_id===secondAccount).state,'ACTIVE');
  assert.equal((await (await f.queued(renewal,renewed)).process()).state,'DUPLICATE_PAYMENT');
 }finally{await f.db.close()}
});

test('sandbox, mismatched order/merchant/customer/amount and uncharged failures never grant or change another paid term',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();const co=await f.checkout(),binding=await f.bind(co);const paid=await f.queued(co,binding);await paid.process();
  const prior=(await f.db.query('select state,valid_until from phase_h_entitlements')).rows[0],other=await f.checkout(),ob=await f.bind(other);
  for(const patch of [{paymentStatus:'PENDING',reconciliationRequired:true},{paymentStatus:'FAILED',reconciliationRequired:true},{providerPaymentId:'CAPTURE-WRONG'},{providerCheckoutId:'ORDER-WRONG'},{customerReference:PAYPAL_OTHER},{amountMinor:1},{safeEvidence:{sandbox:true,source_lookup_confirmed:true}},{safeEvidence:{...paid.n.safeEvidence,merchant_id:'WRONG'}}]){
   assert.equal((await (await f.queued(other,ob,{patch})).process()).state,'REVIEW_REQUIRED');
  }
  const after=(await f.db.query('select state,valid_until from phase_h_entitlements')).rows[0];assert.equal(after.state,prior.state);assert.equal(new Date(after.valid_until).getTime(),new Date(prior.valid_until).getTime());
  assert.equal((await f.db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);
 }finally{await f.db.close()}
});

test('refund or dispute arriving before first fulfillment prevents a later completed lookup from granting that capture',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();
  for(const paymentStatus of ['REFUNDED','DISPUTED','REVERSED']){
   const co=await f.checkout(),binding=await f.bind(co);assert.equal((await (await f.queued(co,binding,{paymentStatus})).process()).state,'REVIEW_REQUIRED');
   assert.equal((await (await f.queued(co,binding)).process()).state,'REVIEW_REQUIRED');
  }
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,0);
 }finally{await f.db.close()}
});

test('PayPal-era canonical processor preserves Daraja thirty-day execution renewal and active slot reuse',async()=>{
 const f=await paypalDatabase();try{
  await f.db.exec("insert into commerce_product_prices(product_code,currency,amount_minor,billing_interval,provider,version,configured,fixed_period_days) values('FOUNDING_AUTO_EXECUTION','KES',250000,'fixed_period','MPESA',1,true,30)");
  const account=await f.account(),co=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',provider:'MPESA',amount:250000,accountId:account});
  const first=await f.queued(co,{capture_id:'MPESA-EXECUTION-1'},{patch:{safeEvidence:{sandbox:false,status_query_confirmed:true}}});assert.equal((await first.process()).state,'PROCESSED');
  const renewal=await f.checkout({product:'FOUNDING_AUTO_EXECUTION',provider:'MPESA',amount:250000,accountId:account});assert.equal(renewal.founding_reservation_id,co.founding_reservation_id);
  assert.equal((await (await f.queued(renewal,{capture_id:'MPESA-EXECUTION-2'},{patch:{safeEvidence:{sandbox:false,status_query_confirmed:true}}})).process()).state,'PROCESSED');
  assert.equal(new Date((await f.db.query('select valid_until from phase_h_entitlements')).rows[0].valid_until).getTime()-Date.parse(first.n.occurredAt),60*DAY);
  assert.equal((await f.db.query("select count(*)::int n from founding_slot_reservations where state='ACTIVE'")).rows[0].n,1);
 }finally{await f.db.close()}
});

test('canonical review-only adverse evidence and partial refunds latch the exact capture before any first fulfillment',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();
  for(const [paymentStatus,reconciliationRequired] of [['DISPUTED',true],['PARTIALLY_REFUNDED',false],['PARTIALLY_REFUNDED',true]]){
   const co=await f.checkout(),binding=await f.bind(co),adverse=await f.queued(co,binding,{paymentStatus,patch:{reconciliationRequired,providerEventType:paymentStatus==='DISPUTED'?'CUSTOMER.DISPUTE.RESOLVED':'PAYMENT.CAPTURE.REFUNDED'}});
   assert.equal((await adverse.process()).state,'REVIEW_REQUIRED');
   const bound=(await f.db.query('select adverse_review_at,adverse_review_event_id,adverse_review_status from commerce_paypal_orders where checkout_id=$1',[co.id])).rows[0];
   assert.ok(bound.adverse_review_at);assert.equal(bound.adverse_review_event_id,adverse.n.providerEventId);assert.equal(bound.adverse_review_status,paymentStatus);
   assert.equal((await (await f.queued(co,binding)).process()).state,'REVIEW_REQUIRED');
  }
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,0);
 }finally{await f.db.close()}
});

test('atomic PayPal recorder rejects cross-checkout hold poisoning and customer calls; sandbox evidence never creates a paid hold or access',async()=>{
 const f=await paypalDatabase();try{
  await f.configure();const co=await f.checkout(),binding=await f.bind(co),q=await f.queued(co,binding,{paymentStatus:'DISPUTED',patch:{reconciliationRequired:true,payloadHash:'recorder-fixture'}});
  await f.db.query('delete from commerce_payment_events where external_event_id=$1',[q.n.providerEventId]);
  const record=n=>f.db.query('select record_paypal_commerce_event($1) result',[JSON.stringify(n)]);
  for(const patch of [{customerReference:PAYPAL_OTHER},{providerPaymentId:'OTHER-CAPTURE'},{providerCheckoutId:'OTHER-ORDER'},{amountMinor:1},{safeEvidence:{...q.n.safeEvidence,merchant_id:'OTHER-MERCHANT'}}]){
   await assert.rejects(record({...q.n,...patch}),/PAYPAL_INBOX_LINEAGE_MISMATCH/);
  }
  assert.equal((await f.db.query('select count(*)::int n from commerce_payment_events')).rows[0].n,0,'invalid sources roll back inbox persistence');
  assert.equal((await f.db.query('select adverse_review_at from commerce_paypal_orders')).rows[0].adverse_review_at,null);
  for(const role of ['anon','authenticated']){await f.db.exec(`set role ${role}`);await assert.rejects(record(q.n),/permission denied/);await f.db.exec('reset role')}
  await f.db.query("update commerce_paypal_orders set environment='sandbox' where checkout_id=$1",[co.id]);
  const sandbox={...q.n,safeEvidence:{...q.n.safeEvidence,sandbox:true}};
  const result=(await record(sandbox)).rows[0].result;assert.equal(result.state,'REVIEW_REQUIRED');assert.equal(result.reason,'SANDBOX_NO_PAID_ACCESS');
  assert.equal((await f.db.query('select adverse_review_at from commerce_paypal_orders')).rows[0].adverse_review_at,null);
  assert.equal((await (await f.queued(co,binding)).process()).state,'REVIEW_REQUIRED');
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
 }finally{await f.db.close()}
});
