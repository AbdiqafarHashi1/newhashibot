import assert from 'node:assert/strict';
import test from 'node:test';
import {planTurboBasket,manageTurboBasket,turboCandidates,TURBO_DEMO_POLICY,type TurboAccount,type TurboSetup,type TurboQuote,type TurboPosition} from '../../supabase/functions/_shared/crypto-personal-turbo.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';
const at=Date.UTC(2026,10,1,12);
const signal:TurboSetup={id:'fixture',symbol:'BTCUSDT',family:'TREND_RECLAIM',frame:5,at,side:1,reference:100,stop:99,atr:1,score:85};
const account:TurboAccount={accountId:'demo-fixture',provider:'BINANCE',environment:'TESTNET',mode:'PERSONAL',equity:5000,dayStartEquity:5000,peakEquity:5000,observedAt:at,ownedExposure:true,pendingOrders:0,baskets:[]};
const quote:TurboQuote={at,bid:99.99,ask:100.01,step:.001,minQty:.001,maxQty:100,minNotional:5};
const plan=()=>{const p=planTurboBasket(signal,account,quote,at);assert.ok(p);return p;};
test('five virtual legs share the same maximum loss as one entry',()=>{
 const p=plan(),single=planTurboBasket(signal,account,quote,at,{...TURBO_DEMO_POLICY,legs:1});assert.ok(single);
 assert.equal(p.legs.length,5);
 assert.ok(Math.abs(p.legs.reduce((a,b)=>a+b,0)-p.qty)<1e-8);
 assert.ok(p.riskCash<=25+1e-8&&single.riskCash<=25+1e-8);
 assert.ok(p.qty<=single.qty+1e-8);
 assert.ok(p.firstQty<p.qty&&p.tp2>p.tp1&&p.tp1>p.entry);
});
test('no risk multiplication, same symbol or unowned exposure',()=>{
 assert.equal(planTurboBasket(signal,{...account,baskets:[{symbol:'BTCUSDT',remainingRiskCash:1,notional:10}]},quote,at),null);
 assert.equal(planTurboBasket(signal,{...account,baskets:[{symbol:'ETHUSDT',remainingRiskCash:50,notional:1000}]},quote,at),null);
 assert.equal(planTurboBasket(signal,{...account,ownedExposure:false},quote,at),null);
 assert.equal(planTurboBasket(signal,{...account,pendingOrders:1},quote,at),null);
});
test('personal sandbox only, fail closed on bad venue evidence or exhausted daily cushion',()=>{
 for(const a of [{...account,environment:'LIVE' as const},{...account,mode:'PROP' as const},{...account,observedAt:at-60_001},{...account,equity:4900}])assert.equal(planTurboBasket(signal,a,quote,at),null);
 assert.equal(planTurboBasket(signal,account,{...quote,at:at-5001},at),null);
 assert.equal(planTurboBasket(signal,account,{...quote,ask:101},at),null);
 assert.equal(planTurboBasket(signal,account,{...quote,minNotional:100_000},at),null);
 assert.ok(planTurboBasket(signal,{...account,provider:'BYBIT',environment:'DEMO'},quote,at));
});
test('short direction uses ask-side stop and correct targets',()=>{
 const p=planTurboBasket({...signal,side:-1,stop:101},account,quote,at);assert.ok(p);
 assert.ok(p.stop>p.entry&&p.tp1<p.entry&&p.tp2<p.tp1&&p.riskCash<=25+1e-8);
});
test('TP1 touch requests a reduction, confirmed partial fill unlocks protective amendment',()=>{
 const p=plan();
 const pos:TurboPosition={plan:p,filledQty:p.qty,remainingQty:p.qty,actualEntry:p.entry,workingStop:p.stop,partialFilledQty:0,peak:p.tp1,pendingCommand:false,verifiedAt:at};
 const first=manageTurboBasket(pos,p.tp1,at);assert.equal(first.action,'REDUCE');assert.equal(first.quantity,p.firstQty);
 assert.equal(manageTurboBasket({...pos,pendingCommand:true},p.tp1,at).action,'RECONCILE');
 const managed=manageTurboBasket({...pos,remainingQty:p.qty-p.firstQty,partialFilledQty:p.firstQty},p.tp1,at);
 assert.equal(managed.action,'AMEND_STOP');assert.ok(managed.stop!>p.entry);
 assert.equal(managed.quantity,p.qty-p.firstQty);
 assert.equal(manageTurboBasket({...pos,remainingQty:p.qty-p.firstQty,partialFilledQty:p.firstQty,workingStop:managed.stop!},p.tp1,at).action,'HOLD');
});
test('native protection missing, deadline and account lock flatten only the actual remaining quantity',()=>{
 const p=plan(),pos:TurboPosition={plan:p,filledQty:p.qty,remainingQty:p.qty,actualEntry:p.entry,workingStop:p.stop,partialFilledQty:0,peak:p.entry,pendingCommand:false,verifiedAt:at};
 assert.equal(manageTurboBasket({...pos,workingStop:null},p.entry,at).reason,'NATIVE_PROTECTION_MISSING');
 assert.equal(manageTurboBasket(pos,p.entry,at,true).quantity,p.qty);
 assert.equal(manageTurboBasket({...pos,verifiedAt:p.deadline},p.entry,p.deadline).reason,'TIME_EXIT');
 assert.equal(manageTurboBasket({...pos,remainingQty:p.qty+1},p.entry,at).action,'RECONCILE');
});
test('causal source only, rejects incomplete and future data',()=>{
 const rows:Bar[]=Array.from({length:80},(_,i)=>({at:at-(79-i)*300000,open:100+i*.02,high:100.2+i*.02,low:99.8+i*.02,close:100+i*.02,volume:10}));
 assert.deepEqual(turboCandidates('BTCUSDT',5,at,rows.slice(0,-1)),[]);
 assert.deepEqual(turboCandidates('BTCUSDT',5,at,[...rows,{...rows.at(-1)!,at:at+300000}]),[]);
 assert.deepEqual(turboCandidates('BTCUSDT',5,at,rows.map((x,i)=>i===40?{...x,at:x.at+1}:x)),[]);
 assert.deepEqual(turboCandidates('BTCUSDT',15,at,rows),[]);
});
