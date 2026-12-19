import test from 'node:test';
import assert from 'node:assert/strict';
import {currentEntryTracking,demoTakerCost} from '../../supabase/functions/_shared/demo-entry-evidence.ts';
import {readBybitPositionPages} from '../../supabase/functions/_shared/bybit-position-pages.ts';
import {createUsdtUsdConversionReader} from '../../supabase/functions/_shared/usdt-usd-conversion.ts';

const now=Date.now();
test('signed USDT taker history budgets both fees without treating maker, future or unrelated fills as evidence',()=>{
 const fill={execType:'Trade',symbol:'ETHUSDT',feeCurrency:'USDT',isMaker:false,execTime:String(now-60000),execFee:'0.01584902',execValue:'28.8164',feeRate:'0.00055'};
 const cost=(...list:unknown[])=>demoTakerCost({category:'linear',__observedTime:now,list},now);
 assert.equal(cost(fill).rate,.0006);
 assert.equal(cost(fill,{...fill,execValue:'100',execFee:'0.08',feeRate:'0.0008'}).rate,.0008);
 for(const patch of [{feeCurrency:'BTC'},{isMaker:true},{execTime:now+1},{execTime:now-8*86400000},{execFee:'0'},{symbol:'ETHUSDC'},{feeRate:'0.0001'}])
  assert.throws(()=>cost({...fill,...patch}),/BYBIT_DEMO/);
});

test('only the exact terminal Demo sentinel can follow an initialized one-way flat position',async()=>{
 const common={symbol:'BTCUSDT',positionIdx:0,size:'0',side:'',riskId:1,riskLimitValue:'300000',isReduceOnly:false};
 const real={...common,createdTime:'123',updatedTime:'456',positionStatus:'Normal',seq:99,markPrice:'48000',leverage:'100'};
 const sentinel={...common,createdTime:'',updatedTime:'',positionStatus:'',seq:-1,markPrice:'',avgPrice:'',leverage:'10'};
 const pages=(patch={},demo=true)=>readBybitPositionPages(async cursor=>({_bybit_response_time:now,list:[cursor?{...sentinel,...patch}:real],nextPageCursor:cursor?'':'next'}),{demo,oneWay:true,symbol:common.symbol,now:()=>now});
 assert.deepEqual((await pages()).list,[real]);
 await assert.rejects(pages({},false),/CONFLICT/);
 for(const patch of [{seq:1},{updatedTime:'123'},{stopLoss:'45000'},{isReduceOnly:true},{riskId:2},{size:'1',side:'Buy',markPrice:'10',avgPrice:'9'}])
  await assert.rejects(pages(patch),/CONFLICT/);
});

test('USDT retry must supply a genuinely fresh observed trade',async()=>{
 const trade=(age:number)=>Response.json({error:[],result:{USDTZUSD:[['0.9989','3',(now-age)/1000,'b','l','',37]]}});
 const read=createUsdtUsdConversionReader(async url=>trade(String(url).includes('since=')?4000:50000));
 await assert.rejects(read(now),/FRESH/);
 assert.equal((await read(now,true)).rate,.9989);
 await assert.rejects(createUsdtUsdConversionReader(async()=>trade(50000))(now,true),/FRESH/);
});

test('missing approval and continuity failures cannot force a monitor reset',async()=>{
 let calls=0;
 const db={rpc:async()=>{calls++;return {data:{state:'CURRENT_FINANCIAL_OBSERVATION_REQUIRED'}}}};
 await assert.rejects(currentEntryTracking(db,{},undefined),/FINANCIAL/);
 assert.equal(calls,1);
 await assert.rejects(currentEntryTracking({rpc:async()=>({data:{state:'CONTINUITY_GAP'}})},{},{}),/BASELINE_NOT_READY/);
});
