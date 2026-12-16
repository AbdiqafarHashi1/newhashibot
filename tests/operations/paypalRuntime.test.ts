import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PayPalClient,paypalConfig,type PayPalWebhook} from '../../supabase/functions/_shared/paypal-adapter';
import {handlePayPalWebhook,reconcilePayPalCheckout,recordPayPalNotification,recoverPayPalOrders,startPayPalCheckout} from '../../supabase/functions/_shared/paypal-commerce';
import {paypalDatabase,postgresClient,paypalSettings} from './support/paypalDatabase.mjs';

/** Stateful provider fixture. Every database transition below runs the real migration/RPC. */
function providerFixture(){
 const orders=new Map<string,any>(),captures=new Map<string,any>(),refunds=new Map<string,any>(),disputes=new Map<string,any>(),requests:{url:string;method:string;requestId:string|null}[]=[];
 let loseCreate=false,loseCapture=false,sourceUnavailable=false,nextCaptureStatus='COMPLETED';
 const config=paypalConfig(key=>(paypalSettings as Record<string,string>)[key])!;
 const transport=(async(url:any,init:any={})=>{
  const path=new URL(String(url)).pathname,method=init.method??'GET',headers=new Headers(init.headers);requests.push({url:String(url),method,requestId:headers.get('PayPal-Request-Id')});
  if(path==='/v1/oauth2/token')return Response.json({access_token:'token-fixture',token_type:'Bearer'});
  if(path==='/v2/checkout/orders'&&method==='POST'){
   const body=JSON.parse(init.body),id=body.purchase_units[0].custom_id;let order=orders.get(id);
   if(!order){order={...body,id:`ORDER-${id}`,status:'CREATED',links:[{rel:'payer-action',href:`https://www.paypal.com/checkoutnow?token=ORDER-${id}`}]};orders.set(id,order)}
   if(loseCreate){loseCreate=false;throw Error('fixture acknowledgement lost')}
   return Response.json(order);
  }
  const captureMatch=path.match(/^\/v2\/checkout\/orders\/(.+)\/capture$/);
  if(captureMatch&&method==='POST'){
   const order=[...orders.values()].find(o=>o.id===captureMatch[1]);assert.ok(order);assert.equal(order.status,'APPROVED');
   const now=new Date(Date.now()-1000).toISOString(),capture={id:`CAPTURE-${order.purchase_units[0].custom_id}`,status:nextCaptureStatus,amount:order.purchase_units[0].amount,payee:order.purchase_units[0].payee,final_capture:true,supplementary_data:{related_ids:{order_id:order.id}},create_time:now,update_time:now};
   captures.set(capture.id,capture);order.purchase_units[0].payments={captures:[capture]};order.status='COMPLETED';
   if(loseCapture){loseCapture=false;throw Error('fixture capture acknowledgement lost')}
   return Response.json(order);
  }
  if(sourceUnavailable)throw Error('fixture source temporarily unavailable');
  const orderMatch=path.match(/^\/v2\/checkout\/orders\/(.+)$/);if(orderMatch)return Response.json([...orders.values()].find(o=>o.id===orderMatch[1]));
  const paymentMatch=path.match(/^\/v2\/payments\/captures\/(.+)$/);if(paymentMatch)return Response.json(captures.get(paymentMatch[1]));
  const refundMatch=path.match(/^\/v2\/payments\/refunds\/(.+)$/);if(refundMatch)return Response.json(refunds.get(refundMatch[1]));
  const disputeMatch=path.match(/^\/v1\/customer\/disputes\/(.+)$/);if(disputeMatch)return Response.json(disputes.get(disputeMatch[1]));
  throw Error(`unexpected fixture endpoint ${path}`);
 }) as typeof fetch;
 return {client:new PayPalClient(config,transport),orders,captures,refunds,disputes,requests,loseCreate(){loseCreate=true},loseCapture(){loseCapture=true},setUnavailable(value:boolean){sourceUnavailable=value},captureStatus(value:string){nextCaptureStatus=value}};
}

test('server-created PayPal approval -> capture -> source verification -> canonical access -> Telegram fulfillment is automatic and idempotent',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),co=await f.checkout(),started=await startPayPalCheckout(db,p.client,co.id,co.customer_id);
  assert.equal(started.state,'PROVIDER_PENDING');assert.ok('action_url' in started);assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  const order=p.orders.get(co.id);order.status='APPROVED';const result=await reconcilePayPalCheckout(db,p.client,co.id);assert.equal(result.state,'PROCESSED');
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');assert.equal((await f.db.query('select action from telegram_fulfillment_requests')).rows[0].action,'ADD');
  await reconcilePayPalCheckout(db,p.client,co.id);await handlePayPalWebhook(db,p.client,{id:'WEBHOOK-COMPLETED',event_type:'PAYMENT.CAPTURE.COMPLETED',create_time:new Date().toISOString(),resource:{id:`CAPTURE-${co.id}`}});
  assert.equal((await f.db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);assert.equal((await f.db.query('select renewal_count from commerce_subscriptions')).rows[0].renewal_count,0);
  assert.equal(p.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/capture')).length,1);
  assert.ok(p.requests.every(r=>new URL(r.url).hostname==='api-m.paypal.com'));
 }finally{await f.db.close()}
});

test('lost create and capture acknowledgements recover using the original request IDs, without another charge or grant',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),co=await f.checkout();p.loseCreate();
  await assert.rejects(startPayPalCheckout(db,p.client,co.id,co.customer_id),/RECOVERY_REQUIRED/);assert.equal(p.orders.size,1);
  await f.db.query('update commerce_paypal_orders set next_reconcile_at=now() where checkout_id=$1',[co.id]);await recoverPayPalOrders(db,p.client);
  assert.equal(p.orders.size,1);const createRequests=p.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/orders'));assert.equal(createRequests.length,2);assert.equal(createRequests[0].requestId,createRequests[1].requestId);
  p.orders.get(co.id).status='APPROVED';p.loseCapture();assert.equal((await reconcilePayPalCheckout(db,p.client,co.id)).state,'PROVIDER_PENDING');
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  await f.db.query('update commerce_paypal_orders set next_reconcile_at=now() where checkout_id=$1',[co.id]);await recoverPayPalOrders(db,p.client);
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');assert.equal(p.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/capture')).length,1);
 }finally{await f.db.close()}
});

test('a verified notification survives source outage and recovery processes the same refund without raw customer data',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),co=await f.checkout();await startPayPalCheckout(db,p.client,co.id,co.customer_id);p.orders.get(co.id).status='APPROVED';await reconcilePayPalCheckout(db,p.client,co.id);
  const capture=p.captures.get(`CAPTURE-${co.id}`);capture.status='REFUNDED';capture.update_time=new Date().toISOString();
  p.refunds.set('REFUND-FIXTURE',{id:'REFUND-FIXTURE',status:'COMPLETED',amount:capture.amount,links:[{rel:'up',href:`https://api-m.paypal.com/v2/payments/captures/${capture.id}`}],update_time:capture.update_time});
  const event:PayPalWebhook={id:'REFUND-EVENT',event_type:'PAYMENT.CAPTURE.REFUNDED',create_time:capture.update_time,resource:{id:'REFUND-FIXTURE',payer:{email:'must-not-store@example.test'}}};
  p.setUnavailable(true);await assert.rejects(recordPayPalNotification(db,p.client,event));
  const stored=(await f.db.query('select * from commerce_paypal_notifications')).rows[0];assert.equal(stored.state,'RECEIVED');assert.ok(!JSON.stringify(stored).includes('must-not-store'));
  p.setUnavailable(false);await recoverPayPalOrders(db,p.client);assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'EXPIRED');
  assert.equal((await f.db.query('select state from commerce_paypal_notifications')).rows[0].state,'PROCESSED');await recordPayPalNotification(db,p.client,event);
  assert.equal((await f.db.query("select count(*)::int n from telegram_fulfillment_requests where action='REMOVE'")).rows[0].n,1);
 }finally{await f.db.close()}
});

test('approval after checkout expiry and an unpaid reversal never trigger capture or alter an existing paid entitlement',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),paid=await f.checkout();await startPayPalCheckout(db,p.client,paid.id,paid.customer_id);p.orders.get(paid.id).status='APPROVED';await reconcilePayPalCheckout(db,p.client,paid.id);
  const late=await f.checkout();await startPayPalCheckout(db,p.client,late.id,late.customer_id);p.orders.get(late.id).status='APPROVED';await f.db.query("update commerce_checkout_sessions set expires_at=now()-interval '1 second' where id=$1",[late.id]);assert.equal((await reconcilePayPalCheckout(db,p.client,late.id)).state,'EXPIRED');
  const reversed=await f.checkout();await startPayPalCheckout(db,p.client,reversed.id,reversed.customer_id);
  await recordPayPalNotification(db,p.client,{id:'APPROVAL-REVERSED',event_type:'CHECKOUT.PAYMENT-APPROVAL.REVERSED',create_time:new Date().toISOString(),resource:{id:p.orders.get(reversed.id).id}});
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');assert.equal((await f.db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);assert.equal(p.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/capture')).length,1);
 }finally{await f.db.close()}
});

test('a source-confirmed declined purchase is visible as failed without putting previous access into grace',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),paid=await f.checkout();await startPayPalCheckout(db,p.client,paid.id,paid.customer_id);p.orders.get(paid.id).status='APPROVED';await reconcilePayPalCheckout(db,p.client,paid.id);
  const declined=await f.checkout();await startPayPalCheckout(db,p.client,declined.id,declined.customer_id);p.orders.get(declined.id).status='APPROVED';p.captureStatus('DENIED');await reconcilePayPalCheckout(db,p.client,declined.id);
  assert.equal((await f.db.query('select status from commerce_checkout_sessions where id=$1',[declined.id])).rows[0].status,'FAILED');
  assert.equal((await f.db.query('select state from phase_h_entitlements')).rows[0].state,'ACTIVE');assert.equal((await f.db.query('select status from commerce_subscriptions')).rows[0].status,'ACTIVE');
  assert.equal((await f.db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);
 }finally{await f.db.close()}
});

test('a resolved-first dispute holds its capture before a racing completed lookup can fulfill; a different clean renewal remains independent',async()=>{
 const f=await paypalDatabase(),p=providerFixture();let resume:()=>void=()=>{};try{
  await f.configure();const db=postgresClient(f.db),co=await f.checkout();await startPayPalCheckout(db,p.client,co.id,co.customer_id);
  const order=p.orders.get(co.id);order.status='APPROVED';await p.client.capture(order.id,co.id);
  const capture=p.captures.get(`CAPTURE-${co.id}`),at=new Date().toISOString();
  p.disputes.set('DISPUTE-FIRST',{dispute_id:'DISPUTE-FIRST',status:'RESOLVED',dispute_amount:capture.amount,disputed_transactions:[{seller_transaction_id:capture.id}],update_time:at});
  let entered:()=>void=()=>{};const started=new Promise<void>(resolve=>{entered=resolve}),gate=new Promise<void>(resolve=>{resume=resolve});
  const racingDb={...db,async rpc(name:string,args:any){if(name==='process_canonical_commerce_event'){entered();await gate}return db.rpc(name,args)}};
  // Pause a real polling request after verified success persistence but before
  // its actual SQL fulfillment call, then commit review evidence in between.
  const poll=reconcilePayPalCheckout(racingDb,p.client,co.id);await Promise.race([started,poll.then(()=>{throw Error('FULFILLMENT_GATE_NOT_REACHED')})]);
  const event:PayPalWebhook={id:'DISPUTE-FIRST-RESOLVED',event_type:'CUSTOMER.DISPUTE.RESOLVED',create_time:at,resource:{dispute_id:'DISPUTE-FIRST'}};
  assert.equal((await recordPayPalNotification(db,p.client,event)).state,'REVIEW_REQUIRED');resume();
  assert.equal((await poll).state,'REVIEW_REQUIRED');
  const hold=(await f.db.query('select adverse_review_at,adverse_review_event_id,adverse_review_status from commerce_paypal_orders where checkout_id=$1',[co.id])).rows[0];
  assert.ok(hold.adverse_review_at);assert.equal(hold.adverse_review_event_id,event.id);assert.equal(hold.adverse_review_status,'DISPUTED');
  assert.equal((await f.db.query('select count(*)::int n from phase_h_entitlements')).rows[0].n,0);
  assert.equal((await f.db.query('select count(*)::int n from telegram_fulfillment_requests')).rows[0].n,0);
  assert.equal((await reconcilePayPalCheckout(db,p.client,co.id)).state,'REVIEW_REQUIRED');
  const clean=await f.checkout();await startPayPalCheckout(db,p.client,clean.id,clean.customer_id);p.orders.get(clean.id).status='APPROVED';assert.equal((await reconcilePayPalCheckout(db,p.client,clean.id)).state,'PROCESSED');
  const paid=(await f.db.query('select state,valid_until,source_payment_id from phase_h_entitlements')).rows[0];
  await recordPayPalNotification(db,p.client,event);await reconcilePayPalCheckout(db,p.client,co.id);
  assert.deepEqual((await f.db.query('select state,valid_until,source_payment_id from phase_h_entitlements')).rows[0],paid);
 }finally{resume();await f.db.close()}
});

test('a resolved-dispute review after an applied payment preserves history and cannot add another term',async()=>{
 const f=await paypalDatabase(),p=providerFixture();try{
  await f.configure();const db=postgresClient(f.db),co=await f.checkout();await startPayPalCheckout(db,p.client,co.id,co.customer_id);p.orders.get(co.id).status='APPROVED';await reconcilePayPalCheckout(db,p.client,co.id);
  const prior=(await f.db.query('select state,valid_until,source_payment_id from phase_h_entitlements')).rows[0],capture=p.captures.get(`CAPTURE-${co.id}`),at=new Date().toISOString();
  p.disputes.set('DISPUTE-PAID',{dispute_id:'DISPUTE-PAID',status:'RESOLVED',dispute_amount:capture.amount,disputed_transactions:[{seller_transaction_id:capture.id}],update_time:at});
  await recordPayPalNotification(db,p.client,{id:'DISPUTE-PAID-RESOLVED',event_type:'CUSTOMER.DISPUTE.RESOLVED',create_time:at,resource:{dispute_id:'DISPUTE-PAID'}});
  await reconcilePayPalCheckout(db,p.client,co.id);
  assert.deepEqual((await f.db.query('select state,valid_until,source_payment_id from phase_h_entitlements')).rows[0],prior);
  assert.equal((await f.db.query('select renewal_count from commerce_subscriptions')).rows[0].renewal_count,0);
  assert.equal((await f.db.query('select count(*)::int n from commerce_payment_attempts')).rows[0].n,1);
 }finally{await f.db.close()}
});
