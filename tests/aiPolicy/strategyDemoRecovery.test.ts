import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bybitReadAttempts} from '../../supabase/functions/_shared/bybit-demo-read.ts';
import {monitorRequest} from '../../supabase/functions/_shared/monitor-transport.ts';
import {freshBybitResult} from '../../supabase/functions/_shared/bybit-account-observation.ts';
test('monitor re-signs an HTTP 200 server error on Demo only, including native snapshot endpoints',async()=>{
 for(const path of ['/v5/position/list','/v5/order/realtime','/v5/account/wallet-balance']){
  let signed=0,retries=0;
  const out=await monitorRequest('GET',path,async()=>({url:'https://api-demo.bybit.com'+path,headers:{attempt:String(++signed)}}),
   async(_url,init)=>Response.json({retCode:(init.headers as any).attempt==='1'?10016:0,result:{list:[]},time:123}),()=>{retries++});
  assert.equal(JSON.parse(out.text).retCode,0);assert.equal(signed,2);assert.equal(retries,1);
  assert.throws(()=>freshBybitResult(JSON.parse(out.text),20000),/STALE/);
 }
});
test('demo read recovery is bounded and leaves errors, throttling and writes intact',async()=>{
 for(const [method,env,code,expected] of [['GET','demo',10016,3],['GET','demo',10000,3],['POST','demo',10016,1],['GET','live',10016,1],['GET','demo',10006,1],['GET','demo',10004,1]] as const){
  let count=0,time=0;
  const result=await bybitReadAttempts(method,env,8000,async budget=>{assert.equal(budget,8000-time);count++;return {response:new Response(),code}},async ms=>{time+=ms},()=>time);
  assert.equal(count,expected);assert.equal(result.code,code);
 }
 let attempts=0;
 await bybitReadAttempts('GET','demo',8000,async()=>{attempts++;return {response:new Response(null,{headers:{'retry-after':'3'}}),code:10016}});
 assert.equal(attempts,1);
});
test('monitor never retries a POST, a live application error, a credential rejection or a rate limit',async()=>{
 for(const [method,host,code] of [['POST','api-demo',10016],['GET','api',10016],['GET','api-demo',10006],['GET','api-demo',10005]] as const){
  let sent=0;
  const r=await monitorRequest(method,'/v5/order/realtime',async()=>({url:'https://'+host+'.bybit.com/v5/order/realtime',headers:{}}),async()=>{sent++;return Response.json({retCode:code})});
  assert.equal(sent,1);assert.equal(JSON.parse(r.text).retCode,code);
 }
});
