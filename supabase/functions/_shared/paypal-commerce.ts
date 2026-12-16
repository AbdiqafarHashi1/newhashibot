import type {NormalizedCommerceEvent} from './commerce-events.ts';
import {PayPalClient,assertPayPalBinding,assertPayPalId,assertPayPalOrder,normalizePayPalCapture,paypalApprovalUrl,paypalRelatedCapture,type PayPalBinding,type PayPalCheckout,type PayPalWebhook} from './paypal-adapter.ts';

type Bound={checkout:PayPalCheckout & {status:string};binding:PayPalBinding & {state:string}};
const iso=(delay=0)=>new Date(Date.now()+delay).toISOString();

async function readBound(db:any,client:PayPalClient,checkoutId:string):Promise<Bound>{
 const [co,bound]=await Promise.all([
  db.from('commerce_checkout_sessions').select('*').eq('id',checkoutId).eq('provider','PAYPAL').maybeSingle(),
  db.from('commerce_paypal_orders').select('*').eq('checkout_id',checkoutId).maybeSingle(),
 ]);
 if(co.error||bound.error||!co.data||!bound.data)throw Error('PAYPAL_BOUND_CHECKOUT_REQUIRED');
 assertPayPalBinding(client.config,co.data,bound.data);return {checkout:co.data,binding:bound.data};
}
async function bindSource(db:any,bound:Bound,order:any,captureId:string|null=null,actionUrl:string|null=null){
 const {error}=await db.rpc('bind_paypal_order_source',{p_checkout_id:bound.checkout.id,p_environment:bound.binding.environment,p_merchant_id:bound.binding.merchant_id,p_client_id:bound.binding.client_id,p_order_id:order.id,p_capture_id:captureId,p_action_url:actionUrl});
 if(error)throw Error('PAYPAL_SOURCE_BINDING_NOT_SAVED');
 bound.binding.order_id=order.id;if(captureId)bound.binding.capture_id=captureId;
}
async function schedule(db:any,checkoutId:string,state:string,delay=300000,error:string|null=null,lease?:string){
 let query=db.from('commerce_paypal_orders').update({state,next_reconcile_at:iso(delay),last_checked_at:iso(),last_error:error,lease_token:null,lease_until:null}).eq('checkout_id',checkoutId);
 if(lease)query=query.eq('lease_token',lease);
 const result=await query;if(result.error)throw Error('PAYPAL_RECOVERY_STATE_NOT_SAVED');
}

/** A persisted claim precedes every external create/capture. Request IDs are deterministic. */
export async function startPayPalCheckout(db:any,client:PayPalClient,checkoutId:string,customerId:string){
 const lease=crypto.randomUUID(),c=client.config;
 const {data,error}=await db.rpc('claim_paypal_order_work',{p_checkout_id:checkoutId,p_customer_id:customerId,p_action:'CREATE',p_lease:lease,p_environment:c.environment,p_merchant_id:c.merchantId,p_client_id:c.clientId});
 if(error)throw Error('PAYPAL_CHECKOUT_NOT_READY');
 if(!data?.claimed)return {state:'PROVIDER_PENDING',checkout_id:checkoutId,reused_attempt:true};
 const bound:Bound={checkout:data.checkout,binding:data.binding};
 try{
  const order=await client.createOrder(bound.checkout,bound.binding);assertPayPalOrder(c,bound.checkout,bound.binding,order);
  const actionUrl=paypalApprovalUrl(c,order);await bindSource(db,bound,order,null,actionUrl);
  await schedule(db,checkoutId,'AWAITING_APPROVAL',300000,null,lease);
  return {state:'PROVIDER_PENDING',checkout_id:checkoutId,expires_at:bound.checkout.expires_at,action_url:actionUrl};
 }catch{
  await schedule(db,checkoutId,'CREATING',120000,'CREATE_ACKNOWLEDGEMENT_UNCERTAIN',lease);
  throw Error('PAYPAL_CHECKOUT_RECOVERY_REQUIRED');
 }
}

export async function recordPayPalEvent(db:any,n:NormalizedCommerceEvent){
 // The recorder serializes with fulfillment and commits adverse holds with the
 // verified inbox item. A review-only notification cannot race a normal poll
 // into granting a previously unfulfilled disputed/refunded capture.
 const {data,error}=await db.rpc('record_paypal_commerce_event',{p_event:n});
 if(error)throw Error('PAYPAL_EVENT_NOT_SAVED');
 if(data?.state==='REVIEW_REQUIRED')return data;
 if(data?.state!=='RECORDED')throw Error('PAYPAL_EVENT_NOT_SAVED');
 const result=await db.rpc('process_canonical_commerce_event',{p_provider:'PAYPAL',p_event_id:n.providerEventId});
 if(result.error)throw Error('PAYPAL_EVENT_PROCESSING_RETRYABLE');return result.data;
}

async function captureEvent(db:any,client:PayPalClient,bound:Bound,order:any,webhook?:PayPalWebhook,refund?:any,dispute?:any){
 const unit=assertPayPalOrder(client.config,bound.checkout,bound.binding,order),captures=unit.payments?.captures;
 if(!Array.isArray(captures)||captures.length!==1)throw Error('PAYPAL_SINGLE_CAPTURE_REQUIRED');
 const capture=await client.payment(captures[0].id);
 const n=await normalizePayPalCapture({config:client.config,...bound,order,capture,webhook,refund,dispute});
 await bindSource(db,bound,order,capture.id);
 const result=await recordPayPalEvent(db,n);
 const unpaidFailure=n.paymentStatus==='FAILED'&&bound.checkout.status!=='COMPLETED';
 if(unpaidFailure){const failed=await db.from('commerce_checkout_sessions').update({status:'FAILED'}).eq('id',bound.checkout.id).in('status',['PROVIDER_PENDING','ACTION_REQUIRED','REVIEW_REQUIRED']);if(failed.error)throw Error('PAYPAL_UNPAID_FAILURE_NOT_SAVED')}
 await schedule(db,bound.checkout.id,unpaidFailure?'UNPAID_CLOSED':n.reconciliationRequired?'REVIEW_REQUIRED':n.paymentStatus,n.paymentStatus==='PENDING'?300000:86400000);
 return {state:result?.state??'RECORDED',checkout_id:bound.checkout.id};
}

/** Only source-confirmed APPROVED orders may be captured. Return parameters are never payment proof. */
export async function reconcilePayPalCheckout(db:any,client:PayPalClient,checkoutId:string,allowCapture=true){
 const bound=await readBound(db,client,checkoutId);
 if(!bound.binding.order_id){
  // Replay a lost create acknowledgement only while the original 15-minute checkout is open.
  // PayPal's documented default request-id retention is six hours; never replay beyond it.
  if(Date.parse(bound.checkout.expires_at)<=Date.now()||Date.now()-Date.parse(bound.binding.created_at)>6*3600000){await schedule(db,checkoutId,'REVIEW_REQUIRED',86400000,'UNACKNOWLEDGED_ORDER_REQUIRES_REVIEW');return {state:'REVIEW_REQUIRED',checkout_id:checkoutId}}
  return startPayPalCheckout(db,client,checkoutId,bound.checkout.customer_id);
 }
 let order=await client.order(bound.binding.order_id);let unit=assertPayPalOrder(client.config,bound.checkout,bound.binding,order);
 if(unit.payments?.captures?.length)return captureEvent(db,client,bound,order);
 if(order.status==='VOIDED'){
  // An unpaid cancelled/failed order must not put a different paid renewal into grace.
  const closed=await db.from('commerce_checkout_sessions').update({status:'CANCELLED'}).eq('id',checkoutId).in('status',['PROVIDER_PENDING','ACTION_REQUIRED']);if(closed.error)throw Error('PAYPAL_CANCELLATION_NOT_SAVED');
  await schedule(db,checkoutId,'UNPAID_CLOSED',86400000);return {state:'CANCELLED',checkout_id:checkoutId};
 }
 if(order.status==='APPROVED'&&allowCapture){
  if(!bound.binding.capture_started_at&&Date.parse(bound.checkout.expires_at)<=Date.now()){
   const expired=await db.from('commerce_checkout_sessions').update({status:'EXPIRED'}).eq('id',checkoutId).in('status',['PROVIDER_PENDING','ACTION_REQUIRED']);if(expired.error)throw Error('PAYPAL_EXPIRY_NOT_SAVED');
   await schedule(db,checkoutId,'UNPAID_CLOSED',86400000,'APPROVAL_AFTER_CHECKOUT_EXPIRY');return {state:'EXPIRED',checkout_id:checkoutId};
  }
  if(bound.binding.capture_started_at&&Date.now()-Date.parse(bound.binding.capture_started_at)>=6*3600000){
   await schedule(db,checkoutId,'REVIEW_REQUIRED',86400000,'CAPTURE_REPLAY_WINDOW_CLOSED');return {state:'REVIEW_REQUIRED',checkout_id:checkoutId};
  }
  const lease=crypto.randomUUID(),c=client.config;
  const {data,error}=await db.rpc('claim_paypal_order_work',{p_checkout_id:checkoutId,p_customer_id:bound.checkout.customer_id,p_action:'CAPTURE',p_lease:lease,p_environment:c.environment,p_merchant_id:c.merchantId,p_client_id:c.clientId});
  if(error)throw Error('PAYPAL_CAPTURE_NOT_READY');
  if(!data?.claimed)return {state:'PROVIDER_PENDING',checkout_id:checkoutId};
  try{
   await client.capture(order.id,checkoutId);
   // Re-read both resources, even after a successful capture response.
   order=await client.order(order.id);unit=assertPayPalOrder(c,bound.checkout,bound.binding,order);
   if(unit.payments?.captures?.length)return captureEvent(db,client,bound,order);
   await schedule(db,checkoutId,'CAPTURING',120000,'CAPTURE_SOURCE_PENDING',lease);
  }catch{
   await schedule(db,checkoutId,'CAPTURING',120000,'CAPTURE_ACKNOWLEDGEMENT_UNCERTAIN',lease);
   return {state:'PROVIDER_PENDING',checkout_id:checkoutId};
  }
 }else{
  const expired=Date.parse(bound.checkout.expires_at)<=Date.now();
  if(expired){const closed=await db.from('commerce_checkout_sessions').update({status:'EXPIRED'}).eq('id',checkoutId).in('status',['PROVIDER_PENDING','ACTION_REQUIRED']);if(closed.error)throw Error('PAYPAL_EXPIRY_NOT_SAVED')}
  await schedule(db,checkoutId,expired?'UNPAID_CLOSED':'AWAITING_APPROVAL',expired?86400000:300000);
 }
 return {state:'PROVIDER_PENDING',checkout_id:checkoutId};
}

async function boundForOrder(db:any,client:PayPalClient,order:any){
 // Native order metadata was set by this server; arbitrary webhook/customer metadata is not used.
 const id=order?.purchase_units?.[0]?.custom_id;if(typeof id!=='string')throw Error('PAYPAL_BOUND_CHECKOUT_REQUIRED');
 const bound=await readBound(db,client,id);assertPayPalOrder(client.config,bound.checkout,bound.binding,order);
 await bindSource(db,bound,order);return bound;
}

export async function handlePayPalWebhook(db:any,client:PayPalClient,event:PayPalWebhook){
 const type=event.event_type;
 if(type==='CHECKOUT.ORDER.APPROVED'||type==='CHECKOUT.PAYMENT-APPROVAL.REVERSED'){
  assertPayPalId(event.resource.id);const order=await client.order(event.resource.id),bound=await boundForOrder(db,client,order);
  if(type==='CHECKOUT.PAYMENT-APPROVAL.REVERSED'){
   // Reversal of approval is not a reversal of a captured payment.
   if(order.purchase_units?.[0]?.payments?.captures?.length)return captureEvent(db,client,bound,order);
   await schedule(db,bound.checkout.id,'UNPAID_CLOSED',86400000,'PAYER_APPROVAL_REVERSED');
   const closed=await db.from('commerce_checkout_sessions').update({status:'CANCELLED'}).eq('id',bound.checkout.id).in('status',['PROVIDER_PENDING','ACTION_REQUIRED']);if(closed.error)throw Error('PAYPAL_CANCELLATION_NOT_SAVED');
   return {state:'CANCELLED',checkout_id:bound.checkout.id};
  }
  return reconcilePayPalCheckout(db,client,bound.checkout.id);
 }
 let captureId:string,refund:any,dispute:any;
 if(type==='PAYMENT.CAPTURE.REFUNDED'){
  assertPayPalId(event.resource.id);refund=await client.refund(event.resource.id);const id=paypalRelatedCapture(refund,client.config);if(!id)throw Error('PAYPAL_REFUND_PARENT_REQUIRED');captureId=id;
 }else if(type.startsWith('CUSTOMER.DISPUTE.')){
  assertPayPalId(event.resource.dispute_id);dispute=await client.dispute(event.resource.dispute_id);const id=dispute.disputed_transactions?.[0]?.seller_transaction_id;assertPayPalId(id);captureId=id;
 }else if(['PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED','PAYMENT.CAPTURE.REVERSED'].includes(type)){
  assertPayPalId(event.resource.id);captureId=event.resource.id;
 }else return {state:'IGNORED_UNSUPPORTED_EVENT'};
 const capture=await client.payment(captureId),orderId=capture.supplementary_data?.related_ids?.order_id;assertPayPalId(orderId);
 const order=await client.order(orderId),bound=await boundForOrder(db,client,order);
 return captureEvent(db,client,bound,order,event,refund,dispute);
}

/** Persist only verified notification identifiers. Raw payer and dispute payloads never enter the database. */
export async function recordPayPalNotification(db:any,client:PayPalClient,event:PayPalWebhook){
 const resourceId=event.event_type.startsWith('CUSTOMER.DISPUTE.')?event.resource.dispute_id:event.resource.id;assertPayPalId(resourceId);
 const c=client.config,identity={environment:c.environment,merchant_id:c.merchantId,client_id:c.clientId,event_id:event.id};
 const saved=await db.from('commerce_paypal_notifications').insert({...identity,event_type:event.event_type,event_at:event.create_time,resource_id:resourceId});
 if(saved.error&&saved.error.code!=='23505')throw Error('PAYPAL_NOTIFICATION_NOT_SAVED');
 const result=await handlePayPalWebhook(db,client,event);
 const acknowledged=await db.from('commerce_paypal_notifications').update({state:'PROCESSED',last_error:null}).match(identity);
 if(acknowledged.error)throw Error('PAYPAL_NOTIFICATION_ACKNOWLEDGEMENT_REQUIRED');return result;
}

/** Refresh an already authenticated inbox item with fixed source lookups; never trust its old payment state. */
export async function verifyPayPalInboxEvent(db:any,client:PayPalClient,n:NormalizedCommerceEvent){
 if(n.provider!=='PAYPAL'||!n.checkoutId||!n.verified)throw Error('PAYPAL_VERIFIED_INBOX_REQUIRED');
 const bound=await readBound(db,client,n.checkoutId);if(n.providerPaymentId!==bound.binding.capture_id||n.providerCheckoutId!==bound.binding.order_id)throw Error('PAYPAL_INBOX_LINEAGE_MISMATCH');
 const order=await client.order(bound.binding.order_id!),capture=await client.payment(bound.binding.capture_id!);
 let webhook:PayPalWebhook|undefined,refund:any,dispute:any;
 if(n.providerEventType!=='capture.source_lookup'){
  const caseId=n.safeEvidence.case_id;
  if(n.providerEventType==='PAYMENT.CAPTURE.REFUNDED'){assertPayPalId(caseId);refund=await client.refund(caseId)}
  if(n.providerEventType.startsWith('CUSTOMER.DISPUTE.')){assertPayPalId(caseId);dispute=await client.dispute(caseId)}
  webhook={id:n.providerEventId,event_type:n.providerEventType,create_time:n.occurredAt,resource:dispute?{dispute_id:caseId}:refund?{id:caseId}:{id:capture.id}};
 }
 const verified=await normalizePayPalCapture({config:client.config,...bound,order,capture,webhook,refund,dispute});
 return {...verified,providerEventId:n.providerEventId};
}

/** Bounded polling recovers lost returns/webhooks and rechecks past captures without submitting another payment. */
export async function recoverPayPalOrders(db:any,client:PayPalClient){
 const c=client.config,notifications=await db.from('commerce_paypal_notifications').select('event_id,event_type,event_at,resource_id').eq('environment',c.environment).eq('merchant_id',c.merchantId).eq('client_id',c.clientId).eq('state','RECEIVED').lte('next_reconcile_at',iso()).order('next_reconcile_at').limit(5);
 if(notifications.error)throw Error('PAYPAL_NOTIFICATION_RECOVERY_UNAVAILABLE');const results:any[]=[];
 for(const row of notifications.data??[]){
  const identity={environment:c.environment,merchant_id:c.merchantId,client_id:c.clientId,event_id:row.event_id};
  try{
   const event={id:row.event_id,event_type:row.event_type,create_time:row.event_at,resource:row.event_type.startsWith('CUSTOMER.DISPUTE.')?{dispute_id:row.resource_id}:{id:row.resource_id}};
   results.push(await handlePayPalWebhook(db,client,event));await db.from('commerce_paypal_notifications').update({state:'PROCESSED',last_error:null}).match(identity);
  }catch{await db.from('commerce_paypal_notifications').update({next_reconcile_at:iso(300000),last_error:'PAYPAL_NOTIFICATION_RETRYABLE'}).match(identity);results.push({state:'PAYPAL_NOTIFICATION_RETRYABLE'})}
 }
 const due=await db.from('commerce_paypal_orders').select('checkout_id').eq('environment',client.config.environment).eq('merchant_id',client.config.merchantId).eq('client_id',client.config.clientId).neq('state','UNPAID_CLOSED').lte('next_reconcile_at',iso()).order('next_reconcile_at').limit(10);
 if(due.error)throw Error('PAYPAL_RECOVERY_UNAVAILABLE');
 for(const row of due.data??[]){
  try{results.push(await reconcilePayPalCheckout(db,client,row.checkout_id))}
  catch{await db.from('commerce_paypal_orders').update({next_reconcile_at:iso(300000),last_error:'PAYPAL_SOURCE_RECOVERY_RETRYABLE'}).eq('checkout_id',row.checkout_id);results.push({state:'PAYPAL_SOURCE_RECOVERY_RETRYABLE',checkout_id:row.checkout_id})}
 }
 return results;
}
