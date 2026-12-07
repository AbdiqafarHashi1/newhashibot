import { watchedStrategyCatalog } from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import { missionCryptoDefinitions } from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import { commercialIntradayDefinitions } from '../../../supabase/functions/_shared/crypto-commercial-intraday.ts';
import { FUNDING_UNWIND_ID } from '../../../supabase/functions/_shared/crypto-funding-unwind.ts';
import { CRYPTO_SHORT_RESEARCH_CANDIDATES, cryptoShortId } from '../../../supabase/functions/_shared/crypto-short-families.ts';
import { VIP_CONFIG_IDS } from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import { PERSONAL_CRYPTO_STRATEGIES } from '../../../supabase/functions/_shared/strategy-deployment-policy.ts';

const runtime = watchedStrategyCatalog().filter(definition => definition.market === 'crypto');
const ids = new Set(runtime.map(definition => definition.id));
const rows: {
  id: string; version: string | null; runtime_catalogued: boolean; symbols: readonly string[];
  timeframes: readonly string[]; max_bars_in_trade: number; vip_allowlisted: boolean;
  personal_selectable: boolean;
}[] = [
  ...runtime,
  ...[...missionCryptoDefinitions(), ...commercialIntradayDefinitions()].filter(row => !ids.has(row.id)),
].map(row => ({
  id: row.id, version: row.version, runtime_catalogued: ids.has(row.id),
  symbols: row.config.allowed_symbols, timeframes: row.config.allowed_timeframes,
  max_bars_in_trade: row.config.max_bars_in_trade,
  vip_allowlisted: VIP_CONFIG_IDS.includes(row.id),
  personal_selectable: PERSONAL_CRYPTO_STRATEGIES.some(id => id === row.id),
}));
for (const candidate of CRYPTO_SHORT_RESEARCH_CANDIDATES) {
  const id = cryptoShortId(candidate);
  if (ids.has(id)) continue;
  rows.push({ id, version: null, runtime_catalogued: false,
    symbols: [candidate.symbol], timeframes: [`${candidate.minutes}m`],
    max_bars_in_trade: candidate.hold, vip_allowlisted: false, personal_selectable: false });
}
rows.push({ id: FUNDING_UNWIND_ID, version: null, runtime_catalogued: false,
  symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], timeframes: ['15m'],
  max_bars_in_trade: 6, vip_allowlisted: false, personal_selectable: false });
if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('DUPLICATE_INVENTORY_ID');
console.log(JSON.stringify(rows.sort((a, b) => a.id.localeCompare(b.id)), null, 2));
