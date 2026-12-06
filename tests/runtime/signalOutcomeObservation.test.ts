import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observedCryptoOutcome, outcomeExpiry, referencePriceField } from '../../supabase/functions/_shared/signal-outcome-observation.ts';

const buy = { status: 'waiting', direction: 'buy', entry_low: 99, entry_high: 101, stop_loss: 95, tp1: 105, tp2: 110 };

test('observed quote needs to be inside a pending Crypto entry zone', () => {
  for (const direction of ['buy', 'sell']) {
    const waiting = { ...buy, direction };
    assert.equal(observedCryptoOutcome(waiting, 111).next_status, 'waiting');
    assert.equal(observedCryptoOutcome(waiting, 94).next_status, 'waiting');
    assert.equal(observedCryptoOutcome(waiting, 100).next_status, 'active');
  }
});

test('active positions respect protective stop, final target and idempotent TP1 observation', () => {
  const active = { ...buy, status: 'active' };
  assert.equal(observedCryptoOutcome(active, 94).next_status, 'sl_hit');
  assert.equal(observedCryptoOutcome(active, 105).next_status, 'tp1_hit');
  assert.equal(observedCryptoOutcome({ ...active, status: 'tp1_hit' }, 105).next_status, 'tp1_hit');
  assert.equal(observedCryptoOutcome(active, 111).next_status, 'tp2_hit');
  const short = { ...active, direction: 'short', stop_loss: 105, tp1: 95, tp2: 90 };
  assert.equal(observedCryptoOutcome(short, 106).next_status, 'sl_hit');
  assert.equal(observedCryptoOutcome(short, 89).next_status, 'tp2_hit');
  assert.equal(observedCryptoOutcome({ ...active, direction: 'unknown' }, 111).next_status, 'active');
});

test('an explicit expiry supersedes legacy age, including after TP1', () => {
  const created_at = '2025-01-01T00:00:00Z';
  const expires_at = '2025-01-02T00:00:00Z';
  const now = Date.parse('2025-01-01T12:00:00Z');
  assert.equal(outcomeExpiry({ created_at, expires_at }, 'active', now), null);
  assert.equal(outcomeExpiry({ created_at, expires_at }, 'tp1_hit', Date.parse(expires_at)), 'expires_at_passed');
  assert.equal(outcomeExpiry({ created_at }, 'active', now), 'legacy_global_max_age_expired');
  assert.equal(outcomeExpiry({ created_at }, 'tp1_hit', now), null);
});

test('null and empty database columns preserve valid numeric fallbacks', () => {
  assert.equal(referencePriceField({ entry_low: null, entry: '100' }, 'entry_low', 'entry'), 100);
  assert.equal(referencePriceField({ entry_low: '' }, 'entry_low'), null);
  assert.equal(observedCryptoOutcome({ ...buy, entry_low: null, entry_high: null }, 100).next_status, 'waiting');
});
