import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AI_CORE_CRYPTO_SYMBOLS,AI_FOCUSED_FOREX_SYMBOLS,AI_TREND_MINIMUM_QUOTE_VOLUME,aiTrendLeader,focusedAiUniverse,aiCoverageCapacity,type AiObservedRosterRow} from '../../supabase/functions/_shared/ai-opportunity-universe.ts';
import {createAiOpportunityFeed,AI_SPOT_IDENTITY,AI_SPOT_BASIS,type AiRosterRow} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {opportunityPolicy,SOURCE_AT,iso} from './aiOpportunity.fixtures.ts';

const width=900000,now=SOURCE_AT+10000;
function observed(symbol:string,market:'crypto'|'forex'='crypto',direction:'buy'|'sell'='buy',quoteVolume24h=20_000_000,at=now):AiObservedRosterRow {
  const closed=Math.floor(at/width)*width,sign=direction==='buy'?1:-1;
  const bars=Array.from({length:60},(_,i)=>{const close=100+sign*i*.2;return {at:closed-(59-i)*width,open:close,high:close+1,low:close-1,close,volume:100};});
  const source=market==='crypto'
    ?{source:'BINANCE_SPOT_KLINES' as const,provider:'BINANCE',identity:AI_SPOT_IDENTITY,url:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS}
    :{source:'SIGNAL_FOREX_READER' as const,provider:'FIXTURE_FOREX',identity:'fixture-forex-source',url:null,priceBasis:'Recorded bid candles'};
  const observation=scannerObservation(symbol,market==='crypto'?'vip_crypto':'vip_forex_gold','15m',bars,source,[],at)!;
  const row:AiRosterRow={market,symbol,source_symbol:symbol,enabled:true,position:1};
  return {row,frame:'15m',result:{observation,error:null,feed:{identity:source.identity,provider:source.provider,priceBasis:source.priceBasis,sourceSymbol:symbol,observedAt:iso(at),bars},...(market==='crypto'?{screening:{quoteVolume24h}}:{})}};
}
function pool(at=now):AiObservedRosterRow[]{
  return [...AI_CORE_CRYPTO_SYMBOLS.map(symbol=>observed(symbol,'crypto','buy',20_000_000,at)),
    ...Array.from({length:10},(_,i)=>observed(`ALT${i}USDT`,'crypto',i%2?'sell':'buy',(i+1)*10_000_000,at)),
    ...AI_FOCUSED_FOREX_SYMBOLS.map(symbol=>observed(symbol,'forex','buy',0,at))];
}

test('full focus contains five core crypto, the five observed leaders and Gold plus five FX pairs',()=>{
  const program={...opportunityPolicy(),max_symbols_per_pass:16,min_interval_seconds:900},result=focusedAiUniverse(pool(),program,now);
  assert.equal(result.selected.length,16);assert.equal(result.focusedCount,16);assert.equal(result.leaders.length,5);
  assert.equal(new Set(result.selected.map(item=>item.row.symbol)).size,16);
  const selected=new Set(result.selected.map(item=>item.row.symbol));
  for(const symbol of [...AI_CORE_CRYPTO_SYMBOLS,...AI_FOCUSED_FOREX_SYMBOLS])assert(selected.has(symbol),symbol);
  assert.deepEqual(result.leaders.map(leader=>leader.row.row.symbol),['ALT9USDT','ALT8USDT','ALT7USDT','ALT6USDT','ALT5USDT']);
  assert.equal(result.selected.filter(item=>item.row.market==='crypto').length,10);assert.equal(result.selected.filter(item=>item.row.market==='forex').length,6);
  assert.equal(result.evidence.length,5);
  for(const [index,evidence] of result.evidence.entries()){
    const leader=result.leaders[index],observation=leader.row.result.observation!;
    assert.equal(evidence.id,'trend-candidate:'+observation.id);assert.equal(evidence.symbol,observation.symbol);
    assert.equal(evidence.facts.direction,leader.direction);assert.equal(evidence.facts.observationId,observation.id);
    assert.equal(evidence.facts.quoteVolume24h,leader.quoteVolume24h);assert.equal(evidence.facts.screeningRank,index+1);
    assert.equal(evidence.observedAt,iso(now));assert.equal(evidence.expiresAt,iso(now+120000));
  }
});

test('lower caps rotate the complete interleaved focus without duplicate symbols or losing either market',()=>{
  const program={...opportunityPolicy(),max_symbols_per_pass:4,min_interval_seconds:900},seen=new Set<string>();
  let crypto=0,forex=0;
  for(let pass=0;pass<4;pass++){
    const at=now+pass*900000,result=focusedAiUniverse(pool(at),program,at);
    assert.equal(result.selected.length,4);assert.equal(new Set(result.selected.map(item=>item.row.symbol)).size,4);
    for(const item of result.selected){assert(!seen.has(item.row.symbol));seen.add(item.row.symbol);item.row.market==='crypto'?crypto++:forex++;}
    assert(result.evidence.every(evidence=>result.selected.some(item=>item.result.observation?.id===evidence.facts.observationId)));
  }
  assert.equal(seen.size,16);assert.equal(crypto,10);assert.equal(forex,6);
});

test('trend screening requires observed directional alignment, contiguous history and minimum quote liquidity',()=>{
  assert.equal(aiTrendLeader(observed('UPUSDT','crypto','buy'))?.direction,'buy');
  assert.equal(aiTrendLeader(observed('DOWNUSDT','crypto','sell'))?.direction,'sell');
  assert.equal(aiTrendLeader(observed('EDGEUSDT','crypto','buy',AI_TREND_MINIMUM_QUOTE_VOLUME))?.quoteVolume24h,AI_TREND_MINIMUM_QUOTE_VOLUME);
  const invalid:AiObservedRosterRow[]=[observed('THINUSDT','crypto','buy',AI_TREND_MINIMUM_QUOTE_VOLUME-1),observed('XAUUSD','forex'),observed('BTCUSDT')];
  for(const mutate of [
    (item:AiObservedRosterRow)=>{delete item.result.screening;},
    (item:AiObservedRosterRow)=>{item.result.screening!.quoteVolume24h=NaN;},
    (item:AiObservedRosterRow)=>{item.result.observation!.facts.meanAlignment='MIXED_ALIGNMENT';},
    (item:AiObservedRosterRow)=>{item.result.observation!.facts.mean20=item.result.observation!.facts.lastClose+1;},
    (item:AiObservedRosterRow)=>{item.result.observation!.facts.mean50=null;},
    (item:AiObservedRosterRow)=>{item.result.observation!.facts.gapCount=1;},
    (item:AiObservedRosterRow)=>{item.result.observation=null;item.result.error='FEED_UNAVAILABLE';},
  ]){const item=observed('INVALIDUSDT');mutate(item);invalid.push(item);}
  for(const item of invalid)assert.equal(aiTrendLeader(item),null,item.row.symbol);
});

test('unfilled rotating slots stay empty and weak or missing rows do not become replacements',()=>{
  const supplied=[observed('BTCUSDT'),observed('ETHUSDT'),observed('XAUUSD','forex'),observed('GOODUSDT'),observed('THINUSDT','crypto','buy',1)];
  const mixed=observed('MIXEDUSDT');mixed.result.observation!.facts.meanAlignment='MIXED_ALIGNMENT';supplied.push(mixed);
  const failed=observed('FAILEDUSDT');failed.result.observation=null;failed.result.error='FEED_UNAVAILABLE';supplied.push(failed);
  const result=focusedAiUniverse(supplied,{...opportunityPolicy(),max_symbols_per_pass:16},now);
  assert.equal(result.selected.length,4);assert.equal(result.evidence.length,1);assert.equal(result.leaders[0].row.row.symbol,'GOODUSDT');
  const none=focusedAiUniverse(supplied.filter(item=>item.row.symbol!=='GOODUSDT'),opportunityPolicy(),now);
  assert.equal(none.selected.length,3);assert.deepEqual(none.evidence,[]);assert.deepEqual(none.leaders,[]);
});

test('coverage arithmetic counts bounded requests and symbol observations without implying trades',()=>{
  assert.deepEqual(aiCoverageCapacity(16,900,96),{requestsPerDay:96,symbolObservationsPerDay:1536});
  assert.deepEqual(aiCoverageCapacity(16,900,192),{requestsPerDay:96,symbolObservationsPerDay:1536});
  assert.deepEqual(aiCoverageCapacity(16,60,192),{requestsPerDay:192,symbolObservationsPerDay:3072});
  assert.deepEqual(aiCoverageCapacity(4,900,48),{requestsPerDay:48,symbolObservationsPerDay:192});
  assert.deepEqual(aiCoverageCapacity(16,86400,192),{requestsPerDay:1,symbolObservationsPerDay:16});
});

function nativeRows():unknown[][] {
  const closed=Array.from({length:97},(_,i)=>{const open=SOURCE_AT-(97-i)*width;
    return [open,'100','102','98','101','2',open+width-1,String(i===0?1_000_000_000_000:1_000_000+i),4,'1','100','0'];});
  return [...closed,[SOURCE_AT,'101','103','99','102','2',SOURCE_AT+width-1,'900000000000000',4,'1','100','0']];
}
async function sourceResult(rows:unknown[][]){
  const reader=createAiOpportunityFeed({}, {now,clock:()=>now,fetcher:async()=>new Response(JSON.stringify(rows))});
  return reader.load({market:'crypto',symbol:'ALTUSDT',source_symbol:'ALTUSDT',enabled:true,position:1},'15m');
}

test('native quote-volume extraction sums the last complete twenty-four hours and caches one acquisition',async()=>{
  let requests=0;
  const reader=createAiOpportunityFeed({}, {now,clock:()=>now,fetcher:async(url,init)=>{requests++;const parsed=new URL(String(url));assert.equal(parsed.origin,'https://data-api.binance.vision');assert.equal(parsed.searchParams.get('interval'),'15m');assert.equal(parsed.searchParams.get('limit'),'500');assert.equal(init?.method,'GET');return new Response(JSON.stringify(nativeRows()));}});
  const row:AiRosterRow={market:'crypto',symbol:'ALTUSDT',source_symbol:'ALTUSDT',enabled:true,position:1};
  const [first,second]=await Promise.all([reader.load(row,'15m'),reader.load(row,'15m')]);
  assert.equal(requests,1);assert.equal(first,second);assert.equal(first.error,null);assert(first.observation);
  const actual=Array.from({length:96},(_,i)=>1_000_001+i).reduce((sum,value)=>sum+value,0);
  assert.equal(first.screening?.quoteVolume24h,actual);assert.notEqual(actual,96*2*101,'Quoted amount is not reconstructed from base volume times close');
  assert.equal(first.observation.closedAt,SOURCE_AT);assert.equal(first.feed.currentOpen?.openedAt,iso(SOURCE_AT));
});

test('incomplete or discontinuous quote-volume windows are not presented as daily liquidity',async()=>{
  const short=await sourceResult(nativeRows().slice(-81));assert.equal(short.error,null);assert(short.observation);assert.equal(short.screening,undefined);
  const gap=nativeRows();gap.splice(10,1);const missing=await sourceResult(gap);assert.equal(missing.error,null);assert(missing.observation);assert.equal(missing.screening,undefined);
  const malformed=nativeRows();malformed[96][7]='';const rejected=await sourceResult(malformed);assert.equal(rejected.observation,null);assert.equal(rejected.error,'NATIVE_KLINE_INVALID');assert.equal(rejected.screening,undefined);
  const stale=nativeRows();stale.splice(96,1);const staleResult=await sourceResult(stale);assert.equal(staleResult.observation,null);assert.equal(staleResult.error,'AI_OPPORTUNITY_FRESH_CLOSED_EVIDENCE_REQUIRED');
});
