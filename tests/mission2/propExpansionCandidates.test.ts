import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expansionOffers, PROP_EXPANSION_IDS as IDS } from '../../scripts/research/launch/prop-expansion-candidates.ts';
import type { StrategyCandle } from '../../supabase/functions/_shared/professional-strategies.ts';

function bar(symbol:string,closeAt:string,open:number,high:number,low:number,close:number):StrategyCandle {
 return {symbol,market_type:'forex',timeframe:'15m',source:'EXNESS_BROKER_BID_ASK',
   open_time:new Date(Date.parse('2026-09-08T'+closeAt+':00Z')-900000).toISOString(),
   open,high,low,close,ask_close:close+.01,volume:100};
}

test('Gold needs a first closed qualifying rejection and trades back toward the London midpoint',()=>{
 const g=['07:15','07:30','07:45','08:00'].map(t=>bar('XAUUSD',t,110,120,100,111));
 const trigger=bar('XAUUSD','13:45',99,101,98,100.5);
 assert.deepEqual(expansionOffers(g,[],[]),[]);
 const s=expansionOffers([...g,trigger,bar('XAUUSD','14:00',99,101,98,100.5)],[],[]);
 assert.equal(s.length,1);
 assert.equal(s[0].id,IDS.gold);
 assert.equal(s[0].target,110);
 assert.equal(s[0].stop,96);
});

test('Silver requires both exact Gold anchors and only emits after the Silver confirmation',()=>{
 const g=[bar('XAUUSD','12:30',100,101,99,100),bar('XAUUSD','13:30',100,102,99,101)];
 const closes=[30,30.02,30.05,30.08,30.1,30.15];
 const s=['12:30','12:45','13:00','13:15','13:30','13:45']
  .map((t,i)=>bar('XAGUSD',t,closes[i],closes[i]+.05,closes[i]-.05,closes[i]));
 assert.equal(expansionOffers(g.slice(1),s,[]).length,0);
 assert.equal(expansionOffers(g,s.slice(0,-1),[]).length,0);
 assert.equal(expansionOffers(g,s,[])[0]?.id,IDS.silver);
});

test('Dow waits for a separate retest and gives up after the first failed contact',()=>{
 const open=[bar('US30','13:45',120,130,110,121),bar('US30','14:00',121,129,112,125)];
 const breakout=bar('US30','14:15',128,134,128,133);
 const retest=bar('US30','14:30',130,133,129,132);
 assert.equal(expansionOffers([],[],[...open,breakout]).length,0);
 const s=expansionOffers([],[],[...open,breakout,retest]);
 assert.equal(s[0]?.id,IDS.dow);
 assert.equal(s[0].target,142);
 assert.equal(expansionOffers([],[],[...open,breakout,bar('US30','14:30',131,133,128,129),
  bar('US30','14:45',130,133,129,132)]).length,0);
});
