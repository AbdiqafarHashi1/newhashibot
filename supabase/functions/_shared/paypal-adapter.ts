import type {NormalizedCommerceEvent} from './commerce-events.ts';
import {sha256Hex} from './commerce-events.ts';

/** Standard hosted Checkout only. Card/guest availability is controlled by PayPal. */
export type PayPalConfig = {
  clientId:string; clientSecret:string; merchantId:string; webhookId:string;
  environment:'sandbox'|'production'; businessApproved:boolean;
};
export type PayPalCheckout = {
  id:string; customer_id:string; product_code:string; amount_minor:number|string;
  currency:string; price_version:number; safe_return_url:string; expires_at:string;
};
export type PayPalBinding = {
  checkout_id:string; environment:string; merchant_id:string; client_id:string;
  order_id:string|null; capture_id:string|null; fixed_period_days:number;
  configuration_revision:number; created_at:string; capture_started_at?:string|null;
};
export type PayPalWebhook = {id:string;event_type:string;create_time:string;resource:Record<string,any>};
const idPattern=/^[A-Za-z0-9-]{3,100}$/;
const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const time=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?v:null;
export const PAYPAL_WEBHOOK_EVENTS=[
  'CHECKOUT.ORDER.APPROVED','CHECKOUT.PAYMENT-APPROVAL.REVERSED',
  'PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED',
  'CUSTOMER.DISPUTE.CREATED','CUSTOMER.DISPUTE.UPDATED','CUSTOMER.DISPUTE.RESOLVED',
] as const;

export function paypalConfig(get:(key:string)=>string|undefined):PayPalConfig|null {
  const clientId=get('PAYPAL_CLIENT_ID')?.trim(),clientSecret=get('PAYPAL_CLIENT_SECRET')?.trim(),
    merchantId=get('PAYPAL_MERCHANT_ID')?.trim(),webhookId=get('PAYPAL_WEBHOOK_ID')?.trim(),
    environment=get('PAYPAL_ENVIRONMENT')??'sandbox';
  if(!clientId||!clientSecret||!merchantId||!webhookId||!idPattern.test(merchantId)||!idPattern.test(webhookId)||!['sandbox','production'].includes(environment))return null;
  return {clientId,clientSecret,merchantId,webhookId,environment:environment as PayPalConfig['environment'],businessApproved:get('PAYPAL_BUSINESS_APPROVED')==='true'};
}

export function paypalMinor(money:any,currency='USD'):number {
  if(currency!=='USD'||money?.currency_code!==currency||typeof money.value!=='string'||!/^\d{1,13}(?:\.\d{1,2})?$/.test(money.value))throw Error('PAYPAL_EXACT_MONEY_REQUIRED');
  const [whole,fraction='']=money.value.split('.'),amount=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(amount)||amount<0)throw Error('PAYPAL_EXACT_MONEY_REQUIRED');
  return amount;
}
export function paypalDecimal(minor:number):string {
  if(!Number.isSafeInteger(minor)||minor<=0)throw Error('PAYPAL_EXACT_MONEY_REQUIRED');
  return `${Math.floor(minor/100)}.${String(minor%100).padStart(2,'0')}`;
}
export function paypalBase(c:PayPalConfig){return c.environment==='production'?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com'}

/** A request-scoped client; credentials, tokens and raw provider payloads are never logged. */
export class PayPalClient {
  private accessToken:string|undefined;
  constructor(readonly config:PayPalConfig,private transport:typeof fetch=fetch){}
  private async json(response:Response){
    if(!response.ok)throw Error('PAYPAL_PROVIDER_REQUEST_FAILED');
    const raw=await response.text();if(new TextEncoder().encode(raw).byteLength>524288)throw Error('PAYPAL_RESPONSE_TOO_LARGE');
    try{return JSON.parse(raw)}catch{throw Error('PAYPAL_RESPONSE_INVALID')}
  }
  async authenticate(){
    if(!this.accessToken){
      const c=this.config,response=await this.transport(`${paypalBase(c)}/v1/oauth2/token`,{method:'POST',headers:{Authorization:`Basic ${btoa(`${c.clientId}:${c.clientSecret}`)}`,'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',redirect:'error',signal:AbortSignal.timeout(12000)});
      const data=await this.json(response);if(typeof data.access_token!=='string'||data.token_type?.toLowerCase()!=='bearer')throw Error('PAYPAL_AUTH_FAILED');this.accessToken=data.access_token;
    }
    return this.accessToken;
  }
  async request(path:string,body?:unknown,requestId?:string){
    if(!/^\/v[12]\/[A-Za-z0-9_/-]+$/.test(path))throw Error('PAYPAL_FIXED_ENDPOINT_REQUIRED');
    const token=await this.authenticate(),response=await this.transport(`${paypalBase(this.config)}${path}`,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Prefer:'return=representation',...(requestId?{'PayPal-Request-Id':requestId}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(12000)});
    return this.json(response);
  }
  async verifyConfiguration(callbackUrl:string){
    const webhook=await this.request(`/v1/notifications/webhooks/${this.config.webhookId}`);
    if(webhook.id!==this.config.webhookId||webhook.url!==callbackUrl||!Array.isArray(webhook.event_types)||!PAYPAL_WEBHOOK_EVENTS.every(name=>webhook.event_types.some((e:any)=>e?.name===name||e?.name==='*')))throw Error('PAYPAL_WEBHOOK_CONFIGURATION_REQUIRED');
    if(this.config.environment==='production'&&!this.config.businessApproved)throw Error('PAYPAL_MERCHANT_APPROVAL_REQUIRED');
    return {environment:this.config.environment,merchantId:this.config.merchantId,paymentTestRequired:true};
  }
  async createOrder(checkout:PayPalCheckout,binding:PayPalBinding){
    assertPayPalBinding(this.config,checkout,binding);
    const returned=new URL(checkout.safe_return_url);if(returned.protocol!=='https:'||returned.username||returned.password)throw Error('PAYPAL_RETURN_URL_INVALID');
    returned.searchParams.set('checkout',checkout.id);returned.searchParams.set('paypal','return');
    const cancelled=new URL(returned);cancelled.searchParams.set('paypal','cancel');
    const value=paypalDecimal(Number(checkout.amount_minor));
    return this.request('/v2/checkout/orders',{
      intent:'CAPTURE',purchase_units:[{reference_id:checkout.id,custom_id:checkout.id,invoice_id:`HB-${checkout.id}`,payee:{merchant_id:this.config.merchantId},description:`HashiBot ${checkout.product_code==='VIP_SIGNALS'?'VIP access':'execution access'} · ${binding.fixed_period_days} days`,amount:{currency_code:'USD',value}}],
      payment_source:{paypal:{experience_context:{brand_name:'HashiBot',shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW',return_url:returned.toString(),cancel_url:cancelled.toString()}}},
    },`hb-create-${checkout.id}`);
  }
  private async identified(path:string,id:string,field='id'){assertPayPalId(id);const data=await this.request(`${path}/${id}`);if(data?.[field]!==id)throw Error('PAYPAL_SOURCE_ID_MISMATCH');return data}
  async order(id:string){return this.identified('/v2/checkout/orders',id)}
  async capture(id:string,checkoutId:string){assertPayPalId(id);if(!uuidPattern.test(checkoutId))throw Error('PAYPAL_CHECKOUT_REQUIRED');return this.request(`/v2/checkout/orders/${id}/capture`,{},`hb-capture-${checkoutId}`)}
  async payment(id:string){return this.identified('/v2/payments/captures',id)}
  async refund(id:string){return this.identified('/v2/payments/refunds',id)}
  async dispute(id:string){return this.identified('/v1/customer/disputes',id,'dispute_id')}
  async verifyWebhook(raw:string,headers:Headers):Promise<PayPalWebhook>{
    const names=['paypal-transmission-id','paypal-transmission-time','paypal-transmission-sig','paypal-cert-url','paypal-auth-algo'];
    if(names.some(key=>!headers.get(key)||headers.get(key)!.length>4096)||new TextEncoder().encode(raw).byteLength>262144)throw Error('PAYPAL_WEBHOOK_SIGNATURE_REQUIRED');
    const cert=new URL(headers.get('paypal-cert-url')!);const hosts=this.config.environment==='production'?['api.paypal.com','api-m.paypal.com']:['api.sandbox.paypal.com','api-m.sandbox.paypal.com'];
    if(cert.protocol!=='https:'||!hosts.includes(cert.hostname)||cert.port||cert.username||cert.password||cert.search||cert.hash||!/^\/v1\/notifications\/certs\/[A-Za-z0-9-]+$/.test(cert.pathname))throw Error('PAYPAL_WEBHOOK_CERT_INVALID');
    const event=JSON.parse(raw);if(!idPattern.test(event?.id)||typeof event.event_type!=='string'||!time(event.create_time)||!event.resource||Array.isArray(event.resource))throw Error('PAYPAL_WEBHOOK_INVALID');
    // Verification is posted only to the configured fixed API host. We never fetch a supplied cert URL.
    const verified=await this.request('/v1/notifications/verify-webhook-signature',{auth_algo:headers.get('paypal-auth-algo'),cert_url:cert.toString(),transmission_id:headers.get('paypal-transmission-id'),transmission_sig:headers.get('paypal-transmission-sig'),transmission_time:headers.get('paypal-transmission-time'),webhook_id:this.config.webhookId,webhook_event:event});
    if(verified.verification_status!=='SUCCESS')throw Error('PAYPAL_WEBHOOK_SIGNATURE_INVALID');return event;
  }
}

export function assertPayPalId(id:unknown):asserts id is string{if(typeof id!=='string'||!idPattern.test(id))throw Error('PAYPAL_SOURCE_ID_REQUIRED')}
export function assertPayPalBinding(c:PayPalConfig,checkout:PayPalCheckout,binding:PayPalBinding){
  const days=Number(binding.fixed_period_days);
  if(!uuidPattern.test(checkout.id)||binding.checkout_id!==checkout.id||binding.environment!==c.environment||binding.merchant_id!==c.merchantId||binding.client_id!==c.clientId||checkout.currency!=='USD'||!Number.isSafeInteger(Number(checkout.amount_minor))||Number(checkout.amount_minor)<=0||!(checkout.product_code==='VIP_SIGNALS'?[7,30].includes(days):checkout.product_code==='FOUNDING_AUTO_EXECUTION'&&days===30))throw Error('PAYPAL_CHECKOUT_BINDING_MISMATCH');
}
export function assertPayPalOrder(c:PayPalConfig,checkout:PayPalCheckout,binding:PayPalBinding,order:any){
  assertPayPalBinding(c,checkout,binding);assertPayPalId(order?.id);
  const units=order.purchase_units;
  if(binding.order_id&&binding.order_id!==order.id||order.intent!=='CAPTURE'||!Array.isArray(units)||units.length!==1)throw Error('PAYPAL_ORDER_MISMATCH');
  const unit=units[0];
  if(unit.reference_id!==checkout.id||unit.custom_id!==checkout.id||unit.invoice_id!==`HB-${checkout.id}`||unit.payee?.merchant_id!==c.merchantId||paypalMinor(unit.amount)!==Number(checkout.amount_minor))throw Error('PAYPAL_ORDER_LINEAGE_MISMATCH');
  return unit;
}
export function paypalApprovalUrl(c:PayPalConfig,order:any):string{
  const link=order.links?.find((l:any)=>l.rel==='payer-action'||l.rel==='approve');if(typeof link?.href!=='string')throw Error('PAYPAL_APPROVAL_LINK_REQUIRED');
  const url=new URL(link.href),host=c.environment==='production'?'www.paypal.com':'www.sandbox.paypal.com';
  if(url.protocol!=='https:'||url.hostname!==host||url.port||url.username||url.password||url.hash||url.pathname!=='/checkoutnow'||url.searchParams.get('token')!==order.id)throw Error('PAYPAL_APPROVAL_LINK_INVALID');return url.toString();
}
export function paypalRelatedCapture(resource:any,c:PayPalConfig):string|null {
  const direct=resource?.supplementary_data?.related_ids?.capture_id;
  if(typeof direct==='string'&&idPattern.test(direct))return direct;
  const hosts=c.environment==='production'?['api.paypal.com','api-m.paypal.com']:['api.sandbox.paypal.com','api-m.sandbox.paypal.com'];
  for(const link of Array.isArray(resource?.links)?resource.links:[]){if(link?.rel!=='up'||typeof link.href!=='string')continue;
    try{const u=new URL(link.href),match=u.pathname.match(/^\/v2\/payments\/captures\/([A-Za-z0-9-]{3,100})$/);if(u.protocol==='https:'&&hosts.includes(u.hostname)&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&match)return match[1]}catch{/* Unusable link is not authority. */}
  }return null;
}

export async function normalizePayPalCapture(input:{config:PayPalConfig;checkout:PayPalCheckout;binding:PayPalBinding;order:any;capture:any;webhook?:PayPalWebhook;dispute?:any;refund?:any}):Promise<NormalizedCommerceEvent>{
  const {config:c,checkout,binding,order,capture,webhook,dispute,refund}=input;
  const unit=assertPayPalOrder(c,checkout,binding,order);assertPayPalId(capture?.id);
  if(!Array.isArray(unit.payments?.captures)||unit.payments.captures.length!==1||unit.payments.captures[0]?.id!==capture.id||binding.capture_id&&binding.capture_id!==capture.id||capture.payee?.merchant_id!==c.merchantId||paypalMinor(capture.amount)!==Number(checkout.amount_minor)||capture.final_capture!==true||capture.supplementary_data?.related_ids?.order_id!==order.id)throw Error('PAYPAL_CAPTURE_LINEAGE_MISMATCH');
  const created=time(capture.create_time),updated=time(capture.update_time)??created;
  if(!created||!updated||Date.parse(created)>Date.now()+300000||Date.parse(updated)>Date.now()+300000||Date.parse(updated)<Date.parse(created))throw Error('PAYPAL_CAPTURE_TIME_REQUIRED');
  if(webhook?.event_type.startsWith('PAYMENT.CAPTURE.')&&webhook.event_type!=='PAYMENT.CAPTURE.REFUNDED'&&webhook.resource.id!==capture.id)throw Error('PAYPAL_EVENT_PAYMENT_MISMATCH');
  let status:NormalizedCommerceEvent['paymentStatus']=capture.status==='COMPLETED'?'SUCCEEDED':capture.status==='REFUNDED'?'REFUNDED':capture.status==='PARTIALLY_REFUNDED'?'PARTIALLY_REFUNDED':capture.status==='REVERSED'?'REVERSED':capture.status==='DENIED'||capture.status==='DECLINED'||capture.status==='FAILED'?'FAILED':'PENDING';
  let caseType:NormalizedCommerceEvent['caseType']=status==='REFUNDED'?'REFUND':status==='PARTIALLY_REFUNDED'?'PARTIAL_REFUND':status==='REVERSED'?'REVERSAL':null;
  let requiresReview=status==='PENDING'||status==='FAILED',occurredAt=updated,caseAmount:number|null=null;
  if(webhook?.event_type==='PAYMENT.CAPTURE.REVERSED'){
    if(webhook.resource.id!==capture.id)throw Error('PAYPAL_EVENT_PAYMENT_MISMATCH');status='REVERSED';caseType='REVERSAL';occurredAt=webhook.create_time;requiresReview=false;
  }
  if(refund){
    if(!webhook||webhook.event_type!=='PAYMENT.CAPTURE.REFUNDED'||refund.id!==webhook.resource.id||refund.status!=='COMPLETED'||paypalRelatedCapture(refund,c)!==capture.id)throw Error('PAYPAL_REFUND_SOURCE_MISMATCH');
    caseAmount=paypalMinor(refund.amount);if(caseAmount<=0||caseAmount>Number(checkout.amount_minor))throw Error('PAYPAL_REFUND_AMOUNT_MISMATCH');
    status=capture.status==='REFUNDED'||caseAmount===Number(checkout.amount_minor)?'REFUNDED':'PARTIALLY_REFUNDED';caseType=status==='REFUNDED'?'REFUND':'PARTIAL_REFUND';occurredAt=time(refund.update_time)??webhook.create_time;requiresReview=false;
  }
  if(dispute){
    if(!webhook||!webhook.event_type.startsWith('CUSTOMER.DISPUTE.')||dispute.dispute_id!==webhook.resource.dispute_id||!Array.isArray(dispute.disputed_transactions)||dispute.disputed_transactions.length!==1||dispute.disputed_transactions[0]?.seller_transaction_id!==capture.id)throw Error('PAYPAL_DISPUTE_SOURCE_MISMATCH');
    caseAmount=paypalMinor(dispute.dispute_amount);if(caseAmount<=0||caseAmount>Number(checkout.amount_minor))throw Error('PAYPAL_DISPUTE_AMOUNT_MISMATCH');
    status='DISPUTED';caseType='DISPUTE';occurredAt=time(dispute.update_time)??webhook.create_time;
    // Resolution may require a refund/reversal or reinstatement review; it cannot grant a second paid term.
    requiresReview=dispute.status==='RESOLVED';
  }
  const providerEventId=webhook?.id??`capture-${capture.id}-${await sha256Hex(`${capture.status}|${updated}`)}`;
  const safeEvidence={source_lookup_confirmed:true,sandbox:c.environment==='sandbox',merchant_id:c.merchantId,order_id:order.id,capture_id:capture.id,one_off:true,fixed_period_days:binding.fixed_period_days,case_amount_minor:caseAmount,case_id:dispute?.dispute_id??refund?.id??null};
  return {schemaVersion:'phase-i/1',provider:'PAYPAL',providerEventId,providerEventType:webhook?.event_type??'capture.source_lookup',providerPaymentId:capture.id,providerCheckoutId:order.id,providerSubscriptionId:null,checkoutId:checkout.id,customerReference:checkout.customer_id,productReference:checkout.product_code,amountMinor:Number(checkout.amount_minor),currency:'USD',paymentStatus:status,occurredAt,verified:true,payloadHash:await sha256Hex(JSON.stringify({providerEventId,status,occurredAt,safeEvidence})),reconciliationRequired:requiresReview,caseType,providerState:String(capture.status),periodStart:null,periodEnd:null,cancelAtPeriodEnd:false,safeEvidence};
}
