import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const execution = readFileSync('supabase/functions/binance-testnet-execution/index.ts', 'utf8');
const bybitMonitor = readFileSync('supabase/functions/bybit-testnet-monitor/index.ts', 'utf8');
const operator = readFileSync('supabase/functions/admin-operator-action/index.ts', 'utf8');

// Both SignalRow transports have been retired. Exercise protection ordering
// against the shared position manager used by immediate and recurring monitoring.
const blocked = execution.slice(execution.indexOf('async function executeBybitSignal'), execution.indexOf('async function routeSignalToEnabledProviders'));
assert.match(blocked,/certified_execution_plan_required/);
assert.doesNotMatch(blocked,/bybitRequest|order\/create/);
const manager=readFileSync('supabase/functions/_shared/ai-crypto-position-manager.ts','utf8');
const position=manager.indexOf('let pos = await venue.position');
const protection=manager.indexOf("await protection('sl',");
const verified=manager.indexOf('positionOwned();',position);
assert.ok(position>0 && verified>position && protection>verified);
assert.match(manager,/AI_NATIVE_STOP_UNCONFIRMED/);
assert.match(execution,/monitorAiCryptoRow/);
assert.match(bybitMonitor,/monitorAiCryptoRow/);
assert.match(execution,/environment:String\(account.environment\).toUpperCase/);
assert.ok(!execution.includes('providerName === "binance" ? "testnet" : "demo"'), 'shared truth/heartbeat environment must remain canonical');
assert.match(execution, /resolveOperatorProviderCredential\(supabase, providerName, environment, selection\)/);
assert.match(execution, /withEdgeProviderCredential\(resolved\.credential/);
// Operator actions now accept the canonical API payload directly. The old
// `account?.customerId` assertion described a removed UI-shaped wrapper and
// would reject the snake_case connected_execution_accounts identity contract.
assert.match(operator, /const customerId = String\(body\.customer_id \?\? ""\)/);
assert.match(operator, /const accountId = String\(body\.account_id \?\? ""\)/);
assert.match(operator, /action: "sync_all_positions_now"[^\n]+customer_id: customerId \|\| undefined, account_id: accountId \|\| undefined/);
assert.match(operator, /action: "repair_all_protection_now"[^\n]+customer_id: customerId \|\| undefined, account_id: accountId \|\| undefined/);
for (const marker of ['untrackedPositions', 'orphanOrders', 'unsafe_untracked_position', 'orphan_provider_order_cleanup_retry', 'reconciliation_sync']) assert.ok(bybitMonitor.includes(marker), `Bybit reconciliation missing ${marker}`);
console.log('provider parity remediation tests passed');
