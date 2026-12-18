import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runVipPaperSubscriber} from '../../supabase/functions/_shared/vip-paper-subscriber.ts';
const t=(i:number)=>new Date(Date.UTC(2025,0,1,0,i)).toISOString();
const plan={signal_id:'s',strategy_id:'crypto.launch-trend-pullback-48-1.5-5',strategy_version:'source',market:'crypto' as const,provider:'binance_usdm',symbol:'BTCUSDT',timeframe:'1m',side:'buy' as const,entry_low:100,entry_high:100,stop_loss:90,tp1:110,tp2:130,risk_reward:3,expires_at:t(5)};
const policy={mode:'offline_paper' as const,admitted_at:t(0),fee_bps_per_side:5};
const bar=(i:number,o:number,h:number,l:number,c:number)=>({open_time:t(i),open:o,high:h,low:l,close:c});
const run=(bars:any[],prior?:any,p=plan,at=5)=>runVipPaperSubscriber(p,policy,{provider:p.provider,symbol:p.symbol,timeframe:p.timeframe,candles:bars},t(at),prior);
const first=bar(0,100,105,99,102),partial=bar(1,104,111,102,109);
test('subscriber preview, checkpoint restart and terminal receipt use source TP1',()=>{
 const a=run([first,partial],undefined,plan,2);
 assert.match(a.preview,/50% at TP1/);assert.match(a.preview,/TP1: <b>110/);
 assert.equal(a.trade.status,'BREAK_EVEN');
 const b=run([partial,bar(2,105,106,99,101)],JSON.parse(JSON.stringify(a.trade)));
 assert.equal(b.trade.realized_r,0.48975);
 assert.equal(b.trade.closure_reason,'BREAK_EVEN_STOP');
 assert.deepEqual(run([],b.trade).trade,b.trade);
});
test('stop precedence, skipped entry and expiry valuation',()=>{
 assert.equal(run([bar(0,100,140,88,110)]).trade.realized_r,-1.0095);
 assert.equal(run([first,bar(1,102,132,101,131)]).trade.realized_r,1.989);
 assert.equal(run(Array.from({length:5},(_,i)=>bar(i,120,122,118,121))).trade.effective_entry,null);
 const rows=[first,partial,...[2,3,4].map(i=>bar(i,109,111,106,108))];
 assert.equal(run(rows).trade.realized_r,0.88955);
});
test('halts on missing bars and rejects other instrument or ineligible routes',()=>{
 assert.equal(run([first,bar(2,105,140,104,135)]).trade.status,'PROTECTED');
 assert.throws(()=>run([],undefined,{...plan,strategy_id:'unknown'}));
 assert.throws(()=>runVipPaperSubscriber(plan,policy,{provider:'spot',symbol:plan.symbol,timeframe:'1m',candles:[]},t(5)));
});

import {vipPaperPreviewRequest} from '../../supabase/functions/_shared/vip-paper-subscriber.ts';
test('outcome runner preview gate accepts only bounded instrument-matched paper input',()=>{
 const body={plan,policy,as_of:t(5),feed:{provider:'binance_usdm',symbol:plan.symbol,timeframe:'1m',candles:[first,partial]}};
 assert.equal(vipPaperPreviewRequest(body,false).status,403);
 assert.equal(vipPaperPreviewRequest(body,true).body.trade?.status,'BREAK_EVEN');
 assert.equal(vipPaperPreviewRequest({...body,policy:{...policy,mode:'live'}},true).status,400);
});
test('activation does not claim favorable movement before an intrabar entry and adverse gaps use open',()=>{
 const activated=run([bar(0,120,145,99,101)],undefined,plan,1);
 assert.equal(activated.trade.status,'PROTECTED');
 assert.equal(run([bar(1,85,89,80,86)],activated.trade).trade.realized_r,-1.50925);
});
test('ambiguous post-partial bar closes remainder at entry and replaying future bars cannot advance',()=>{
 const ambiguous=run([first,bar(1,103,140,99,112)]);
 assert.equal(ambiguous.trade.realized_r,.48975);
 assert.equal(run([first,partial],undefined,plan,1).trade.status,'PROTECTED');
});
test('conflicting observations block evaluation; old paper checkpoint cannot opt into new policy',()=>{
 assert.throws(()=>run([first,{...first,high:106}]),/conflicting/);
 assert.throws(()=>run([],{policy_key:'legacy'}),/checkpoint_mismatch/);
});

test('one source target closes the full paper position without moving to breakeven',()=>{
 const single={...plan,tp1:110,tp2:110};
 const r=run([first,partial],undefined,single,2);
 assert.match(r.preview,/Target: <b>110\.00[\s\S]*full target/);
 assert.doesNotMatch(r.preview,/TP1:|TP2:/);
 assert.equal(r.trade.closure_reason,'TP2');
 assert.equal(r.trade.realized_r,0.9895);
 assert.equal(r.trade.remaining,0);
});
