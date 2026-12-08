import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const replay=readFileSync('src/lib/research/fullPropPipelineReplay.ts','utf8');
for(const state of ['AMBIGUOUS','INCOMPLETE','PASSED','FAILED'])assert.ok(replay.includes(state),state);
for(const evidence of ['lowerTimeframeUsed','profileDay','dailyLossBreach','determinatePassRate'])assert.ok(replay.includes(evidence),evidence);
const lab=readFileSync('src/pages/admin/BacktestLab.tsx','utf8');
assert.match(lab,/StrictBacktestAdmin/);
assert.match(lab,/BrowserLedgerLab/);
assert.equal(existsSync('src/pages/admin/backtest/ReplayCockpit.tsx'),false);
console.log('Phase A.3 retained replay and backtest access checks passed');
