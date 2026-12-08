import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const lab=readFileSync('src/pages/admin/BacktestLab.tsx','utf8');
const browser=readFileSync('src/pages/admin/backtest/BrowserLedgerLab.tsx','utf8');
assert.match(lab,/StrictBacktestAdmin/);
assert.match(browser,/Trade source/);
assert.doesNotMatch(browser,/createDefaultMultiAssetFeeds|syncUniverseRealBars/);
assert.equal(existsSync('src/pages/admin/backtest/PropClearanceLab.tsx'),false);
console.log('Retained Backtest Lab source guard checks passed');
