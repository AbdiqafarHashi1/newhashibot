type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);

/** Only call after the exact owned native proof has been persisted. Heartbeats
 * retain operational counters, failures, protection/management receipts and a
 * timestamped reference; current native wallet/order arrays live in the owned
 * proof. This does not mutate that proof or claim a historical snapshot exists.
 * Unknown shapes are preserved, so a schema change never silently loses data. */
export function compactSuccessfulMonitorMetadata(metadata: Fields, persisted: { executionScopeKey: string; observedAt: string }): Fields {
  const snapshot = metadata.bybit_snapshot;
  if (!object(snapshot) || snapshot.schema !== 'bybit-signed-account-snapshot/v1' || snapshot.observed_at !== persisted.observedAt ||
    typeof persisted.executionScopeKey !== 'string' || !persisted.executionScopeKey || !Number.isFinite(Date.parse(persisted.observedAt)) ||
    !object(snapshot.wallet) || !Array.isArray(snapshot.positions) || !Array.isArray(snapshot.orders)) return metadata;
  const result = { ...metadata };
  for (const key of ['bybit_snapshot', 'wallet', 'positions', 'open_orders']) delete result[key];
  result.native_snapshot_reference = {
    schema: 'owned-runtime-proof-reference/v1', table: 'execution_account_runtime_proof',
    executionScopeKey: persisted.executionScopeKey, observedAt: persisted.observedAt,
    sourceSchema: snapshot.schema, positionRows: snapshot.positions.length, orderRows: snapshot.orders.length,
    currentProofOnly: true, historicalSnapshotIncluded: false,
  };
  return result;
}
