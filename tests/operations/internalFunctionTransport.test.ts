import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {authorizeInternalOrAdmin} from '../../supabase/functions/_shared/internal-auth.ts';
import {internalFunctionHeaders} from '../../supabase/functions/_shared/internal-function-headers.ts';
import {refreshConfirmedEntryProvider} from '../../supabase/functions/_shared/confirmed-entry-provider-refresh.ts';

const serviceKey='sb_secret_transport_fixture_only',internalSecret='synthetic-internal-transport-fixture';
const priorDeno=(globalThis as any).Deno;
before(()=>{(globalThis as any).Deno={env:{get:(key:string)=>({SUPABASE_SERVICE_ROLE_KEY:serviceKey,HASHIBOT_INTERNAL_SECRET:internalSecret} as Record<string,string>)[key]}};});
after(()=>{if(priorDeno===undefined)delete (globalThis as any).Deno;else (globalThis as any).Deno=priorDeno;});

function transport(observe?:(body:any)=>void){
 const requests:{status:number;bearer:boolean;body:any}[]=[];
 const client=createClient('https://fixture.supabase.co',serviceKey,{
  auth:{persistSession:false,autoRefreshToken:false},
  global:{fetch:async(input,init)=>{
   const request=new Request(input,init),body=await request.json();
   const auth=await authorizeInternalOrAdmin(request,{} as any),status=auth.ok?200:auth.status;
   requests.push({status,bearer:request.headers.has('Authorization'),body});
   if(auth.ok)observe?.(body);
   return Response.json(auth.ok?{success:true}:{success:false,error:auth.error},{status});
  }},
 });
 return {client,requests};
}

test('actual SDK secret-key transport needs explicit internal auth while receiver validation stays closed',async()=>{
 const f=transport(),body={action:'drain_ai'};
 const bare=await f.client.functions.invoke('account-signal-authorization',{body});
 assert.ok(bare.error);assert.equal(f.requests[0].status,401);
 assert.equal(f.requests[0].bearer,false,'new-format SDK keys are apikey credentials, not an implicit bearer');
 const denied=await f.client.functions.invoke('account-signal-authorization',{headers:{'x-hashibot-internal-secret':'incorrect'},body});
 assert.ok(denied.error);assert.equal(f.requests[1].status,401);
 const accepted=await f.client.functions.invoke('account-signal-authorization',{headers:internalFunctionHeaders(),body});
 assert.equal(accepted.error,null);assert.equal(accepted.data.success,true);assert.equal(f.requests[2].status,200);
 assert.deepEqual(f.requests.map(r=>r.body),[body,body,body],'authentication does not widen the strict drain payload');
});

test('actual scoped refresh crosses the SDK auth boundary and still requires fresh durable same-account proof',async()=>{
 const now=Date.parse('2026-12-19T01:45:00Z');
 const account={id:'account',customer_id:'owner',provider:'BYBIT',environment:'demo'};
 const row={account_id:'native-account',provider:'bybit',environment:'demo',provider_health:'healthy',last_synchronized_at:new Date(now-21000).toISOString()};
 let persist=false;
 const f=transport(body=>{
  assert.deepEqual(body,{source:'confirmed_entry_refresh',customer_id:'owner',account_id:'native-account'});
  if(persist)row.last_synchronized_at=new Date(now).toISOString();
 });
 const db={functions:f.client.functions,from(table:string){
  assert.equal(table,'connected_execution_accounts');const filters:Record<string,string>={};
  const query={select:()=>query,eq:(key:string,value:string)=>{filters[key]=value;return query;},single:async()=>{
   assert.deepEqual(filters,{id:account.id,customer_id:account.customer_id});return {data:{...row},error:null};
  }};return query;
 }};
 await assert.rejects(refreshConfirmedEntryProvider(db,account,()=>now),/SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE/);
 persist=true;await refreshConfirmedEntryProvider(db,account,()=>now);
 assert.deepEqual(f.requests.map(r=>r.status),[200,200]);
 await refreshConfirmedEntryProvider(db,account,()=>now);assert.equal(f.requests.length,2,'fresh proof avoids another monitor call');
});

test('outbound auth uses the receiver-supported primary or legacy internal secret and fails closed if neither exists',()=>{
 const environment=(values:Record<string,string>)=>(key:string)=>values[key];
 assert.deepEqual(internalFunctionHeaders(environment({HASHIBOT_INTERNAL_SECRET:'primary',INTERNAL_FUNCTION_SECRET:'legacy'})),{'x-hashibot-internal-secret':'primary'});
 assert.deepEqual(internalFunctionHeaders(environment({HASHIBOT_INTERNAL_SECRET:'',INTERNAL_FUNCTION_SECRET:'legacy'})),{'x-hashibot-internal-secret':'legacy'});
 assert.throws(()=>internalFunctionHeaders(environment({SUPABASE_ANON_KEY:'public-only',HASHIBOT_CRON_TOKEN:'unrelated'})),/INTERNAL_FUNCTION_AUTH_REQUIRED/);
});
