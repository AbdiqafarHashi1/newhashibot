import {test, expect, type Page, type Route} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
import type {AiExecutionAccountPolicy} from '../../supabase/functions/_shared/ai-execution-account-policy';

const customerId = '22222222-2222-4222-8222-222222222222';
const accountId = '33333333-3333-4333-8333-333333333333';
const secondAccountId = '44444444-4444-4444-8444-444444444444';
const account = (id = accountId, label = 'Family demo account') => ({
  id, customer_id: customerId, display_label: label, provider: 'BYBIT', environment: 'demo', account_mode: 'PERSONAL',
  provider_health: 'CONNECTED', execution_enabled: false, runtime_control: 'PAUSE_NEW_ENTRIES',
  policy_overrides: {policy_configuration: {personalRiskProfile: 'STANDARD', allowedSymbols: ['BTCUSDT'], allowedStrategies: []}},
  phase_h_asset_class: 'CRYPTO', phase_h_readiness: 'NEEDS_REVIEW', last_synchronized_at: new Date().toISOString(),
});

async function adminFixture(page: Page, handler: (route: Route, url: URL) => Promise<void>) {
  const user = {id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'admin@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z'};
  await page.addInitScript(({ref, user}) => {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    const payload = btoa(JSON.stringify({sub: user.id, role: 'authenticated', exp: expires_at}));
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({access_token: `e30.${payload}.fixture`, refresh_token: 'browser-fixture', token_type: 'bearer', expires_in: 3600, expires_at, user}));
  }, {ref: EXPECTED_SUPABASE_PROJECT_REF, user});
  await page.route('**/*.supabase.co/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/auth/v1/user')) return route.fulfill({json: user});
    if (url.pathname.endsWith('/hashibot_profiles')) return route.fulfill({json: {...user, full_name: 'Owner test fixture', role: 'admin'}});
    await handler(route, url);
  });
}

async function ordinaryReply(route: Route, url: URL) {
  if (url.pathname.endsWith('/phase-h-authority')) {
    const body = route.request().postDataJSON();
    if (body.action === 'admin_strategy_choices') return route.fulfill({json: {state: 'LOADED', data: [], released_ids: [], owner_approved_ids: []}});
    if (body.action === 'admin_account_detail') return route.fulfill({json: {state: 'LOADED', data: {
      observedAt: new Date().toISOString(), source: 'Browser fixture only', finance: {balance: 1000, equity: 1000},
      positions: [], orders: [], outcomes: [], entitlements: [], decisions: [], incidents: [],
    }}});
    return route.fulfill({json: {state: 'LOADED', data: {}}});
  }
  return route.fulfill({json: []});
}

test('fleet sends mode, customer, provider, environment and stage filters on every paginated read', async ({page}) => {
  const requests: URL[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      requests.push(url);
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const rows = offset ? [] : Array.from({length: 50}, (_, index) => ({
        ...account(`55555555-5555-4555-8555-${String(index).padStart(12, '0')}`, `Instant account ${index + 1}`),
        provider: 'MT5_PROP', account_mode: 'PROP_INSTANT', phase_h_asset_class: 'CRYPTO',
        policy_overrides: {approved_prop_rules: {bundle: 'CELL47_CRYPTO_PROP', account_stage: 'FUNDED'}},
      }));
      return route.fulfill({json: rows});
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&provider=MT5&environment=demo&stage=PROP_INSTANT&mode=crypto-prop`);
  await expect(page.getByRole('button', {name: 'Instant account 1', exact: true})).toBeVisible();
  await expect(page.locator('tbody tr').first()).toContainText('Crypto Prop');
  await expect(page.locator('tbody tr').first()).toContainText('Instant');
  await page.getByRole('navigation', {name: 'Fleet pages'}).getByRole('button', {name: 'Next'}).click();
  await expect(page.getByText('No matching accounts in this scope.', {exact: true})).toBeVisible();
  expect(requests).toHaveLength(2);
  for (const url of requests) {
    expect(url.searchParams.get('customer_id')).toBe(`eq.${customerId}`);
    expect(url.searchParams.get('provider')).toBe('in.(MT5_PERSONAL,MT5_PROP)');
    expect(url.searchParams.get('environment')).toBe('eq.demo');
    expect(url.searchParams.getAll('account_mode')).toEqual(expect.arrayContaining(['eq.PROP_INSTANT', 'in.(PROP_EVALUATION,PROP_FUNDED,PROP_INSTANT)']));
    expect(url.searchParams.get('or')).toContain('CELL47_CRYPTO_PROP');
    expect(url.searchParams.get('limit')).toBe('50');
  }
  expect(requests[1].searchParams.get('offset')).toBe('50');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('invalid identity and unsupported mode cannot fall back to an unfiltered fleet query', async ({page}) => {
  let reads = 0;
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {reads++; return route.fulfill({json: [account()]});}
    return ordinaryReply(route, url);
  });
  for (const query of ['customer=invalid-customer', 'account=invalid-account', 'mode=unsupported-mode']) {
    await page.goto(`/admin/customer-fleet?${query}`);
    await expect(page.getByRole('alert')).toContainText(/invalid|unsupported/);
    await expect(page.getByRole('region', {name: 'Selected execution account'})).toHaveCount(0);
  }
  expect(reads).toBe(0);
});

test('changing account and delayed scope clears the preceding account draft and controls', async ({page}) => {
  let releaseScope!: () => void;
  const delayed = new Promise<void>(resolve => {releaseScope = resolve;});
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      if (url.searchParams.has('provider')) {await delayed; return route.fulfill({json: [account(secondAccountId, 'Second demo account')]});}
      return route.fulfill({json: [account(), account(secondAccountId, 'Second demo account')]});
    }
    return ordinaryReply(route, url);
  });
  await page.goto('/admin/customer-fleet');
  await page.getByRole('button', {name: 'Family demo account', exact: true}).click();
  const selected = page.getByRole('region', {name: 'Selected execution account'});
  await expect(selected).toContainText(accountId);
  await selected.getByLabel('Allowed assets, separated by commas', {exact: false}).fill('ETHUSDT');
  await page.getByRole('button', {name: 'Second demo account', exact: true}).click();
  await expect(selected).toContainText(secondAccountId);
  await expect(selected.getByLabel('Allowed assets, separated by commas', {exact: false})).toHaveValue('BTCUSDT');
  await page.getByLabel('Fleet provider').selectOption('BYBIT');
  await expect(selected).toHaveCount(0);
  releaseScope();
  await expect(page.getByRole('button', {name: 'Second demo account', exact: true})).toBeVisible();
  await expect(selected).toHaveCount(0);
});

test('denied Start targets the selected account and never claims entries were started', async ({page}) => {
  const controls: Record<string, unknown>[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) {
      expect(url.searchParams.get('customer_id')).toBe(`eq.${customerId}`);
      expect(url.searchParams.get('id')).toBe(`eq.${accountId}`);
      return route.fulfill({json: [account()]});
    }
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'set_account_control') {controls.push(body); return route.fulfill({json: {state: 'DENIED', reason: 'ACCOUNT_PROTECTION_REQUIRED'}});}
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  const selected = page.getByRole('region', {name: 'Selected execution account'});
  await expect(selected).toBeVisible();
  await selected.getByRole('button', {name: 'Start new entries', exact: true}).click();
  await expect(selected.getByRole('status').filter({hasText: /^ACCOUNT PROTECTION REQUIRED$/})).toBeVisible();
  expect(controls).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'START'}]);
  await expect(page.getByText('Start request recorded for this account.', {exact: false})).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({path: `test-results/phase4-fleet-${test.info().project.name}.png`, fullPage: true});
});

test('accepted limits with failed readback are not displayed as a successful saved configuration', async ({page}) => {
  let saved = false;
  await adminFixture(page, async (route, url) => {
    // Exercise exhausted readback failure without waiting through the SDK's 1s/2s/4s retry backoff.
    if (url.pathname.endsWith('/execution_accounts_safe')) return saved ? route.fulfill({status: 503, headers: {'retry-after': '0', 'access-control-expose-headers': 'retry-after'}, json: {message: 'Readback unavailable'}}) : route.fulfill({json: [account()]});
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (body.action === 'admin_account_controls') {
        expect(body.execution_account_id).toBe(accountId);
        expect(body.customer_id).toBe(customerId);
        saved = true;
        return route.fulfill({json: {state: 'SAVED'}});
      }
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  await page.getByRole('button', {name: 'Save account execution limits', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('Trading accounts could not be loaded');
  expect(saved).toBe(true);
  await expect(page.getByText('Saved. New entries are paused until', {exact: false})).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Selected execution account'})).toHaveCount(0);
});

function initialAiPolicy(personal = false): AiExecutionAccountPolicy {
  return {
    schema: 'ai-execution-account/v1', source: 'AI_ONLY', version: 2, enabled: false,
    market: personal ? 'crypto' : 'forex', objective: personal ? 'PERSONAL_GROWTH' : 'PROP_INSTANT',
    harvest_mode: 'PERCENT_TARGET', harvest_target_pct: 3, day_completion_enabled: false,
    asset_selection: {mode: 'INHERIT_SHARED'}, source_mappings: [], personal_capital: null,
  };
}

function aiAccount(policy: AiExecutionAccountPolicy) {
  const personal = policy.objective === 'PERSONAL_GROWTH';
  return {
    ...account(), provider: personal ? 'BYBIT' : 'MT5_PROP', account_mode: personal ? 'PERSONAL' : 'PROP_INSTANT',
    policy_version: 'provider-policy-v2', phase_h_asset_class: personal ? 'CRYPTO' : 'FOREX',
    policy_overrides: {
      ai_execution: structuredClone(policy),
      ...(personal ? {} : {approved_prop_rules: {
        account_stage: 'INSTANT', firm_profile: 'CUSTOM',
        provider_program_id: 'fixture-purchased-instant', provider_program_version: 'fixture-terms-v1',
      }}),
    },
  };
}

function aiOverview(policy: AiExecutionAccountPolicy) {
  return {
    state: 'LOADED', account: aiAccount(policy), policy: structuredClone(policy),
    roster: [{market: 'forex', symbol: 'XAUUSD', enabled: true}, {market: 'forex', symbol: 'EURUSD', enabled: true}],
    reviews: [], mapping_proposals: [], cycle: null, evidence: null,
  };
}

test('AI account drafts save with a scoped revision and baseline confirmation keeps Instant entries paused', async ({page}) => {
  let policy = initialAiPolicy();
  const actions: Record<string, unknown>[] = [], writes: Record<string, any>[] = [], runtimeWrites: unknown[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) return route.fulfill({json: [aiAccount(policy)]});
    if (url.pathname.endsWith('/phase-h-authority')) {
      const body = route.request().postDataJSON();
      if (!['admin_strategy_choices', 'admin_account_detail'].includes(body.action)) runtimeWrites.push(body);
    }
    if (url.pathname.endsWith('/phase-o-agents')) {
      const body = route.request().postDataJSON(); actions.push(body);
      expect(body.customer_id).toBe(customerId);
      expect(body.execution_account_id).toBe(accountId);
      if (body.action === 'AI_EXECUTION_OVERVIEW') return route.fulfill({json: aiOverview(policy)});
      if (body.action === 'SAVE_AI_EXECUTION_POLICY') {
        writes.push(body);
        expect(body.expected_version).toBe(2);
        expect(body.policy).toMatchObject({source: 'AI_ONLY', version: 3, enabled: true, objective: 'PROP_INSTANT', harvest_mode: 'PERCENT_TARGET', harvest_target_pct: 4});
        expect(body.policy.asset_selection).toEqual({mode: 'ALLOWLIST', symbols: [{market: 'forex', symbol: 'XAUUSD'}, {market: 'forex', symbol: 'EURUSD'}]});
        policy = structuredClone(body.policy);
        return route.fulfill({json: {state: 'SAVED', policy}});
      }
      if (body.action === 'AI_EXECUTION_BASELINE_PREVIEW') return route.fulfill({json: {state: 'LOADED', snapshot: {
        balance: 10000, equity: 10000, credit: 0, currency: 'USD', observed_at: new Date().toISOString(),
      }}});
      if (body.action === 'CONFIRM_AI_EXECUTION_BASELINE') {
        writes.push(body);
        expect(body.expected_version).toBe(3);
        expect(body.setup).toEqual({reviewed: true, reference: 'Owner-reviewed provider statement fixture', new_cycle: true, baseline_credit_amount: 0, phase: 'INSTANT', program_id: 'fixture-purchased-instant', program_version: 'fixture-terms-v1'});
        policy = {...policy, version: 4, enabled: false};
        return route.fulfill({json: {state: 'SAVED_PAUSED', policy}});
      }
      throw Error(`Unexpected AI account action: ${body.action}`);
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  const controls = page.getByRole('region', {name: 'AI account execution controls'});
  await expect(controls.getByText('Source: AI-generated only', {exact: true})).toBeVisible();
  await expect(controls.getByText('Policy revision 2', {exact: true})).toBeVisible();
  await expect(controls.getByLabel('Entry quality filter', {exact: true})).toHaveCount(0);
  await expect(controls.getByLabel('Demo capital profile', {exact: true})).toHaveCount(0);
  await controls.getByLabel('Watched assets', {exact: true}).selectOption('ALLOWLIST');
  await controls.getByLabel('Account assets', {exact: true}).fill('xauusd, eurusd');
  await controls.getByLabel('Funded / Instant stopping rule', {exact: true}).selectOption('PROVIDER_MINIMUM');
  await expect(controls.getByLabel('Profit target for the account cycle', {exact: true})).toHaveCount(0);
  await controls.getByLabel('Funded / Instant stopping rule', {exact: true}).selectOption('PERCENT_TARGET');
  await controls.getByLabel('Profit target for the account cycle', {exact: true}).selectOption('4');
  await controls.getByLabel('Allow this account to consider new AI opportunities', {exact: true}).check();
  expect(writes).toHaveLength(0);
  await controls.getByRole('button', {name: 'Save AI account policy', exact: true}).click();
  await expect(controls.getByRole('status')).toHaveText('AI controls saved. Existing positions keep their recorded management.');
  await expect(controls.getByText('Policy revision 3', {exact: true})).toBeVisible();
  await expect(controls.getByLabel('Account assets', {exact: true})).toHaveValue('XAUUSD, EURUSD');

  await controls.getByText('Confirm provider phase / begin a reviewed payout cycle', {exact: true}).click();
  const confirm = controls.getByRole('button', {name: 'Confirm baseline and keep entries paused', exact: true});
  await expect(confirm).toBeDisabled();
  await controls.getByRole('button', {name: 'Read current provider baseline', exact: true}).click();
  await expect(controls.getByText(/Observed balance 10000 USD/)).toBeVisible();
  expect(writes).toHaveLength(1);
  await expect(confirm).toBeDisabled();
  await controls.getByLabel('Provider statement or account-portal reference', {exact: true}).fill('Owner-reviewed provider statement fixture');
  await controls.getByLabel('This begins a reviewed new phase or payout cycle after reconciliation.', {exact: true}).check();
  await expect(confirm).toBeDisabled();
  await controls.getByLabel('I checked the provider statement and these account-specific limits.', {exact: true}).check();
  await confirm.click();
  await expect(controls.getByRole('status')).toContainText('Native baseline and account limits recorded. The account remains paused');
  await expect(controls.getByText('Policy revision 4', {exact: true})).toBeVisible();
  await expect(controls.getByLabel('Allow this account to consider new AI opportunities', {exact: true})).not.toBeChecked();
  expect(writes.map(x => x.action)).toEqual(['SAVE_AI_EXECUTION_POLICY', 'CONFIRM_AI_EXECUTION_BASELINE']);
  expect(actions.filter(x => x.action === 'AI_EXECUTION_BASELINE_PREVIEW')).toHaveLength(1);
  expect(runtimeWrites).toEqual([]);
});

test('accepted AI policy without a verified readback does not claim success or start an account', async ({page}) => {
  const policy = initialAiPolicy(true);
  let accepted = false, overviewReads = 0;
  const writes: Record<string, unknown>[] = [];
  await adminFixture(page, async (route, url) => {
    if (url.pathname.endsWith('/execution_accounts_safe')) return route.fulfill({json: [aiAccount(policy)]});
    if (url.pathname.endsWith('/phase-o-agents')) {
      const body = route.request().postDataJSON();
      if (body.action === 'AI_EXECUTION_OVERVIEW') {
        overviewReads++;
        return accepted
          ? route.fulfill({json: {state: 'BLOCKED', reason: 'ACCOUNT_READBACK_UNAVAILABLE'}})
          : route.fulfill({json: aiOverview(policy)});
      }
      writes.push(body);
      expect(body).toMatchObject({action: 'SAVE_AI_EXECUTION_POLICY', customer_id: customerId, execution_account_id: accountId, expected_version: 2});
      expect(body.policy).toMatchObject({source: 'AI_ONLY', version: 3, enabled: true, objective: 'PERSONAL_GROWTH'});
      accepted = true;
      return route.fulfill({json: {state: 'SAVED', policy: body.policy}});
    }
    return ordinaryReply(route, url);
  });
  await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
  const controls = page.getByRole('region', {name: 'AI account execution controls'});
  await controls.getByLabel('Allow this account to consider new AI opportunities', {exact: true}).check();
  await controls.getByRole('button', {name: 'Save AI account policy', exact: true}).click();
  await expect(controls.getByRole('status')).toContainText('saved-state verification failed');
  await expect(controls.getByText('Policy revision 2', {exact: true})).toBeVisible();
  await expect(controls.getByText('AI controls saved.', {exact: false})).toHaveCount(0);
  await expect(controls.getByText('Native baseline and account limits recorded.', {exact: false})).toHaveCount(0);
  expect(overviewReads).toBe(2);
  expect(writes).toHaveLength(1);
});

test('CFT Bybit programme uses an explicitly requested Prop setup and reloads scoped terms without guessed clock defaults',async({page})=>{
 let policy=initialAiPolicy(true),rules:Record<string,unknown>|null=null;
 const writes:Record<string,any>[]=[];
 const current=()=>({...aiAccount(policy),provider:'BYBIT',account_mode:rules?'PROP_EVALUATION':'PERSONAL',phase_h_asset_class:'CRYPTO',policy_overrides:{ai_execution:policy,requested_execution_setup:{mode:'PROP'},...(rules?{approved_prop_rules:rules}:{})}});
 const overview=()=>({...aiOverview(policy),account:current(),roster:[{market:'crypto',symbol:'BTCUSDT',enabled:true}]});
 await adminFixture(page,async(route,url)=>{
  if(url.pathname.endsWith('/execution_accounts_safe'))return route.fulfill({json:[current()]});
  if(url.pathname.endsWith('/phase-h-authority')){
   const body=route.request().postDataJSON();
   if(body.action==='admin_account_controls'){
    writes.push(body);expect(body).toEqual({action:'admin_account_controls',customer_id:customerId,execution_account_id:accountId,firm_profile:'CFT_BYBIT_2STEP',account_stage:'PHASE_2',stage_starting_balance:10000,expected_ai_version:2});
    rules={schema_version:'ai-crypto-prop-account-rules/v1',bundle:'AI_EXCHANGE_CRYPTO_PROP',firm_profile:'CFT_BYBIT_2STEP',adapter:'BYBIT_API',source_policy:'AI_ONLY',account_stage:'PHASE_2',initial_balance:10000,profile_revision:'reviewed-cft-bybit-v1'};
    policy={...policy,version:3,enabled:false,objective:'PROP_TWO_STEP'};
    return route.fulfill({json:{state:'SAVED',data:{program_id:'CFT_BYBIT_2STEP',profile_revision:rules.profile_revision,ai_version:3,new_entries_enabled:false}}});
   }
   if(!['admin_strategy_choices','admin_account_detail'].includes(body.action))throw Error('UNEXPECTED_RUNTIME_WRITE');
  }
  if(url.pathname.endsWith('/phase-o-agents')){
   const body=route.request().postDataJSON();
   if(body.action==='AI_EXECUTION_OVERVIEW')return route.fulfill({json:overview()});
   expect(body.action).toBe('SAVE_AI_EXECUTION_POLICY');writes.push(body);expect(body.expected_version).toBe(3);
   expect(body.policy.program_terms).toMatchObject({accountId,customerId,profileRevision:'reviewed-cft-bybit-v1',phase:'PHASE_2',dailyResetUtcMinutes:5,tradingDayResetUtcMinutes:0,dailyLossBasis:'RESET_BALANCE',sourceReference:'https://example.test/purchased-cft-programme',accountCurrency:'USDT'});
   policy=structuredClone(body.policy);return route.fulfill({json:{state:'SAVED',policy}});
  }
  return ordinaryReply(route,url);
 });
 await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
 const selected=page.getByRole('region',{name:'Selected execution account'});
 await expect(selected.getByText('Connected platform: Bybit USDT futures.',{exact:true})).toBeVisible();
 const presets=selected.getByLabel('Firm Preset',{exact:true});
 await expect(presets.locator('option[value="CFT_2STEP"]')).toHaveCount(0);
 await expect(presets.locator('option[value="CFT_BYBIT_2STEP"]')).toHaveText('CFT · Bybit USDT futures · Two-Step');
 await presets.selectOption('CFT_BYBIT_2STEP');await selected.getByLabel('Account Stage',{exact:true}).selectOption('PHASE_2');await selected.getByLabel('Stage starting balance',{exact:true}).fill('10000');
 expect(writes).toHaveLength(0);await expect(selected.getByRole('group',{name:/Engine strategy selection/})).toHaveCount(0);
 await selected.getByRole('button',{name:'Save CFT Bybit programme',exact:true}).click();
 // Saving changes the canonical account from Personal to Prop, replacing the
 // form with its provider-specific controls. Verify persisted state after that
 // transition rather than a status message owned by the unmounted form.
 const ai=selected.getByRole('region',{name:'AI account execution controls'});
 await expect(ai.getByText('Purchased programme: CFT · Bybit USDT futures · Two-Step',{exact:true})).toBeVisible();
 await expect(ai.getByText('Policy revision 3',{exact:true})).toBeVisible();
 await expect(selected.getByLabel('Firm Preset',{exact:true})).toHaveValue('CFT_BYBIT_2STEP');
 await expect(selected.getByLabel('Account Stage',{exact:true})).toHaveValue('PHASE_2');
 await expect(ai.getByLabel('Allow this account to consider new AI opportunities',{exact:true})).not.toBeChecked();
 await expect(ai.getByText('Capital allocation and settled-profit reinvestment',{exact:true})).toHaveCount(0);
 await ai.getByText('Verified account program terms',{exact:true}).click();
 await expect(ai.getByLabel('Daily loss reset time UTC')).toHaveValue('');await expect(ai.getByLabel('Qualifying trading-day boundary UTC')).toHaveValue('');await expect(ai.getByLabel('Daily loss balance basis')).toHaveValue('');
 await ai.getByLabel('Official provider / contract reference',{exact:true}).fill('https://example.test/purchased-cft-programme');
 await ai.getByLabel('Daily loss limit %',{exact:true}).fill('5');await ai.getByLabel('Total loss limit %',{exact:true}).fill('10');await ai.getByLabel('Evaluation target %',{exact:true}).fill('5');
 await ai.getByLabel('Minimum qualifying trading days',{exact:true}).fill('3');await ai.getByLabel('Trading-day definition',{exact:true}).selectOption('ENTRY_DAY');
 await ai.getByLabel('Provider permits news trading',{exact:true}).selectOption('yes');await ai.getByLabel('Provider permits weekend holding',{exact:true}).selectOption('yes');
 await ai.getByLabel('Daily loss reset time UTC').fill('00:05');await ai.getByLabel('Qualifying trading-day boundary UTC').fill('00:00');await ai.getByLabel('Daily loss balance basis').selectOption('RESET_BALANCE');
 await ai.getByRole('button',{name:'Save AI account policy',exact:true}).click();await expect(ai.getByRole('status')).toContainText('AI controls saved.');
 expect(writes.map(w=>w.action)).toEqual(['admin_account_controls','SAVE_AI_EXECUTION_POLICY']);
 expect(writes[1].policy.enabled).toBe(false);
});

test('CFT Bybit configure with failed saved-state verification never claims success or starts entries',async({page})=>{
 const policy=initialAiPolicy(true);let accepted=false;const writes:Record<string,unknown>[]=[];
 await adminFixture(page,async(route,url)=>{
  if(url.pathname.endsWith('/execution_accounts_safe'))return route.fulfill({json:[{...aiAccount(policy),policy_overrides:{...aiAccount(policy).policy_overrides,requested_execution_setup:{mode:'PROP'}}}]});
  if(url.pathname.endsWith('/phase-o-agents'))return route.fulfill({json:accepted?{state:'BLOCKED',reason:'READBACK_UNAVAILABLE'}:aiOverview(policy)});
  if(url.pathname.endsWith('/phase-h-authority')){
   const body=route.request().postDataJSON();
   if(body.action==='admin_account_controls'){writes.push(body);accepted=true;return route.fulfill({json:{state:'SAVED',data:{program_id:'CFT_BYBIT_2STEP',profile_revision:'accepted-revision',ai_version:3,new_entries_enabled:false}}});}
  }
  return ordinaryReply(route,url);
 });
 await page.goto(`/admin/customer-fleet?customer=${customerId}&account=${accountId}`);
 const selected=page.getByRole('region',{name:'Selected execution account'});
 await selected.getByLabel('Firm Preset',{exact:true}).selectOption('CFT_BYBIT_2STEP');await selected.getByLabel('Stage starting balance',{exact:true}).fill('10000');
 await selected.getByRole('button',{name:'Save CFT Bybit programme',exact:true}).click();
 await expect(selected.getByRole('status').filter({hasText:'saved paused state could not be verified'})).toBeVisible();
 await expect(selected.getByText('CFT Bybit programme saved and paused.',{exact:false})).toHaveCount(0);
 expect(writes).toHaveLength(1);expect(writes[0]).toMatchObject({expected_ai_version:2,firm_profile:'CFT_BYBIT_2STEP'});
});

test('Personal baseline preserves reviewed drafts across refresh and policy save, and clears failed or foreign evidence',async({page})=>{
 let policy=initialAiPolicy(true),previews=0;
 let releaseFirstPreview!:()=>void;
 const firstPreview=new Promise<void>(resolve=>{releaseFirstPreview=resolve;});
 const writes:Record<string,any>[]=[];
 const selectedPolicy=(id=accountId)=>id===accountId?policy:initialAiPolicy(true);
 const selectedAccount=(id=accountId)=>({...aiAccount(selectedPolicy(id)),id,environment:id===accountId?'demo':'live',display_label:id===accountId?'Family demo account':'Second AI account'});
 await adminFixture(page,async(route,url)=>{
  if(url.pathname.endsWith('/execution_accounts_safe')){
   const id=url.searchParams.get('id')?.replace(/^eq\./,'');
   const rows=id?[selectedAccount(id)]:[selectedAccount(),selectedAccount(secondAccountId)];
   return route.fulfill({json:route.request().headers().accept?.includes('vnd.pgrst.object')?rows[0]:rows});
  }
  if(url.pathname.endsWith('/phase-o-agents')){
   const body=route.request().postDataJSON();
   expect(body.customer_id).toBe(customerId);
   if(body.action==='AI_EXECUTION_OVERVIEW')return route.fulfill({json:{...aiOverview(selectedPolicy(body.execution_account_id)),account:selectedAccount(body.execution_account_id)}});
   expect(body.execution_account_id).toBe(accountId);
   if(body.action==='AI_EXECUTION_BASELINE_PREVIEW'){
    previews++;
    if(previews===1)await firstPreview;
    if(previews===3)return route.fulfill({json:{state:'BLOCKED',reason:'CURRENT_PROVIDER_BASELINE_REFRESH_FAILED'}});
    return route.fulfill({json:{state:'LOADED',snapshot:{balance:10000,equity:10000,credit:0,currency:'USDT',observed_at:new Date().toISOString()}}});
   }
   if(body.action==='SAVE_AI_EXECUTION_POLICY'){
    writes.push(body);expect(body.expected_version).toBe(2);expect(body.policy.enabled).toBe(false);expect(body.policy.quality_profile).toBe('A_PLUS_V1');
    policy=structuredClone(body.policy);
    return route.fulfill({json:{state:'SAVED',policy}});
   }
   throw Error(`Unexpected account write: ${body.action}`);
  }
  return ordinaryReply(route,url);
 });
 await page.goto(`/admin/risk?customer=${customerId}&account=${accountId}`);
 const controls=page.getByRole('region',{name:'AI account execution controls'});
 const baseline=controls.getByRole('group',{name:'Provider baseline setup'});
 const principal=baseline.getByLabel('Capital allocated to trading',{exact:true});
 const risk=baseline.getByLabel('Risk per trade ceiling %',{exact:true});
 const reviewed=baseline.getByLabel('I checked the provider statement and these account-specific limits.',{exact:true});
 const confirm=baseline.getByRole('button',{name:'Confirm baseline and keep entries paused',exact:true});
 await expect(controls).toBeVisible();
 await expect(page.getByText('Crypto Prop · provider program',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Friday-close exits for weekend-restricted Prop accounts',{exact:true})).toHaveCount(0);
 await expect(page.getByLabel('Daily drawdown ceiling %',{exact:true})).toBeVisible();
 await expect(controls.getByText(/Original Bybit opportunities match this account/)).toBeVisible();
 await expect(controls.getByLabel('Entry quality filter',{exact:true})).toHaveValue('STANDARD');
 await expect(principal).toHaveValue('');
 await baseline.getByRole('button',{name:'Read current provider baseline',exact:true}).click();
 await expect(baseline.getByRole('button',{name:'Refreshing provider balance…',exact:true})).toBeDisabled();
 await expect(reviewed).toBeDisabled();
 releaseFirstPreview();
 await expect(principal).toHaveValue('10000');
 await principal.fill('1500');await risk.fill('0.5');
 await baseline.getByLabel('Provider statement or account-portal reference',{exact:true}).fill('Bybit Demo account portal');
 await reviewed.check();await principal.fill('2000');
 await expect(reviewed).not.toBeChecked();
 await reviewed.check();
 await baseline.getByRole('button',{name:'Read current provider baseline',exact:true}).click();
 await expect(baseline.getByRole('status')).toContainText('Current provider balance loaded');
 await expect(principal).toHaveValue('2000');await expect(risk).toHaveValue('0.5');
 await expect(reviewed).not.toBeChecked();
 await principal.fill('2500');await reviewed.check();
 await controls.getByLabel('Entry quality filter',{exact:true}).selectOption('A_PLUS_V1');
 await expect(reviewed).not.toBeChecked();
 await expect(controls.getByText(/A\+ requires one of the top 2 ranked setups/)).toBeVisible();
 await controls.getByRole('button',{name:'Save AI account policy',exact:true}).click();
 await expect(controls.getByText('Policy revision 3',{exact:true})).toBeVisible();
 await expect(controls.getByRole('status')).toContainText('AI controls saved.');
 await expect(controls.getByLabel('Entry quality filter',{exact:true})).toHaveValue('A_PLUS_V1');
 await expect(principal).toHaveValue('2500');await expect(risk).toHaveValue('0.5');
 await expect(reviewed).not.toBeChecked();
 await reviewed.check();
 await baseline.getByRole('button',{name:'Read current provider baseline',exact:true}).click();
 await expect(baseline.getByRole('alert')).toContainText('The provider balance could not be refreshed');
 await expect(baseline.getByText(/Observed balance/)).toHaveCount(0);
 await expect(confirm).toBeDisabled();await expect(reviewed).not.toBeChecked();
 await expect(principal).toHaveValue('2500');
 expect(writes.map(w=>w.action)).toEqual(['SAVE_AI_EXECUTION_POLICY']);
 await page.getByRole('button',{name:/Second AI account/}).click();
 await expect(controls.getByLabel('Entry quality filter',{exact:true})).toHaveCount(0);
 await expect(controls.getByLabel('Demo capital profile',{exact:true})).toHaveCount(0);
 await expect(principal).toHaveValue('');
 await expect(baseline.getByLabel('Provider statement or account-portal reference',{exact:true})).toHaveValue('');
 await expect(reviewed).not.toBeChecked();await expect(confirm).toBeDisabled();
});

test('Demo aggressive capital profile requires separate baseline confirmation and keeps entries paused',async({page})=>{
 let policy=initialAiPolicy(true);
 const writes:Record<string,any>[]=[];
 await adminFixture(page,async(route,url)=>{
  if(url.pathname.endsWith('/execution_accounts_safe'))return route.fulfill({json:route.request().headers().accept?.includes('vnd.pgrst.object')?aiAccount(policy):[aiAccount(policy)]});
  if(url.pathname.endsWith('/phase-o-agents')){
   const body=route.request().postDataJSON();
   expect(body.customer_id).toBe(customerId);expect(body.execution_account_id).toBe(accountId);
   if(body.action==='AI_EXECUTION_OVERVIEW')return route.fulfill({json:aiOverview(policy)});
   if(body.action==='AI_EXECUTION_BASELINE_PREVIEW')return route.fulfill({json:{state:'LOADED',snapshot:{balance:10000,equity:10000,credit:0,currency:'USDT',observed_at:new Date().toISOString()}}});
   writes.push(body);
   if(body.action==='SAVE_AI_EXECUTION_POLICY'){
    expect(body.expected_version).toBe(2);expect(body.policy.quality_profile).toBe('A_PLUS_V1');
    expect(body.policy.risk_profile??'STANDARD').toBe('STANDARD');expect(body.policy.personal_capital).toBeNull();
    policy=structuredClone(body.policy);return route.fulfill({json:{state:'SAVED',policy}});
   }
   if(body.action==='CONFIRM_AI_EXECUTION_BASELINE'){
    expect(body.expected_version).toBe(3);
    expect(body.setup).toMatchObject({risk_profile:'DEMO_AGGRESSIVE_COMPOUND_V1',reviewed:true,reference:'Reviewed Bybit demo balance',baseline_credit_amount:0,personal_capital:{
     approvedPrincipalAmount:10000,maximumTradingCapitalAmount:100000,riskPerTradePct:3,profitReinvestmentFraction:1,
     hardPerTradeRiskAmount:3000,hardPortfolioRiskAmount:5000,hardDailyLossAmount:6000,maximumPortfolioRiskPct:5,maximumDailyLossPct:6,
     maximumMarginUtilizationPct:50,minimumFreeMarginReservePct:25,maximumCryptoLeverage:20,maximumGrossExposureMultiple:6,maximumConcurrentPositions:2,
    }});
    const observedAt=new Date().toISOString();
    policy={...policy,version:4,enabled:false,risk_profile:'DEMO_AGGRESSIVE_COMPOUND_V1',personal_capital:{...body.setup.personal_capital,
     scope:{accountId,customerId,accountType:'PERSONAL',provider:'BYBIT',environment:'DEMO',accountCurrency:'USDT',accountPolicyVersion:'provider-policy-v2',capitalPolicyVersion:1},
     approvalId:'reviewed-demo-approval',approvedBy:'fixture-owner',approvedAt:observedAt,baselineId:'reviewed-demo-baseline',baselineAt:observedAt,baselineCashBalanceAmount:10000,
    }};
    const rawPolicy={...policy};delete rawPolicy.day_completion_enabled;
    return route.fulfill({json:{state:'SAVED_PAUSED',policy:rawPolicy}});
   }
   throw Error(`Unexpected demo account write: ${body.action}`);
  }
  return ordinaryReply(route,url);
 });
 await page.goto(`/admin/risk?customer=${customerId}&account=${accountId}`);
 const controls=page.getByRole('region',{name:'AI account execution controls'});
 const baseline=controls.getByRole('group',{name:'Provider baseline setup'});
 const profile=baseline.getByLabel('Demo capital profile',{exact:true});
 const reviewed=baseline.getByLabel('I checked the provider statement and these account-specific limits.',{exact:true});
 const confirm=baseline.getByRole('button',{name:'Confirm baseline and keep entries paused',exact:true});
 await expect(profile).toHaveValue('STANDARD');await expect(profile).toBeDisabled();
 await baseline.getByRole('button',{name:'Read current provider baseline',exact:true}).click();
 await baseline.getByLabel('Maximum trading capital',{exact:true}).fill('100000');
 await baseline.getByLabel('Provider statement or account-portal reference',{exact:true}).fill('Reviewed Bybit demo balance');
 await reviewed.check();await profile.selectOption('DEMO_AGGRESSIVE_COMPOUND_V1');
 await expect(reviewed).not.toBeChecked();
 await expect(baseline.getByLabel('Risk per trade ceiling %',{exact:true})).toHaveValue('3');
 await expect(baseline.getByLabel('Risk per trade ceiling %',{exact:true})).not.toBeEditable();
 await expect(baseline.getByLabel('Maximum combined open risk %',{exact:true})).toHaveValue('5');
 await expect(baseline.getByLabel('Daily loss ceiling %',{exact:true})).toHaveValue('6');
 await baseline.getByLabel('Maximum trading capital',{exact:true}).fill('5000');
 await expect(baseline.getByRole('alert')).toContainText('maximum trading capital at least as large');
 await reviewed.check();await expect(confirm).toBeDisabled();
 await baseline.getByLabel('Maximum trading capital',{exact:true}).fill('100000');
 await expect(reviewed).not.toBeChecked();
 await controls.getByLabel('Entry quality filter',{exact:true}).selectOption('A_PLUS_V1');
 await controls.getByRole('button',{name:'Save AI account policy',exact:true}).click();
 await expect(controls.getByText('Policy revision 3',{exact:true})).toBeVisible();
 await expect(profile).toHaveValue('DEMO_AGGRESSIVE_COMPOUND_V1');
 await expect(baseline.getByLabel('Maximum trading capital',{exact:true})).toHaveValue('100000');
 await expect(baseline.getByText(/Recorded capital profile: Not confirmed/)).toBeVisible();
 await reviewed.check();await confirm.click();
 await expect(baseline.getByRole('status')).toContainText('Native baseline and account limits recorded. The account remains paused');
 await expect(baseline.getByText(/Recorded capital profile: Aggressive demo compounding/)).toBeVisible();
 await expect(controls.getByText('Policy revision 4',{exact:true})).toBeVisible();
 await expect(page.getByText(/This account’s aggressive demo limits are managed through the AI capital baseline/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Save account execution limits',exact:true})).toHaveCount(0);
 await expect(controls.getByLabel('Allow this account to consider new AI opportunities',{exact:true})).not.toBeChecked();
 await expect(reviewed).not.toBeChecked();await expect(confirm).toBeDisabled();
 expect(writes.map(w=>w.action)).toEqual(['SAVE_AI_EXECUTION_POLICY','CONFIRM_AI_EXECUTION_BASELINE']);
});
