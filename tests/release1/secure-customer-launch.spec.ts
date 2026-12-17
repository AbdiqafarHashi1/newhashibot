import {test,expect,type Page,type Route} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
const customerId='66666666-6666-4666-8666-666666666666',accountId='77777777-7777-4777-8777-777777777777';
const user={id:customerId,aud:'authenticated',role:'authenticated',email:'customer@example.test',email_confirmed_at:'2026-01-01T00:00:00Z',app_metadata:{},user_metadata:{full_name:'Test Customer',role:'admin'},created_at:'2026-01-01T00:00:00Z'};
async function customer(page:Page,handler:(route:Route,url:URL)=>Promise<void>,profileFailure=false){
 await page.addInitScript(({ref,user})=>{const expires_at=Math.floor(Date.now()/1000)+3600;localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({access_token:`e30.${btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}))}.fixture`,refresh_token:'fixture',expires_at,expires_in:3600,token_type:'bearer',user}));},{ref:EXPECTED_SUPABASE_PROJECT_REF,user});
 await page.route('**/*.supabase.co/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/auth/v1/user'))return route.fulfill({json:user});
  if(url.pathname.endsWith('/hashibot_profiles'))return profileFailure?route.fulfill({status:503,headers:{'retry-after':'0','access-control-expose-headers':'retry-after'},json:{error:'Profile unavailable'}}):route.fulfill({json:{id:user.id,email:user.email,full_name:'Test Customer',role:'user'}});
  await handler(route,url);
 });
}

test('signup awaits confirmation, preserves intended page and never accepts an administrator role',async({page})=>{
 let signup:any;
 await page.route('**/*.supabase.co/**',async route=>{
  if(new URL(route.request().url()).pathname.endsWith('/auth/v1/signup')){signup={body:route.request().postDataJSON(),url:route.request().url()};return route.fulfill({json:{...user,user_metadata:{full_name:'New Customer'},identities:[{id:'identity'}]}});}
  return route.fulfill({json:[]});
 });
 await page.goto('/register?returnTo=%2Fapp%2Ftelegram');
 await page.getByLabel('Full Name',{exact:true}).fill('New Customer');
 await page.getByLabel('Email',{exact:true}).fill('new@example.test');
 await page.getByLabel('Password',{exact:true}).fill('secure-fixture-password');
 await page.getByRole('button',{name:'Create account with email',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Check your email',exact:true})).toBeVisible();
 expect(signup.body.data).toEqual({full_name:'New Customer',hashibot_application:'fresh-launch-v1'});
 expect(decodeURIComponent(signup.url)).toContain('/login?returnTo=%2Fapp%2Ftelegram');
 await expect(page).toHaveURL(/\/register\?/);
 await expect(page.getByRole('link',{name:'Return to sign in'})).toHaveAttribute('href','/login?returnTo=%2Fapp%2Ftelegram');
});

test('customer metadata and legacy admin flag cannot grant administrator access',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('hashibot.owner-preview.v1','admin-shell'));
 await customer(page,async route=>{await route.fulfill({json:[]});});
 await page.goto('/admin/launch');
 await expect(page).toHaveURL(/\/app\/dashboard$/);
 await expect(page.getByRole('heading',{name:'Command Center',exact:true})).toHaveCount(0);
 await page.goto('/admin/setup');
 await expect(page.getByRole('heading',{name:'Administrator access',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Claim First Admin'})).toHaveCount(0);
});

test('administrator pages fail closed when a current profile cannot be verified',async({page})=>{
 await customer(page,async route=>{await route.fulfill({json:[]});},true);
 await page.goto('/admin/launch');
 await expect(page.getByRole('heading',{name:'Administrator access could not be verified',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Command Center',exact:true})).toHaveCount(0);
});

test('raw VIP entitlement rows do not manufacture paid subscription access',async({page})=>{
 await customer(page,async(route,url)=>{
  if(url.pathname.endsWith('/my_release1_customer_subscription'))return route.fulfill({json:null});
  if(url.pathname.endsWith('/phase_h_entitlements'))return route.fulfill({json:[{product_code:'VIP_SIGNALS',state:'ACTIVE',valid_from:'2026-01-01',valid_until:'2099-01-01'}]});
  return route.fulfill({json:[]});
 });
 await page.goto('/app/dashboard');
 await expect(page.getByRole('region',{name:'Your plan'})).toContainText('Free Signals');
 await expect(page.getByRole('heading',{name:'VIP signals & updates',exact:true})).toHaveCount(0);
});

test('execution power control records scoped requests and preserves management when paused or stopping after flat',async({page})=>{
 let runtime='PAUSE_NEW_ENTRIES';const requests:any[]=[];
 await customer(page,async(route,url)=>{
  if(url.pathname.endsWith('/my_release1_customer_subscription'))return route.fulfill({json:null});
  if(url.pathname.endsWith('/phase_h_entitlements'))return route.fulfill({json:[{product_code:'FOUNDING_AUTO_EXECUTION',state:'ACTIVE',valid_from:'2026-01-01',valid_until:'2099-01-01'}]});
  if(url.pathname.endsWith('/execution_accounts_safe'))return route.fulfill({json:[{id:accountId,customer_id:customerId,display_label:'My demo Bybit',provider:'bybit',environment:'demo',account_mode:'PERSONAL',runtime_control:runtime}]});
  if(url.pathname.endsWith('/phase-h-authority')){
   const body=route.request().postDataJSON();
   if(body.action==='account_detail')return route.fulfill({json:{state:'LOADED',data:{observedAt:new Date().toISOString(),source:'Test provider',finance:{balance:1000,equity:1000},positions:[],orders:[],outcomes:[],entitlements:[],decisions:[],runtime:{control:runtime,providerHealth:'HEALTHY',readiness:'READY_FOR_DEMO',executionEnabled:true,lastSynchronizedAt:new Date().toISOString()}}}});
   if(body.action==='set_account_control'){requests.push(body);runtime=body.control;return route.fulfill({json:{state:'RECORDED',data:{execution_account_id:accountId,runtime_control:runtime,protection_enabled:true}}});}
  }
  return route.fulfill({json:[]});
 });
 await page.goto('/app/dashboard');
 const controls=page.getByRole('region',{name:'Bot controls'});
 await expect(controls.getByRole('button',{name:'Start bot',exact:true})).toBeEnabled();
 await controls.getByRole('button',{name:'Start bot',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Start request recorded.'})).toBeVisible();
 await expect(controls).toContainText('Start requested');
 await expect(controls).not.toContainText('Bot active');
 await controls.getByRole('button',{name:'Pause new entries',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Pause recorded.'})).toBeVisible();
 await controls.getByRole('button',{name:'Stop after positions close',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Stop after flat recorded.'})).toBeVisible();
 expect(requests).toEqual(['START','PAUSE_NEW_ENTRIES','STOP_AFTER_FLAT'].map(control=>({action:'set_account_control',execution_account_id:accountId,control})));
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});

test('expired execution access keeps pause and stop available without enabling Start',async({page})=>{
 await customer(page,async(route,url)=>{
  if(url.pathname.endsWith('/my_release1_customer_subscription'))return route.fulfill({json:null});
  if(url.pathname.endsWith('/phase_h_entitlements'))return route.fulfill({json:[{product_code:'FOUNDING_AUTO_EXECUTION',state:'EXPIRED',valid_from:'2025-01-01',valid_until:'2025-02-01'}]});
  if(url.pathname.endsWith('/execution_accounts_safe'))return route.fulfill({json:[{id:accountId,customer_id:customerId,display_label:'Prior execution account',provider:'bybit',environment:'demo',account_mode:'PERSONAL',runtime_control:'PAUSE_NEW_ENTRIES'}]});
  if(url.pathname.endsWith('/phase-h-authority'))return route.fulfill({json:{state:'LOADED',data:{observedAt:new Date().toISOString(),source:'Test provider',finance:{balance:1000,equity:1000},positions:[],orders:[],outcomes:[],entitlements:[],decisions:[]}}});
  return route.fulfill({json:[]});
 });
 await page.goto('/app/dashboard');
 const controls=page.getByRole('region',{name:'Bot controls'});
 await expect(controls.getByRole('button',{name:'Start bot',exact:true})).toBeDisabled();
 await expect(controls.getByRole('button',{name:'Pause new entries',exact:true})).toBeEnabled();
 await expect(controls.getByRole('button',{name:'Stop after positions close',exact:true})).toBeEnabled();
 await expect(page.getByText('Execution access is inactive.',{exact:false})).toBeVisible();
});
