import {test,expect} from '@playwright/test';
test('Free → VIP → authentication and payment recovery surfaces',async({page})=>{
 const paymentWrites:string[]=[];
 await page.route('**/*.supabase.co/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/submit_manual_mpesa_payment')||path.endsWith('/commerce-checkout')||path.endsWith('/admin-customer-invite')||path.endsWith('/signup')||path.endsWith('/record_assisted_manual_payment'))paymentWrites.push(path);
  if(path.endsWith('/manual_mpesa_options'))return route.fulfill({json:{enabled:true,recipient_phone:'0748895235',prices:[{id:'44444444-4444-4444-8444-444444444444',product_code:'VIP_SIGNALS',amount_minor:350000,currency:'KES',fixed_period_days:30,version:1}]}});
  if(path.endsWith('/commerce_product_prices'))return route.fulfill({json:[]});
  return route.abort();
 });
 for(const route of ['/','/free','/vip','/pricing','/login','/signup','/payment/result']){
  await page.goto(route);await expect(page.locator('body')).not.toBeEmpty();
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await expect(page.locator('body')).not.toContainText('0712482447');
 }
 await page.goto('/pricing');await expect(page).toHaveURL(/\/pricing$/);
 const plans=page.getByRole('region',{name:'HashiBot plans',exact:true});
 await expect(plans).toContainText('3,500 KES / 30 days');
 await expect(plans).toContainText('1,200 KES for seven fixed days');
 await expect(plans).toContainText('See the USD term and price at checkout when PayPal or card payment is available.');
 const manual=page.getByRole('region',{name:'Manual M-Pesa payment',exact:true});
 await expect(manual.getByText('0748895235',{exact:true})).toBeVisible();
 await expect(manual.getByLabel('M-Pesa transaction reference',{exact:true})).toHaveCount(0);
 await expect(manual.getByRole('button',{name:'Submit receipt for verification'})).toHaveCount(0);
 const assistance=manual.getByRole('region',{name:'WhatsApp payment assistance'});
 await assistance.getByLabel('WhatsApp confirmation code').fill('UK12345678');
 await assistance.getByLabel('Signup email for assistance').fill('new@example.test');
 await assistance.getByLabel('Name for signup assistance').fill('New Customer');
 await assistance.getByLabel('Telegram username or contact').fill('@customer');
 const handoff=assistance.getByRole('link',{name:'Open WhatsApp payment assistance'});
 const url=new URL((await handoff.getAttribute('href'))!);expect(url.origin).toBe('https://wa.me');expect(url.pathname).toBe('/254748895235');
 for(const expected of ['UK12345678','new@example.test','New Customer','@customer','VIP Signals'])expect(url.searchParams.get('text')).toContain(expected);
 // Intercept the outgoing navigation: the test must not send a real message.
 await page.context().route('https://wa.me/**',route=>route.fulfill({contentType:'text/plain',body:'Mock WhatsApp message review'}));
 const popupPromise=page.waitForEvent('popup');await handoff.click();const popup=await popupPromise;await popup.waitForLoadState();await popup.close();
 expect(paymentWrites).toEqual([]);
 await manual.getByRole('link',{name:'Sign in or create an account',exact:true}).click();
 await expect(page).toHaveURL(/\/login\?/);expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/pricing?product=vip&term=30&provider=mpesa#manual-mpesa');
 await expect(page.getByRole('heading',{name:'Welcome back',exact:true})).toBeVisible();
 await page.getByRole('link',{name:'Create an account',exact:true}).click();await expect(page.getByRole('heading',{name:'Create your account',exact:true})).toBeVisible();
 expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/pricing?product=vip&term=30&provider=mpesa#manual-mpesa');
 await page.goto('/free');await page.getByRole('button',{name:'Join Free Telegram',exact:true}).first().click();await expect(page).toHaveURL(/\/login/);
 await page.goto('/payment/result');await expect(page).toHaveURL(/\/login/);await expect(page.locator('body')).not.toContainText('Payment verified');
 expect(paymentWrites).toEqual([]);
});
