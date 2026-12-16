import {test, expect, type Page, type Route} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
import type {ManualPaymentRecord} from '../../src/lib/manualMpesa';
import {authenticateAdministrator, fulfillAdministratorIdentity} from './support/authFixture';

const customerId='11111111-1111-4111-8111-111111111111';
const receiptId='22222222-2222-4222-8222-222222222222';
const priceId='44444444-4444-4444-8444-444444444444';
const customer={id:customerId,aud:'authenticated',role:'authenticated',email:'payer@example.test',email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{full_name:'Manual Payer'},created_at:'2026-01-01T00:00:00Z'};
const retryHeaders={'retry-after':'0','access-control-expose-headers':'retry-after'};
const countHeaders={'content-range':'*/0','access-control-expose-headers':'content-range'};

async function authenticateCustomer(page:Page){
 await page.addInitScript(({ref,user})=>{
  const expires_at=Math.floor(Date.now()/1000)+3600;
  localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({access_token:`e30.${btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}))}.fixture`,refresh_token:'fixture',expires_at,expires_in:3600,token_type:'bearer',user}));
 },{ref:EXPECTED_SUPABASE_PROJECT_REF,user:customer});
}

function paymentFixture({allowGlobalReview=false}:{allowGlobalReview?:boolean}={}){
 const now=new Date().toISOString();
 const record:ManualPaymentRecord={id:receiptId,public_reference:'HBM-0123456789AB',customer_id:customerId,product_code:'VIP_SIGNALS',execution_account_id:null,amount_minor:350000,currency:'KES',term_days:30,recipient_phone:'0748895235',receipt_reference:'UK12345678',payer_name:'Manual Payer',payer_phone:'254712345678',claimed_paid_at:now,customer_note:'',status:'PENDING',submitted_at:now,reviewed_at:null,review_note:null,payment_id:null,entitlement_id:null};
 const state={submitted:false,approved:false,free:false,optionsFail:false,submissionFail:false,historyFail:false,reviewDenied:false,readbackFail:false,submissions:[] as Record<string,unknown>[],reviews:[] as Record<string,unknown>[],freeRequests:[] as string[],commerceCheckouts:0,canonicalReads:0};
 async function handler(route:Route){
  if(await fulfillAdministratorIdentity(route))return;
  const request=route.request(),url=new URL(request.url()),table=url.pathname.split('/').at(-1);
  if(table==='user')return route.fulfill({json:customer});
  if(table==='hashibot_profiles')return route.fulfill({json:{id:customerId,email:customer.email,full_name:'Manual Payer',role:'user'}});
  if(table==='manual_mpesa_options')return state.optionsFail?route.fulfill({status:503,headers:retryHeaders,json:{message:'Backend unavailable'}}):route.fulfill({json:{enabled:true,recipient_phone:'0748895235',prices:[{id:priceId,product_code:'VIP_SIGNALS',amount_minor:350000,currency:'KES',fixed_period_days:30,version:1}]}});
  if(table==='submit_manual_mpesa_payment'){
   const body=request.postDataJSON();state.submissions.push(body);
   if(state.submissionFail)return route.fulfill({status:400,json:{message:'REFERENCE_ALREADY_SUBMITTED'}});
   expect(body).toEqual({p_price_id:priceId,p_receipt_reference:'UK12345678',p_payer_name:'Manual Payer',p_payer_phone:'0712345678',p_paid_at:expect.any(String),p_note:'',p_execution_account_id:null});
   state.submitted=true;record.claimed_paid_at=body.p_paid_at;
   return route.fulfill({json:{state:'PENDING',id:receiptId,public_reference:record.public_reference}});
  }
  if(table==='commerce_manual_payments'){
   if(!allowGlobalReview)expect(url.searchParams.get('customer_id')).toBe(`eq.${customerId}`);
   else expect([null,`eq.${customerId}`]).toContain(url.searchParams.get('customer_id'));
   expect(Number(url.searchParams.get('limit'))).toBeLessThanOrEqual(26);
   if(state.historyFail||(state.approved&&state.readbackFail))return route.fulfill({status:503,headers:retryHeaders,json:{message:'History unavailable'}});
   const status=url.searchParams.get('status');
   return route.fulfill({json:state.submitted&&(!status||status===`eq.${record.status}`)?[record]:[]});
  }
  if(table==='commerce_manual_payment_settings')return route.fulfill({json:{enabled:true,recipient_phone:'0748895235'}});
  if(table==='review_manual_mpesa_payment'){
   const body=request.postDataJSON();state.reviews.push(body);
   if(state.reviewDenied)return route.fulfill({status:403,json:{message:'ADMIN_REQUIRED'}});
   expect(body).toEqual({p_request_id:receiptId,p_decision:'APPROVE',p_receipt_reference:'UK12345678',p_amount_minor:350000,p_paid_at:expect.any(String),p_note:'Matched the actual received transfer and sender',p_recipient_confirmed:true});
   state.approved=true;Object.assign(record,{status:'APPROVED',reviewed_at:now,review_note:body.p_note,payment_id:'verified-payment',entitlement_id:'paid-entitlement'});
   return route.fulfill({json:{state:'APPROVED',public_reference:record.public_reference}});
  }
  if(table==='my_release1_customer_subscription'){
   state.canonicalReads++;
   return route.fulfill({json:state.approved?{id:'paid-entitlement',user_id:customerId,package_name:'VIP Signals',product_slug:'crypto_signal_room',access_status:'active',payment_status:'paid',amount_paid:3500,currency:'KES',payment_method:'MPESA',expires_at:new Date(Date.now()+30*86400000).toISOString(),verified_commerce:true,manual_access:false}:null});
  }
  if(table==='commerce_subscriptions')return route.fulfill({headers:state.approved?{'content-range':'0-0/1','access-control-expose-headers':'content-range'}:countHeaders,json:state.approved?[{id:'paid-subscription',customer_id:customerId,product_code:'VIP_SIGNALS',provider:'MPESA',status:'ACTIVE',current_period_end:new Date(Date.now()+30*86400000).toISOString(),amount_minor:350000,currency:'KES',cancel_at_period_end:false,entitlement_state:'ACTIVE'}]:[]});
  if(table==='free-enrollment'){
   state.freeRequests.push(request.headers()['idempotency-key']);state.free=true;
   return route.fulfill({json:{state:'ACTIVE',product_code:'FREE_SIGNALS'}});
  }
  if(table==='commerce-checkout'){state.commerceCheckouts++;return route.fulfill({status:400,json:{message:'Unexpected paid checkout'}});}
  if(table==='phase_h_entitlements')return request.method()==='HEAD'?route.fulfill({headers:countHeaders}):route.fulfill({json:state.free?[{product_code:'FREE_SIGNALS',state:'ACTIVE',valid_from:'2026-01-01T00:00:00Z',valid_until:null,revoked_at:null}]:[]});
  if(table==='my_vip_commerce_status')return route.fulfill({json:{state:state.approved?'ACTIVE':'NONE'}});
  if(table==='telegram_links')return route.fulfill({json:null});
  if(table==='commerce-configuration')return route.fulfill({json:{state:'OK',settings:{},callbackUrl:'https://example.test/callback'}});
  return request.method()==='HEAD'?route.fulfill({headers:countHeaders}):route.fulfill({headers:countHeaders,json:[]});
 }
 return {state,handler};
}

async function fillReceipt(page:Page){
 const checkout=page.getByRole('region',{name:'Manual M-Pesa payment',exact:true});
 await checkout.getByLabel('M-Pesa transaction reference',{exact:true}).fill('UK12345678');
 await checkout.getByLabel('Sender name on receipt').fill('Manual Payer');
 await checkout.getByLabel('Sender M-Pesa number').fill('0712345678');
 await checkout.getByRole('button',{name:'Submit receipt for verification'}).click();
}
async function fillReview(page:Page){
 const queue=page.getByRole('region',{name:'Manual payment verification',exact:true});
 await queue.getByRole('button',{name:'Review receipt',exact:true}).click();
 const review=page.getByRole('region',{name:'Verify selected manual payment',exact:true});
 await expect(review.getByRole('button',{name:'Approve verified payment'})).toBeDisabled();
 await review.getByLabel('Verified receipt reference').fill('UK12345678');
 await review.getByLabel('Verified amount received KES').fill('3500');
 await review.getByLabel('Manual payment review reason').fill('Matched the actual received transfer and sender');
 await review.getByRole('checkbox').check();
 return review;
}

test('receipt stays pending until admin verification; paid subscription then appears in customer Billing',async({page,browser},testInfo)=>{
 const fixture=paymentFixture();await authenticateCustomer(page);await page.route('**/*.supabase.co/**',fixture.handler);
 await page.goto('/pricing#manual-mpesa');
 const checkout=page.getByRole('region',{name:'Manual M-Pesa payment',exact:true});
 await expect(checkout.getByText('0748895235',{exact:true})).toBeVisible();
 await fillReceipt(page);
 await expect(checkout.getByRole('status').filter({hasText:'Awaiting owner verification; no access has been granted'})).toBeVisible();
 await expect(checkout.getByText('Awaiting verification',{exact:true})).toBeVisible();
 expect(fixture.state.approved).toBe(false);expect(fixture.state.submissions).toHaveLength(1);
 await page.goto('/app/billing');
 await expect(page.getByText('No VIP subscription is recorded yet.',{exact:false})).toBeVisible();
 await expect(page.getByRole('heading',{name:'VIP SIGNALS · ACTIVE'})).toHaveCount(0);
 const adminContext=await browser.newContext({viewport:testInfo.project.use.viewport,isMobile:testInfo.project.use.isMobile,hasTouch:testInfo.project.use.hasTouch});
 try{
  const admin=await adminContext.newPage();await authenticateAdministrator(admin);await admin.route('**/*.supabase.co/**',fixture.handler);
  await admin.goto(`http://127.0.0.1:4173/admin/commerce?customer=${customerId}`);
  const review=await fillReview(admin);await review.getByRole('button',{name:'Approve verified payment'}).click();
  await expect(admin.getByRole('region',{name:'Manual payment verification',exact:true}).getByRole('status').filter({hasText:'Verified payment recorded.'})).toBeVisible();
  expect(fixture.state.reviews).toHaveLength(1);
  await expect.poll(()=>admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.reload();
  await expect(page.getByRole('heading',{name:'VIP SIGNALS · ACTIVE',exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Your manual payment receipts'})).toContainText('Payment approved');
  await expect(page.getByRole('heading',{name:'Owner-approved VIP access',exact:true})).toHaveCount(0);
  expect(fixture.state.canonicalReads).toBeGreaterThan(0);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 }finally{await adminContext.close();}
});

test('unavailable instructions and rejected receipt submissions never claim paid access',async({page})=>{
 const fixture=paymentFixture();fixture.state.optionsFail=true;await authenticateCustomer(page);await page.route('**/*.supabase.co/**',fixture.handler);
 await page.goto('/pricing#manual-mpesa');
 const checkout=page.getByRole('region',{name:'Manual M-Pesa payment',exact:true});
 await expect(checkout.getByRole('alert')).toContainText('Do not send a new transfer');
 await expect(checkout.getByRole('button',{name:'Submit receipt for verification'})).toHaveCount(0);
 fixture.state.optionsFail=false;fixture.state.submissionFail=true;
 await checkout.getByRole('button',{name:'Retry payment options'}).click();await fillReceipt(page);
 await expect(checkout.getByRole('alert')).toContainText('reference is already awaiting review or has been used');
 await expect(checkout.getByLabel('M-Pesa transaction reference',{exact:true})).toHaveValue('UK12345678');
 await expect(checkout.getByText('Payment approved',{exact:true})).toHaveCount(0);
 expect(fixture.state.submitted).toBe(false);expect(fixture.state.approved).toBe(false);
 fixture.state.historyFail=true;await checkout.getByRole('button',{name:'Refresh receipts'}).click();
 await expect(checkout.getByRole('region',{name:'Your manual payment receipts'}).getByRole('alert')).toContainText('history could not be loaded');
 await expect(checkout.getByText('No manual receipt submissions recorded',{exact:false})).toHaveCount(0);
});

test('denied admin review preserves the draft and failed readback removes review controls without false success',async({page})=>{
 const fixture=paymentFixture();fixture.state.submitted=true;fixture.state.reviewDenied=true;
 await authenticateAdministrator(page);await page.route('**/*.supabase.co/**',fixture.handler);
 await page.goto(`/admin/commerce?customer=${customerId}`);const review=await fillReview(page);
 await review.getByRole('button',{name:'Approve verified payment'}).click();
 await expect(review.getByRole('alert')).toContainText('authenticated administrator must verify');
 await expect(review.getByLabel('Manual payment review reason')).toHaveValue('Matched the actual received transfer and sender');
 expect(fixture.state.approved).toBe(false);
 fixture.state.reviewDenied=false;fixture.state.readbackFail=true;
 await review.getByRole('button',{name:'Approve verified payment'}).click();
 const queue=page.getByRole('region',{name:'Manual payment verification',exact:true});
 await expect(queue.getByRole('status').filter({hasText:'review was recorded, but refreshed receipt history is unavailable'})).toBeVisible();
 await expect(queue.getByRole('status').filter({hasText:'Verified payment recorded.'})).toHaveCount(0);
 await expect(page.getByRole('region',{name:'Verify selected manual payment',exact:true})).toHaveCount(0);
 await expect(queue.getByRole('alert')).toContainText('Manual receipts could not be loaded');
});

test('an unsigned visitor can see instructions but must sign in before submitting a receipt',async({page})=>{
 const fixture=paymentFixture();await page.route('**/*.supabase.co/**',fixture.handler);await page.goto('/pricing#manual-mpesa');
 const checkout=page.getByRole('region',{name:'Manual M-Pesa payment',exact:true});
 await expect(checkout.getByRole('link',{name:'Sign in or create an account'})).toBeVisible();
 await expect(checkout.getByLabel('M-Pesa transaction reference',{exact:true})).toHaveCount(0);
 await expect(checkout.getByRole('link',{name:'Continue with Free'})).toHaveAttribute('href','/free');
 expect(fixture.state.submissions).toHaveLength(0);
});

test('signed-in Free enrollment needs no checkout and leads to Telegram onboarding',async({page})=>{
 const fixture=paymentFixture();await authenticateCustomer(page);await page.route('**/*.supabase.co/**',fixture.handler);
 await page.goto('/free');await expect(page.getByRole('link',{name:'My account',exact:true})).toBeVisible();await page.getByRole('button',{name:'Join Free Telegram',exact:true}).click();
 await expect(page).toHaveURL(/\/app\/onboarding$/);
 await expect(page.getByRole('heading',{name:'Finish your setup',exact:true})).toBeVisible();
 await expect(page.getByText('Free access is active. You can upgrade whenever you want.',{exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'Open Telegram access',exact:true})).toHaveAttribute('href','/app/telegram');
 expect(fixture.state.freeRequests).toHaveLength(1);expect(fixture.state.freeRequests[0]).toMatch(/^[0-9a-f-]{36}$/);
 expect(fixture.state.commerceCheckouts).toBe(0);expect(fixture.state.submissions).toHaveLength(0);expect(fixture.state.reviews).toHaveLength(0);
 await expect(page.getByRole('region',{name:'Manual M-Pesa payment',exact:true})).toHaveCount(0);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('administrator can invite a missing customer and record WhatsApp evidence without granting paid access',async({page})=>{
 const fixture=paymentFixture({allowGlobalReview:true}),invitations:Record<string,unknown>[]=[],intakes:Record<string,unknown>[]=[];let exists=false;
 await authenticateAdministrator(page);
 await page.route('**/*.supabase.co/**',async route=>{
  const table=new URL(route.request().url()).pathname.split('/').at(-1);
  if(table==='admin_manual_customer')return route.fulfill({json:exists?{state:'UNCONFIRMED',customer_id:customerId,email:'payer@example.test',full_name:'Manual Payer',accounts:[],prices:[{id:priceId,product_code:'VIP_SIGNALS',amount_minor:350000,currency:'KES',fixed_period_days:30,version:1}]}:{state:'MISSING'}});
  if(table==='admin-customer-invite'){invitations.push(route.request().postDataJSON());exists=true;return route.fulfill({json:{state:'INVITED'}});}
  if(table==='record_assisted_manual_payment'){intakes.push(route.request().postDataJSON());fixture.state.submitted=true;return route.fulfill({json:{state:'PENDING',id:receiptId,public_reference:'HBM-0123456789AB'}});}
  return fixture.handler(route);
 });
 await page.goto('/admin/commerce');const queue=page.getByRole('region',{name:'Manual payment verification',exact:true});
 await queue.getByText('Record WhatsApp payment / invite customer',{exact:true}).click();
 await queue.getByLabel('Assisted customer email').fill('payer@example.test');await queue.getByLabel('Assisted customer name').fill('Manual Payer');
 await queue.getByRole('button',{name:'Look up customer',exact:true}).click();await expect(queue.getByText('No account matches this email.',{exact:false})).toBeVisible();
 await queue.getByRole('button',{name:'Create / invite customer',exact:true}).click();
 await expect(queue.getByRole('status').filter({hasText:'Invitation sent.'})).toBeVisible();
 expect(invitations).toEqual([{email:'payer@example.test',full_name:'Manual Payer'}]);
 await expect(queue.getByRole('status').filter({hasText:'Email confirmation pending'})).toBeVisible();
 await queue.getByLabel('Assisted receipt reference').fill('UK12345678');await queue.getByLabel('Assisted payer phone').fill('0712345678');await queue.getByLabel('Assisted Telegram contact').fill('@buyer');
 await queue.getByRole('button',{name:'Record pending payment',exact:true}).click();
 await expect(queue.getByRole('status').filter({hasText:'saved as pending evidence'})).toBeVisible();
 expect(intakes).toEqual([{p_email:'payer@example.test',p_customer_id:customerId,p_price_id:priceId,p_receipt_reference:'UK12345678',p_payer_name:'Manual Payer',p_payer_phone:'0712345678',p_paid_at:expect.any(String),p_note:'',p_telegram_contact:'@buyer',p_execution_account_id:null}]);
 expect(fixture.state.reviews).toHaveLength(0);expect(fixture.state.approved).toBe(false);expect(fixture.state.commerceCheckouts).toBe(0);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
