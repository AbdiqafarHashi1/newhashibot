import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import {EXECUTION_CANONICAL_REVIEWS} from '../../supabase/functions/_shared/execution-canonical-reviews';
import { test, expect } from '@playwright/test';
// Explicit network-failure checks must reach the routed request, not an installed PWA worker.
test.use({serviceWorkers:'block'});

test('public pages present the product and measured historical strategy studies',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await expect(page.getByRole('heading',{name:/AI market intelligence. Signals with a clear plan./})).toBeVisible();await page.goto('/results');await expect(page.getByRole('heading',{name:'Historical strategy studies'})).toBeVisible();await expect(page.getByRole('table')).toContainText('Trend pullback');await expect(page.getByRole('table')).not.toContainText('80.9%');await expect(page.locator('tbody tr')).toHaveCount(10);await page.getByText('Monthly breakdown & research method',{exact:true}).click();await expect(page.getByText(/Research selection creates selection bias/)).toBeVisible();await page.goto('/ai-signals');await expect(page.getByRole('heading',{name:'AI market intelligence. A clearer trading plan.'})).toBeVisible();expect(errors).toEqual([]);
});

test('admin research opens from diagnostics and keeps auth protection',async({page})=>{
  await page.route('**/*.supabase.co/**',async route=>{if(await fulfillAdministratorIdentity(route))return;return route.fulfill({status:503,json:{error:'Backend unavailable in this UI test'}});
});
  await page.goto('/admin/research');await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');await authenticateAdministrator(page);
  await page.goto('/admin/launch');
  await expect(page.getByRole('main').getByRole('heading',{name:'Command Center',exact:true})).toBeVisible();
  await expect(page.getByRole('alert')).toBeVisible({timeout:20000});
  await page.getByText('Service journeys and connected verification',{exact:true}).click();
  await expect(page.getByRole('region',{name:'Service journeys'}).getByRole('article')).toHaveCount(9);
  if(test.info().project.name==='phone')await page.getByRole('button',{name:'Open Navigation',exact:true}).click();
  const sidebar=page.locator('aside').getByRole('navigation');
  await sidebar.getByRole('button',{name:'System & Diagnostics',exact:true}).click();
  await sidebar.getByRole('link',{name:'Strategy research',exact:true}).click();
  await expect(page).toHaveURL(/\/admin\/research$/);
  await expect(page.getByRole('heading',{name:'Strategies & research',exact:true})).toBeVisible();
  await expect(page.getByTestId('mission2-research-results')).toBeVisible();
  await page.getByLabel('Research experiment').selectOption({index:1});
  await expect(page.getByTestId('mission2-research-results')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1)).toBe(false);
});

test('public pages do not offer an administrator bypass and retired browser flags cannot grant access',async({page})=>{
 await page.route('**/*.supabase.co/**',route=>route.fulfill({json:[]}));
 await page.addInitScript(()=>sessionStorage.setItem('hashibot.owner-preview.v1','admin-shell'));
 for(const path of ['/','/login']){await page.goto(path);await expect(page.getByRole('button',{name:/Admin workspace|Admin Pass/})).toHaveCount(0);}
 await page.goto('/admin/launch');await expect(page).toHaveURL(/\/login$/);
 await expect(page.getByRole('heading',{name:'Command Center',exact:true})).toHaveCount(0);
});

test('launch setup exposes the reviewed configurations and their exact account periods',async({page})=>{
 await authenticateAdministrator(page);
 await page.route('**/*.supabase.co/**',async route=>{if(await fulfillAdministratorIdentity(route))return;return route.fulfill({status:503,json:{error:'Backend unavailable in UI test'}});
});
 await page.goto('/admin/launch');
 await page.getByText('Setup and strategy activation',{exact:true}).click();
 const bundle=page.locator('section').filter({has:page.getByRole('heading',{name:'Enable tested strategies',exact:true})});
 await expect(bundle.locator('fieldset').getByRole('checkbox')).toHaveCount(EXECUTION_CANONICAL_REVIEWS.length);
 await expect(bundle.getByRole('checkbox',{name:/^LTC range reversal/})).toBeVisible();
 await bundle.getByText('Inspect tested periods and account results',{exact:true}).click();
 const table=bundle.getByRole('table',{name:'Tested strategy account periods'});
 await expect(table.getByRole('row')).toHaveCount(1+EXECUTION_CANONICAL_REVIEWS.reduce((n,r)=>n+r.periods.length,0));
 await expect(table.getByRole('columnheader',{name:'Net return',exact:true})).toBeVisible();
 await expect(bundle.getByText(/not monthly returns or a combined portfolio result/)).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});

test('AI public pages explain Telegram delivery, TP1-only visuals and editable WhatsApp onboarding',async({page})=>{
 await page.route('**/*.supabase.co/**',route=>route.abort());
 for(const path of ['/ai-signals','/signal-mode']){
  await page.goto(path);
  await expect(page.getByRole('heading',{name:'More understanding behind every decision.'})).toBeVisible();
  await expect(page.getByText(/AI briefings and commentary are delivered in Telegram/)).toBeVisible();
  await expect(page.getByRole('heading',{name:'One TP1 milestone image'})).toBeVisible();
  await expect(page.getByText(/TP2, stops, expiry and other developments remain clear text/)).toBeVisible();
  const handoff=page.getByRole('link',{name:'Open WhatsApp onboarding'});
  const target=new URL(await handoff.getAttribute('href') as string);
  expect(target.origin).toBe('https://wa.me');expect(target.pathname).toBe('/254748895235');
  expect(target.searchParams.get('text')).toContain('VIP Signals');
  await expect(page.locator('body')).not.toContainText('0748895225');
  await expect(page.locator('body')).not.toContainText('Signal Mode — Live now');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 }
});
