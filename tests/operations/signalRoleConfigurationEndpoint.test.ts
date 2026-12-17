import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';

test('the actual role endpoint resumes only an explicitly approved role with current prices and administrator authority',async()=>{
 const g=globalThis as any,previous={Deno:g.Deno,client:g.__signalRoleClient};
 let handler:any,currentPrices=true;
 const writes:Record<string,unknown>[]=[];
 try{
  const client={auth:{getUser:async(token:string)=>({data:{user:token==='anonymous'?null:{id:token,email_confirmed_at:'2026-12-16T00:00:00Z'}}})},from(table:string){
   let actor='',write:Record<string,unknown>|undefined;
   const result=()=>({error:null,data:table==='hashibot_profiles'?{role:actor==='owner'?'admin':'user'}:table==='phase_o_agent_configurations'?{provider:'openai',model:'routine-test',analysis_model:'analysis-test',timeout_ms:25000}:table==='ai_generation_model_prices'&&currentPrices?[{model:'routine-test'},{model:'analysis-test'}]:[]});
   const query:any={select:()=>query,eq:(key:string,value:string)=>{if(key==='id')actor=value;return query;},in:()=>query,gt:()=>query,single:async()=>result(),maybeSingle:async()=>result(),update:(value:Record<string,unknown>)=>{write=value;return query;},then:(resolve:any)=>{if(write)writes.push(write);return Promise.resolve(result()).then(resolve)}};
   return query;
  }};
  g.__signalRoleClient=client;
  g.Deno={env:{get:(key:string)=>key==='SUPABASE_URL'?'https://fixture.supabase.co':key==='SUPABASE_SERVICE_ROLE_KEY'?'offline-test-service':undefined},serve:(fn:any)=>{handler=fn}};
  await mkdir('.tmp/signal-role-http',{recursive:true});
  await build({entryPoints:['supabase/functions/phase-o-agents/index.ts'],outfile:'.tmp/signal-role-http/handler.mjs',bundle:true,platform:'node',format:'esm',logLevel:'silent',plugins:[{name:'offline-client',setup(builder){
   builder.onResolve({filter:/^(npm:|jsr:)/},args=>({path:args.path,namespace:'offline'}));
   builder.onLoad({filter:/.*/,namespace:'offline'},args=>({contents:args.path.startsWith('jsr:')?'export {};':'export const createClient=()=>globalThis.__signalRoleClient;',loader:'js'}));
  }}]});
  await import('../../.tmp/signal-role-http/handler.mjs' as string);
  const payload={action:'SAVE_CONFIG',role:'CONTENT_PROOF',enabled:true,provider:'openai',model:'routine-test',analysis_model:'analysis-test',timeout_ms:25000,languages:['en'],permitted_tasks:['MARKET_CONTEXT'],content_mix:{MARKET_CONTEXT:1},monthly_budget_units:40000000};
  const call=async(actor:string,extra:Record<string,unknown>={})=>{
   const response=await handler(new Request('https://fixture.supabase.co/functions/v1/phase-o-agents',{method:'POST',headers:{authorization:`Bearer ${actor}`,'content-type':'application/json'},body:JSON.stringify({...payload,...extra})}));
   return {status:response.status,body:await response.json()};
  };
  assert.equal((await call('anonymous',{resume_paused_role:true})).status,401);
  assert.equal((await call('customer',{resume_paused_role:true})).status,403);assert.equal(writes.length,0);
  assert.equal((await call('owner')).body.state,'SAVED');assert.equal(Object.hasOwn(writes.at(-1)!,'paused_at'),false);
  assert.equal((await call('owner',{resume_paused_role:true})).body.state,'SAVED');assert.equal(writes.at(-1)!.paused_at,null);
  currentPrices=false;const before=writes.length;
  assert.equal((await call('owner',{resume_paused_role:true})).body.error,'AI_MODEL_PRICE_UNCONFIGURED');assert.equal(writes.length,before);
  assert.equal((await call('owner',{enabled:false,resume_paused_role:true})).body.state,'SAVED');assert.equal(Object.hasOwn(writes.at(-1)!,'paused_at'),false);
 }finally{g.Deno=previous.Deno;g.__signalRoleClient=previous.client;}
});
