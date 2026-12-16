import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import {test,expect} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles';
test('seven primary workspaces, diagnostics and canonical customer support',async({page})=>{
 await authenticateAdministrator(page);
 await page.route('**/*.supabase.co/**',async route=>{if(await fulfillAdministratorIdentity(route))return;
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/hashibot_profiles'))return route.fulfill({json:[{id:'22222222-2222-4222-8222-222222222222',email:'unlinked@example.test',full_name:'Unlinked customer'}]});
  if(['/phase_h_entitlements','/telegram_memberships','/execution_accounts_safe'].some(table=>path.endsWith(table)))return route.fulfill({json:[],headers:{'content-range':'*/0','access-control-expose-headers':'content-range'}});
  if(path.endsWith('/phase-o-agents')){let b:any={};try{b=route.request().postDataJSON()}catch{/* read */}
   return route.fulfill({json:b.action==='TELEGRAM_MEMBERS'?{data:{links:[],hasMore:false}}:{state:'OK',data:{},sources:[]}});
  }
  return route.fulfill({json:[]});
});
 await page.goto('/admin/customers');await expect(page.getByRole('heading',{name:'Customers & access',exact:true}).last()).toBeVisible();await expect(page.getByText('unlinked@example.test',{exact:true})).toBeVisible();
 if(test.info().project.name==='phone')await page.getByRole('button',{name:'Open Navigation',exact:true}).click();
 const sidebar=page.locator('aside').getByRole('navigation');
 const group=sidebar.getByRole('button',{name:'System & Diagnostics',exact:true});
 const research=sidebar.getByRole('link',{name:'Strategy research',exact:true});
 await expect(sidebar.getByRole('link')).toHaveText([
  'Command Center','Signals & Scanner','Prop & Execution Fleet','Providers & Onboarding',
  'Telegram Hub','Customers & Access','Payments & Commerce',
 ]);
 await expect(sidebar.getByRole('link',{name:'Prop & Execution Fleet',exact:true})).toHaveAttribute('href','/admin/customer-fleet');
 await expect(group).toHaveAttribute('aria-expanded','false');
 await expect(research).toHaveCount(0);
 await group.click();
 await expect(group).toHaveAttribute('aria-expanded','true');
 await expect(research).toBeVisible();
 await group.click();
 await expect(group).toHaveAttribute('aria-expanded','false');
 await expect(research).toHaveCount(0);
 if(test.info().project.name==='phone')await page.getByRole('button',{name:'Close navigation',exact:true}).click();
 await page.getByRole('button',{name:'Manage this customer'}).click();await expect(page.getByLabel('Manual VIP customer email')).toHaveValue('unlinked@example.test');await expect(page.getByRole('button',{name:'Grant 30-day VIP access'})).toHaveCount(1);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
 await page.screenshot({path:`test-results/customer-access-${test.info().project.name}.png`,fullPage:true});
 for(const old of ['/admin/users','/admin/onboarding','/admin/access-requests']){await page.goto(old);await expect(page).toHaveURL(/\/admin\/customers$/);}
 await page.goto('/admin/telegram?tab=members');await expect(page.getByRole('button',{name:'Grant 30-day VIP access'})).toHaveCount(0);await expect(page.getByRole('link',{name:'Customers & access →'})).toBeVisible();
 await page.goto('/admin/growth-goal?tab=payments');await expect(page.getByRole('heading',{name:'Payment connections',exact:true})).toHaveCount(0);
});
test('retired fictional customer preview cannot grant customer access',async({page})=>{
 await page.addInitScript(()=>sessionStorage.setItem('hashibot.owner-preview.v1','active'));
 await page.goto('/app/onboarding');await expect(page).toHaveURL(/\/login$/);await expect(page.getByRole('heading',{name:'Finish your setup',exact:true})).toHaveCount(0);await expect(page.getByLabel('Preview customer')).toHaveCount(0);
});

for (const {product,shown,hidden} of [
 {product:'VIP_SIGNALS',shown:'VIP signals & updates',hidden:'Bot execution'},
 {product:'AUTO_EXECUTION',shown:'Bot execution',hidden:'VIP signals & updates'},
]) {
 test(`customer with ${product} sees only their workspace and cannot open Visual Bridge`,async({page})=>{
  const user={id:'22222222-2222-4222-8222-222222222222',aud:'authenticated',role:'authenticated',email:'workspace@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
  await page.addInitScript(({ref,user})=>{
   const expires_at=Math.floor(Date.now()/1000)+3600;
   const payload=btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}));
   localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({
    access_token:`e30.${payload}.fixture`,refresh_token:'browser-fixture',
    token_type:'bearer',expires_in:3600,expires_at,user,
   }));
  },{ref:EXPECTED_SUPABASE_PROJECT_REF,user});
  await page.route('**/*.supabase.co/**',async route=>{if(await fulfillAdministratorIdentity(route))return;
   const url=new URL(route.request().url());
   if(url.pathname.endsWith('/auth/v1/user'))return route.fulfill({json:user});
   if(url.pathname.endsWith('/hashibot_profiles'))return route.fulfill({json:{...user,role:'user',full_name:'Workspace Customer'}});
   if(url.pathname.endsWith('/my_vip_market_context')){
    expect(product).toBe('VIP_SIGNALS');
    return route.fulfill({json:[{body:route.request().postDataJSON().p_market==='crypto'?'ETHUSDT support 2400 · resistance 2700':'GBPUSD support 1.28 · resistance 1.32'}]});
   }
   if(url.pathname.endsWith('/my_crypto_vip_channel'))return route.fulfill({json:[{
    setup_id:'vip-v1:crypto.daily-ema-trend:ETHUSDT:LONG:1748908800000',symbol:'ETHUSDT',direction:'LONG',
    status:'TRAIL_UPDATE',track:'SWING',management:'DAILY_SPOT_TRAIL',occurred_at:'2025-06-03T00:00:00Z',
    entry:2500,entry_low:2480,entry_high:2520,stop_loss:2400,target1:null,target2:null,outcome_price:2580,
    expected_holding:'Days to weeks',entry_expires_at:'2025-06-01T00:16:00Z',
   },{
    setup_id:'vip-v1:CR-3:BTCUSDT:LONG:1748948400000',symbol:'BTCUSDT',direction:'LONG',
    status:'STOP',occurred_at:'2025-06-03T13:00:00Z',entry:100,stop_loss:95,target1:105,target2:108,detail:null,
   },{
    setup_id:'vip-v1:CR-1:ETHUSDT:LONG:1748955600000',symbol:'ETHUSDT',direction:'LONG',status:'CONDITIONAL',
    occurred_at:'2025-06-03T13:00:00Z',expires_at:'2025-06-03T13:15:00Z',entry:80,stop_loss:78,target1:82,
    target2:84,detail:'Next 15m close above 80.',
   }]});
   if(url.pathname.endsWith('/my_release1_customer_subscription'))return route.fulfill({json:product==='VIP_SIGNALS'?{id:'subscription',user_id:user.id,product_slug:'crypto_signal_room',package_name:'VIP Signals',access_status:'active',payment_status:'paid',verified_commerce:true,starts_at:'2026-01-01T00:00:00Z',expires_at:'2099-01-01T00:00:00Z'}:null});
   const entitled=product==='VIP_SIGNALS';
   if(url.pathname.endsWith('/has_product_entitlement'))return route.fulfill({json:entitled});
   if(url.pathname.endsWith('/my_forex_vip_activity')){
    expect(entitled).toBe(true);
    const detail={symbol:'XAUUSD',strategy_id:'FX-1',direction:'LONG',signal_status:'CONDITIONAL',
     trigger_condition:'Await the next close above 2301',entry:2301,sl:2280,tp1:2320,tp2:2340,expiry_candles:1};
    return route.fulfill({json:[
     {setup_id:'watch',occurred_at:'2026-02-10T10:00:00Z',detail},
     {setup_id:'timed',occurred_at:'2026-02-10T11:00:00Z',detail:{...detail,signal_status:'CONFIRMED',trigger_condition:undefined,tp2:2320,
       entry_window:{zone_low:2299,zone_high:2303,entry_deadline_ms:Date.parse('2026-02-10T11:16Z'),exit_ms:Date.parse('2026-02-10T13:00Z')}}},
     {setup_id:'time-result',occurred_at:'2026-02-10T13:00:00Z',detail:{symbol:'XAUUSD',strategy_id:'FX-GOLD-H1-MOMENTUM',
       signal_status:'TIME',exit_price:2301.25}},
     {setup_id:'closed',occurred_at:'2026-02-10T10:15:00Z',detail:{symbol:'USDJPY',strategy_id:'FX-2',signal_status:'STOP'}},
    ]});
   }
   if(url.pathname.endsWith('/my_crypto_free_sample')){
    expect(entitled).toBe(false);
    return route.fulfill({json:[{reference:'abc987123456',symbol:'ETHUSDT',direction:'LONG',confirmed_at:'2026-02-09T00:00:00Z',
      outcome:'TRAIL_STOP',closed_at:'2026-02-16T00:00:00Z'}]});
   }
   if(url.pathname.endsWith('/my_forex_free_sample')){
    expect(entitled).toBe(false);
    return route.fulfill({json:[{reference:'abc123456789',symbol:'XAUUSD',direction:'LONG',confirmed_at:'2026-02-10T10:00:00Z',
     outcome:'STOP',closed_at:'2026-02-10T11:00:00Z'}]});
   }
   if(url.pathname.endsWith('/phase_h_entitlements')){
    expect(url.searchParams.get('customer_id')).toBe(`eq.${user.id}`);
    return route.fulfill({json:[{product_code:product,state:'ACTIVE',valid_from:'2026-01-01T00:00:00Z',valid_until:'2099-01-01T00:00:00Z'}]});
   }
   return route.fulfill({json:[]});
});
  await page.goto('/app/dashboard');
  await expect(page.getByRole('heading',{name:shown,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:hidden,exact:true})).toHaveCount(0);
  if(product==='VIP_SIGNALS'){
   await page.getByRole('button',{name:'Crypto',exact:true}).click();
   const feed=page.getByRole('region',{name:'Crypto VIP channel'});
   await expect(page.getByRole('region',{name:'Spot market context'})).toContainText('ETHUSDT support 2400');
   await expect(feed).not.toContainText('resistance 2700');
   const trail=feed.getByRole('listitem').filter({hasText:'Daily protective trail'});
   await expect(trail).toContainText('Current protective stop 2580');await expect(trail).toContainText('Entry window closed');
   await expect(trail).not.toContainText(/TP1|Full target|TP2/);
   await expect(feed).toContainText('BTCUSDT · LONG');
   await expect(feed).toContainText('Stop reached');
   await expect(feed).toContainText('Reference entry 100 · Stop 95 · TP1 105');
   await expect(feed).toContainText('Next 15m close above 80.');
   await expect(feed.locator('time[datetime="2025-06-03T13:15:00Z"]')).toContainText('16:15 EAT');
   await page.getByRole('button',{name:'Forex & Gold',exact:true}).click();
  }else{
   await expect(page.getByRole('region',{name:'Crypto VIP channel'})).toHaveCount(0);
  }
  await expect(page.getByRole('link',{name:'Visual Bridge',exact:true})).toHaveCount(0);
  for(const route of ['/app/dashboard','/app/signals']){
   if(route==='/app/signals')await page.goto(route);
   const channel=page.getByRole('region',{name:product==='VIP_SIGNALS'?'Forex & metals channel updates':'Free Forex & metals sample'});
   await expect(channel).toBeVisible();
   await expect(channel.getByText(/Stop reached on BID chart/)).toBeVisible();
   if(product==='VIP_SIGNALS'){
    await expect(page.getByRole('region',{name:'Currency and gold levels'})).toContainText('GBPUSD support 1.28');
    await expect(channel.getByText('Observed price 2,301.25', {exact:true})).toBeVisible();
    await expect(channel.getByText(/Entry zone 2,299–2,303 until.*14:16 EAT.*16:00 EAT/)).toBeVisible();
    await expect(channel.getByText(/Await the next close above 2301/)).toBeVisible();
    await expect(channel.getByText('Valid for 1 strategy candle.')).toBeVisible();
    await expect(channel.getByText('2,280',{exact:true}).first()).toBeVisible();
   }else{
    const locked=page.getByRole('region',{name:'Free Crypto sample'});
    await expect(locked).toContainText('Trailing stop reached');await expect(locked).not.toContainText(/Entry zone|2400|2580/);
    await expect(channel.getByText(/Ref abc123456789/)).toBeVisible();
    await expect(channel.locator('dl')).toHaveCount(0);
    await expect(channel.getByText(/Observed price|Entry zone/)).toHaveCount(0);
   }
  }
  await page.goto('/app/bridge');
  await expect(page).toHaveURL(/\/app\/dashboard$/);
  await expect(page.getByRole('heading',{name:shown,exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
 });
}

test('Signal Mode admin controls separate reviewed symbols and private evidence',async({page})=>{
  await authenticateAdministrator(page);
  const row={strategy_id:'crypto.daily-ema-trend',version:'1.0.0',release_status:'ELIGIBLE',reviewed_symbols:['BTCUSDT','ETHUSDT'],
    enabled_symbols:['BTCUSDT','ETHUSDT'],publication_symbols:['ETHUSDT'],shadow_enabled:false,publication_enabled:false,updated_at:'2026-12-01T00:00:00Z'};
  let saved:any;
  await page.route('**/*.supabase.co/**',async route=>{if(await fulfillAdministratorIdentity(route))return;
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/vip_signal_strategy_controls'))return route.fulfill({json:[row,{...row,strategy_id:'basis_shock',reviewed_symbols:['AAVEUSDT','BTCUSDT'],enabled_symbols:['AAVEUSDT'],publication_symbols:['AAVEUSDT']},
      {...row,strategy_id:'CR-EMA-SCALP',reviewed_symbols:['SOLUSDT'],enabled_symbols:['SOLUSDT'],release_status:'ELIGIBLE',publication_symbols:['SOLUSDT'],publication_enabled:true},
      {...row,strategy_id:'CR-COMPRESSION',reviewed_symbols:['SOLUSDT'],enabled_symbols:['SOLUSDT'],release_status:'REJECTED',publication_symbols:[]}]});
    if(path.endsWith('/configure_vip_signal_strategy')){saved=route.request().postDataJSON();return route.fulfill({json:null});}
    if(path.endsWith('/phase-o-agents')&&route.request().postDataJSON()?.action==='AI_CONSUMER_PROFILE_EDIT_STATE')return route.fulfill({json:{revision:AI_DEFAULT_CONSUMER_CATALOG.revision,catalog:AI_DEFAULT_CONSUMER_CATALOG.profiles,editable:true,blockers:[]}});
    return route.fulfill({json:[]});
});
  await page.goto('/admin/strategies');
  const controls=page.getByRole('region',{name:'Signal Mode strategies'});
  const eth=controls.locator('details').filter({hasText:'BTC/ETH spot trend'});await eth.locator('summary').click();
  await expect(eth).toContainText('Approved source instrument scope · ETHUSDT');await eth.getByLabel('BTCUSDT').uncheck();
  await expect(eth).toContainText('New signals held: this track is outside');
  await eth.getByLabel('Private forward testing').check();await eth.getByLabel('Allow compatible GPT-approved VIP candidates').check();
  await eth.getByRole('button',{name:'Save strategy'}).click();
  await expect.poll(()=>saved).toMatchObject({p_id:'crypto.daily-ema-trend',p_version:'1.0.0',p_symbols:['ETHUSDT'],p_publish:true,p_shadow:true});
  const basis=controls.locator('details').filter({hasText:'Basis shock'});await basis.locator('summary').click();
  await expect(basis).toContainText('Approved source instrument scope · AAVEUSDT');
  await expect(basis.getByLabel('Allow compatible GPT-approved VIP candidates')).toBeEnabled();
  const scalp=controls.locator('details').filter({hasText:'M15 EMA pullback and reclaim'});await scalp.locator('summary').click();
  await expect(scalp.getByLabel('Allow compatible GPT-approved VIP candidates')).toBeChecked();
  await expect(scalp).toContainText('Source scope approved · switch ON');
  const rejected=controls.locator('details').filter({hasText:'M15 compression breakout'});await rejected.locator('summary').click();
  await expect(rejected.getByLabel('Allow compatible GPT-approved VIP candidates')).toBeDisabled();
});
