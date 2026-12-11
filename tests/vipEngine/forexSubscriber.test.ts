import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runForexVipSubscriber, forexVipPaperPreviewRequest } from '../../supabase/functions/_shared/vip-forex-subscriber.ts';

const t = Date.parse('2026-03-11T20:59:00Z'), m=60000;
const plan = {id:'shadow-1', symbol:'XAUUSD', source:'exness_raw_spread' as const, feed_id:'raw-A', side:'buy' as const,
  confirmed_ms:t, entry_deadline_ms:t+16*m, exit_ms:t+30*m, entry:100,zone_low:99.65,zone_high:100.35,stop:99,target:101};
const policy = {receipt_ms:t,delay_minutes:0 as const,costs:'base' as const};
const q = (ms:number,bid:number,ask:number) => ({at:t+ms,bid,ask});
const feed = (ticks:ReturnType<typeof q>[]) => ({source:plan.source,feed_id:plan.feed_id,symbol:plan.symbol,from_ms:t,ticks});

test('paired quotes preserve execution sides, adverse stop gaps, actual net costs and Wednesday financing',()=>{
  const result = runForexVipSubscriber(plan,policy,feed([q(5,99.9,100),q(m+1,98.5,98.6)]),t+2*m);
  assert.equal(result.state,'STOP'); assert.equal(result.entry_price,100.02); assert.equal(result.exit_price,98.48);
  assert.equal(result.commission_quote,.07); assert.ok(Math.abs(result.financing_quote!-.03)<1e-10);
  assert.ok(Math.abs(result.net_r!+1.64)<1e-10); assert.equal(result.net_win,false);
  const short = {...plan,side:'sell' as const,stop:101,target:99};
  const path=feed([q(1,100,100.2),q(2,98.85,99.1),q(3,98.85,98.95)]);
  assert.equal(runForexVipSubscriber(short,policy,path,t+2).state,'OPEN');
  assert.equal(runForexVipSubscriber(short,policy,path,t+3).state,'TARGET');
});

test('receipt starts the arrival clock and a pre-arrival barrier or missing path remains unfilled',()=>{
  const ticks=Array.from({length:18},(_,i)=>q(i*m+1,99.99,100));
  const delayed={...policy,receipt_ms:t+2*m,delay_minutes:5 as const};
  assert.equal(runForexVipSubscriber(plan,delayed,feed(ticks),t+10*m).entry_ms,t+7*m+1);
  assert.equal(runForexVipSubscriber(plan,{...policy,receipt_ms:null},feed(ticks),t+10*m).state,'NO_RECEIPT');
  const invalid=ticks.map((v,i)=>i===3?q(3*m+1,98,98.1):v);
  assert.equal(runForexVipSubscriber(plan,delayed,feed(invalid),t+10*m).state,'INVALID_BEFORE_ENTRY');
  assert.equal(runForexVipSubscriber(plan,delayed,feed([ticks[0],ticks[8]]),t+10*m).state,'DATA_GAP');
  assert.equal(runForexVipSubscriber(plan,{...delayed,receipt_ms:t+12*m},feed(ticks),t+20*m).state,'EXPIRED_WITHOUT_ENTRY');
  const missed=ticks.map((v,i)=>i===7?q(7*m+1,100.5,100.55):v);
  assert.equal(runForexVipSubscriber(plan,delayed,feed(missed),t+8*m).state,'OUTSIDE_ENTRY_ZONE');
});

test('same-millisecond quote ordering, unobserved marks and dated cross-currency conversion',()=>{
  const tie=[q(0,99.99,100),q(1,101,101.1),q(1,98,98.1)];
  assert.equal(runForexVipSubscriber(plan,policy,feed(tie),t+1).state,'TARGET');
  assert.equal(runForexVipSubscriber(plan,policy,feed([tie[0],tie[2],tie[1]]),t+1).state,'STOP');
  assert.throws(()=>runForexVipSubscriber({...plan,symbol:'XAUJPY'},policy,{...feed(tie),symbol:'XAUJPY'},t+1),/INVALID_FOREX/);
  const cross={...plan,symbol:'EURGBP'};
  const f={...feed(tie),symbol:cross.symbol};
  assert.equal(runForexVipSubscriber(cross,policy,f,t+1).state,'CONVERSION_UNAVAILABLE');
  const converted={...f,ticks:tie.map(p=>({...p,conversion:{symbol:'GBPUSD',at:p.at,bid:1.25,ask:1.251}}))};
  assert.equal(runForexVipSubscriber(cross,policy,converted,t+1).state,'TARGET');
  assert.ok(Math.abs(runForexVipSubscriber(cross,policy,converted,t+1).commission_quote!-.000056)<1e-10);
  assert.throws(()=>runForexVipSubscriber(plan,policy,{...feed(tie),feed_id:'different'},t+1),/INVALID_FOREX/);
  assert.throws(()=>runForexVipSubscriber(plan,policy,feed([q(1,99.9,100),q(0,99,100)]),t+1),/UNORDERED/);
  assert.throws(()=>runForexVipSubscriber(plan,policy,feed([...tie,q(0,99,100)]),t+1),/UNORDERED/);
  assert.throws(()=>runForexVipSubscriber(plan,policy,feed([q(2,101,102),q(0,99,100)]),t+1),/UNORDERED/);
  assert.equal(forexVipPaperPreviewRequest({},false).status,403);
  assert.equal(forexVipPaperPreviewRequest({plan,policy,feed:feed(tie),as_of_ms:t+1},true).status,200);
});
