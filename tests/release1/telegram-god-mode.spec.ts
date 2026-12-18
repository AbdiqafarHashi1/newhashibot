import {test, expect} from '@playwright/test';
import {telegramGodModeFixture} from './support/telegramGodModeFixture';

test('channel drafts, individual follow-up controls and confirmed saves stay scoped across a pending request', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const panel = page.getByRole('region', {name: 'Telegram per-channel controls'});
  await panel.getByRole('tab', {name: /^Crypto VIP/}).click();
  await expect(panel.getByRole('switch', {name: 'Confirmed signals — Crypto VIP'})).toBeEnabled();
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
  for (const label of ['Market briefs', 'News', 'Market analysis', 'AI opportunity watchlists', 'Education', 'Daily recaps', 'Promotions', 'TP1 images', 'TP2 images']) await expect(panel.getByRole('switch', {name: `${label} — Crypto VIP`})).not.toBeChecked();
  await expect(panel.getByRole('switch', {name: 'Confirmed signals — Crypto VIP'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'TP2 reached — Crypto VIP'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'Stop loss — Crypto VIP'})).toHaveCount(0);
  await expect(panel.getByText('Stop outcomes go to Private admin for your personal follow-up.', {exact: false})).toBeVisible();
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
  await expect(panel.getByRole('switch', {name: 'SL outcome text — Private admin'})).toBeChecked();
  await expect(panel.getByRole('switch', {name: 'SL outcome images — Private admin'})).toBeChecked();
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
  await expect(panel.getByRole('switch', {name: 'Confirmed signals — Free community'})).toBeDisabled();
  await expect(panel.getByLabel('TP1 image daily cap — Free community')).toBeDisabled();
  await expect(panel.getByLabel('TP1 image daily cap — Free community')).toHaveValue('');
  await expect(panel.getByRole('button', {name: 'Stage busy-day preset'})).toBeDisabled();
  await expect(panel.getByRole('button', {name: 'Image setting unavailable'})).toBeDisabled();
  await expect(panel.getByText(/Today’s image usage is unavailable/)).toBeVisible();
  expect(fixture.actions.filter(a => String(a.action).startsWith('SAVE_'))).toHaveLength(0);
});

test('shared AI source trial can start and pause independently without changing reviewer or channel policy', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const source = page.getByRole('region', {name: 'AI opportunity source program'}), reviewer = page.getByRole('region', {name: 'Scanner AI candidate review'});
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Paused');
  await source.getByRole('radio', {name: /^Review only/}).check();
  expect(fixture.actions.some(a => a.action === 'SAVE_AI_OPPORTUNITY_PROGRAM')).toBe(false);
  await source.getByRole('button', {name: 'Save AI source program'}).click();
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Review only');
  await expect(source.getByRole('status')).toContainText('Admin-only discovery saved');
  await expect(reviewer.getByText('OFF', {exact: true})).toBeVisible();
  await source.getByLabel('Watch BTCUSDT').uncheck();
  await source.getByRole('button', {name: 'Pause new AI discovery'}).click();
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Paused');
  await expect(source.getByLabel('Watch BTCUSDT')).toBeChecked();
  const saves = fixture.actions.filter(a => a.action === 'SAVE_AI_OPPORTUNITY_PROGRAM');
  expect(saves.map(a => [a.program.mode, a.expected_version])).toEqual([['SHADOW', 1], ['OFF', 2]]);
  expect(saves[1].roster.find((a: {symbol: string}) => a.symbol === 'BTCUSDT').enabled).toBe(true);
  expect(fixture.actions.some(a => ['SAVE_AI_BUDGET', 'SAVE_TELEGRAM_CONTENT_POLICY', 'SAVE_SCANNER_AI_POLICY'].includes(a.action))).toBe(false);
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

test('shared AI publication remains an unsaved bounded draft without changing API or channel allowances', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const source = page.getByRole('region', {name: 'AI opportunity source program'});
  const program = page.getByRole('region', {name: 'Professional Signal Mode program'});
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Paused');
  await source.getByRole('radio', {name: /^Signal Mode on/}).check();
  await source.getByText('Discovery cadence, limits and Free sampling', {exact: true}).click();
  await source.getByLabel('Discovery requests / Nairobi day', {exact: true}).fill('48');
  await source.getByLabel('Minimum seconds between GPT reviews', {exact: true}).fill('1800');
  await source.getByLabel('Symbols per GPT review', {exact: true}).fill('8');
  await source.getByLabel('Model timeout (milliseconds)', {exact: true}).fill('8000');
  await source.getByLabel('Response tokens, including reasoning', {exact: true}).fill('2400');
  await source.getByLabel('Watch BTCUSDT').uncheck();
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Paused');
  await expect(source.getByText('Unsaved source draft. The saved version stays effective until save and readback succeed.')).toBeVisible();
  expect(fixture.actions.some(a => a.action?.startsWith('SAVE_'))).toBe(false);
  await source.getByRole('button', {name: 'Save AI source program'}).click();
  await expect(source.getByRole('status')).toContainText('AI source publication saved');
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Signal Mode on');
  await expect(source.getByText('Unsaved source draft.', {exact: false})).toHaveCount(0);
  const saves = fixture.actions.filter(a => a.action === 'SAVE_AI_OPPORTUNITY_PROGRAM');
  expect(saves).toHaveLength(1);
  expect(saves[0]).toMatchObject({expected_version: 1, program: {mode: 'PUBLISH', enabled_markets: ['crypto', 'forex'], frames: ['5m', '15m', '1h'], scalp_enabled: true, intraday_enabled: true,
    daily_generation_limit: 48, min_interval_seconds: 1800, max_symbols_per_pass: 8, max_plans_per_run: 3, timeout_ms: 8000, max_output_tokens: 2400, free_sample_every: 5}});
  expect(saves[0].roster).toEqual([{market: 'crypto', symbol: 'BTCUSDT', source_symbol: 'BTCUSDT', enabled: false}, {market: 'crypto', symbol: 'ETHUSDT', source_symbol: 'ETHUSDT', enabled: true}, {market: 'forex', symbol: 'XAUUSD', source_symbol: 'XAUUSD', enabled: true}]);
  expect(Number.isFinite(Date.parse(saves[0].program.valid_until))).toBe(true);
  expect(fixture.actions.some(a => ['SAVE_AI_BUDGET', 'SAVE_TELEGRAM_CONTENT_POLICY', 'SAVE_SCANNER_AI_POLICY'].includes(a.action))).toBe(false);
  await expect(program.getByLabel('Daily AI dollar limit')).toHaveValue('5');
  await expect(program.getByLabel('Spending window AI dollar limit')).toHaveValue('75');
  await expect(program.getByLabel('VIP daily editorial limit')).toHaveValue('4');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('shared AI source with failed readback remains unavailable without reporting saved activation', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.failSourceReadback = true;
  await page.goto('/admin/telegram?tab=content');
  const source = page.getByRole('region', {name: 'AI opportunity source program'});
  await source.getByRole('radio', {name: /^Signal Mode on/}).check();
  await source.getByRole('button', {name: 'Save AI source program'}).click();
  await expect(source.getByRole('status')).toContainText('current state could not be verified');
  await expect(source.getByRole('radio', {name: /^Signal Mode on/})).toBeDisabled();
  await expect(source.getByRole('button', {name: 'Save AI source program'})).toBeDisabled();
  await expect(source.getByLabel('Saved source status', {exact: true})).toHaveText('Unavailable');
  await expect(source.getByText(/AI source publication saved/)).toHaveCount(0);
  expect(fixture.actions.filter(a => a.action === 'SAVE_AI_OPPORTUNITY_PROGRAM')).toHaveLength(1);
});

test('VIP editorial quota accepts six and eight while rejecting out-of-range VIP and Free drafts', async ({page}) => {
  const fixture = await telegramGodModeFixture(page);
  await page.goto('/admin/telegram?tab=content');
  const program = page.getByRole('region', {name: 'Professional Signal Mode program'});
  const vip = program.getByLabel('VIP daily editorial limit'), free = program.getByLabel('Free daily editorial limit');
  const save = program.getByRole('button', {name: 'Approve program for 30 days'});
  await expect(vip).toBeEnabled();
  await expect(vip).toHaveAttribute('max', '8');
  await expect(free).toHaveAttribute('max', '3');
  await vip.fill('9');
  await expect(save).toBeDisabled();
  await expect(program.getByRole('alert')).toContainText('VIP 1–8 and Free 1–3');
  await vip.fill('6'); await free.fill('4');
  await expect(save).toBeDisabled();
  expect(fixture.actions.some(a => 'p_vip_limit' in a)).toBe(false);
  await free.fill('3'); await save.click();
  await expect(program.getByText(/Program approved for 30 days and reloaded/)).toBeVisible();
  await expect(vip).toHaveValue('6');
  await expect(program.getByText('Unsaved editorial draft. The saved program stays in effect.')).toHaveCount(0);
  await vip.fill('8'); await save.click();
  await expect(vip).toBeEnabled();
  await expect(vip).toHaveValue('8');
  await expect(program.getByText('Unsaved editorial draft. The saved program stays in effect.')).toHaveCount(0);
  expect(fixture.actions.filter(a => 'p_vip_limit' in a).map(a => [a.p_vip_limit, a.p_free_limit])).toEqual([[6, 3], [8, 3]]);
  expect(fixture.actions.some(a => a.action === 'SAVE_AI_BUDGET')).toBe(false);
});

test('failed reviewer readback leaves comparison status unverified and controls disabled', async ({page}) => {
  const fixture = await telegramGodModeFixture(page); fixture.control.failScannerReadback = true;
  await page.goto('/admin/telegram?tab=content');
  const review = page.getByRole('region', {name: 'Scanner AI candidate review'});
  await review.getByRole('button', {name: 'Start comparison test'}).click();
  await expect(review.getByRole('status')).toContainText('saved state could not be reloaded');
  await expect(review.getByRole('button', {name: 'Start comparison test'})).toBeDisabled();
  await expect(review.getByRole('radio', {name: /^Compare only/})).toBeDisabled();
  await expect(review.getByText('SHADOW', {exact: true})).toHaveCount(0);
});

test('bounded web news research saves an expiring policy and pauses without changing channel or shared AI source settings', async ({page}) => {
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
  expect(fixture.actions.some(a => ['SAVE_TELEGRAM_CONTENT_POLICY', 'SAVE_AI_OPPORTUNITY_PROGRAM'].includes(a.action))).toBe(false);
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
  await expect(page.getByRole('region', {name: 'Telegram per-channel controls'}).getByRole('switch', {name: 'Confirmed signals — Free community'})).toBeEnabled();
  expect(fixture.actions.some(a => a.action === 'SAVE_WEB_NEWS_POLICY')).toBe(false);
});
