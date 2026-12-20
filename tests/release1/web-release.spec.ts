import {test,expect} from '@playwright/test';

test.use({serviceWorkers:'block'});
test('checked release refreshes once, deferring while editing even after the field loses focus',async({page})=>{
  let documents=0, polls=0, changed=false;
  page.on('request',request=>{if(request.resourceType()==='document') documents++;});
  await page.route('**/web-release.json',async route=>{
    polls++;
    if(!changed)return route.continue();
    await route.fulfill({json:{schema:'hashibot-web/v1',build:'e'.repeat(24)}});
  });
  await page.clock.install();
  await page.goto('/');
  await expect.poll(()=>polls).toBeGreaterThanOrEqual(1);
  const original=documents;
  await page.clock.fastForward(61000);
  await expect.poll(()=>polls).toBeGreaterThanOrEqual(2);
  expect(documents).toBe(original);
  await page.evaluate(()=>{
    const el=document.createElement('input');el.id='test-unsaved';document.body.append(el);
  });
  const draft=page.locator('#test-unsaved');
  await draft.fill('unsubmitted');
  await draft.blur();
  changed=true;
  await page.clock.fastForward(61000);
  await expect.poll(()=>polls).toBeGreaterThanOrEqual(3);
  await expect(draft).toHaveValue('unsubmitted');
  expect(documents).toBe(original);
  await draft.evaluate(el=>el.remove());
  await page.clock.fastForward(12000);
  await expect.poll(()=>documents).toBe(original+1);
  await page.waitForLoadState('domcontentloaded');
  await page.clock.fastForward(61000);
  expect(documents).toBe(original+1);
});
