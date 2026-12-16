import { test, expect, type Page } from '@playwright/test';
import { EXPECTED_SUPABASE_PROJECT_REF } from '../../src/lib/supabaseEnv';
import { assessSignalModeReadiness } from '../../supabase/functions/_shared/signal-mode-readiness';

async function signIn(page: Page) {
  const user = {id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'owner@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
  await page.addInitScript(({ref,user}) => {
    const expires_at = Math.floor(Date.now()/1000)+3600;
    localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({access_token:`e30.${btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}))}.fixture`,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at,user}));
  },{ref:EXPECTED_SUPABASE_PROJECT_REF,user});
  return user;
}

test('Command Center connects business overview to all six trading workspaces and honest readiness',async({page})=>{
  const user=await signIn(page),now=new Date().toISOString();
  const readiness=assessSignalModeReadiness({scanner:null,controls:null,channels:null,schedules:null,roles:null,destinations:null,guides:null,campaigns:null,feeds:null},()=>undefined);
  await page.route('**/*.supabase.co/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/auth/v1/user'))return route.fulfill({json:user});
    if(path.endsWith('/hashibot_profiles'))return route.fulfill({json:{...user,role:'admin',full_name:'Owner fixture'}});
    if(path.endsWith('/saas-launch-status'))return route.fulfill({json:{observedAt:now,configuration:{},checks:[
      {name:'accounts',state:'LOADED',data:[
        {provider:'BYBIT',account_mode:'PERSONAL',phase_h_asset_class:'CRYPTO',execution_enabled:true,runtime_control:'START',last_synchronized_at:now},
        {provider:'MT5_PROP',account_mode:'PROP_INSTANT',phase_h_asset_class:'CRYPTO',execution_enabled:false,runtime_control:'PAUSE_NEW_ENTRIES',last_synchronized_at:now,policy_overrides:{approved_prop_rules:{bundle:'CELL47_CRYPTO_PROP'}}},
      ]},
      {name:'vipEntitlements',state:'UNAVAILABLE',data:null},{name:'paymentAttempts',state:'UNAVAILABLE',data:null},
      {name:'publicationQueue',state:'UNAVAILABLE',data:null},
    ]}});
    if(path.endsWith('/phase-o-agents'))return route.fulfill({json:{state:'OK',data:readiness}});
    return route.fulfill({json:[]});
  });
  await page.goto('/admin/launch');
  await expect(page.getByRole('heading',{name:'Business overview',exact:true})).toBeVisible();
  const modes=page.getByRole('region',{name:'Trading modes',exact:true});
  for(const [label,url] of [
    ['Crypto VIP','/admin/operator/signals?market=crypto'],['Forex & Gold VIP','/admin/operator/signals?market=forex'],
    ['Personal Crypto','/admin/customer-fleet?mode=personal-crypto'],['Personal Forex & Gold','/admin/customer-fleet?mode=personal-forex-gold'],
    ['Crypto Prop','/admin/customer-fleet?mode=crypto-prop'],['Forex & Gold Prop','/admin/customer-fleet?mode=forex-gold-prop'],
  ])await expect(modes.getByRole('link',{name:label,exact:true})).toHaveAttribute('href',url);
  await expect(modes).toContainText('1 of the latest 2 returned accounts · 1 with entries requested');
  const panel=page.getByRole('region',{name:'Signal Mode readiness',exact:true});
  await expect(panel).toContainText('Preparation required');
  await expect(panel).toContainText('0 / 21 source-approved strategy controls prepared');
  await expect(panel).toContainText('Configuration does not prove delivery');
  await expect(page.getByRole('region',{name:'Business overview',exact:true})).toContainText('Subscription records could not be loaded');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.screenshot({path:`test-results/phase4-command-${test.info().project.name}.png`,fullPage:true});
  if(test.info().project.name==='phone')await page.getByRole('button',{name:'Open Navigation',exact:true}).click();
  const navigation=page.locator('aside').getByRole('navigation');
  await navigation.getByRole('button',{name:'System & Diagnostics',exact:true}).click();
  await expect(navigation.getByRole('link',{name:'AI Agents',exact:true})).toHaveAttribute('href','/admin/ai-agents');
});

test('unavailable backend leaves workspaces accessible without fabricated account or service success',async({page})=>{
  const user=await signIn(page);
  await page.route('**/*.supabase.co/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/auth/v1/user'))return route.fulfill({json:user});
    if(path.endsWith('/hashibot_profiles'))return route.fulfill({json:{...user,role:'admin'}});
    return route.fulfill({status:503,json:{error:'fixture unavailable'}});
  });
  await page.goto('/admin/launch');
  await expect(page.getByRole('alert').first()).toContainText('backend could not be reached');
  await expect(page.getByRole('region',{name:'Trading modes',exact:true})).toContainText('Account activity unavailable');
  await expect(page.getByRole('region',{name:'Trading modes',exact:true})).not.toContainText('0 with entries requested');
  await expect(page.getByRole('region',{name:'Signal Mode readiness',exact:true})).toContainText('Configuration unavailable');
  await expect(page.getByRole('link',{name:'Personal Crypto',exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});
