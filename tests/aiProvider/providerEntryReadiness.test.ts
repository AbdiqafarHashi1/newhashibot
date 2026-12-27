import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeBinanceSampleSymbols} from '../../supabase/functions/_shared/binance-sample-config.ts';
import {verifiedBybitRead} from '../../supabase/functions/_shared/bybit-signed-settings.ts';
import {readBybitDemoPolicyInputs} from '../../supabase/functions/_shared/automatic-bybit-policy-evidence.ts';
import {applyBybitCertifiedConfiguration} from '../../supabase/functions/_shared/bybit-certified-configuration.ts';

test('a signed demo account-info response without body time verifies settings during both admission and dispatch',async()=>{
 const account={provider:'bybit',environment:'demo'},db={rpc:async()=>({data:[{api_key:'fixture',api_secret:'fixture'}]})};
 const s={symbol:'ETHUSDT',positionIdx:0,size:'0',side:'',leverage:'10'};
 const get:typeof fetch=async input=>{
  const url=new URL(String(input));assert.equal(url.hostname,'api-demo.bybit.com');
  return url.pathname==='/v5/account/info'
   ?Response.json({retCode:0,retMsg:'OK',result:{marginMode:'REGULAR_MARGIN',updatedTime:'0'}},{headers:{Date:new Date().toUTCString()}})
   :Response.json({retCode:0,time:Date.now(),result:{list:[s]}});
 };
 const fields=await readBybitDemoPolicyInputs(db,account,s.symbol,get);
 assert.equal(fields.accountInfo.marginMode,'REGULAR_MARGIN');
 await applyBybitCertifiedConfiguration('VERIFY_PRECONFIGURED_MARGIN_MODE',{symbol:s.symbol,category:'linear',requiredMarginMode:'CROSS'},async(method,path)=>{
  assert.equal(method,'GET');const t=Date.now(),r=await get('https://api-demo.bybit.com'+path);
  return verifiedBybitRead(path,'demo',await r.json(),r.headers,t);
 });
});
test('header clock never replaces a stale body or applies to live, books, positions or other data',()=>{
 const now=Date.now(),date=new Date(now).toUTCString(),headers=new Headers({date});
 const read=(p='/v5/account/info',env='demo',h=headers,fields={})=>verifiedBybitRead(p,env,{result:{marginMode:'REGULAR_MARGIN'},...fields},h,now-200,now);
 for(const p of ['/v5/position/list','/v5/order/realtime','/v5/account/wallet-balance','/v5/market/tickers'])assert.throws(()=>read(p),/STALE/);
 assert.throws(()=>read(undefined,'live'),/STALE/);
 for(const time of [null,0,now-15001,now+1001])assert.throws(()=>read(undefined,undefined,headers,{time}),/STALE/);
 for(const h of [new Headers(),new Headers({date:'invalid'}),new Headers({date,age:'3'}),new Headers({date:new Date(now-5000).toUTCString()}),new Headers({date:new Date(now+5000).toUTCString()})])
  assert.throws(()=>read(undefined,undefined,h),/CLOCK_REQUIRED/);
});

function fixture(){
 const row={symbol:'ETHUSDT',positionSide:'BOTH',positionAmt:'0.000',marginType:'cross',leverage:'0'};
 const proof:any={customer_id:'owner',environment:'testnet',provider:'binance',monitor_status:'healthy',observed_at:new Date().toISOString(),
  account_state:{native_reads:{orders:true,positions:true},account_initial_margin:0,flat_verified:true,multi_assets_margin:false,provider_account_currency:'USDT',provider_position_risk:[row]}};
 const g={eligible:true,configured:true,enabled:true,entriesRunning:true,mode:'SAMPLE_ALL_PUBLISHED'};
 const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>({data:[{source_symbol:'ETHUSDT'},{source_symbol:'ETHUSDT'}]})};
 const db={from:()=>q,rpc:async(name:string,p:any)=>{assert.equal(name,'admin_ai_demo_signal_mirror_status');assert.deepEqual(p,{p_actor:'owner',p_account:'demo'});return {data:g}}};
 const calls:string[]=[];let current='0',readback='1';
 const run=()=>initializeBinanceSampleSymbols(db,'demo',proof,async(path,params,method)=>{
  calls.push(method+' '+path);if(method==='GET')return [{...row,leverage:current}];
  assert.deepEqual(params,{symbol:row.symbol,leverage:1});current=readback;return {leverage:1};
 });
 return {proof,row,g,calls,run,hold:()=>{readback='0'},alreadySet:()=>{current='4'}};
}
test('only a separately approved flat testnet symbol at zero is initialized, with a mandatory exchange readback',async()=>{
 const f=fixture();await f.run();
 assert.deepEqual(f.calls,['GET /fapi/v2/positionRisk','POST /fapi/v1/leverage','GET /fapi/v2/positionRisk']);
 assert.equal(f.row.leverage,'0','never pretend an earlier snapshot has changed');
 const a=fixture();a.hold();await assert.rejects(a.run(),/UNVERIFIED/);
 const b=fixture();b.alreadySet();await b.run();assert.equal(b.calls.length,1);
});
test('customer, paused, live, non-flat, stale, missing and configured states cannot change leverage',async()=>{
 for(const patch of [{environment:'live'},{provider:'bybit'},{observed_at:'2001-01-01T00:00:00Z'},{monitor_status:'degraded'}]){
  const f=fixture();Object.assign(f.proof,patch);await f.run();assert.equal(f.calls.length,0);
 }
 for(const v of [{enabled:false},{eligible:false},{configured:false},{entriesRunning:false},{mode:'other'}]){
  const f=fixture();Object.assign(f.g,v);await f.run();assert.ok(!f.calls.some(c=>c.startsWith('POST')));
 }
 for(const v of [{leverage:''},{leverage:1},{leverage:null},{positionAmt:'0.2'},{positionSide:'LONG'},{positionAmt:null},{marginType:null}]){
  const f=fixture();Object.assign(f.row,v);await f.run();assert.equal(f.calls.length,0);
 }
 const f=fixture();f.proof.account_state.flat_verified=false;await f.run();assert.equal(f.calls.length,0);
});

test('owner gold setup requires the actual testnet contract, fresh flat proof, renewed scope and 5x readback',async()=>{
 for(const scenario of ['valid','live','paused','held','unlisted','wrongContract','alreadySet','readback','disabled']){
  const {proof,g,row}=fixture();row.symbol='XAUUSDT';
  if(scenario==='live')proof.environment='live';
  if(scenario==='held')row.positionAmt='0.1';
  if(scenario==='paused')g.entriesRunning=false;
  if(scenario==='alreadySet')row.leverage='3';
  const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>({data:[]}),
   maybeSingle:()=>({data:scenario==='disabled'?null:{source_symbol:row.symbol}})};
  const db={from:()=>q,rpc:async()=>({data:g})};
  let writes=0,reads=0;
  const run=()=>initializeBinanceSampleSymbols(db,'demo',proof,async(path,params,method)=>{
   assert.equal(params.symbol,row.symbol);
   if(method==='GET'){reads++;return [{...row,leverage:writes&&scenario!=='readback'?'5':'0'}];}
   assert.equal(path,'/fapi/v1/leverage');assert.equal(method,'POST');assert.equal(params.leverage,5);
   writes++;return {};
  },Date.now(),async(url,opts)=>{
   assert.equal(String(url),'https://demo-fapi.binance.com/fapi/v1/exchangeInfo');
   assert.equal(opts?.credentials,'omit');
   return Response.json({symbols:scenario==='unlisted'?[]:[{symbol:row.symbol,pair:row.symbol,status:'TRADING',baseAsset:'XAU',
    contractType:scenario==='wrongContract'?'PERPETUAL':'TRADIFI_PERPETUAL',underlyingType:'COMMODITY',marginAsset:'USDT',quoteAsset:'USDT',
    orderTypes:['MARKET','STOP_MARKET','TAKE_PROFIT_MARKET'],filters:[{filterType:'MARKET_LOT_SIZE',minQty:'0.001',maxQty:'60',stepSize:'0.001'},
    {filterType:'PRICE_FILTER',tickSize:'0.01'},{filterType:'MIN_NOTIONAL',notional:'5'}]}]});
  });
  if(['unlisted','wrongContract','readback'].includes(scenario))await assert.rejects(run(),/NOT_UNIQUE|NOT_TRADABLE|UNVERIFIED/);
  else await run();
  assert.equal(writes,['valid','readback'].includes(scenario)?1:0,scenario);
  if(writes)assert.equal(reads,2);
 }
});
