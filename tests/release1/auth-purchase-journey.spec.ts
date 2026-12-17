import {test,expect,type Page} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';

const customerId='45454545-4545-4545-8545-454545454545',accountId='56565656-5656-4565-8565-565656565656',checkoutId='67676767-6767-4676-8676-676767676767';
const user={id:customerId,aud:'authenticated',role:'authenticated',email:'journey@example.test',email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{},created_at:'2026-12-16T15:00:00Z'};
function session(){const expires_at=Math.floor(Date.now()/1000)+3600;return{access_token:`e30.${Buffer.from(JSON.stringify({sub:customerId,role:'authenticated',exp:expires_at})).toString('base64url')}.fixture`,refresh_token:'auth-journey-fixture',token_type:'bearer',expires_in:3600,expires_at,user};}
async function fixture(page:Page,options:{signedIn?:boolean;admin?:boolean;sharedOnly?:boolean;checkoutProduct?:string}={}){
 const state={signups:[] as Record<string,any>[],signins:[] as Record<string,any>[],payments:[] as Record<string,any>[],paymentKeys:[] as string[],trading:[] as Record<string,any>[],profileWrites:[] as string[],recoveries:[] as string[],passwordUpdates:[] as Record<string,unknown>[]};
 if(options.signedIn)await page.addInitScript(({ref,value})=>localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify(value)),{ref:EXPECTED_SUPABASE_PROJECT_REF,value:session()});
 await page.route('**/*.supabase.co/**',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname;
  if(path.endsWith('/auth/v1/signup')){state.signups.push(request.postDataJSON());return route.fulfill({json:session()});}
  if(path.endsWith('/auth/v1/token')){state.signins.push(request.postDataJSON());return route.fulfill({json:session()});}
  if(path.endsWith('/auth/v1/recover')){state.recoveries.push(url.searchParams.get('redirect_to')??'');return route.fulfill({json:{}});}
  if(path.endsWith('/auth/v1/user')){if(request.method()==='PUT')state.passwordUpdates.push(request.postDataJSON());return route.fulfill({json:user});}
  if(path.endsWith('/auth/v1/logout'))return route.fulfill({status:204});
  if(path.endsWith('/hashibot_profiles')){if(request.method()!=='GET')state.profileWrites.push(request.method());return route.fulfill({json:options.sharedOnly?null:{id:customerId,email:user.email,role:options.admin?'admin':'user',full_name:'Journey customer'}});}
  if(path.endsWith('/commerce_product_prices'))return route.fulfill({json:[7,30].flatMap(term=>[{id:`mpesa-${term}`,provider:'MPESA',currency:'KES',amount_minor:term===7?120000:350000,fixed_period_days:term},{id:`paypal-${term}`,provider:'PAYPAL',currency:'USD',amount_minor:term===7?1000:2900,fixed_period_days:term}])});
  if(path.endsWith('/manual_mpesa_options'))return route.fulfill({json:{enabled:false,recipient_phone:'0748895235',prices:[]}});
  if(path.endsWith('/commerce-checkout')){state.payments.push(request.postDataJSON());state.paymentKeys.push(request.headers()['x-idempotency-key']);return route.fulfill({json:{state:'PROVIDER_PENDING',checkout_id:checkoutId,masked_phone:'+254•••••678'}});}
  if(path.endsWith('/commerce_checkout_sessions'))return route.fulfill({json:{id:checkoutId,customer_id:customerId,product_code:options.checkoutProduct??'VIP_SIGNALS',provider:'MPESA',status:'COMPLETED'}});
  if(path.endsWith('/commerce_payment_attempts'))return route.fulfill({json:[{id:'payment-fixture',state:'SUCCEEDED'}]});
  if(path.endsWith('/phase_h_entitlements'))return route.fulfill({json:url.searchParams.has('source_payment_id')?[{state:'ACTIVE',source_payment_id:'payment-fixture'}]:[]});
  if(path.endsWith('/my_release1_customer_subscription'))return route.fulfill({json:null});
  if(path.endsWith('/my_vip_commerce_status'))return route.fulfill({json:{state:'INACTIVE'}});
  if(path.endsWith('/phase-h-authority')){
   const body=request.postDataJSON();state.trading.push(body);
   if(body.action==='request_additional_account')return route.fulfill({json:{state:'AWAITING_ENTITLEMENT',data:{id:'request-fixture',state:'AWAITING_ENTITLEMENT',requested_preferences:{version:'setup-request/v1',status:'REQUESTED',...body.preferences},reused:false}}});
   if(body.action==='prepare_execution_setup')return route.fulfill({json:{state:'DRAFT',data:{execution_account_id:accountId,customer_id:customerId,requested_preferences:{version:'setup-request/v1',status:'REQUESTED',...body.preferences},account_mode:'PERSONAL',execution_enabled:false,policy_state:'ASSIGNED',reused:false,owner_demo_access:{expires_at:new Date(Date.now()+86400000).toISOString(),payment_created:false}}}});
   if(body.action==='submit_credentials')return route.fulfill({json:{state:'CONNECTED'}});
   return route.fulfill({json:{state:'LOADED',data:{}}});
  }
  return route.fulfill({json:[]});
 });
 return state;
}
async function register(page:Page){await page.getByLabel('Full Name',{exact:true}).fill('Journey customer');await page.getByLabel('Email',{exact:true}).fill(user.email);await page.getByLabel('Password',{exact:true}).fill('Journey-fixture-password');await page.getByRole('button',{name:'Create account with email',exact:true}).click();}

test('VIP term stays selected across signup, sign-in and password recovery without starting a payment',async({page})=>{
 const state=await fixture(page);
 await page.goto('/pricing?product=vip#checkout');
 const checkout=page.getByRole('region',{name:'Configured automated checkout'});
 await checkout.getByRole('button',{name:'7 days',exact:true}).click();
 await checkout.getByRole('link',{name:'Continue with email',exact:true}).click();
 const destination='/pricing?product=vip&term=7#checkout';
 expect(new URL(page.url()).searchParams.get('returnTo')).toBe(destination);
 await expect(page.getByRole('complementary',{name:'Your selected plan'})).toContainText('VIP Signals · 7 days');
 await page.getByRole('link',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('button',{name:'Sign in with email',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Show password'}).click();await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','text');
 await page.getByRole('link',{name:'Forgot your password?'}).click();
 // The login and recovery routes both have an Email field. Wait for the lazy
 // recovery route before filling, otherwise the departing login field can win.
 await expect(page.getByRole('heading',{name:'Forgot your password?',exact:true})).toBeVisible();
 expect(new URL(page.url()).searchParams.get('returnTo')).toBe(destination);
 await page.getByLabel('Email',{exact:true}).fill(user.email);await page.getByRole('button',{name:'Send recovery link'}).click();
 await expect(page.getByRole('heading',{name:'Check your email',exact:true})).toBeVisible();
 expect(state.recoveries).toHaveLength(1);
 expect(new URL(state.recoveries[0]).pathname).toBe('/reset-password');expect(new URL(state.recoveries[0]).searchParams.get('returnTo')).toBe(destination);
 await page.getByRole('link',{name:'Back to sign in'}).click();await page.getByRole('link',{name:'Create an account',exact:true}).click();
 expect(new URL(page.url()).searchParams.get('returnTo')).toBe(destination);
 await expect(page.locator('body')).not.toContainText('Admin Pass');await expect(page.getByRole('button',{name:/Google|Facebook|Apple/})).toHaveCount(0);
 expect(state.payments).toEqual([]);expect(state.signups).toEqual([]);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});

test('a new signal customer returns to the chosen checkout and verified payment continues to Telegram',async({page})=>{
 const state=await fixture(page);
 await page.goto('/register?returnTo='+encodeURIComponent('/pricing?product=vip&term=7&provider=mpesa#checkout'));
 await register(page);
 await expect(page).toHaveURL(/\/pricing\?product=vip&term=7&provider=mpesa#checkout$/);
 expect(state.signups).toHaveLength(1);expect(state.signups[0].data).toEqual({full_name:'Journey customer',hashibot_application:'fresh-launch-v1'});
 const checkout=page.getByRole('region',{name:'Configured automated checkout'});
 await expect(checkout.getByRole('button',{name:'7 days',exact:true})).toHaveAttribute('aria-pressed','true');
 expect(state.payments).toEqual([]);
 await checkout.getByLabel('M-Pesa phone number').fill('0712345678');await checkout.getByRole('button',{name:'Pay 1,200 KES',exact:true}).click();
 await expect(page.getByRole('link',{name:'Continue Telegram setup'})).toHaveAttribute('href','/app/onboarding?product=vip');
 expect(state.payments).toHaveLength(1);expect(state.payments[0]).toMatchObject({product_code:'VIP_SIGNALS',provider:'MPESA',term_days:7,currency:'KES',amount_minor:120000});
 expect(state.trading).toEqual([]);expect(state.profileWrites).toEqual([]);
});

test('signup without a plan opens product selection and grants no paid access',async({page})=>{
 const state=await fixture(page);await page.goto('/signup');await register(page);
 await expect(page).toHaveURL(/\/pricing#pricing-plans$/);
 await expect(page.getByRole('region',{name:'HashiBot plans',exact:true})).toBeVisible();
 expect(state.payments).toEqual([]);expect(state.trading).toEqual([]);expect(state.profileWrites).toEqual([]);
});

test('protected execution mode survives login-to-signup and gives a useful assisted setup step before payment',async({page})=>{
 const state=await fixture(page);await page.goto('/app/execution-onboarding?mode=prop#setup');
 await expect(page).toHaveURL(/\/login$/);await page.getByRole('link',{name:'Create an account',exact:true}).click();
 expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/app/execution-onboarding?mode=prop#setup');
 await register(page);await expect(page.getByRole('button',{name:/Prop firm account/})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();
 await expect(page.getByText('Your operator assigns the matching account before you can pay for it.',{exact:false})).toBeVisible();
 await expect(page.getByLabel('API key',{exact:true})).toHaveCount(0);
 await expect(page.getByRole('link',{name:'Open secure MT5 setup and agent download',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Request MT5 setup',exact:true}).click();
 await expect(page.getByRole('button',{name:'Provider setup requested'})).toBeDisabled();
 expect(state.trading).toEqual([{action:'request_additional_account',preferences:{provider:'MT5',mode:'PROP',environment:'demo',stage:'CHALLENGE',firm_preset:'FTMO_TWO_STEP'}}]);expect(state.payments).toEqual([]);
 await expect(page.getByRole('status')).toContainText('MT5 · FTMO 2-Step · Phase 1 · Demo');
});

test('MT5 product selection opens MT5 setup and the owner demo path needs no payment',async({page})=>{
 const state=await fixture(page,{signedIn:true,admin:true});
 await page.goto('/app/execution-onboarding?mode=mt5');await page.getByRole('button',{name:'Continue',exact:true}).click();await expect(page.getByLabel('Provider',{exact:true})).toHaveValue('MT5');
 await page.goto('/app/execution-onboarding?mode=crypto');await page.getByRole('button',{name:'Continue',exact:true}).click();await expect(page.getByLabel('Provider',{exact:true})).toHaveValue('BYBIT');
 await page.getByRole('button',{name:'Prepare paused account',exact:true}).click();
 await expect(page.getByText('Account prepared with entries paused.',{exact:false})).toContainText('no payment was created.');
 await page.getByLabel('API key',{exact:true}).fill('fixture-key');await page.getByLabel('API secret',{exact:true}).fill('fixture-secret');
 await expect(page.getByRole('button',{name:'Verify demo credentials'})).toBeEnabled();await page.getByRole('button',{name:'Verify demo credentials'}).click();
 await expect(page.getByRole('status').filter({hasText:'Provider credentials verified.'})).toBeVisible();
 expect(state.trading.map(row=>row.action)).toEqual(['prepare_execution_setup','submit_credentials']);
 expect(state.trading[0]).toMatchObject({customer_id:customerId,preferences:{provider:'BYBIT',mode:'PERSONAL',environment:'demo',stage:null,firm_preset:null}});
 expect(state.trading[1]).toMatchObject({customer_id:customerId,execution_account_id:accountId,provider:'BYBIT',allow_demo_write_probe:false});
 expect(state.payments).toEqual([]);
});

for(const provider of ['BYBIT','MT5'] as const)test(`switching a live firm preset to internal ${provider} rehearsal prepares only the owner demo account`,async({page})=>{
 const state=await fixture(page,{signedIn:true,admin:true});
 await page.goto('/app/execution-onboarding?mode=prop');
 await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByLabel('Firm preset',{exact:true}).selectOption('FTMO_TWO_STEP');
 await page.getByLabel('Account stage',{exact:true}).selectOption('FUNDED');
 await page.getByLabel('Environment',{exact:true}).selectOption('live');
 await expect(page.getByLabel('Environment',{exact:true})).toHaveValue('live');
 const preset=`HASHIBOT_DEMO_${provider}_PROP`;
 await page.getByLabel('Firm preset',{exact:true}).selectOption(preset);
 await expect(page.getByLabel('Environment',{exact:true})).toHaveValue('sandbox');
 await expect(page.getByLabel('Environment',{exact:true}).getByRole('option')).toHaveText(['Demo']);
 await expect(page.getByLabel('Account stage',{exact:true})).toHaveValue('CHALLENGE');
 // A select can display its only Demo option while stale state still holds
 // Live. Verify the accepted preparation and payload, not just the label.
 await page.getByRole('button',{name:'Prepare paused account',exact:true}).click();
 await expect(page.getByText('Account prepared with entries paused.',{exact:false})).toContainText('no payment was created.');
 expect(state.trading).toEqual([expect.objectContaining({action:'prepare_execution_setup',customer_id:customerId,
  preferences:{provider,mode:'PROP',environment:'demo',stage:'CHALLENGE',firm_preset:preset}})]);
 expect(state.trading[0].idempotency_key).toEqual(expect.any(String));
 await expect(page.getByRole('link',{name:'Open this account’s policy and readiness',exact:true})).toHaveAttribute('href',`/admin/risk?customer=${customerId}&account=${accountId}`);
 if(provider==='MT5')await expect(page.getByRole('link',{name:'Open secure MT5 setup and agent download',exact:true})).toHaveAttribute('href',`/admin/providers/mt5?tab=accounts&customer=${customerId}&account=${accountId}`);
 else await expect(page.getByRole('button',{name:'Verify demo credentials',exact:true})).toBeDisabled();
 expect(state.payments).toEqual([]);
});

test('payment completion chooses execution setup from its verified record rather than URL product hints',async({page})=>{
 await fixture(page,{signedIn:true,checkoutProduct:'FOUNDING_AUTO_EXECUTION'});
 await page.goto(`/payment/result?checkout=${checkoutId}&product=vip`);
 await expect(page.getByRole('link',{name:'Continue execution setup'})).toHaveAttribute('href','/app/readiness');
 await expect(page.getByRole('link',{name:'Continue Telegram setup'})).toHaveCount(0);
});

test('an old shared login remains authenticated without regaining a HashiBot profile or checkout',async({page})=>{
 const state=await fixture(page,{sharedOnly:true});await page.goto('/login?returnTo='+encodeURIComponent('/pricing?product=vip&term=7#checkout'));
 await page.getByLabel('Email',{exact:true}).fill(user.email);await page.getByLabel('Password',{exact:true}).fill('shared-fixture-password');await page.getByRole('button',{name:'Sign in with email'}).click();
 await expect(page.getByRole('alert').filter({hasText:'This login does not have a HashiBot account for the new launch.'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Pay 1,200 KES',exact:true})).toHaveCount(0);
 await page.goto('/app/execution-onboarding?mode=mt5');await expect(page.getByRole('heading',{name:'HashiBot account required'})).toBeVisible();
 expect(state.profileWrites).toEqual([]);expect(state.trading).toEqual([]);expect(state.payments).toEqual([]);expect(state.signups).toEqual([]);
});

test('email confirmation returns to the same selected term without requesting a payment',async({page})=>{
 const state=await fixture(page);let redirect='';
 await page.route('**/auth/v1/signup*',async route=>{
  state.signups.push(route.request().postDataJSON());redirect=new URL(route.request().url()).searchParams.get('redirect_to')??'';
  return route.fulfill({json:{user:{...user,email_confirmed_at:null}}});
 });
 const destination='/pricing?product=vip&term=7&provider=mpesa#checkout';
 await page.goto('/register?returnTo='+encodeURIComponent(destination));await register(page);
 await expect(page.getByRole('heading',{name:'Check your email'})).toBeVisible();
 await expect(page.getByRole('complementary',{name:'Your selected plan'})).toContainText('VIP Signals · 7 days · M-Pesa');
 expect(state.payments).toEqual([]);
 const callback=new URL(redirect),value=session();
 expect(callback.pathname).toBe('/login');expect(callback.searchParams.get('returnTo')).toBe(destination);
 callback.hash=new URLSearchParams({access_token:value.access_token,refresh_token:value.refresh_token,token_type:value.token_type,expires_in:String(value.expires_in),expires_at:String(value.expires_at),type:'signup'}).toString();
 await page.goto(callback.toString());
 await expect(page).toHaveURL(/\/pricing\?product=vip&term=7&provider=mpesa#checkout$/);
 await expect(page.getByRole('region',{name:'Configured automated checkout'}).getByRole('button',{name:'7 days',exact:true})).toHaveAttribute('aria-pressed','true');
 expect(state.payments).toEqual([]);expect(state.profileWrites).toEqual([]);
});

for(const provider of ['MPESA','PAYPAL'] as const)test(`controlled ${provider} checkout retains its exact authorized attempt and opens canonical status`,async({page})=>{
 const state=await fixture(page,{signedIn:true}),errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const authorization={authorization_id:'89898989-8989-4989-8989-898989898989',provider,environment:'production',product_code:'VIP_SIGNALS',amount_minor:provider==='MPESA'?120000:1000,currency:provider==='MPESA'?'KES':'USD',term_days:7,expires_at:new Date(Date.now()+1800000).toISOString(),execution_account_id:null,idempotency_key:'controlled-checkout-browser-fixture'};
 await page.route('**/rest/v1/rpc/my_commerce_verification_authorization',route=>route.fulfill({json:authorization}));
 await page.goto('/app/billing?verification='+authorization.authorization_id);
 const section=page.getByRole('heading',{name:'Controlled checkout test'}).locator('..');
 if(provider==='MPESA')await section.getByLabel('M-Pesa phone number').fill('0712345678');
 await section.getByRole('button',{name:provider==='MPESA'?'Pay 1,200 KES':'Continue to PayPal',exact:true}).click();
 await expect(page).toHaveURL(new RegExp('/payment/result\\?checkout='+checkoutId+'$'));
 await expect(page.getByRole('heading',{name:'Access is active'})).toBeVisible();
 expect(state.payments).toHaveLength(1);expect(state.paymentKeys).toEqual([authorization.idempotency_key]);
 expect(state.payments[0]).toMatchObject({provider,verification_authorization_id:authorization.authorization_id});
 const attempts=await page.evaluate(()=>Object.entries(sessionStorage).filter(([key])=>key.startsWith('hashibot.purchase-attempt.v2.')).map(([,value])=>JSON.parse(value)));
 expect(attempts).toEqual([expect.objectContaining({key:authorization.idempotency_key,checkoutId,state:'COMPLETED'})]);
 expect(errors).toEqual([]);
});

test('unavailable checkout storage blocks a new payment without breaking email authentication',async({page})=>{
 const state=await fixture(page,{signedIn:true}),errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>Object.defineProperty(window,'sessionStorage',{configurable:true,get(){throw new Error('Storage disabled');}}));
 await page.goto('/pricing?product=vip&term=7#checkout');
 const checkout=page.getByRole('region',{name:'Configured automated checkout'});
 await checkout.getByLabel('M-Pesa phone number').fill('0712345678');await checkout.getByRole('button',{name:'Pay 1,200 KES',exact:true}).click();
 await expect(checkout.getByRole('status')).toContainText('No payment was requested.');
 expect(state.payments).toEqual([]);expect(errors).toEqual([]);
});

test('an explicit M-Pesa renewal replaces a completed attempt while a pending retry keeps its key',async({page})=>{
 const state=await fixture(page,{signedIn:true});
 const scope=`${customerId}.mpesa.vip_signals.signals.7.0712345678`,storageKey=`hashibot.purchase-attempt.v2.${scope}`;
 await page.goto('/pricing?product=vip&term=7#checkout');
 await page.evaluate(({storageKey,scope,customerId})=>sessionStorage.setItem(storageKey,JSON.stringify({key:'completed-purchase-key',customerId,selection:scope,state:'COMPLETED',checkoutId:'previous-checkout',updatedAt:new Date().toISOString()})),{storageKey,scope,customerId});
 const checkout=page.getByRole('region',{name:'Configured automated checkout'});
 await checkout.getByLabel('M-Pesa phone number').fill('0712345678');await checkout.getByRole('button',{name:'Pay 1,200 KES',exact:true}).click();
 await expect(page).toHaveURL(new RegExp('/payment/result\\?checkout='+checkoutId+'$'));
 expect(state.paymentKeys).toHaveLength(1);expect(state.paymentKeys[0]).not.toBe('completed-purchase-key');
 await page.goto('/pricing?product=vip&term=7#checkout');
 await page.evaluate(({storageKey,scope,customerId,key})=>sessionStorage.setItem(storageKey,JSON.stringify({key,customerId,selection:scope,state:'PENDING',checkoutId:'pending-checkout',updatedAt:new Date().toISOString()})),{storageKey,scope,customerId,key:state.paymentKeys[0]});
 await checkout.getByLabel('M-Pesa phone number').fill('0712345678');await checkout.getByRole('button',{name:'Pay 1,200 KES',exact:true}).click();
 await expect(page).toHaveURL(new RegExp('/payment/result\\?checkout='+checkoutId+'$'));
 expect(state.paymentKeys).toEqual([state.paymentKeys[0],state.paymentKeys[0]]);
});

test('switching checkout removes the previous success before reading the next payment',async({page})=>{
 await fixture(page,{signedIn:true});const nextId='78787878-7878-4878-8878-787878787878';
 let release!:()=>void,requested!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;}),seen=new Promise<void>(resolve=>{requested=resolve;});
 await page.route('**/rest/v1/commerce_checkout_sessions*',async route=>{
  if(new URL(route.request().url()).searchParams.get('id')!==`eq.${nextId}`)return route.fallback();
  requested();await pending;return route.fulfill({json:{id:nextId,customer_id:customerId,product_code:'VIP_SIGNALS',provider:'MPESA',status:'PROVIDER_PENDING'}});
 });
 await page.goto(`/payment/result?checkout=${checkoutId}`);await expect(page.getByRole('heading',{name:'Access is active'})).toBeVisible();
 await page.evaluate(path=>{history.pushState({},'',path);dispatchEvent(new PopStateEvent('popstate'));},`/payment/result?checkout=${nextId}`);
 try{await seen;await expect(page.getByRole('heading',{name:'Checking payment progress…'})).toBeVisible();await expect(page.getByRole('link',{name:'Continue Telegram setup'})).toHaveCount(0);}finally{release();}
 await expect(page.getByRole('heading',{name:'Awaiting payment confirmation'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Access is active'})).toHaveCount(0);
});

test('payment-record errors cannot be presented as a verified checkout',async({page})=>{
 await fixture(page,{signedIn:true});
 // Exhaust the SDK's bounded 503 retries without its default seven-second backoff.
 await page.route('**/rest/v1/commerce_payment_attempts*',route=>route.fulfill({status:503,headers:{'Retry-After':'0','Access-Control-Expose-Headers':'Retry-After'},json:{message:'private database failure'}}));
 await page.goto(`/payment/result?checkout=${checkoutId}`);
 await expect(page.getByRole('heading',{name:'Payment status unavailable'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Continue Telegram setup'})).toHaveCount(0);
 await expect(page.locator('body')).not.toContainText('private database failure');
});
