import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {monitorRequest, monitorIssue, safeMonitorDetail} from '../../supabase/functions/_shared/monitor-transport.ts';
import {freshBybitResult} from '../../supabase/functions/_shared/bybit-account-observation.ts';

const raw = 'error sending request from 10.0.0.1:5000 for https://example.invalid/fapi/v1/openOrders?timestamp=123&signature=private';
const prepared = async () => ({url:'https://example.invalid',headers:{}});
const redact = (value:unknown) => assert.doesNotMatch(JSON.stringify(value),/https?:|10\.0\.0\.1|private|signature=|timestamp=/i);
const snippet = async (provider:string, start:string, end:string) => {
  const source = await readFile('supabase/functions/'+provider+'-testnet-monitor/index.ts','utf8');
  const from = source.indexOf(start), to = source.indexOf(end,from);
  assert.ok(from>=0 && to>from);
  return (await transform(source.slice(from,to),{loader:'ts',target:'es2022'})).code;
};

for (const provider of ['binance','bybit']) test(provider+' monitor re-signs a failed GET and keeps native data checks',async()=>{
  const binance = provider==='binance';
  const code = binance ? await snippet(provider,'async function binanceRequest(', 'async function verifyCronOrService(')
    : await snippet(provider,'async function bybitRequest<','type SymbolFailureReason');
  const signed:string[]=[];
  const sign = async (_key:string, message:string) => { signed.push(message);return 'test'+signed.length; };
  const credential={apiKey:'fixture',apiSecret:'fixture'};
  const replies:any[]=[];
  const read = runInNewContext(code+(binance?'\nbinanceRequest':'\nbybitRequest'),{
    fetch:async()=>{throw Error('unexpected direct request')},
    URL,URLSearchParams,Error,binanceEnvironment:()=> 'testnet',bybitEnvironment:()=> 'demo',
    currentEdgeProviderCredential:()=>credential,bybitBaseUrl:()=> 'https://api-demo.bybit.com',
    stringifyParams:()=>'',hmacSha256:sign,hmacSha256Hex:sign,freshBybitResult,safeMonitorDetail,
    monitorRequest:(method:string,path:string,prepare:any)=>monitorRequest(method,path,prepare,async(url,init)=>{
      replies.push(binance?new URL(url).searchParams.get('signature'):(init.headers as any)['X-BAPI-SIGN']);
      if(replies.length===1) throw TypeError(raw);
      return Response.json(binance?[]:{retCode:0,result:{list:[]},time:Date.now()});
    }),
  });
  const result=await (binance?read('/fapi/v1/openOrders'):read(credential,'/v5/order/realtime'));
  assert.equal(signed.length,2);
  assert.notEqual(signed[0],signed[1]);
  assert.deepEqual(replies,['test1','test2']);
  assert.equal((binance?result:result.list).length,0);
});

test('read retry is bounded, redacted, and handles temporary HTTP failures',async()=>{
  let hits=0;
  await assert.rejects(monitorRequest('GET','/fapi/v1/openOrders',prepared,async()=>{
    hits++; throw new TypeError(raw);
  }), (error:Error)=>{redact(error.message);return error.message==='MONITOR_READ_FAILED_ORDERS';});
  assert.equal(hits,2);
  hits=0;
  const result = await monitorRequest('GET','/v5/position/list',prepared,async()=>{
    hits++;return new Response('body',{status:hits===1?503:200});
  });
  assert.equal(hits,2);
  assert.equal(result.res.status,200);
  assert.equal(result.text,'body');
});

test('no retries for mutations, signing errors, rate limits, retry directives or access failures',async()=>{
  for (const method of ['POST','DELETE','PUT']) {
    let hits=0;
    await assert.rejects(monitorRequest(method,'/fapi/v1/order',prepared,async()=>{
      hits++; throw TypeError(raw);
    }),/MONITOR_WRITE_OUTCOME_UNKNOWN/);
    assert.equal(hits,1);
  }
  for (const status of [400,401,403,418,429,503]) {
    let hits=0;
    await monitorRequest('GET','/v5/order/realtime',prepared,async()=>{
      hits++;return new Response('failure',{status,headers:status===503?{'Retry-After':'60'}:{}});
    });
    assert.equal(hits,1);
  }
  let preparedCount=0;
  await assert.rejects(monitorRequest('GET','/v5/order/realtime',async()=>{
    preparedCount++; throw Error('credential lookup timed out');
  }), /credential lookup/);
  assert.equal(preparedCount,1);
});

test('Bybit queues scoped Admin failures, escalates unsafe positions and sends exactly one recovery',async()=>{
  const code=await snippet('bybit','async function bybitMonitorNotice(', 'async function writeMonitorHeartbeat(');
  let previous:any=null,queueOK=true;
  const sent:any[]=[];
  const q:any={select:()=>q,eq:(key:string,value:string)=>{
    if(key==='execution_scope_key')assert.equal(value,'scope-a');return q;
  },in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:previous})};
  const notify=runInNewContext(code+'\nbybitMonitorNotice',{monitorIssue,routeTelegramEvent:async(_db:any,event:any)=>{
    if(queueOK) sent.push(event);return [{status:queueOK?'queued':'failed'}];
  }});
  const step=async(status:string,missing=0)=>{
    const result=await notify({from:()=>q},{environment:'demo',execution_scope_key:'scope-a',execution_instance_id:'instance'},
      {success:status==='healthy',run_id:'run'+sent.length,monitor_status:status,errors:[raw],protections_missing:missing,metadata:{}});
    if(status!=='rejected') previous=result.metadata??{};
  };
  await step('healthy');queueOK=false;await step('degraded');await step('healthy');
  assert.equal(sent.length,0);
  queueOK=true;await step('degraded');await step('degraded');await step('rejected');
  assert.equal(sent.length,1);assert.match(sent[0].text,/open orders/);
  await step('healthy',1);assert.match(sent[1].text,/CRITICAL/);
  queueOK=false;await step('healthy');queueOK=true;await step('healthy');await step('healthy');
  assert.equal(sent.length,3);assert.match(sent[2].text,/recovered/);
  for(const event of sent){redact(event);assert.equal(event.channels.join(','),'admin');}
});

test('Binance keeps links out of alerts and cooldown state, reports real recovery only after queuing',async()=>{
  const code=await snippet('binance','function monitorDisplayStatus(', 'function profitLockMode(');
  const sent:any[]=[];let state:any=null,queueOK=false;
  const q:any={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{latest_monitor_alert_state:state}}),
    update:(v:any)=>{state=v.latest_monitor_alert_state;return q;}};
  const notify=runInNewContext(code+'\nsendAdminMonitorAlert',{n:Number,monitorIssue,
    routeTelegramEvent:async(_db:any,event:any)=>{if(queueOK)sent.push(event);return [{status:queueOK?'queued':'failed'}];}});
  const stats={latest_monitor_error:raw,critical_errors:[raw],monitor_status:'critical_error',warnings:[],row_errors:[],
    reconciliation_summary:{},unsafe_positions:0,telegram_sent:0};
  const run=()=>notify({from:()=>q},stats);
  await run();assert.equal(state,null);queueOK=true;await run();redact(state);
  stats.latest_monitor_error=raw+'2';await run();assert.equal(sent.length,1);
  assert.match(sent[0].text,/open orders/);assert.doesNotMatch(sent[0].text,/positions: 0/);
  stats.unsafe_positions=1;await run();assert.match(sent[1].text,/protection/);
  Object.assign(stats,{monitor_status:'healthy',critical_errors:[],latest_monitor_error:'',unsafe_positions:0});
  await run();await run();assert.equal(sent.length,3);assert.match(sent[2].text,/recovered/);
  for(const event of sent){redact(event);assert.equal(event.channels.join(','),'admin');}
});
