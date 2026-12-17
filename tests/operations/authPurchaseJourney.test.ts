import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authPath,onboardingAfterPayment,purchaseDestination,purchaseIntentFromPath,purchaseSelectionLabel,safeReturnTo} from '../../src/lib/authJourney.ts';
import {authResumePath,getOrCreatePurchaseAttemptKey,readPurchaseAttempt,readPurchaseIntent,savePurchaseIntent,startNewPurchase,updatePurchaseAttempt} from '../../src/lib/purchaseIntent.ts';
import {paymentResultView} from '../../src/lib/paymentResultState.ts';

test('local navigation keeps product, account, term and fragment through every email auth link',()=>{
 const destination='/pricing?product=execution&mode=mt5&account=account-1&term=30&provider=paypal#checkout';
 assert.equal(safeReturnTo(destination),destination);
 for(const page of ['login','register','forgot-password'] as const){
  const link=new URL(authPath(page,destination),'https://hashibot.invalid');
  assert.equal(link.pathname,`/${page}`);assert.equal(link.searchParams.get('returnTo'),destination);
 }
 assert.equal(new URL(authResumePath(destination),'https://hashibot.invalid').searchParams.get('returnTo'),destination);
});

test('auth returns reject external, encoded separator, control, malformed and auth-loop destinations',()=>{
 for(const destination of ['https://other.example','//other.example','/\\other.example','/%5cother.example','/%2fother.example','/\n/other.example','/%00other.example','/%ZZ','/login?returnTo=/login','/register','/reset-password','/%2e%2e//other.example','/a/..//other.example','/LOGIN/','/%6cogin','/reset-password/']){
  assert.equal(safeReturnTo(destination,'/pricing#pricing-plans'),'/pricing#pricing-plans',destination);
 }
 assert.equal(safeReturnTo('/admin/setup'),'/admin/setup','approved owner setup remains a valid destination');
});

test('VIP selection round-trips without storage or any payment/access authority',()=>{
 const intent={product:'VIP_SIGNALS' as const,termDays:7 as const,provider:'MPESA' as const};
 const destination=purchaseDestination(intent);
 assert.deepEqual(purchaseIntentFromPath(destination),intent);
 assert.equal(purchaseSelectionLabel(intent),'VIP Signals · 7 days · M-Pesa');
 assert.deepEqual(purchaseIntentFromPath(destination+'&role=admin&paid=true'),intent);
 assert.equal(purchaseDestination({product:'FREE_SIGNALS'}),'/app/onboarding?product=free');
});

test('execution modes survive legacy and current links and require an assigned account before pricing',()=>{
 for(const mode of ['crypto','mt5','prop'] as const){
  const selection=purchaseIntentFromPath(`/execution/${mode}`)!;
  assert.equal(selection.mode,mode);
  assert.equal(purchaseDestination(selection),`/app/execution-onboarding?mode=${mode}`);
  const assigned={...selection,executionAccountId:'account-123',termDays:30 as const,provider:'PAYPAL' as const};
  assert.deepEqual(purchaseIntentFromPath(purchaseDestination(assigned)),assigned);
 }
 assert.equal(purchaseIntentFromPath('/app/execution-onboarding?mode=PROP')?.mode,'prop');
 assert.equal(purchaseIntentFromPath('/app/execution-onboarding?mode=unknown')?.mode,undefined);
});

test('checkout setup uses the server product and does not infer execution access from intent',()=>{
 assert.equal(onboardingAfterPayment('FOUNDING_AUTO_EXECUTION'),'/app/readiness');
 assert.equal(onboardingAfterPayment('VIP_SIGNALS'),'/app/onboarding?product=vip');
 assert.equal(onboardingAfterPayment('UNKNOWN_PRODUCT'),'/app/billing');
 assert.equal(purchaseIntentFromPath('/payment/result?checkout=fixture&paid=true'),null);
});

test('controlled checkout records its assigned idempotency key and keeps it through an interrupted retry',()=>{
 const values=new Map<string,string>();
 const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}};
 const scope='customer.paypal.vip.verify.permit',key='controlled-checkout-fixture';
 assert.equal(getOrCreatePurchaseAttemptKey(scope,storage,key),key);
 updatePurchaseAttempt(scope,'UNCERTAIN','checkout-fixture',storage);
 assert.equal(getOrCreatePurchaseAttemptKey(scope,storage,key),key);
 assert.equal(readPurchaseAttempt(scope,storage)?.checkoutId,'checkout-fixture');
 assert.throws(()=>getOrCreatePurchaseAttemptKey(scope,storage,'different-key'),/PURCHASE_ATTEMPT_KEY_MISMATCH/);
 assert.throws(()=>startNewPurchase(scope,storage),/RECOVER_EXISTING_PURCHASE/);
});

test('payment success requires this checkout, payment and entitlement; execution continues to its own setup',()=>{
 const success={checkoutState:'COMPLETED',paymentState:'SUCCEEDED',hasLineageEntitlement:true};
 assert.equal(paymentResultView(success).entitlementActive,true);
 for(const state of [{...success,checkoutState:'PROVIDER_PENDING'},{...success,paymentState:'PENDING'},{...success,hasLineageEntitlement:false},{...success,checkoutState:'CANCELLED',paymentState:undefined}])assert.equal(paymentResultView(state).entitlementActive,false);
 const execution=paymentResultView({...success,productCode:'FOUNDING_AUTO_EXECUTION'});
 assert.match(execution.body,/execution access/);assert.doesNotMatch(execution.body,/Telegram/);
 assert.equal(paymentResultView({...success,checkoutState:'CANCELLED',paymentState:undefined}).tone,'warning');
});

test('cached selection validates product and ignores role/payment claims; blocked storage does not stop email auth',()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 let value='';
 try{
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=>value,setItem:(_key:string,next:string)=>{value=next;}}});
  savePurchaseIntent({product:'VIP_SIGNALS',termDays:7,provider:'MPESA'});
  assert.deepEqual(readPurchaseIntent(),{product:'VIP_SIGNALS',termDays:7,provider:'MPESA'});
  value=JSON.stringify({product:'VIP_SIGNALS',termDays:7,role:'admin',paid:true,entitlements:['ALL']});
  assert.deepEqual(readPurchaseIntent(),{product:'VIP_SIGNALS',termDays:7});
  value=JSON.stringify({product:'UNKNOWN',role:'admin'});assert.equal(readPurchaseIntent(),null);
  value='not-json';assert.equal(readPurchaseIntent(),null);
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,get(){throw Error('Browser storage disabled');}});
  assert.doesNotThrow(()=>savePurchaseIntent({product:'FREE_SIGNALS'}));assert.equal(readPurchaseIntent(),null);
 }finally{if(original)Object.defineProperty(globalThis,'sessionStorage',original);else Reflect.deleteProperty(globalThis,'sessionStorage');}
});
