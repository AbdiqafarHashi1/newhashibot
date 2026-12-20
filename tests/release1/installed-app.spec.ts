import { test, expect, type Page } from '@playwright/test';
import {authenticateAdministrator, fulfillAdministratorIdentity} from './support/authFixture';

const offer = (page: Page) => page.getByRole('complementary', { name: 'App Installation Offer' });
async function browserOffer(page: Page) {
  await expect(page.getByRole('heading', { name: /AI market intelligence. Signals with a clear plan./ })).toBeVisible();
  const intercepted = await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => { sessionStorage.setItem('prompts', String(Number(sessionStorage.getItem('prompts')) + 1)); },
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    });
    return !window.dispatchEvent(event);
  });
  expect(intercepted).toBe(true);
  await page.clock.fastForward(2500);
}

test.describe('install offers', () => {
  test.use({serviceWorkers: 'block'});

  test('one install suppresses a second tab and survives a reload', async ({page, context}) => {
    const second = await context.newPage();
    await page.clock.install();
    await page.goto('/');
    await second.goto('/');
    await browserOffer(page);
    await browserOffer(second);
    await expect(offer(page)).toBeVisible();
    await expect(offer(second)).toBeVisible();
    await offer(page).getByRole('button', {name:'Install', exact:true}).evaluate(el => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    expect(await page.evaluate(() => sessionStorage.getItem('prompts'))).toBe('1');
    await expect(offer(second)).toHaveCount(0);
    await page.reload();
    await browserOffer(page);
    await expect(offer(page)).toHaveCount(0);
    await second.close();
  });

  test('detects an existing home screen app before suggesting installation', async ({page}) => {
    await page.clock.install();
    await page.addInitScript(() => Object.defineProperty(navigator, 'getInstalledRelatedApps', {
      value:async () => [{platform:'webapp', url:location.origin+'/manifest.json'}],
    }));
    await page.goto('/');
    await browserOffer(page);
    await expect(offer(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('hashibot.pwa.installed.v1'))).toBe('1');
  });

  test('the account page offers recovery only when the browser permits it', async ({page}) => {
    await page.route('**/*.supabase.co/**', async route => {
      if (!await fulfillAdministratorIdentity(route)) await route.fulfill({json:[]});
    });
    await authenticateAdministrator(page);
    await page.addInitScript(() => localStorage.setItem('hashibot.pwa.installed.v1', '1'));
    await page.goto('/app/account');
    await expect(page.getByText('Already added', {exact:true})).toBeVisible();
    const install = page.getByRole('button', {name:'Install App',exact:true});
    const restore = page.getByRole('button', {name:'Removed the app?'});
    await expect(install).toHaveCount(0);
    await expect(restore).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeinstallprompt', {cancelable:true})));
    await restore.click();
    await expect(install).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(install).toHaveCount(0);
    await expect(restore).toHaveCount(0);
    await expect(page.getByText('Already added', {exact:true})).toBeVisible();
  });

  test('manual home screen confirmation on iOS survives a page reload', async ({page}) => {
    await page.clock.install();
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {value:'iPhone Safari'}));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /AI market intelligence. Signals with a clear plan./ })).toBeVisible();
    await page.clock.fastForward(2500);
    await offer(page).getByRole('button', {name:'Install', exact:true}).click();
    await page.getByRole('button',{name:/Already added/}).click();
    await page.reload();
    await page.clock.fastForward(2500);
    await expect(offer(page)).toHaveCount(0);
  });
});

test('standalone app with its real worker refreshes stale HTML once and bypasses cached version markers', async ({page}) => {
  await page.clock.install();
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value:true}));
  let navigations = 0;
  page.on('request', request => {if (request.resourceType() === 'document') navigations++;});
  const old = '0'.repeat(24);
  // The initial document represents a previously installed build.
  await page.route('/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(name="hashibot-web-release" content=")[a-f0-9]{24}/, '$1'+old);
    await route.fulfill({response,body});
  }, {times:1});
  await page.goto('/');
  const marker = page.locator('meta[name=hashibot-web-release]');
  await expect(marker).toHaveAttribute('content',old);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, {polling:100});
  const release = await page.evaluate(async old => {
    const cache = await caches.open('test-old-marker');
    await cache.put('/web-release.json', Response.json({schema:'hashibot-web/v1', build:old}));
    const manifest = await (await fetch('/manifest.json')).json();
    const {build} = await (await fetch('/web-release.json')).json();
    return {id:manifest.id, start:manifest.start_url, build};
  },old);
  expect(release.id).toBe('/');
  expect(release.start).toBe('/');
  expect(release.build).not.toBe(old);
  await browserOffer(page);
  await expect(offer(page)).toHaveCount(0);
  const resumed = page.waitForResponse('**/web-release.json', {timeout:5000});
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(await (await resumed).json()).toMatchObject({build:release.build});
  await page.clock.fastForward(9000);
  await expect(marker).toHaveAttribute('content',release.build);
  await page.waitForLoadState('load');
  await page.clock.fastForward(61000);
  await expect(marker).toHaveAttribute('content',release.build);
  expect(navigations).toBe(2);
});
