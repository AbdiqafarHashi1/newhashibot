import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bybitBars,bybitBook,bybitContract,bybitMarketReader,nativeMarket,BYBIT_TRADFI} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
const now=1800000000000;
import {instrument,ticker} from './bybitMarket.fixtures.ts';
test('V5 linear contract and fresh book required for exact FX and Gold perpetuals',()=>{
 assert.deepEqual(BYBIT_TRADFI,['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']);
 for(const s of [...BYBIT_TRADFI,'BTCUSDT']){
  const c=bybitContract(s,instrument(s));assert.equal(bybitBook(c,ticker(s),now,now).ask,100.01);
  assert.throws(()=>bybitBook(c,ticker(s),now,now+15001));
  assert.throws(()=>bybitBook(c,{...ticker(s),ask1Price:'99'},now,now));
  for(const patch of [{status:'Settling'},{symbol:'wrong'},{contractType:'LinearFutures'},{unifiedMarginTrade:false},{lotSizeFilter:{}}])assert.throws(()=>bybitContract(s,{...instrument(s),...patch}));
 }
 for(const s of ['EURUSD+','EURUSDT','XAUUSD.s','GBPUSD'])assert.throws(()=>bybitContract(s,instrument(s)));
});
test('V5 current open is separate from continuous completed candles and errors fail closed',async()=>{
 const raw=Array.from({length:61},(_,i)=>[String(now-i*300000),'100','101','99','100','100','10000']);
 assert.equal(bybitBars(raw,'5m',now).bars.at(-1)?.at,now);
 assert.throws(()=>bybitBars(raw.slice(1),'5m',now));
 assert.throws(()=>bybitBars(raw.filter((_,i)=>i!==9),'5m',now));
 const reader=bybitMarketReader(async()=>Response.json({retCode:10006}),()=>now);
 const result=await reader.load({market:'forex',symbol:'XAUUSDT',source_symbol:'XAUUSDT',position:1,enabled:true},'5m');
 assert.equal(result.observation,null);assert.match(result.error!,/UNAVAILABLE/);
});
