import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyBybitCertifiedConfiguration} from '../../supabase/functions/_shared/bybit-certified-configuration.ts';

type Params=Record<string,string|number|boolean>;
type Call={method:'GET'|'POST';path:string;params:Params};
const payload={category:'linear',symbol:'BTCUSDT',requiredMarginMode:'CROSS',requiredLeverage:'5'};
const flat=(leverage='20')=>({symbol:'BTCUSDT',positionIdx:0,size:'0',leverage});
const page=(list:Record<string,unknown>[],nextPageCursor='',at=Date.now())=>({list,nextPageCursor,_bybit_response_time:at});

test('Bybit leverage configuration uses the setting endpoint and confirms the source before any order can follow',async()=>{
 let leverage='20';const calls:Call[]=[];
 const request=async(method:Call['method'],path:string,params:Params)=>{
  calls.push({method,path,params});
  if(path==='/v5/position/set-leverage'){leverage=String(params.buyLeverage);assert.equal(params.sellLeverage,'5');return {}};
  return page([flat(leverage)]);
 };
 await applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,request);
 assert.deepEqual(calls.map(c=>c.path),['/v5/position/list','/v5/position/set-leverage','/v5/position/list']);
 assert.equal(calls.some(c=>c.path.includes('order')),false);
});

test('Bybit preconfigured checks reject different margin/leverage or an actual non-flat position without changing configuration',async()=>{
 await applyBybitCertifiedConfiguration('VERIFY_PRECONFIGURED_MARGIN_MODE',payload,async()=>({marginMode:'REGULAR_MARGIN'}));
 await assert.rejects(applyBybitCertifiedConfiguration('SET_MARGIN_MODE',payload,async()=>({marginMode:'ISOLATED_MARGIN'})),/OWNER_CONFIGURATION/);
 const calls:Call[]=[];
 const request=async(method:Call['method'],path:string,params:Params)=>{calls.push({method,path,params});return page([flat()])};
 await assert.rejects(applyBybitCertifiedConfiguration('VERIFY_PRECONFIGURED_LEVERAGE',payload,request),/LEVERAGE_MISMATCH/);
 await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
  calls.push({method,path,params});return page([{...flat(),size:'1',side:'Buy',avgPrice:'100',markPrice:'101'}]);
 }),/FLAT_ONE_WAY/);
 assert.equal(calls.every(c=>c.method==='GET'),true);
});

test('Bybit consumes repeated flat boundary pages before setting leverage and again before confirming it',async()=>{
 let leverage='20';const calls:Call[]=[];
 const request=async(method:Call['method'],path:string,params:Params)=>{
  calls.push({method,path,params});
  if(method==='POST'){
   assert.equal(calls.length,3);assert.equal(path,'/v5/position/set-leverage');
   assert.deepEqual(params,{category:'linear',symbol:'BTCUSDT',buyLeverage:'5',sellLeverage:'5'});
   leverage='5';return {};
  }
  assert.equal(path,'/v5/position/list');assert.equal(params.category,'linear');assert.equal(params.symbol,'BTCUSDT');
  if(!params.cursor)return page([{...flat(leverage),markPrice:'100',curRealisedPnl:'1'}],`after-${leverage}`);
  assert.equal(params.cursor,`after-${leverage}`);
  return page([{...flat(leverage),markPrice:'101',curRealisedPnl:'2'}]);
 };
 await applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,request);
 assert.deepEqual(calls.map(c=>[c.method,c.params.cursor??null]),[['GET',null],['GET','after-20'],['POST',null],['GET',null],['GET','after-5']]);
});

test('Bybit already-correct leverage remains a no-op only after the complete position snapshot',async()=>{
 for(const operation of ['SET_LEVERAGE','VERIFY_PRECONFIGURED_LEVERAGE']){
  const calls:Call[]=[];
  await applyBybitCertifiedConfiguration(operation,payload,async(method,path,params)=>{
   calls.push({method,path,params});assert.equal(method,'GET');
   return page([flat('5')],params.cursor?'':'next');
  });
  assert.equal(calls.length,2);assert.equal(calls[1].params.cursor,'next');
 }
});

test('Bybit hidden-page identity, hedge, active-size or leverage conflicts prevent any SET_LEVERAGE',async()=>{
 const cases:[Record<string,unknown>,RegExp][]=[
  [{...flat(),symbol:'ETHUSDT'},/POSITION_SYMBOL_MISMATCH/],
  [{...flat(),positionIdx:1},/ONE_WAY_POSITION_REQUIRED/],
  [{...flat(),size:'0.02',side:'Buy',avgPrice:'100',markPrice:'101'},/POSITION_BOUNDARY_CONFLICT/],
  [{...flat(),leverage:'10'},/POSITION_BOUNDARY_CONFLICT/],
 ];
 for(const [hidden,reason] of cases){
  const calls:Call[]=[];
  await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
   calls.push({method,path,params});return params.cursor?page([hidden]):page([flat()],'next');
  }),reason);
  assert.equal(calls.length,2);assert.equal(calls.every(c=>c.method==='GET'),true);
 }
 const calls:Call[]=[];
 await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
  calls.push({method,path,params});return page([flat(),flat()]);
 }),/POSITION_DUPLICATE_IN_PAGE/);
 assert.equal(calls.every(c=>c.method==='GET'),true);
});

test('Bybit incomplete, repeated, over-limit or stale position pages never authorize configuration',async()=>{
 const scenarios:{name:string;read:(index:number)=>Record<string,unknown>;reason:RegExp;reads:number}[]=[
  {name:'repeated cursor',read:()=>page([flat()],'repeat'),reason:/CURSOR_REPEATED/,reads:2},
  {name:'page limit',read:index=>page([flat()],`next-${index}`),reason:/SNAPSHOT_PAGE_LIMIT/,reads:5},
  {name:'missing list',read:index=>index===1?page([flat()],'next'):{_bybit_response_time:Date.now()},reason:/SNAPSHOT_MALFORMED/,reads:2},
  {name:'stale hidden page',read:index=>index===1?page([flat()],'next'):page([flat()],'',Date.now()-16000),reason:/POSITION_RESPONSE_STALE/,reads:2},
  {name:'future page',read:()=>page([flat()],'',Date.now()+5000),reason:/POSITION_RESPONSE_STALE/,reads:1},
 ];
 for(const scenario of scenarios){
  const calls:Call[]=[];
  await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
   calls.push({method,path,params});return scenario.read(calls.length);
  }),scenario.reason,scenario.name);
  assert.equal(calls.length,scenario.reads,scenario.name);assert.equal(calls.every(c=>c.method==='GET'),true,scenario.name);
 }
});

test('Bybit unknown configuration response is reconciled from complete native pages without resubmission',async()=>{
 let leverage='20';const calls:Call[]=[];
 await applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
  calls.push({method,path,params});
  if(method==='POST'){leverage='5';throw Error('response lost')}
  return page([flat(leverage)],params.cursor?'':'next');
 });
 assert.equal(calls.filter(c=>c.method==='POST').length,1);
 assert.equal(calls.filter(c=>c.method==='GET').length,4);
});

test('Bybit does not acknowledge a leverage change when its subsequent position page is ambiguous',async()=>{
 let submitted=false;const calls:Call[]=[];
 await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',payload,async(method,path,params)=>{
  calls.push({method,path,params});
  if(method==='POST'){submitted=true;return {}};
  if(!submitted)return page([flat()]);
  return params.cursor?page([flat('10')]):page([flat('5')],'after');
 }),/POSITION_BOUNDARY_CONFLICT/);
 assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET','GET']);
});

const demoGrid={minimumLeverage:1,leverageStep:0.01,maximumLeverage:20};
const fractional={...payload,requiredLeverage:String(1+253*0.01)};

test('approved Bybit demo uses the exact decimal leverage step and checks native readback',async()=>{
 assert.equal(fractional.requiredLeverage,'3.5300000000000002');
 let current='20';const calls:Call[]=[];
 const request=async(method:Call['method'],path:string,params:Params)=>{
  calls.push({method,path,params});
  if(method==='POST'){current='3.53';return {}}
  return page([flat(current)]);
 };
 await applyBybitCertifiedConfiguration('SET_LEVERAGE',fractional,request,true,demoGrid);
 assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET']);
 assert.deepEqual(calls[1].params,{category:'linear',symbol:'BTCUSDT',buyLeverage:'3.53',sellLeverage:'3.53'});
 await applyBybitCertifiedConfiguration('SET_LEVERAGE',fractional,request,true,demoGrid);
 await applyBybitCertifiedConfiguration('VERIFY_PRECONFIGURED_LEVERAGE',fractional,request,true,demoGrid);
 assert.deepEqual(calls.slice(3).map(c=>c.method),['GET','GET']);
});

test('demo rejects off-grid or out-of-bounds leverage before a write and never rounds a native mismatch',async()=>{
 let writes=0;
 const request=async(method:Call['method'])=>{
  if(method==='POST'){writes++;return {}}
  return page([flat('3.54')]);
 };
 for(const requiredLeverage of ['3.531','3.5300001','20.01','0.99']){
  await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',{...payload,requiredLeverage},request,true,demoGrid),/LEVERAGE_GRID/);
 }
 for(const grid of [null,{...demoGrid,leverageStep:0},{...demoGrid,leverageStep:0.1},{...demoGrid,maximumLeverage:3.52}]){
  await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',fractional,request,true,grid),/LEVERAGE_GRID/);
 }
 assert.equal(writes,0);
 await assert.rejects(applyBybitCertifiedConfiguration('SET_LEVERAGE',fractional,request,true,demoGrid),/LEVERAGE_NOT_CONFIRMED/);
 assert.equal(writes,1);
 await assert.rejects(applyBybitCertifiedConfiguration('VERIFY_PRECONFIGURED_LEVERAGE',fractional,async()=>page([flat('3.53')]),false,demoGrid),/LEVERAGE_MISMATCH/);
});
