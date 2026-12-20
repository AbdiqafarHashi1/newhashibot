import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aggregate,findPatterns,intervals} from './rules.mjs';
import {replay,summarize} from './replay.mjs';
const width=intervals['5m'];
const series=(n=32)=>Array.from({length:n},(_,i)=>({at:width*(i+1),open:100,high:101,low:99,close:100}));
const idea={d:1,at:0,frame:'5m',market:'crypto',target:104,stop:98,atr:1};

test('bars have UTC closes and never bridge a missing interval',()=>{
 const rows=series(12);
 assert.equal(aggregate(rows,'5m','15m').length,4);
 assert.equal(aggregate(rows,'5m','1h')[0].at,3600000);
 rows.splice(3,1);assert.equal(aggregate(rows,'5m','1h').length,0);
 assert.equal(aggregate(rows,'5m','15m').length,3);
});
test('patterns freeze before later candles and require valid history',()=>{
 const rows=series(33);
 rows[31]={...rows[31],open:99.2,low:98,close:100.4};
 const proposal=findPatterns(rows,31,'5m','crypto');
 assert.equal(proposal[0].rule,'sweep');
 assert.equal(proposal[0].target,101);
 assert(proposal[0].stop<98);
 rows[32].high=99999;
 assert.deepEqual(findPatterns(rows,31,'5m','crypto'),proposal);
 rows[8].at++;assert.deepEqual(findPatterns(rows,31,'5m','crypto'),[]);
});
test('entire holding horizon, executable side, gap exits and stop precedence',()=>{
 const bars=series(12);
 assert.equal(replay(idea,bars.slice(1)).state,'missing');
 assert.equal(replay(idea,bars.slice(0,10)).state,'incomplete');
 assert.equal(replay({...idea,target:102.5},bars).state,'scored');
 assert.equal(replay({...idea,target:102.5},bars,{stress:true}).state,'cost');
 bars[1].low=97; bars[1].high=105;
 assert.equal(replay(idea,bars).net,-1);
 Object.assign(bars[1],{open:96,low:95});
 assert(replay(idea,bars).net < -1);
 const fx=series(12);
 for(const b of fx)b.ask={open:100.1,high:102.1,low:99.1,close:100.1};
 assert.equal(replay({...idea,d:-1,target:96,stop:102,market:'fx'},fx).exit,'stop');
 fx[4].ask=undefined;assert.equal(replay(idea,fx).state,'incomplete');
});
test('first target reduces only once and the trailing stop activates on the following bar',()=>{
 const bars=series(12);
 Object.assign(bars[0],{high:103,close:103});
 Object.assign(bars[1],{open:102,high:102.5,low:99.5});
 const trail=replay(idea,bars,{mode:'trail'}),split=replay(idea,bars,{mode:'split'});
 assert.equal(trail.partial,true);assert.equal(trail.end,2*width);
 assert.equal(split.end,2*width);assert(trail.net>split.net&&split.net>0);
 assert.equal(replay(idea,bars).exit,'time');
});
test('no overlapping same-asset returns or scores for missing data',()=>{
 const trade={symbol:'DOT',state:'scored',at:0,end:100,net:.4};
 const summary=summarize([trade,{...trade,at:5},{...trade,symbol:'ETH'},{state:'missing'}]);
 assert.equal(summary.overlap,1);assert.equal(summary.n,2);assert.equal(summary.missing,1);
});
test('a closed 4-hour trend and price breakout can nominate a swing without an order',()=>{
 const bars=series().map((b,i)=>({...b,at:(i+1)*3600000,open:100+i,low:99+i,high:101+i,close:100.9+i}));
 const ideas=findPatterns(bars,31,'1h','crypto');
 assert(ideas.some(i=>i.rule==='donchian-4h'&&i.target>bars[31].close));
 assert(!ideas.some(i=>'order' in i||'permission' in i));
});
