import assert from 'node:assert/strict';
import test from 'node:test';
import {standardProfileReadiness} from '../aiPolicy/standardProfileReadiness.fixtures.ts';
import {
  assessSignalModeReadiness, SIGNAL_MODE_RELEASE_SCOPE, SIGNAL_MODE_SCHEDULES, type SignalReadinessSnapshot,
} from '../../supabase/functions/_shared/signal-mode-readiness.ts';
import {
  hasTelegramReceipt, parseSignalModeReadiness, requestSignalModeReadiness, signalMarketScope,
  signalMarketTypes, signalPublicationDestinations, signalPublicationTerms, signalReadinessFreshness,
  signalStrategyInMarket, SIGNAL_READINESS_MAX_AGE_MS,
} from '../../src/hooks/useSignalModeReadiness.ts';

const now = Date.parse('2026-12-12T18:00:00Z');
const environment: Record<string, string> = {
  VIP_ARBITRATION_MODE: 'PUBLISH', CONDITIONAL_SIGNALS_ENABLED: 'TRUE', VIP_MARKET_DATA: 'TRUE',
  MT5_MARKET_DATA_FEED_ID: 'owner-feed', VIP_FX_CALENDAR_URL: 'https://example.test/calendar',
  TELEGRAM_BOT_TOKEN: 'fixture', HASHIBOT_CRON_TOKEN: 'fixture', PHASE_O_WORKER_SECRET: 'fixture',
  TELEGRAM_WORKER_SECRET: 'fixture', TELEGRAM_WEBHOOK_SECRET: 'fixture', OPENAI_API_KEY: 'api-fixture',
};
function snapshot(): SignalReadinessSnapshot {
  return {
    ...standardProfileReadiness(now),
    scanner: { is_enabled: false, schedule_enabled: true, scan_crypto_enabled: true, scan_forex_enabled: true },
    controls: SIGNAL_MODE_RELEASE_SCOPE.map(spec => ({ strategy_id: spec.id, version: spec.version, enabled_symbols: spec.symbols, publication_symbols: spec.symbols, publication_enabled: true, shadow_enabled: false, release_status: 'ELIGIBLE' })),
    channels: ['VIP_CRYPTO', 'VIP_FOREX_GOLD', 'FREE', 'ADMIN'].map((audience, i) => ({ audience, chat_id: `-100${i}`, enabled: true, bot_permission_verified_at: new Date(now).toISOString() })),
    schedules: Object.entries(SIGNAL_MODE_SCHEDULES).map(([key, name]) => ({ name, active: true, actual_schedule: key === 'scanner' ? '*/5 * * * *' : key === 'outcomes' ? '1-59/5 * * * *' : key === 'intelligence' ? '4-59/5 * * * *' : key === 'incentives' ? '3-59/5 * * * *' : '* * * * *' })),
    roles: [{ role: 'CONTENT_PROOF', provider:'openai',analysis_model:'fixture-model',enabled: true, paused_at: null, permitted_tasks: ['MARKET_CONTEXT'] }],
    destinations: [{ id: 'free-destination', platform: 'TELEGRAM', audience: 'FREE', enabled: true, configuration_state: 'READY', permission_verified_at: new Date(now).toISOString(), external_identity_ref: '-1002' }],
    guides: [{ destination_id: 'free-destination', campaign_id: 'campaign', enabled: false, prepared_templates: 6, valid_until: new Date(now + 86_400_000).toISOString() }],
    campaigns: [{ id: 'campaign', status: 'ACTIVE' }],
    program:{enabled:true,education_enabled:true,free_enabled:true,approved_at:new Date(now-1000).toISOString(),valid_until:new Date(now+86400000).toISOString()},
 aiBudget:{enabled:true,credit_period_start:new Date(now-86400000).toISOString(),credit_period_end:new Date(now+86400000).toISOString(),daily_cost_cap_microusd:5000000,period_cost_cap_microusd:75000000,daily_token_cap:800000,period_token_cap:10000000},
 feeds: [{ feed_identity: 'owner-feed', enabled: true, owner_controlled: true, execution_account_id: null }], unavailable: [],
  };
}
const report = () => assessSignalModeReadiness(snapshot(), key => environment[key], now);

test('the UI consumes the real readiness contract without treating scanner preparation as delivery', () => {
  const parsed = parseSignalModeReadiness({ state: 'OK', data: report() });
  assert.equal(parsed.state, 'PREPARED_SCANNER_PAUSED');
  assert.equal(parsed.preparedStrategyIds, 21);
  assert.equal(parsed.finalSwitch.enabled, false);
  assert.equal(parsed.connectedDeliveryProven, false);
  const paused = snapshot();
  paused.controls![0].publication_enabled = false;
  const held = parseSignalModeReadiness({ state: 'OK', data: assessSignalModeReadiness(paused, key => environment[key], now) });
  assert.equal(held.state, 'PREPARATION_REQUIRED');
  assert.ok(held.checks.some(check => check.key === 'approved_strategy_scope' && !check.ready));
});

test('missing, blocked, old and inconsistent responses cannot display a green configuration', () => {
  for (const response of [null, {}, { state: 'BLOCKED', data: report() }, { state: 'OK', data: {} },
    { state: 'OK', data: { ...report(), schema: 'old' } },
    { state: 'OK', data: { ...report(), connectedDeliveryProven: true } },
    { state: 'OK', data: { ...report(), preparedStrategyIds: 999 } },
    { state: 'OK', data: { ...report(), state: 'CONFIGURED_SCANNER_ON' } },
    { state: 'OK', data: { ...report(), checks: [] } },
    { state: 'OK', data: { ...report(), features: {} } },
    { state: 'OK', data: { ...report(), channels: [] } },
  ]) assert.throws(() => parseSignalModeReadiness(response), /readiness response/i);
});

test('refresh failure, ageing and clock skew retain only stale evidence; unavailable is never a zero-ready result', () => {
  const data = report();
  assert.equal(signalReadinessFreshness(null, true, null, now), 'LOADING');
  assert.equal(signalReadinessFreshness(null, false, 'offline', now), 'UNAVAILABLE');
  assert.equal(signalReadinessFreshness(data, false, null, now), 'CURRENT');
  assert.equal(signalReadinessFreshness(data, false, 'offline', now), 'STALE');
  assert.equal(signalReadinessFreshness(data, true, 'offline', now), 'STALE');
  assert.equal(signalReadinessFreshness(data, false, null, now + SIGNAL_READINESS_MAX_AGE_MS + 1), 'STALE');
  assert.equal(signalReadinessFreshness(data, false, null, now - 120_000), 'STALE');
});

test('concurrent readiness widgets share one read per session and failures can be explicitly retried', async () => {
  let reads = 0;
  let release!: (value: unknown) => void;
  const request = () => { reads++; return new Promise<unknown>(resolve => { release = resolve; }); };
  const first = requestSignalModeReadiness('admin-session', request);
  const second = requestSignalModeReadiness('admin-session', request);
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(reads, 1);
  const other = requestSignalModeReadiness('another-session', async () => ({ state: 'OK', data: report() }));
  assert.notEqual(other, first);
  release({ state: 'OK', data: report() });
  await Promise.all([first, second, other]);
  let attempts = 0;
  await assert.rejects(requestSignalModeReadiness('retry-session', async () => { attempts++; throw new Error('offline'); }), /offline/);
  const recovered = await requestSignalModeReadiness('retry-session', async () => { attempts++; return { state: 'OK', data: report() }; });
  assert.equal(attempts, 2);
  assert.equal(recovered.sourceApprovedStrategyIds, 21);
});

test('market scopes keep the paid audiences, approved controls and Gold/metal records separate', () => {
  assert.equal(signalMarketScope('crypto'), 'VIP_CRYPTO');
  assert.equal(signalMarketScope('forex'), 'VIP_FOREX_GOLD');
  assert.equal(signalMarketScope('VIP_FOREX_GOLD'), 'VIP_FOREX_GOLD');
  assert.equal(signalMarketScope('unknown'), 'ALL');
  assert.deepEqual(signalPublicationDestinations('VIP_CRYPTO'), ['vip_crypto']);
  assert.deepEqual(signalPublicationDestinations('VIP_FOREX_GOLD'), ['vip_forex_gold']);
  assert.deepEqual(signalPublicationDestinations('ALL'), ['vip_crypto', 'vip_forex_gold']);
  assert.ok(signalMarketTypes('VIP_FOREX_GOLD').includes('gold'));
  assert.ok(signalMarketTypes('VIP_FOREX_GOLD').includes('metals'));
  assert.ok(!signalMarketTypes('VIP_FOREX_GOLD').includes('crypto'));
  assert.deepEqual(signalMarketTypes('VIP_CRYPTO'), ['crypto']);
  for (const strategy of SIGNAL_MODE_RELEASE_SCOPE) {
    assert.equal(signalStrategyInMarket(strategy.id, strategy.channel), true);
    assert.equal(signalStrategyInMarket(strategy.id, strategy.channel === 'VIP_CRYPTO' ? 'VIP_FOREX_GOLD' : 'VIP_CRYPTO'), false);
  }
});

test('queued, uncertain and sent-only records are not counted as acknowledged Telegram message parts', () => {
  assert.equal(hasTelegramReceipt({ state: 'DELIVERED', telegram_message_id: '12345' }), true);
  assert.equal(hasTelegramReceipt({ state: 'UNCERTAIN', telegram_message_id: '12345' }), false);
  assert.equal(hasTelegramReceipt({ state: 'sent', telegram_message_id: '12345' }), false);
  assert.equal(hasTelegramReceipt({ state: 'DELIVERED', telegram_message_id: null }), false);
  assert.equal(hasTelegramReceipt({ state: 'DELIVERED', telegram_message_id: '  ' }), false);
  assert.equal(hasTelegramReceipt({ state: 'RESERVED' }), false);
});

test('native strategy terms and unresolved outcomes keep their own contract without invented targets or returns', () => {
  const plan = signalPublicationTerms({ setup_id: 'setup', lifecycle: { symbol: 'BTCUSDT', direction: 'LONG', strategy_id: 'EXT-SPOT-Supertrend', signal_status: 'CONFIRMED', management: 'NATIVE_REFERENCE', entry_price: 100, sl: 98, entry_expires_at: '2026-12-12T18:05:00Z' } });
  assert.equal(plan.entry, 100);
  assert.equal(plan.stop, 98);
  assert.equal(plan.target, null);
  assert.equal(plan.reference, 'setup');
  assert.equal(plan.management, 'NATIVE_REFERENCE');
  const unknown = signalPublicationTerms({ symbol: 'XAUUSD', outcome: 'UNRESOLVED', entry: 2700, initial_stop: 2695, net_r: 3 });
  assert.equal(unknown.exitLevel, null);
  assert.equal(unknown.netR, null);
  assert.equal(signalPublicationTerms(null).entry, null);
});
