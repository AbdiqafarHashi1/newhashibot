import assert from 'node:assert/strict';
import test from 'node:test';
import {compareRates, readNative} from './forex-native.mjs';

const at = Date.UTC(2026,2,9,21);
const fixture = {source:'MT5_NATIVE_BID', server:'Exness-Demo-fixture', symbol:'USDJPY', broker_symbol:'USDJPY-r',
  minutes:60, point:0.001, start:'2026-02-01T00:00:00Z', end_exclusive:'2026-04-01T00:00:00Z',
  bars:[[at,150,150.1,149.5,149.9,1500]]};
const parse = data => readNative(data, 'USDJPY', fixture.server, fixture.broker_symbol);

test('preserves a genuine BID bar without manufacturing an ask or filling adjacent gaps', () => {
  const bars = parse(fixture);
  assert.equal(bars.length, 1);
  assert.equal(bars[0].open_time, '2026-03-09T21:00:00.000Z');
  assert.equal(bars[0].ask_open, undefined);
  assert.deepEqual(compareRates(bars, bars, .001), {matching_complete:1, conflicting_complete:[], absent_complete:[]});
});
test('rejects a different server, symbol, chart type, malformed rate and duplicate timestamp', () => {
  for (const data of [{...fixture,server:'other'}, {...fixture,broker_symbol:'EURUSD'}, {...fixture,source:'LAST'},
      {...fixture,bars:[...fixture.bars,...fixture.bars]}, {...fixture,bars:[[at,150,120,110,149,9]]},
      {...fixture,bars:[[at+1,150,150,150,150,0]]}]) assert.throws(() => parse(data));
});
test('a different complete bar or a missing native bar stays visible', () => {
  const bars = parse(fixture), changed = [{...bars[0],close:150}];
  assert.deepEqual(compareRates(bars, changed, .001).conflicting_complete, [bars[0].open_time]);
  assert.deepEqual(compareRates(bars, [], .001).absent_complete, [bars[0].open_time]);
});
