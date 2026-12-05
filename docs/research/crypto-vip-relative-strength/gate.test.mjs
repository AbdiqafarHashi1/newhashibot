import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeGate,primary} from './gate.mjs';
const W=14400000,now=7*W,symbols=Array.from({length:10},(_,i)=>String(i));
function dataset(){return symbols.map((symbol,i)=>({symbol,timeframe:'4h',candles:Array.from({length:8},(_,k)=>({open_time:new Date(k*W).toISOString(),close:k===6?100+i:100}))}));}
const setup=(symbol,side)=>({strategy:primary,sourceClose:new Date(now).toISOString(),side,symbol});
test('same completed close, symmetric direction, future shock ignored',()=>{
 const d=dataset();d[0].candles[7].close=1000000;
 const gate=makeGate(d,symbols);
 assert(gate(setup('9','buy'),now));assert(!gate(setup('0','buy'),now));
 assert(gate(setup('0','sell'),now));assert(!gate(setup('9','sell'),now));
 assert(!gate(setup('0','sell'),now-1));
});
test('missing intermediate peer bar or median tie fails closed for primary only',()=>{
 const d=dataset();d[9].candles.splice(2,1);
 assert(!makeGate(d,symbols)(setup('0','sell'),now));
 assert(makeGate(d,symbols)({...setup('0','sell'),strategy:'unaffected'},now));
 const tied=dataset();tied.forEach(x=>x.candles[6].close=100);
 assert(!makeGate(tied,symbols)(setup('0','buy'),now));
});
