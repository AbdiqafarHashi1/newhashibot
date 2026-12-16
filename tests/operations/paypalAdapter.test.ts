import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PayPalClient,PAYPAL_WEBHOOK_EVENTS,assertPayPalOrder,normalizePayPalCapture,paypalApprovalUrl,paypalConfig,paypalDecimal,paypalMinor,type PayPalConfig,type PayPalWebhook} from '../../supabase/functions/_shared/paypal-adapter';
import {redactCommerceSettings,commerceEnvironment} from '../../supabase/functions/_shared/commerce-provider-settings';

const config:PayPalConfig={clientId:'client-fixture',clientSecret:'secret-fixture',merchantId:'MERCHANTFIXTURE',webhookId:'WEBHOOKFIXTURE',environment:'production',businessApproved:true};
function fixture(){
 const now=new Date(Date.now()-1000).toISOString(),id='11111111-1111-4111-8111-111111111111';
 const checkout={id,customer_id:'22222222-2222-4222-8222-222222222222',product_code:'VIP_SIGNALS',amount_minor:2900,currency:'USD',price_version:1,safe_return_url:'https://hashibot.app/payment/result',expires_at:new Date(Date.now()+900000).toISOString()};
 const binding={checkout_id:id,environment:'production',merchant_id:config.merchantId,client_id:config.clientId,order_id:'ORDERFIXTURE',capture_id:'CAPTUREFIXTURE',fixed_period_days:30,configuration_revision:1,created_at:now};
 const capture={id:'CAPTUREFIXTURE',amount:{currency_code:'USD',value:'29.00'},payee:{merchant_id:config.merchantId},final_capture:true,supplementary_data:{related_ids:{order_id:'ORDERFIXTURE'}},status:'COMPLETED',create_time:now,update_time:now};
 const order={id:'ORDERFIXTURE',intent:'CAPTURE',status:'COMPLETED',purchase_units:[{reference_id:id,custom_id:id,invoice_id:`HB-${id}`,payee:{merchant_id:config.merchantId},amount:{currency_code:'USD',value:'29.00'},payments:{captures:[capture]}}],links:[{rel:'payer-action',href:'https://www.paypal.com/checkoutnow?token=ORDERFIXTURE'}]};
 return {config,checkout,binding,capture,order};
}
test('PayPal USD amounts are exact cents and reject alternate currencies, fractional cents, exponents and overflow',()=>{
 assert.equal(paypalMinor({currency_code:'USD',value:'29.00'}),2900);assert.equal(paypalMinor({currency_code:'USD',value:'0.9'}),90);assert.equal(paypalDecimal(2901),'29.01');
 for(const value of ['1.001','1e3','-1','NaN','10000000000000000000'])assert.throws(()=>paypalMinor({currency_code:'USD',value}),/EXACT_MONEY/);
 assert.throws(()=>paypalMinor({currency_code:'KES',value:'2900'}),/EXACT_MONEY/);assert.throws(()=>paypalDecimal(1.1),/EXACT_MONEY/);
});

test('hosted create uses server price, merchant, fixed checkout identity, PAY_NOW and stable create/capture IDs',async()=>{
 const calls:{url:string;init:RequestInit}[]=[],f=fixture();
 const fetcher=(async(url:any,init:any)=>{calls.push({url:String(url),init});return new Response(JSON.stringify(String(url).endsWith('/token')?{access_token:'access-fixture',token_type:'Bearer'}:f.order),{status:200})}) as typeof fetch;
 const client=new PayPalClient(config,fetcher);await client.createOrder(f.checkout,{...f.binding,order_id:null,capture_id:null});await client.capture(f.order.id,f.checkout.id);
 assert.equal(calls.length,3);assert.ok(calls.every(c=>c.url.startsWith('https://api-m.paypal.com/')));assert.equal(calls[0].init.body,'grant_type=client_credentials');
 const create=JSON.parse(calls[1].init.body as string),headers=calls[1].init.headers as Record<string,string>;
 assert.equal(headers['PayPal-Request-Id'],`hb-create-${f.checkout.id}`);assert.equal((calls[2].init.headers as any)['PayPal-Request-Id'],`hb-capture-${f.checkout.id}`);
 assert.deepEqual(create.purchase_units[0].amount,{currency_code:'USD',value:'29.00'});assert.equal(create.purchase_units[0].custom_id,f.checkout.id);assert.equal(create.purchase_units[0].payee.merchant_id,config.merchantId);
 assert.equal(create.payment_source.paypal.experience_context.user_action,'PAY_NOW');assert.equal(create.payment_source.paypal.experience_context.shipping_preference,'NO_SHIPPING');assert.equal(create.intent,'CAPTURE');
 assert.ok(create.payment_source.paypal.experience_context.return_url.includes(`checkout=${f.checkout.id}`));assert.equal('plan_id' in create,false);
 await assert.rejects(client.request('https://attacker.invalid'),/FIXED_ENDPOINT/);await assert.rejects(client.order('../anything'),/SOURCE_ID/);
});

test('completed native capture is one-off evidence and every amount/merchant/order/customer substitution is rejected',async()=>{
 const valid=await normalizePayPalCapture(fixture());assert.equal(valid.paymentStatus,'SUCCEEDED');assert.equal(valid.periodEnd,null);assert.equal(valid.providerSubscriptionId,null);assert.equal(valid.provider,'PAYPAL');assert.equal(valid.safeEvidence.one_off,true);
 const mutate=[
  (f:ReturnType<typeof fixture>)=>{f.capture.payee.merchant_id='OTHER'},
  (f:ReturnType<typeof fixture>)=>{f.capture.amount.value='1.00'},
  (f:ReturnType<typeof fixture>)=>{f.capture.final_capture=false},
  (f:ReturnType<typeof fixture>)=>{f.capture.supplementary_data.related_ids.order_id='OTHER'},
  (f:ReturnType<typeof fixture>)=>{f.order.purchase_units[0].custom_id='OTHER'},
  (f:ReturnType<typeof fixture>)=>{f.order.purchase_units[0].invoice_id='OTHER'},
  (f:ReturnType<typeof fixture>)=>{f.order.purchase_units.push(f.order.purchase_units[0])},
  (f:ReturnType<typeof fixture>)=>{f.order.purchase_units[0].payments.captures.push({...f.capture,id:'OTHER'})},
  (f:ReturnType<typeof fixture>)=>{f.binding.environment='sandbox'},
  (f:ReturnType<typeof fixture>)=>{f.binding.client_id='OTHER'},
 ];
 for(const change of mutate){const f=fixture();change(f);await assert.rejects(normalizePayPalCapture(f),/MISMATCH/)}
 const f=fixture();await assert.rejects(normalizePayPalCapture({...f,webhook:{id:'EVENTFIXTURE',event_type:'PAYMENT.CAPTURE.COMPLETED',create_time:f.capture.create_time,resource:{id:'UNRELATED'}}}),/EVENT_PAYMENT_MISMATCH/);
 assert.throws(()=>assertPayPalOrder(config,{...f.checkout,product_code:'FOUNDING_AUTO_EXECUTION'}, {...f.binding,fixed_period_days:7},f.order),/BINDING_MISMATCH/);
});

test('pending and declined native captures require review; neither authorizes paid access',async()=>{
 for(const status of ['PENDING','DECLINED','DENIED','FAILED']){const f=fixture();f.capture.status=status;const n=await normalizePayPalCapture(f);assert.equal(n.reconciliationRequired,true);assert.notEqual(n.paymentStatus,'SUCCEEDED')}
 const f=fixture();const n=await normalizePayPalCapture({...f,config:{...config,environment:'sandbox'},binding:{...f.binding,environment:'sandbox'}});assert.equal(n.safeEvidence.sandbox,true);
});

test('refunds, partial refunds, reversals and disputes stay scoped to the original captured payment',async()=>{
 const f=fixture(),webhook:PayPalWebhook={id:'EVENTREFUND',event_type:'PAYMENT.CAPTURE.REFUNDED',create_time:f.capture.update_time,resource:{id:'REFUNDFIXTURE'}};
 const refund={id:'REFUNDFIXTURE',status:'COMPLETED',amount:{currency_code:'USD',value:'10.00'},links:[{rel:'up',href:'https://api-m.paypal.com/v2/payments/captures/CAPTUREFIXTURE'}]};
 let n=await normalizePayPalCapture({...f,webhook,refund});assert.equal(n.paymentStatus,'PARTIALLY_REFUNDED');assert.equal(n.safeEvidence.case_amount_minor,1000);assert.equal(n.providerPaymentId,f.capture.id);
 n=await normalizePayPalCapture({...f,webhook,refund:{...refund,amount:{currency_code:'USD',value:'29.00'}}});assert.equal(n.paymentStatus,'REFUNDED');
 await assert.rejects(normalizePayPalCapture({...f,webhook,refund:{...refund,amount:{currency_code:'USD',value:'29.01'}}}),/REFUND_AMOUNT/);
 await assert.rejects(normalizePayPalCapture({...f,webhook,refund:{...refund,links:[{rel:'up',href:'https://attacker.invalid/v2/payments/captures/CAPTUREFIXTURE'}]}}),/REFUND_SOURCE/);
 n=await normalizePayPalCapture({...f,webhook:{...webhook,event_type:'PAYMENT.CAPTURE.REVERSED',resource:{id:f.capture.id}}});assert.equal(n.paymentStatus,'REVERSED');
 const dispute={dispute_id:'PP-D-FIXTURE',status:'OPEN',dispute_amount:{currency_code:'USD',value:'29.00'},disputed_transactions:[{seller_transaction_id:f.capture.id}]};
 const dw={...webhook,event_type:'CUSTOMER.DISPUTE.CREATED',resource:{dispute_id:dispute.dispute_id}};n=await normalizePayPalCapture({...f,webhook:dw,dispute});assert.equal(n.paymentStatus,'DISPUTED');assert.equal(n.reconciliationRequired,false);
 n=await normalizePayPalCapture({...f,webhook:{...dw,event_type:'CUSTOMER.DISPUTE.RESOLVED'},dispute:{...dispute,status:'RESOLVED'}});assert.equal(n.reconciliationRequired,true,'resolved disputes cannot award a new paid term');
});

test('approval URLs and notification verification use only the configured PayPal environment',async()=>{
 const f=fixture();assert.equal(paypalApprovalUrl(config,f.order),'https://www.paypal.com/checkoutnow?token=ORDERFIXTURE');
 for(const href of ['https://www.paypal.com.attacker.invalid/checkoutnow?token=ORDERFIXTURE','https://www.paypal.com/checkoutnow?token=OTHER','https://www.sandbox.paypal.com/checkoutnow?token=ORDERFIXTURE','javascript:alert(1)'])assert.throws(()=>paypalApprovalUrl(config,{...f.order,links:[{rel:'approve',href}]}));
 const headers=new Headers({'paypal-transmission-id':'TXFIXTURE','paypal-transmission-time':f.capture.create_time,'paypal-transmission-sig':'sigfixture','paypal-cert-url':'https://api.paypal.com/v1/notifications/certs/CERTFIXTURE','paypal-auth-algo':'SHA256withRSA'});
 const event={id:'EVENTFIXTURE',event_type:'PAYMENT.CAPTURE.COMPLETED',create_time:f.capture.create_time,resource:{id:f.capture.id}};
 let success=true,posts=0;
 const client=new PayPalClient(config,(async(url:any,init:any)=>{
  if(String(url).endsWith('/token'))return new Response(JSON.stringify({access_token:'fixture',token_type:'Bearer'}));
  assert.equal(String(url),'https://api-m.paypal.com/v1/notifications/verify-webhook-signature');posts++;const body=JSON.parse(init.body);assert.equal(body.webhook_id,'WEBHOOKFIXTURE');assert.equal(body.webhook_event.id,event.id);return new Response(JSON.stringify({verification_status:success?'SUCCESS':'FAILURE'}));
 }) as typeof fetch);
 assert.equal((await client.verifyWebhook(JSON.stringify(event),headers)).id,event.id);success=false;await assert.rejects(client.verifyWebhook(JSON.stringify(event),headers),/SIGNATURE_INVALID/);
 headers.set('paypal-cert-url','https://attacker.invalid/private');await assert.rejects(client.verifyWebhook(JSON.stringify(event),headers),/CERT_INVALID/);assert.equal(posts,2,'the untrusted certificate URL was never fetched');
});

test('configuration verifies this application webhook and redacts both credentials',async()=>{
 const url='https://fixture.supabase.co/functions/v1/paypal-webhook';let webhookUrl=url;
 const transport=(async(path:any)=>new Response(JSON.stringify(String(path).endsWith('/token')?{access_token:'fixture',token_type:'Bearer'}:{id:config.webhookId,url:webhookUrl,event_types:PAYPAL_WEBHOOK_EVENTS.map(name=>({name}))}))) as typeof fetch;
 assert.equal((await new PayPalClient(config,transport).verifyConfiguration(url)).paymentTestRequired,true);
 webhookUrl='https://attacker.invalid';await assert.rejects(new PayPalClient(config,transport).verifyConfiguration(url),/WEBHOOK_CONFIGURATION/);
 webhookUrl=url;await assert.rejects(new PayPalClient({...config,businessApproved:false},transport).verifyConfiguration(url),/MERCHANT_APPROVAL/);
 const values={PAYPAL_CLIENT_ID:'client-fixture',PAYPAL_CLIENT_SECRET:'secret-fixture',PAYPAL_MERCHANT_ID:config.merchantId,PAYPAL_WEBHOOK_ID:config.webhookId,PAYPAL_ENVIRONMENT:'production',PAYPAL_BUSINESS_APPROVED:'true'};
 assert.ok(paypalConfig(k=>values[k as keyof typeof values]));const redacted=redactCommerceSettings('PAYPAL',values);assert.deepEqual(redacted.PAYPAL_CLIENT_SECRET,{present:true});assert.deepEqual(redacted.PAYPAL_CLIENT_ID,{present:true});assert.ok(!JSON.stringify(redacted).includes('secret-fixture'));
 const get=await commerceEnvironment({rpc:async(_fn:string,args:any)=>({data:args.p_provider==='PAYPAL'?values:null})},()=>undefined);assert.equal(get('PAYPAL_MERCHANT_ID'),config.merchantId);
});
