import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executionWorkspace, accountStage, accountEntryState, fleetScope, fleetQueryFilters} from '../../src/lib/adminModeWorkspace.ts';

const customer = '22222222-2222-4222-8222-222222222222';
const account = '33333333-3333-4333-8333-333333333333';

test('native Cell47 on MT5 belongs to Crypto Prop, while ordinary MT5 prop belongs to Forex & Gold', () => {
  assert.equal(executionWorkspace({provider: 'MT5_PROP', account_mode: 'PROP_EVALUATION', policy_overrides: {approved_prop_rules: {bundle: 'CELL47_CRYPTO_PROP'}}}), 'crypto-prop');
  assert.equal(executionWorkspace({provider: 'MT5_PROP', account_mode: 'PROP_FUNDED', phase_h_asset_class: 'FOREX'}), 'forex-gold-prop');
  assert.equal(executionWorkspace({provider: 'BYBIT', account_mode: 'PROP_INSTANT'}), 'crypto-prop');
  assert.equal(executionWorkspace({provider: 'MT5_PERSONAL', account_mode: 'PERSONAL', phase_h_asset_class: 'CRYPTO'}), 'personal-crypto');
  assert.equal(executionWorkspace({provider: 'MT5_PERSONAL', account_mode: 'PERSONAL', phase_h_asset_class: 'FOREX'}), 'personal-forex-gold');
  assert.equal(executionWorkspace({provider: 'UNKNOWN', account_mode: 'PERSONAL'}), null);
});

test('Instant program identity takes precedence over a generic funded stage', () => {
  for (const instant of [
    {account_mode: 'PROP_INSTANT', policy_overrides: {approved_prop_rules: {account_stage: 'FUNDED'}}},
    {account_mode: 'PROP_FUNDED', policy_overrides: {approved_prop_rules: {program_mode: 'PROP_INSTANT', account_stage: 'FUNDED'}}},
    {account_mode: 'PROP_FUNDED', policy_overrides: {approved_prop_rules: {demo_product: 'INSTANT', account_stage: 'FUNDED'}}},
  ]) assert.equal(accountStage({provider: 'BYBIT', ...instant}), 'Instant');
  assert.equal(accountStage({provider: 'MT5_PROP', account_mode: 'PROP_EVALUATION', policy_overrides: {prop_setup: {phase: 'VERIFICATION'}}}), 'Verification');
  assert.equal(accountStage({provider: 'MT5_PROP', account_mode: 'PROP_EVALUATION'}), 'Evaluation');
});

test('an entry request is not displayed as observed execution, and pause wins over enabled flag', () => {
  assert.equal(accountEntryState({provider: 'BYBIT', execution_enabled: true, runtime_control: 'START'}), 'Entries requested');
  assert.equal(accountEntryState({provider: 'BYBIT', execution_enabled: true, runtime_control: 'PAUSE_NEW_ENTRIES'}), 'New entries paused');
  assert.equal(accountEntryState({provider: 'BYBIT', execution_enabled: false, runtime_control: 'START'}), 'Entries disabled');
});

test('invalid customer, account and unsupported mode links remain explicit errors instead of silently broadening', () => {
  for (const query of ['customer=not-a-uuid', 'account=foreign&id=another', 'mode=unknown', 'provider=all_else', 'environment=production', 'stage=CHALLENGE']) {
    assert.notEqual(fleetScope(new URLSearchParams(query)).error, '', query);
  }
  const valid = fleetScope(new URLSearchParams({customer, account, provider: 'mt5', environment: 'demo', stage: 'PROP_INSTANT', mode: 'crypto-prop'}));
  assert.equal(valid.error, '');
  assert.equal(valid.customer, customer);
  assert.equal(valid.account, account);
});

test('query filters retain account/customer identity and native MT5 Crypto before pagination', () => {
  const query = fleetQueryFilters(fleetScope(new URLSearchParams({customer, account, provider: 'MT5', environment: 'demo', stage: 'PROP_INSTANT', mode: 'crypto-prop'})));
  assert(query.eq.some(([key, value]) => key === 'customer_id' && value === customer));
  assert(query.eq.some(([key, value]) => key === 'id' && value === account));
  assert(query.eq.some(([key, value]) => key === 'environment' && value === 'demo'));
  assert(query.eq.some(([key, value]) => key === 'account_mode' && value === 'PROP_INSTANT'));
  assert.deepEqual(query.inside.find(([key]) => key === 'provider')?.[1], ['MT5_PERSONAL', 'MT5_PROP']);
  assert.match(query.market, /CELL47_CRYPTO_PROP/);
});

test('Forex prop market query explicitly excludes the native Crypto bundle', () => {
  const query = fleetQueryFilters(fleetScope(new URLSearchParams({mode: 'forex-gold-prop'})));
  assert.match(query.market, /phase_h_asset_class\.eq\.FOREX/);
  assert.match(query.market, /neq\.CELL47_CRYPTO_PROP/);
  assert(query.inside.some(([key, values]) => key === 'account_mode' && values.includes('PROP_INSTANT')));
});
