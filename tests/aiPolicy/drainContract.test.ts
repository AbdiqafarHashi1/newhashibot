import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import ts from 'typescript';

async function actualDrainCallback(endpoint:string){
 const path=`supabase/functions/${endpoint}/index.ts`,source=await readFile(path,'utf8');
 const file=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),callbacks:string[]=[];
 const visit=(node:ts.Node)=>{
  if(ts.isPropertyAssignment(node)&&node.name.getText(file)==='drain'&&ts.isArrowFunction(node.initializer)&&node.initializer.getText(file).includes('drain_ai'))callbacks.push(node.initializer.getText(file));
  ts.forEachChild(node,visit);
 };
 visit(file);assert.ok(callbacks.length>=1,`${endpoint} must expose an inline AI drain`);
 return Promise.all(callbacks.map(async callback=>(await transform(`const drain=${callback};`,{loader:'ts',target:'es2022'})).code));
}

test('actual AI scanner and watcher drains satisfy the strict authorization HTTP contract and retain the server batch limit',async()=>{
 const source=await readFile('supabase/functions/account-signal-authorization/index.ts','utf8');
 const compiled=await transform(source.slice(source.indexOf('const headers=')),{loader:'ts',target:'es2022'});
 let handler!: (request:Request)=>Promise<Response>;
 const limits:number[]=[],sent:unknown[]=[];let dispatches=0,legacyCalls=0;
 const forbidden=()=>{legacyCalls++;throw Error('LEGACY_DRAIN_FORBIDDEN');};
 runInNewContext(compiled.code,{
  Deno:{env:{get:(name:string)=>name==='CELL47_NATIVE_ENABLED'?'true':'fixture'},serve:(fn:typeof handler)=>{handler=fn;}},
  Response,Request,Error,createClient:()=>({}),authorizeInternalOrAdmin:async()=>({ok:true,method:'service_role'}),
  drainProductionAccountAuthorizations:async(_db:unknown,limit:number)=>{limits.push(limit);return [];},
  drainAccountDispatch:async()=>{dispatches++;return [];},
  enqueueOwnerForexPhase3Trials:forbidden,enqueueOwnerPersonalTrials:forbidden,drainOwnerPersonalTrials:forbidden,
  publishCell47MarketBatch:forbidden,enqueueCustomPropDemo:forbidden,drainCell47Accounts:forbidden,
 });
 const invoke=(body:unknown)=>handler(new Request('https://fixture.test/functions/v1/account-signal-authorization',{method:'POST',body:JSON.stringify(body)}));
 for(const limit of [10,25]){
  const rejected=await invoke({action:'drain_ai',limit});
  assert.equal(rejected.status,409);assert.equal((await rejected.json()).reason,'CANONICAL_IDENTIFIERS_ONLY');
 }
 assert.deepEqual(limits,[]);assert.equal(dispatches,0);
 const deliver=async(body:unknown)=>{sent.push(JSON.parse(JSON.stringify(body)));return invoke(body);};
 for(const endpoint of ['market-scanner','conditional-watch']){
  for(const code of await actualDrainCallback(endpoint)){
  const drain=runInNewContext(code+'\ndrain',{
   Deno:{env:{get:(name:string)=>name==='SUPABASE_URL'?'https://fixture.test':'fixture'}},AbortSignal,Error,
   supabase:{functions:{invoke:async(name:string,{body}:{body:unknown})=>{
    assert.equal(name,'account-signal-authorization');const response=await deliver(body),data=await response.json();
    return {data,error:response.ok?null:data};
   }}},
   fetch:async(url:string,init:RequestInit)=>{
    assert.equal(url,'https://fixture.test/functions/v1/account-signal-authorization');assert.equal(init.method,'POST');
    return deliver(JSON.parse(String(init.body)));
   },
  }) as ()=>Promise<void>;
  await assert.doesNotReject(drain,endpoint);
  }
 }
 assert.equal(sent.length,3);assert(sent.every(body=>JSON.stringify(body)===JSON.stringify({action:'drain_ai'})));
 assert.deepEqual(limits,[25,25,25]);assert.equal(dispatches,3);assert.equal(legacyCalls,0);
});
