import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executionDraftRoute } from '../../supabase/functions/_shared/onboarding-input.ts';

test('normal account drafts default to the matching provider sandbox', () => {
  for (const [provider, environment] of [['BINANCE','testnet'],['BYBIT','demo'],['MT5','demo']]) {
    assert.deepEqual(executionDraftRoute({ provider, mode: 'PERSONAL' }), { provider, mode: 'PERSONAL', environment, propPhase: undefined, propProgram: undefined });
  }
  for (const phase of ['CHALLENGE','VERIFICATION','FUNDED','INSTANT']) {
    assert.deepEqual(executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: phase }),
      { provider: 'MT5', mode: 'PROP', environment: 'demo', propPhase: phase, propProgram: undefined });
  }
});

test('explicit provider environments and supported mode boundaries are retained', () => {
  assert.equal(executionDraftRoute({ provider: 'BINANCE', mode: 'PERSONAL', environment: 'live' }).environment, 'live');
  assert.throws(() => executionDraftRoute({ provider: 'BINANCE', mode: 'PERSONAL', environment: 'demo' }), /provider_environment_mismatch/);
  assert.throws(() => executionDraftRoute({ provider: 'BYBIT', mode: 'PROP' }), /UNSUPPORTED_PROVIDER_MODE/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: 'UNKNOWN' }), /PROP_SETUP_PHASE_REQUIRED/);
  assert.throws(() => executionDraftRoute({ provider: 'UNKNOWN', mode: 'PERSONAL' }), /UNSUPPORTED_PROVIDER_MODE/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'UNKNOWN' }), /UNSUPPORTED_PROVIDER_MODE/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PERSONAL', prop_phase: 'FUNDED' }), /PROP_ACCOUNT_REQUIRED/);
});

test('named Instant programs stay separate from evaluation and funded program phases', () => {
  for (const program of ['FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT']) {
    assert.deepEqual(executionDraftRoute({ provider: 'MT5', mode: 'PROP', environment: 'live', prop_phase: 'INSTANT', prop_program: program }),
      { provider: 'MT5', mode: 'PROP', environment: 'live', propPhase: 'INSTANT', propProgram: program });
    for (const phase of ['CHALLENGE','VERIFICATION','FUNDED']) {
      assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: phase, prop_program: program }), /PROP_PROGRAM_PHASE_MISMATCH/);
    }
  }
  for (const program of ['FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP']) {
    assert.equal(executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: 'CHALLENGE', prop_program: program }).propProgram, program);
    assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: 'INSTANT', prop_program: program }), /PROP_PROGRAM_PHASE_MISMATCH/);
  }
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_phase: 'INSTANT', prop_program: 'UNKNOWN' }), /NAMED_PROP_PROGRAM_REQUIRED/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PROP', prop_program: 'FTMO_INSTANT' }), /PROP_SETUP_PHASE_REQUIRED/);
  assert.throws(() => executionDraftRoute({ provider: 'MT5', mode: 'PERSONAL', prop_program: 'FTMO_INSTANT' }), /PROP_ACCOUNT_REQUIRED/);
});
