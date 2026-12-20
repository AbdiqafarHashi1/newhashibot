import {test} from 'node:test';
import assert from 'node:assert/strict';
import {entryWindowFeed} from '../../supabase/functions/_shared/bybit-entry-window.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {packet,now} from './gptFirst.fixtures.ts';
import {bar,feed,SOURCE_AT} from './aiOpportunity.fixtures.ts';

async function fixture(split=false){
 const {input,response,output}=await packet();
 if(!split)Object.assign(output.plans[0],{tp1:109.9,rewardR:2,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}});
 response.text=JSON.stringify(output);
 const [plan]=await opportunityPlansFromResponse(input,response,now);
 const state=initialAiOpportunityState(plan,input.bybit![0].book,now),end=SOURCE_AT+300000,at=end+1000;
 const source=feed(plan,at,[bar(end,100,111,94,100)]);
 const list=Array.from({length:5},(_,i)=>[String(SOURCE_AT+i*60000),'100','101','99','100','1','100']);
 list[0][2]='111';list[0][3]='94';
 let reads=0;
 const body={retCode:0,time:at,result:{symbol:plan.sourceSymbol,category:'linear',list:list.slice().reverse()}};
 const reader={read:async(path:string,params:URLSearchParams)=>{
   reads++;assert.equal(path,'kline');assert.equal(params.get('interval'),'1');
   assert.equal(params.get('symbol'),plan.sourceSymbol);assert.equal(params.get('end'),String(end-1));return body;
 }};
 return {body,source,list,plan,state,end,readCount:()=>reads,run:async()=>{
  const f=await entryWindowFeed(plan,state,source,reader,()=>at);
  return advanceAiOpportunity(plan,state,f,at);
 }};
}

test('entry candle ignores pre-quote wicks and catches a later stop even after a recovery',async()=>{
 const f=await fixture();
 assert.equal((await f.run()).state.status,'ACTIVE');
 f.list[2][3]='94';
 const r=await f.run();
 assert.equal(r.state.closeReason,'SL');assert.equal(r.events.length,1);
 assert.equal(r.events[0].price,f.plan.stop);assert.equal(Date.parse(r.events[0].at),f.end);
 assert.equal(f.state.status,'ACTIVE');
});
test('first completed minute wins and same-minute ambiguity keeps stop priority',async()=>{
 const f=await fixture();f.list[2][2]='111';f.list[3][3]='94';
 assert.equal((await f.run()).state.closeReason,'TP1');
 f.list[2][3]='94';assert.equal((await f.run()).state.closeReason,'SL');
});
test('wrong instrument, inconsistent parent or incomplete minutes hold the original cursor for recovery',async()=>{
 const f=await fixture();
 const check=async()=>{const r=await f.run();assert.equal(r.state.status,'ACTIVE');
  assert.equal(r.state.lastClosedAt,f.state.lastClosedAt);assert.equal(r.events[0].type,'DATA_GAP');};
 f.body.result.symbol='BAD';await check();f.body.result.symbol=f.plan.sourceSymbol;
 f.list[2][3]='90';await check();f.list[2][3]='94';
 f.body.result.list.pop();await check();
});
test('no additional request when the first bar stays inside the plan',async()=>{
 const f=await fixture();f.source.bars=[bar(f.end,100,101,99,100)];
 assert.equal((await f.run()).state.status,'ACTIVE');assert.equal(f.readCount(),0);
});

test('split plans catch stops inside the entry bar even after a recovery, with no earlier wick counted',async()=>{
 const f=await fixture(true);
 assert.equal(f.plan.management.kind,'TP1_THEN_RUNNER');
 assert.equal((await f.run()).state.status,'ACTIVE');
 f.list[2][3]='94';
 const result=await f.run();
 assert.equal(result.state.closeReason,'SL');
 assert.deepEqual(result.events.map(e=>e.type),['SL']);
 f.list[2][2]='111';
 assert.equal((await f.run()).state.closeReason,'SL');
});
test('split plans track the runner in minute order and never replace a verified first target with a later original stop',async()=>{
 const f=await fixture(true);
 f.list[2][2]='105';f.list[2][4]='104';
 f.list[3][2]='111';f.list[3][3]='102';f.list[3][1]='104';f.list[3][4]='104';
 f.list[4][3]='94';
 assert.deepEqual((await f.run()).events.map(e=>e.type),['TP1','TP2']);
 f.list[3][3]='94';
 assert.deepEqual((await f.run()).events.map(e=>e.type),['TP1','BREAK_EVEN']);
 f.list[3][3]='102';f.list[2][4]='99';
 assert.deepEqual((await f.run()).events.map(e=>e.type),['TP1','BREAK_EVEN']);
});
