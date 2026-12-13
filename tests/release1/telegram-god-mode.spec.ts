import {test, expect} from '@playwright/test';
import {telegramGodModeFixture} from './support/telegramGodModeFixture';

test('channel drafts, individual follow-up controls and confirmed saves stay scoped across a pending request', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await panel.getByRole('tab', {name: /^Crypto VIP/}).click();
  await expect(panel.getByRole('switch', {name: 'New signals — Crypto VIP'})).toBeEnabled();
  await panel.getByRole('switch', {name: 'TP2 reached — Crypto VIP'}).uncheck();
  await panel.getByRole('switch', {name: 'Expiry — Crypto VIP'}).uncheck();
  await expect(panel.getByRole('switch', {name: 'Cancellation — Crypto VIP'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'Trailing updates — Crypto VIP'})).toBeChecked();
  await expect(panel.getByText('Unsaved changes for Crypto VIP')).toBeVisible();
  await expect(panel.getByTestId('channel-saved-state')).toHaveText('Saved master policy: sending allowed');
  expect(fixture.actions.filter(a => a.action === 'SAVE_TELEGRAM_CONTENT_POLICY')).toHaveLength(0);
  await panel.getByRole('tab', {name: /^Free community/}).click();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Free community'})).toBeChecked();
  await panel.getByRole('tab', {name: /^Crypto VIP/}).click();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Crypto VIP'})).not.toBeChecked();
  fixture.control.holdSave = true;
  await panel.getByRole('button', {name: 'Save this channel policy'}).click();
  await expect.poll(() => fixture.actions.filter(a => a.action === 'SAVE_TELEGRAM_CONTENT_POLICY').length).toBe(1);
  await panel.getByRole('tab', {name: /^Free community/}).click();
  fixture.control.releaseSave();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Free community'})).toBeEnabled();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Free community'})).toBeChecked();
  expect(fixture.policy('FREE')?.version).toBe(1);
  await panel.getByRole('tab', {name: /^Crypto VIP/}).click();
  await expect(panel.getByRole('status')).toContainText('Crypto VIP policy saved and reloaded');
  expect(fixture.policy('VIP_CRYPTO')?.content).toMatchObject({tp2: false, expiry: false, cancellation: true, trailing_updates: true});
  await expect(panel.getByRole('button', {name: 'Save this channel policy'})).toBeDisabled();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('busy-day preset preserves saved essential permissions and image limits reject more than three', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await panel.getByRole('tab', {name: /^Crypto VIP/}).click();
  await panel.getByRole('button', {name: 'Stage busy-day preset'}).click();
  await expect(panel.getByRole('status')).toContainText('Busy-day preset staged');
  for (const label of ['Market briefs', 'News', 'Market analysis', 'AI opportunity watchlists', 'Education', 'Daily recaps', 'Promotions', 'TP1 images']) await expect(panel.getByRole('switch', {name: `${label} — Crypto VIP`})).not.toBeChecked();
  await expect(panel.getByRole('switch', {name: 'New signals — Crypto VIP'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Crypto VIP'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'Stop loss — Crypto VIP'})).not.toBeChecked();
  expect(fixture.actions.filter(a => a.action === 'SAVE_TELEGRAM_CONTENT_POLICY')).toHaveLength(0);
  const cap = panel.getByLabel('TP1 image daily cap — Crypto VIP');
  await cap.fill('4'); await expect(panel.getByText('Choose a whole-number image cap from 0 to 3.')).toBeVisible();
  await expect(panel.getByRole('button', {name: 'Save this channel policy'})).toBeDisabled();
  await cap.fill('2'); await panel.getByRole('button', {name: 'Save this channel policy'}).click();
  await expect(panel.getByRole('status')).toContainText('policy saved and reloaded');
  expect(fixture.policy('VIP_CRYPTO')).toMatchObject({enabled: true, tp1_image_daily_cap: 2, content: {new_signals: true, stop_loss: false, tp1_images: false}});
  await expect(panel.getByText(/consumed image slots: 2 \/ 2 · remaining: 0/)).toBeVisible();
  expect(fixture.policy('VIP_FOREX_GOLD')?.tp1_image_daily_cap).toBe(3);
});

test('immediate master pause uses saved content without silently applying a channel draft', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await panel.getByRole('tab', {name: /^Forex & Gold VIP/}).click();
  await expect(panel.getByRole('switch', {name: 'News — Forex & Gold VIP'})).toBeChecked();
  await panel.getByRole('switch', {name: 'News — Forex & Gold VIP'}).uncheck();
  await panel.getByRole('button', {name: 'Pause this channel now'}).click();
  await expect(panel.getByTestId('channel-saved-state')).toHaveText('Saved master policy: paused');
  expect(fixture.policy('VIP_FOREX_GOLD')).toMatchObject({enabled: false, content: {news: true}});
  await expect(panel.getByRole('switch', {name: 'News — Forex & Gold VIP'})).not.toBeChecked();
  await expect(panel.getByText('Unsaved changes for Forex & Gold VIP')).toBeVisible();
  await expect(panel.getByTestId('tp1-image-effective-state')).toContainText('Blocked by this channel');
  await panel.getByRole('tab', {name: /^Private admin/}).click();
  await expect(panel.getByRole('switch', {name: 'Operational alerts — Private admin'})).toBeEnabled();
  await expect(panel.getByRole('switch', {name: /TP1 images — Private admin/})).toHaveCount(0);
});

for (const failure of ['DENIED', 'READBACK_ERROR', 'READBACK_STALE'] as const) test(`policy ${failure.toLowerCase()} never becomes saved success or a retryable enabled form`, async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.saveFailure = failure;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await expect(panel.getByRole('switch', {name: 'Education — Free community'})).toBeChecked();
  await panel.getByRole('switch', {name: 'Education — Free community'}).uncheck();
  await panel.getByRole('button', {name: 'Save this channel policy'}).click();
  await expect(panel.getByRole('alert')).toContainText('Saved state is unverified');
  await expect(panel.getByRole('button', {name: 'Save this channel policy'})).toBeDisabled();
  await expect(panel.getByRole('switch', {name: 'Education — Free community'})).toBeDisabled();
  await expect(panel.getByTestId('channel-saved-state')).toHaveText('Saved sending policy unavailable');
  await expect(panel.getByText(/policy saved and reloaded/)).toHaveCount(0);
  expect(fixture.actions.filter(a => a.action === 'SAVE_TELEGRAM_CONTENT_POLICY')).toHaveLength(1);
});

test('unavailable backend leaves policy, image quota and mutation controls explicitly unavailable', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.unavailable = true;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await expect(panel.getByRole('alert')).toContainText('Controls stay disabled');
  await expect(panel.getByRole('switch', {name: 'New signals — Free community'})).toBeDisabled();
  await expect(panel.getByLabel('TP1 image daily cap — Free community')).toBeDisabled();
  await expect(panel.getByLabel('TP1 image daily cap — Free community')).toHaveValue('');
  await expect(panel.getByRole('button', {name: 'Stage busy-day preset'})).toBeDisabled();
  await expect(panel.getByRole('button', {name: 'Image setting unavailable'})).toBeDisabled();
  await expect(panel.getByText(/Today’s image usage is unavailable/)).toBeVisible();
  expect(fixture.actions.filter(a => String(a.action).startsWith('SAVE_'))).toHaveLength(0);
});

test('scout comparison can start and pause independently without changing reviewer or channel policy', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const scout = page.getByRole('region', {name: 'AI opportunity scout'}), reviewer = page.getByRole('region', {name: 'Scanner AI candidate review'});
  await expect(scout.getByText('OFF', {exact: true})).toBeVisible();
  await scout.getByRole('button', {name: 'Start scout comparison test'}).click();
  await expect(scout.getByText('SHADOW', {exact: true})).toBeVisible();
  await expect(scout.getByRole('status')).toContainText('Admin comparison mode saved and reloaded');
  await expect(reviewer.getByText('OFF', {exact: true})).toBeVisible();
  await scout.getByRole('button', {name: 'Pause opportunity scout'}).click();
  await expect(scout.getByText('OFF', {exact: true})).toBeVisible();
  expect(fixture.actions.filter(a => a.action === 'SAVE_OPPORTUNITY_SCOUT_POLICY').map(a => a.mode)).toEqual(['SHADOW', 'OFF']);
  expect(fixture.actions.some(a => ['SAVE_TELEGRAM_CONTENT_POLICY', 'SAVE_SCANNER_AI_POLICY'].includes(a.action))).toBe(false);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('failed allowance readback cannot be overwritten by an API-spending success message', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.failBudgetReadback = true;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Professional Signal Mode program'});
  await expect(panel.getByText(/Saved ceilings: \$5.00 \/ day/)).toBeVisible();
  await panel.getByRole('button', {name: 'Save and enable within allowance'}).click();
  await expect(panel.getByText('Fixture allowance readback unavailable')).toBeVisible();
  await expect(panel.getByRole('button', {name: 'Save and enable within allowance'})).toBeDisabled();
  await expect(panel.getByText(/API spending limits saved/)).toHaveCount(0);
});

test('failed reviewer readback leaves comparison status unverified and controls disabled', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.failScannerReadback = true;
  await page.goto('/admin/telegram?tab=content');
  const review = page.getByRole('region', {name: 'Scanner AI candidate review'});
  await review.getByRole('button', {name: 'Start comparison test'}).click();
  await expect(review.getByRole('status')).toContainText('saved state could not be reloaded');
  await expect(review.getByRole('button', {name: 'Start comparison test'})).toBeDisabled();
  await expect(review.getByRole('radio', {name: /^Compare first/})).toBeDisabled();
  await expect(review.getByText('SHADOW', {exact: true})).toHaveCount(0);
});

test('bounded web news research saves an expiring policy and pauses without changing channel or scout settings', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Web news research'});
  await expect(panel.getByLabel('Web research daily request limit')).toBeEnabled();
  await panel.getByLabel('Web research daily request limit').fill('2');
  await panel.getByRole('button', {name: 'Save and enable web research'}).click();
  await expect(panel.getByRole('status')).toContainText('Web news research policy saved');
  await expect.poll(() => fixture.actions.filter(a => a.action === 'SAVE_WEB_NEWS_POLICY').length).toBe(1);
  expect(fixture.actions.find(a => a.action === 'SAVE_WEB_NEWS_POLICY')).toMatchObject({enabled: true, daily_request_limit: 2, min_interval_seconds: 1800, expected_version: 1});
  await panel.getByRole('button', {name: 'Pause web research'}).click();
  await expect(panel.getByRole('status')).toContainText('New web research paused');
  expect(fixture.actions.some(a => ['SAVE_TELEGRAM_CONTENT_POLICY', 'SAVE_OPPORTUNITY_SCOUT_POLICY'].includes(a.action))).toBe(false);
});

test('web research readback must match the requested limit as well as enabled state and version', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.mismatchedWebReadback = true;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Web news research'});
  await expect(panel.getByLabel('Web research daily request limit')).toBeEnabled();
  await panel.getByLabel('Web research daily request limit').fill('2');
  await panel.getByRole('button', {name: 'Save and enable web research'}).click();
  await expect(panel.getByRole('button', {name: 'Save and enable web research'})).toBeDisabled();
  await expect(panel.getByText(/Saved policy: Unavailable/)).toBeVisible();
  await expect(panel.getByText(/Web news research policy saved/)).toHaveCount(0);
});

test('denied web research enable does not become a saved policy or retry automatically', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.deniedWebSave = true;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Web news research'});
  await panel.getByRole('button', {name: 'Save and enable web research'}).click();
  await expect(panel.getByRole('status')).toBeVisible();
  await expect(panel.getByText(/Saved policy: Unavailable/)).toBeVisible();
  await expect(panel.getByRole('button', {name: 'Save and enable web research'})).toBeDisabled();
  await expect(panel.getByText(/Web news research policy saved/)).toHaveCount(0);
  expect(fixture.actions.filter(a => a.action === 'SAVE_WEB_NEWS_POLICY')).toHaveLength(1);
});

test('missing web usage is unavailable while independent channel controls remain usable', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.malformedWebUsage = true;
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Web news research'});
  await expect(panel.getByRole('status')).toContainText('settings or usage are unavailable');
  await expect(panel.getByLabel('Web research daily request limit')).toBeDisabled();
  await expect(panel.getByText(/Current usage unavailable/)).toBeVisible();
  await expect(panel.getByText(/Today: 0 requests/)).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Telegram per-channel controls'}).getByRole('switch', {name: 'New signals — Free community'})).toBeEnabled();
  expect(fixture.actions.some(a => a.action === 'SAVE_WEB_NEWS_POLICY')).toBe(false);
});
