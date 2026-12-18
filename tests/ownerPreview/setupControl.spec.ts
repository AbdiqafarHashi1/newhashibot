import {test,expect} from '@playwright/test';
import {authenticateAdministrator,fulfillAdministratorIdentity} from '../release1/support/authFixture';

test.use({serviceWorkers:'block'});
test('admin setup separates feeds, demo accounts and customer controls behind verified access',async({page})=>{
 await page.route('**/*.supabase.co/**',async route=>{
  if(await fulfillAdministratorIdentity(route))return;
  await route.fulfill({status:503,json:{error:'Offline fixture'}});
 });
 await page.addInitScript(()=>sessionStorage.setItem('hashibot.owner-preview.v1','admin-shell'));
 for(const path of ['/admin/launch','/admin/prop']){
  await page.goto(path);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading',{name:'Connect and control HashiBot'})).toHaveCount(0);
 }
 await authenticateAdministrator(page);
 await page.goto('/admin/launch');
 await page.getByText('Setup and strategy activation',{exact:true}).click();
 await expect(page.getByRole('heading',{name:'Connect and control HashiBot'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Create admin feed account →'})).toHaveAttribute('href','/admin/providers/mt5?tab=accounts&purpose=feed');
 await page.getByRole('button',{name:'2 · Admin demos',exact:true}).click();
 await expect(page.getByText('Binance testnet',{exact:true}).first()).toBeVisible();
 await page.getByRole('button',{name:'3 · Customers',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Prop execution · purchased programs'})).toBeVisible();
 await page.goto('/admin/prop');
 await expect(page.getByRole('heading',{name:'Twelve starts · passing and payout-request opportunities'})).toBeVisible();
 await expect(page.getByRole('article').filter({hasText:'Request opportunity / all starts'}).getByText('91.7%',{exact:true})).toBeVisible();
 await page.getByLabel('Payout cost assumption').selectOption('1.5');
 await expect(page.getByRole('article').filter({hasText:'Request opportunity / all starts'}).getByText('58.3%',{exact:true})).toBeVisible()});

test('public execution describes the product without development status banners',async({page})=>{await page.goto('/execution/prop');
 await expect(page.getByRole('heading',{name:'Connect. Configure. Follow every trade.'})).toBeVisible();
 await expect(page.locator('main').first()).not.toContainText(/Live execution is not enabled|not currently available|Product preview|Release one/i)});
