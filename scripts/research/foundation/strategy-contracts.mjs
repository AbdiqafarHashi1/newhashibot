// Inspect the same definitions used by the scanner and earlier research inventories.
import { watchedStrategyCatalog } from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import { commercialIntradayDefinitions } from '../../../supabase/functions/_shared/crypto-commercial-intraday.ts';
import { missionCryptoDefinitions } from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import { CRYPTO_SHORT_RESEARCH_CANDIDATES, cryptoShortId } from '../../../supabase/functions/_shared/crypto-short-families.ts';
import { FUNDING_UNWIND_ID } from '../../../supabase/functions/_shared/crypto-funding-unwind.ts';

const shared = 'supabase/functions/_shared/';
const entries = {};
for (const def of watchedStrategyCatalog()) {
  entries[def.id] = {market: def.market, version: def.version, config: def.config,
    runtime_catalogued: true, evaluator_registry: shared + 'watched-strategy-catalog.ts'};
}
for (const [defs, file] of [[commercialIntradayDefinitions(), 'crypto-commercial-intraday.ts'],
                            [missionCryptoDefinitions(), 'mission1-crypto-candidates.ts']]) {
  for (const def of defs) {
    entries[def.id] ??= {market: def.market, version: def.version, config: def.config, runtime_catalogued: false};
    entries[def.id].evaluator = shared + file;
  }
}
for (const params of CRYPTO_SHORT_RESEARCH_CANDIDATES) {
  const id = cryptoShortId(params);
  entries[id] ??= {market: 'crypto', runtime_catalogued: false};
  Object.assign(entries[id], {entry_exit_parameters: params, evaluator: shared + 'crypto-short-families.ts'});
}
entries[FUNDING_UNWIND_ID] ??= {market: 'crypto', runtime_catalogued: false, evaluator: shared + 'crypto-funding-unwind.ts'};
console.log(JSON.stringify(entries));
