import {test} from 'node:test';
import assert from 'node:assert/strict';
import {release1SaleDecision} from '../../supabase/functions/_shared/release1-sales-policy.ts';

const vip={product:'VIP_SIGNALS',provider:'MPESA',currency:'KES',termDays:30,amountMinor:350000,salesEnabled:true,promotedStrategies:0,analysisServiceReady:true};

test('server-approved seven-day and thirty-day prices reach automated VIP checkout',()=>{
 assert.equal(release1SaleDecision({...vip,termDays:7,amountMinor:120000}),null);
 assert.equal(release1SaleDecision(vip),null);
 // The current configured price, rather than a second hard-coded price, is authoritative.
 assert.equal(release1SaleDecision({...vip,termDays:7,amountMinor:150000}),null);
 assert.equal(release1SaleDecision({...vip,amountMinor:400000}),null);
 for(const termDays of [undefined,0,1,8,29,31,NaN])assert.equal(release1SaleDecision({...vip,termDays}),'OFFICIAL_VIP_PRICE_REQUIRED');
 for(const amountMinor of [0,-100,1,100.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.equal(release1SaleDecision({...vip,amountMinor}),'OFFICIAL_VIP_PRICE_REQUIRED');
 assert.equal(release1SaleDecision({...vip,currency:'USD'}),'OFFICIAL_VIP_PRICE_REQUIRED');
});

test('price availability never bypasses source readiness or the sales switches',()=>{
 assert.equal(release1SaleDecision({...vip,termDays:7,salesEnabled:false}),'RELEASE1_SALES_PAUSED');
 assert.equal(release1SaleDecision({...vip,analysisServiceReady:false}),'STRATEGY_CERTIFICATION_REQUIRED');
 assert.equal(release1SaleDecision({...vip,analysisServiceReady:false,promotedStrategies:1}),null);
 assert.equal(release1SaleDecision({...vip,provider:'UNCONFIGURED'}),'UNSUPPORTED_PROVIDER');
 assert.equal(release1SaleDecision({...vip,product:'FREE_SIGNALS'}),'UNSUPPORTED_PRODUCT');
});

test('execution purchase accepts only the approved thirty-day fixed-term shape',()=>{
 const execution={...vip,product:'FOUNDING_AUTO_EXECUTION',amountMinor:250000,release2Enabled:true};
 assert.equal(release1SaleDecision(execution),null);
 assert.equal(release1SaleDecision({...execution,release2Enabled:false}),'RELEASE2_NOT_AVAILABLE');
 for(const termDays of [undefined,7,29,31])assert.equal(release1SaleDecision({...execution,termDays}),'APPROVED_EXECUTION_PRICE_REQUIRED');
 for(const amountMinor of [0,-100,250000.5,250001,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.equal(release1SaleDecision({...execution,amountMinor}),'APPROVED_EXECUTION_PRICE_REQUIRED');
 assert.equal(release1SaleDecision({...execution,currency:'USD'}),'APPROVED_EXECUTION_PRICE_REQUIRED');
});

test('one-off PayPal terms use server USD prices while existing Whop rules remain intact',()=>{
 const paypal={...vip,provider:'PAYPAL',currency:'USD',amountMinor:2900};
 assert.equal(release1SaleDecision(paypal),null);
 assert.equal(release1SaleDecision({...paypal,termDays:7,amountMinor:1000}),null);
 assert.equal(release1SaleDecision({...paypal,currency:'KES'}),'OFFICIAL_VIP_PRICE_REQUIRED');
 assert.equal(release1SaleDecision({...paypal,termDays:undefined}),'OFFICIAL_VIP_PRICE_REQUIRED');
 assert.equal(release1SaleDecision({...paypal,product:'FOUNDING_AUTO_EXECUTION',amountMinor:10000,release2Enabled:true}),null);
 assert.equal(release1SaleDecision({...paypal,product:'FOUNDING_AUTO_EXECUTION',termDays:7,release2Enabled:true}),'APPROVED_EXECUTION_PRICE_REQUIRED');
 assert.equal(release1SaleDecision({...vip,provider:'WHOP',currency:'USD',amountMinor:2900,termDays:undefined}),null);
 assert.equal(release1SaleDecision({...vip,provider:'WHOP',currency:'USD',amountMinor:1}),'OFFICIAL_VIP_PRICE_REQUIRED');
});
