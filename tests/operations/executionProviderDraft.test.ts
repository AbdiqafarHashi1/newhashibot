import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executionDraftRoute } from '../../supabase/functions/_shared/onboarding-input.ts';

test('normal account drafts default to the matching provider sandbox', () => {
  for (const [provider, environment] of [['BINANCE','testnet'],['BYBIT','demo'],['MT5','demo']]) {
    assert.deepEqual(executionDraftRoute({ provider, mode: 'PERSONAL' }), { provider, mode: 'PERSONAL', environment, propPhase: undefined });
  }
  for (const phase of ['CHALLENGE','VERIFICATION','FUNDED']) {
    assert.deepEqual(executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: phase }),
      { provider: 'MT5', mode: 'PROP', environment: 'demo', propPhase: phase });
  }
});

test('explicit provider environments and supported mode boundaries are retained', () => {
  assert.equal(executionDraftRoute({ provider: 'BINANCE', mode: 'PERSONAL', environment: 'live' }).environment, 'live');
  assert.throws(() => executionDraftRoute({ provider: 'BINANCE', mode: 'PERSONAL', environment: 'demo' }), /provider_environment_mismatch/);
  assert.throws(() => executionDraftRoute({ provider: 'BYBIT', mode: 'PROP' }), /UNSUPPORTED_PROVIDER_MODE/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: 'INSTANT' }), /PROP_SETUP_PHASE_REQUIRED/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PERSONAL', prop_phase: 'FUNDED' }), /PROP_ACCOUNT_REQUIRED/);
});
