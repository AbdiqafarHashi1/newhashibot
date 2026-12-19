import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readBybitPositionPages} from '../../supabase/functions/_shared/bybit-position-pages.ts';

const now = Date.parse('2026-12-18T12:00:00.000Z');
type Row = Record<string, unknown>;
const flat = (patch: Row = {}): Row => ({symbol: 'ETHUSDT', positionIdx: 0, size: '0', leverage: '10', ...patch});
const active = (patch: Row = {}): Row => ({
  symbol: 'ETHUSDT', positionIdx: 0, size: '0.2', side: 'Buy', avgPrice: '100', leverage: '10',
  markPrice: '105', stopLoss: '90', takeProfit: '120', tpslMode: 'Full', trailingStop: '0', activePrice: '0',
  ...patch,
});
const page = (list: unknown, nextPageCursor: unknown = '', at: unknown = now): Record<string, any> => ({
  category: 'linear', list, nextPageCursor, _bybit_response_time: at,
});
const exactScope = {symbol: 'ETHUSDT', oneWay: true, now: () => now};

function reader(pages: Record<string, any>[]) {
  const cursors: (string | undefined)[] = [];
  return {
    cursors,
    read: async (cursor?: string) => {
      cursors.push(cursor);
      assert.ok(cursors.length <= pages.length, 'must not request an unprovided page');
      return structuredClone(pages[cursors.length - 1]);
    },
  };
}

test('a fresh empty response proves the complete exact-symbol snapshot', async () => {
  const source = reader([page([])]);
  const result = await readBybitPositionPages(source.read, exactScope);
  assert.deepEqual(result, {list: [], nextPageCursor: '', _bybit_response_time: now, pageCount: 1});
  assert.deepEqual(source.cursors, [undefined]);
});

test('opaque cursors are followed unchanged and the oldest page time is retained', async () => {
  const source = reader([
    page([flat()], 'ETHUSDT%2Cnext%3D1', now - 200),
    page([], 'opaque+value/2=', now - 100),
    page([], '', now),
  ]);
  const result = await readBybitPositionPages(source.read, exactScope);
  assert.deepEqual(source.cursors, [undefined, 'ETHUSDT%2Cnext%3D1', 'opaque+value/2=']);
  assert.deepEqual(result.list, [flat()]);
  assert.equal(result.pageCount, 3);
  assert.equal(result.nextPageCursor, '');
  assert.equal(result._bybit_response_time, now - 200);
});

test('repeated cursors and the bounded page limit cannot become a flat snapshot', async () => {
  for (const pages of [
    [page([], 'a'), page([], 'a')],
    [page([], 'a'), page([], 'b'), page([], 'a')],
  ]) {
    const source = reader(pages);
    await assert.rejects(readBybitPositionPages(source.read, exactScope));
    assert.equal(source.cursors.length, pages.length);
  }
  const defaultLimit = reader(Array.from({length: 5}, (_, index) => page([], `page-${index + 1}`)));
  await assert.rejects(readBybitPositionPages(defaultLimit.read, exactScope));
  assert.equal(defaultLimit.cursors.length, 5);
  const customLimit = reader([page([], 'a'), page([], 'b')]);
  await assert.rejects(readBybitPositionPages(customLimit.read, {...exactScope, maxPages: 2}));
  assert.equal(customLimit.cursors.length, 2);
});

test('every page requires a finite fresh provider timestamp, including empty trailing pages', async () => {
  for (const at of [undefined, null, '', false, NaN, Infinity, now - 15_001, now + 1_001]) {
    // Assign explicitly so undefined cannot use the page fixture's default time.
    const invalid = {...page([]), _bybit_response_time: at};
    for (const pages of [[invalid], [page([flat()], 'next'), invalid]]) {
      const source = reader(pages);
      await assert.rejects(readBybitPositionPages(source.read, exactScope), `timestamp ${String(at)}`);
    }
  }
  for (const at of [now - 15_000, now + 1_000]) {
    const result = await readBybitPositionPages(reader([page([], '', at)]).read, exactScope);
    assert.equal(result._bybit_response_time, at);
  }
});

test('the oldest page must still be fresh after the final page finishes', async () => {
  let clock = now;
  const calls: (string | undefined)[] = [];
  await assert.rejects(readBybitPositionPages(async cursor => {
    calls.push(cursor);
    if (!cursor) return page([flat()], 'last', now - 14_990);
    clock += 20;
    return page([], '', clock);
  }, {...exactScope, now: () => clock}));
  assert.deepEqual(calls, [undefined, 'last']);
});

test('malformed pages and rows fail closed before they can prove no exposure', async () => {
  for (const list of [undefined, null, {}, '[]', [null], [[]], ['ETHUSDT'], [{}]]) {
    await assert.rejects(readBybitPositionPages(reader([page(list)]).read, exactScope), `list ${JSON.stringify(list)}`);
  }
  const source = reader([page([flat()], 'next'), page(null)]);
  await assert.rejects(readBybitPositionPages(source.read, exactScope));
  assert.deepEqual(source.cursors, [undefined, 'next']);
});

test('sizes are explicit finite nonnegative values, never coerced missing exposure', async () => {
  for (const size of [undefined, null, '', ' ', false, true, -1, '-0.1', 'NaN', NaN, Infinity, 'Infinity']) {
    await assert.rejects(readBybitPositionPages(reader([page([flat({size})])]).read, exactScope), `size ${String(size)}`);
  }
  for (const size of [0, '0', 0.2, '0.2']) {
    const result = await readBybitPositionPages(reader([page([active({size})])]).read, exactScope);
    assert.equal(Number(result.list[0].size), Number(size));
  }
});

test('exact-symbol and one-way scopes reject foreign or hedged rows on any page', async () => {
  for (const patch of [{symbol: 'BTCUSDT'}, {symbol: 'ethusdt'}, {positionIdx: 1}, {positionIdx: 2}, {positionIdx: undefined}]) {
    for (const pages of [[page([flat(patch)])], [page([], 'next'), page([flat(patch)])]]) {
      await assert.rejects(readBybitPositionPages(reader(pages).read, exactScope));
    }
  }
  const allSymbols = await readBybitPositionPages(reader([page([flat(), flat({symbol: 'BTCUSDT'})])]).read, {oneWay: true, now: () => now});
  assert.deepEqual(allSymbols.list.map(row => row.symbol), ['ETHUSDT', 'BTCUSDT']);
  const hedged = await readBybitPositionPages(reader([page([active({positionIdx: 1}), active({positionIdx: 2, side: 'Sell'})])]).read, {symbol: 'ETHUSDT', now: () => now});
  assert.equal(hedged.list.length, 2);
});

test('adjacent flat boundary rows deduplicate by exact mode and positive leverage despite unused history', async () => {
  const first = flat({avgPrice: '2100', side: '', markPrice: '2000', updatedTime: 'old', cumRealisedPnl: '-2'});
  const second = flat({positionIdx: '0', leverage: 10, avgPrice: '0', side: 'Buy', markPrice: '2001', updatedTime: 'new', cumRealisedPnl: '-3'});
  const result = await readBybitPositionPages(reader([page([first], 'next', now - 100), page([second])]).read, exactScope);
  assert.equal(result.list.length, 1);
  assert.equal(result.list[0].symbol, 'ETHUSDT');
  assert.equal(Number(result.list[0].size), 0);
  assert.equal(Number(result.list[0].leverage), 10);
  assert.equal(result.pageCount, 2);
});

test('flat boundary conflicts, missing leverage, and hedged duplicate rows are rejected', async () => {
  for (const patch of [
    {leverage: '20'}, {leverage: undefined}, {leverage: ''}, {leverage: '0'},
    {leverage: '-10'}, {leverage: 'Infinity'}, {size: '0.2'},
  ]) {
    await assert.rejects(readBybitPositionPages(reader([page([flat()], 'next'), page([flat(patch)])]).read, exactScope));
  }
  const hedged = flat({positionIdx: 1});
  await assert.rejects(readBybitPositionPages(reader([page([hedged], 'next'), page([hedged])]).read, {symbol: 'ETHUSDT', now: () => now}));
});

test('same-page, nonboundary, and nonadjacent duplicates remain ambiguous', async () => {
  const other = flat({symbol: 'BTCUSDT'});
  for (const pages of [
    [page([flat(), flat()])],
    [page([flat(), other], 'next'), page([flat()])],
    [page([flat()], 'next'), page([other, flat()])],
    [page([flat()], 'middle'), page([other], 'last'), page([flat()])],
    [page([flat()], 'middle'), page([], 'last'), page([flat()])],
  ]) {
    await assert.rejects(readBybitPositionPages(reader(pages).read, {oneWay: true, now: () => now}));
  }
});

test('matching active boundary exposure retains the mark from the newest provider response', async () => {
  for (const secondAt of [now, now - 200]) {
    const result = await readBybitPositionPages(reader([
      page([active({markPrice: '104', updatedTime: 'earlier'})], 'next', now - 100),
      page([active({positionIdx: '0', size: 0.2, avgPrice: 100, leverage: 10, markPrice: '106', updatedTime: 'later'})], '', secondAt),
    ]).read, exactScope);
    assert.equal(result.list.length, 1);
    assert.equal(Number(result.list[0].size), 0.2);
    assert.equal(Number(result.list[0].markPrice), secondAt > now - 100 ? 106 : 104);
    assert.equal(result._bybit_response_time, Math.min(now - 100, secondAt));
  }
});

test('active boundary quantity, direction, entry, leverage, and protection conflicts are rejected', async () => {
  for (const patch of [
    {size: '0.1'}, {size: '0'}, {side: 'Sell'}, {avgPrice: '101'}, {leverage: '20'},
    {stopLoss: '91'}, {takeProfit: '121'}, {tpslMode: 'Partial'}, {trailingStop: '1'}, {activePrice: '110'},
  ]) {
    await assert.rejects(readBybitPositionPages(reader([
      page([active()], 'next', now - 100), page([active(patch)]),
    ]).read, exactScope), `conflicting ${Object.keys(patch)[0]}`);
  }
});

test('provider read errors propagate without returning a partial position set', async () => {
  const unavailable = new Error('fixture provider unavailable');
  let calls = 0;
  await assert.rejects(readBybitPositionPages(async () => {
    if (++calls === 1) return page([flat()], 'next');
    throw unavailable;
  }, exactScope), error => error === unavailable);
  assert.equal(calls, 2);
});

test('only approved demo management can retain the signed active row before a terminal default slot matching a native fill',async()=>{
 const base={riskId:101,riskLimitValue:'10000',isReduceOnly:false,stopLoss:'',takeProfit:'',trailingStop:'',activePrice:''};
 const position=active({...base,positionStatus:'Normal',createdTime:'100',updatedTime:'200',seq:92,leverage:'19.26'});
 const tail=flat({...base,seq:-1,createdTime:'',updatedTime:'',positionStatus:'',side:'',avgPrice:'',markPrice:''});
 const fill={quantity:0.2,side:'BUY' as const,price:100};
 const options={...exactScope,demo:true,managedDemoFill:fill};
 const pages=(p:Row={},s:Row={})=>reader([page([{...position,...p}],'next'),page([{...tail,...s}])]).read;
 const result=await readBybitPositionPages(pages(),options);
 assert.deepEqual(result.list,[position]);
 for(const opts of [exactScope,{...exactScope,demo:true},{...options,demo:false},
  ...[{price:99},{quantity:0.1},{side:'SELL' as const}].map(p=>({...options,managedDemoFill:{...fill,...p}}))]){
  await assert.rejects(readBybitPositionPages(pages(),opts));
 }
 for(const patch of [{seq:1},{side:'Sell'},{updatedTime:'300'},{markPrice:'100'},{stopLoss:'91'},{size:'0.1'},{riskId:102},{isReduceOnly:true},{positionStatus:'Normal'}])
  await assert.rejects(readBybitPositionPages(pages({},patch),options));
 for(const patch of [{seq:-1},{updatedTime:''},{side:'Sell'},{takeProfit:'110'},{leverage:''}])
  await assert.rejects(readBybitPositionPages(pages(patch),options));
});
