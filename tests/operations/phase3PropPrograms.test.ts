import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phase3PropAccountRules, isSourceBoundPhase3PropRules, ftmoSwingAccountRules } from '../../supabase/functions/_shared/prop-program.ts';
import { validatePropAccountProfile, approvedPropAccountProfile } from '../../supabase/functions/_shared/prop-account-profile.ts';

test('versioned ordinary-engine contracts distinguish the four programs and targets', () => {
 const ftmo = phase3PropAccountRules('FTMO_TWO_STEP', 10000, 'CHALLENGE');
 const fn = phase3PropAccountRules('FUNDEDNEXT_STELLAR_TWO_STEP', 10000, 'CHALLENGE');
 assert.equal(ftmo.profit_target_pct, 10); assert.equal(fn.profit_target_pct, 8);
 assert.equal(ftmo.min_trading_days, 4); assert.equal(fn.min_trading_days, 5);
 assert.equal(fn.reset_timezone, 'BROKER_SERVER');
 assert.doesNotThrow(() => validatePropAccountProfile(fn));
 const funded = phase3PropAccountRules('FTMO_TWO_STEP', 100000, 'FUNDED');
 assert.equal(funded.funded_profit_target_pct, 5);
 assert.equal(funded.funded_profit_behavior, 'STOP_AT_TARGET');
 assert.doesNotThrow(() => validatePropAccountProfile(funded));
 const instant = phase3PropAccountRules('FTMO_INSTANT', 10000, 'INSTANT');
 assert.equal(instant.funded_profit_target_pct, 3); assert.equal(instant.consistency_pct, 30);
 const fnInstant = phase3PropAccountRules('FUNDEDNEXT_STELLAR_INSTANT', 10000, 'INSTANT');
 assert.equal(fnInstant.daily_loss_cap_pct, null); assert.equal(fnInstant.total_loss_cap_pct, 6);
 assert.equal(fnInstant.avoid_discounted_news, true);
 assert.equal(fnInstant.news_profit_credit_pct, 40);
 assert.equal(fnInstant.automation_permitted, false);
 assert.equal(fnInstant.ea_entitlement_verified, false);
 for (const rule of [ftmo, fn, funded, instant, fnInstant]) assert.equal(isSourceBoundPhase3PropRules(rule), true);
});

test('named contracts reject altered source terms and do not invent EA permission', () => {
 const p = phase3PropAccountRules('FUNDEDNEXT_STELLAR_INSTANT', 10000, 'INSTANT');
 for (const patch of [
  { total_loss_cap_pct: 10 }, { daily_loss_cap_pct: 5 }, { funded_profit_target_pct: 5 },
  { funded_profit_behavior: 'CONTINUE_TRADING' }, { source_reference: 'unrelated' },
  { profile_version: 'unreviewed' }, { program_phase: 'FUNDED' },
 ]) assert.throws(() => validatePropAccountProfile({ ...p, ...patch }), /MATCHING_PHASE3_PROP_PROGRAM_TERMS_REQUIRED/);
 assert.throws(() => phase3PropAccountRules('FTMO_INSTANT', 10000, 'FUNDED'), /PHASE/);
 assert.throws(() => phase3PropAccountRules('FTMO_INSTANT', 10000, 'INSTANT', { accountType: 'SWING' }), /OPTION/);
 assert.throws(() => phase3PropAccountRules('FUNDEDNEXT_STELLAR_TWO_STEP', 10000, 'FUNDED', { accountType: 'SWING' }), /OPTION/);
});

test('purchased payout options change eligibility terms without changing the funded objective', () => {
 for (const rewardOption of ['TIMED', 'THREE_PROFIT_DAYS', 'ON_DEMAND'] as const) {
  const p = phase3PropAccountRules('FUNDEDNEXT_STELLAR_TWO_STEP', 10000, 'FUNDED', { rewardOption });
  assert.equal(p.payout_wait_days_initial, rewardOption === 'TIMED' ? 21 : 0);
  assert.equal(p.consistency_pct, rewardOption === 'ON_DEMAND' ? 40 : null);
  assert.equal(p.funded_profit_target_pct, 5);
  assert.doesNotThrow(() => validatePropAccountProfile(p));
 }
});

test('approved program phase remains bound to the actual account and approval scope', () => {
 const p = phase3PropAccountRules('FTMO_TWO_STEP', 10000, 'VERIFICATION');
 const approved = { ...p, customer_id: 'owner', execution_account_id: 'account', policy_version: '1.0.0', approved_by: 'admin', approved_at: '2026-12-12T12:00:00Z' };
 const a = { id: 'account', customer_id: 'owner', policy_version: '1.0.0', provider: 'MT5_PROP', account_mode: 'PROP_EVALUATION', policy_overrides: { approved_prop_rules: approved, prop_setup: { phase: 'VERIFICATION' } } };
 assert.equal(approvedPropAccountProfile(a).program_phase, 'VERIFICATION');
 assert.throws(() => approvedPropAccountProfile({ ...a, account_mode: 'PROP_INSTANT' }), /PHASE_MISMATCH/);
 assert.throws(() => approvedPropAccountProfile({ ...a, policy_overrides: { approved_prop_rules: approved, prop_setup: { phase: 'CHALLENGE' } } }), /PHASE_MISMATCH/);
 assert.throws(() => approvedPropAccountProfile({ ...a, id: 'other' }), /APPROVAL_SCOPE/);
});

test('existing v1/custom contracts retain their saved behavior and bounds', () => {
 const legacy = ftmoSwingAccountRules(25000, 'FUNDED');
 assert.equal(legacy.funded_profit_behavior, 'CONTINUE_TRADING');
 assert.equal(legacy.funded_profit_target_pct, 3);
 assert.doesNotThrow(() => validatePropAccountProfile(legacy));
 const custom = { ...legacy, program_id: undefined, drawdown_model: 'CONSERVATIVE_OBSERVED_HIGH_WATER', firm_name: 'Custom approved program', payout_wait_days_initial: 21 };
 assert.doesNotThrow(() => validatePropAccountProfile(custom));
 assert.throws(() => validatePropAccountProfile({ ...custom, initial_balance: 50000 }), /25000/);
});
