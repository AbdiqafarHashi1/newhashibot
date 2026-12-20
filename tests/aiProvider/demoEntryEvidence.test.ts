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

for(const [provider,environment] of [['bybit','demo'],['binance','testnet']]){
 test(provider+' owner burst requires a provider snapshot after the last sent job',async()=>{
  const account={id:'demo',customer_id:'owner',provider,environment,account_mode:'PERSONAL',
   provider_account_identity:'native',policy_version:'v',policy_overrides:{ai_execution:{version:1}}};
  const scope={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:provider.toUpperCase(),
   environment:environment.toUpperCase(),accountId:'demo',customerId:'owner',approvedBy:'owner',
   providerAccountIdentity:'native',accountPolicyVersion:'v',aiSourceVersion:1,
   approvedAt:new Date(now-30000).toISOString(),reference:'test'};
  const iso=(age:number)=>new Date(now-age).toISOString();
  let observed=iso(8000),sent=iso(3000),refreshes=0,lookups=0,offline=false;
  const db={rpc:async()=>({data:{state:'READY',proof:{observed_at:observed}}}),from:(table:string)=>{
   assert.equal(table,'account_signal_authorization_jobs');lookups++;
   const filters:Record<string,string>={};
   return {
    select(s:string){assert.equal(s,'updated_at');return this;},
    eq(key:string,value:string){filters[key]=value;return this;},
    gte(key:string,value:string){assert.equal(key,'updated_at');assert.equal(value,observed);return this;},
    limit(n:number){
     assert.equal(n,1);
     assert.deepEqual(filters,{customer_id:'owner',execution_account_id:'demo',state:'RECORDED',dispatch_state:'SENT'});
     return offline?{error:true}:{data:sent>=observed?[{updated_at:sent}]:[]};
    }
   };
  }};
  const refresh=async(client:any,a:any,_clock?:()=>number,force?:boolean)=>{
   assert.equal(client,db);assert.equal(a,account);assert.equal(force,true);
   refreshes++;observed=iso(1000);
  };
  const read=()=>currentEntryTracking(db,account,scope,refresh);
  await currentEntryTracking(db,account,undefined,refresh);
  assert.equal(lookups,0);assert.equal(refreshes,0);
  assert.equal((await read()).data.proof.observed_at,iso(1000));
  assert.equal(lookups,2);assert.equal(refreshes,1);
  await read();assert.equal(refreshes,1);
  sent=observed; // Same or still older proof must not reach a decision.
  await assert.rejects(read(),/POST_DISPATCH_OBSERVATION_REQUIRED/);
  assert.equal(refreshes,2);
  offline=true;
  await assert.rejects(read(),/DISPATCH_HISTORY_REQUIRED/);
  assert.equal(refreshes,2);
  await assert.rejects(currentEntryTracking(db,account,{...scope,accountId:'foreign'},refresh),/SCOPE_REQUIRED/);
 });
}
