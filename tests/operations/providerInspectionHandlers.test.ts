import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {resolveReadOnlyProviderCredential} from '../../supabase/functions/_shared/provider-read-only-credentials.ts';
import {providerReadFinancials} from '../../supabase/functions/_shared/provider-read-financials.ts';
import {collectBybitPages} from '../../supabase/functions/_shared/bybit-managed-protection.ts';
import {admitProviderPositions} from '../../supabase/functions/_shared/provider-snapshot-admission.ts';
import {bybitNativeProtectionProof} from '../../supabase/functions/_shared/bybit-native-protection-proof.ts';
import {runtimeProofPayload,validateRuntimeProofAccount} from '../../supabase/functions/_shared/runtime-proof-routing.ts';

const takeFunction=(source:string,name:string)=>{
 const start=source.indexOf(`async function ${name}(`);assert.ok(start>=0);
 const next=source.slice(start+1).search(/\n(?:async )?function /);assert.ok(next>=0);
 return source.slice(start,start+1+next);
};

for(const provider of ['binance','bybit'] as const)test(`actual ${provider} handler permits disabled exact-account GET proof and rejects missing/wrong pins or unauthenticated requests`,async()=>{
 const endpoint=provider==='bybit'?'bybit-demo-execution':'binance-testnet-execution';
 const source=await readFile(`supabase/functions/${endpoint}/index.ts`,'utf8');
 const prefix=provider==='binance'?['requireAdminOrInternal','proveProviderReadOnly','tradeManagementAction'].map(name=>takeFunction(source,name)).join('\n'):'';
 const compiled=await transform(prefix+'\n'+source.slice(source.indexOf('Deno.serve(')),{loader:'ts',target:'es2022'});
 const environment=provider==='bybit'?'demo':'testnet',scope=`customer:${provider}:native:instance`;
 const body={action:`prove_${provider}_trade_management`,customer_id:'customer',account_id:'native',environment,execution_instance_id:'instance',credential_ref:'vault-ref',execution_scope_key:scope};
 let authorized=true,rpcCalls=0,providerReads=0,handler:any;
 const db={from(){throw Error('PROOF_DATABASE_MUTATION_OR_FALLBACK_FORBIDDEN')},rpc:async(name:string,args:any)=>{
  rpcCalls++;assert.equal(name,'inspect_execution_account_credentials');
  const exact=args.p_customer_id==='customer'&&args.p_provider===provider&&args.p_account_id==='native'&&args.p_environment===environment&&args.p_execution_instance_id==='instance'&&args.p_credential_ref==='vault-ref'&&args.p_execution_scope_key===scope;
  return exact?{data:[{api_key:'fixture',api_secret:'fixture'}],error:null}:{data:null,error:{message:'INSPECTION_ACCOUNT_SCOPE_REQUIRED'}};
 }};
 runInNewContext(compiled.code,{
  Deno:{env:{get:()=>undefined},serve:(fn:any)=>{handler=fn}},Response,Request,URL,Error,
  corsHeaders:{},headers:{},readEnv:()=>undefined,createClient:()=>db,authorizeInternalOrAdmin:async()=>authorized?{ok:true}:{ok:false,status:401,error:'Unauthorized'},
  resolveReadOnlyProviderCredential,providerReadFinancials,collectBybitPages,admitProviderPositions,bybitNativeProtectionProof,
  retiredLegacyExecutionAction:()=>null,bybitExecutionEnvironment:()=>environment,resolveBybitEnvironment:()=>environment,resolveBybitBaseUrl:()=> 'https://api-demo.bybit.com',
  PAIR_B_DIAGNOSTIC_ACTION:'diagnose_bybit_demo_pair_b',BybitReadError:class extends Error{},OperatorCredentialResolutionError:class extends Error{},
  serverClock:async()=>({delta:0}),credentialMetadata:async()=>({source:'explicit_account'}),withEdgeProviderCredential:async(credential:any,fn:any)=>{assert.equal(credential.canonicalLiveAuthorized,undefined);return fn();},
  fetchProviderExposure:async()=>{providerReads++;return {wallet_reachable:true,positions:[],open_orders:[],error:null};},activeExposurePositions:(_name:any,positions:any)=>positions,
  binanceRequest:async(method:string,path:string)=>{assert.equal(method,'GET');assert.equal(path,'/fapi/v2/account');providerReads++;return {multiAssetsMargin:false,totalWalletBalance:'100',totalMarginBalance:'100',totalUnrealizedProfit:'0',totalInitialMargin:'0',totalMaintMargin:'0',availableBalance:'100'};},
  signedGet:async(input:any)=>{providerReads++;if(input.path.endsWith('wallet-balance'))return {list:[{coin:[],totalWalletBalance:'100',totalEquity:'100',totalPerpUPL:'0',totalInitialMargin:'0',totalMaintenanceMargin:'0',totalAvailableBalance:'100'}]};return {list:[]};},
 });
 const invoke=async(payload:any)=>{const response=await handler(new Request(`https://project.supabase.co/functions/v1/${endpoint}`,{method:'POST',body:JSON.stringify(payload)}));return {response,data:await response.json()};};
 const good=await invoke(body);assert.equal(good.data.success,true,JSON.stringify(good.data));assert.equal(good.data.read_only,true);assert.equal(good.data.mutations_attempted,0);assert.equal(good.data.financials.balance,100);assert.equal(rpcCalls,1);assert.ok(providerReads>0);
 for(const changed of [{credential_ref:'rotated'},{environment:environment==='demo'?'live':'demo'},{execution_scope_key:'wrong'},{execution_instance_id:undefined}]){
  const before=providerReads;const bad=await invoke({...body,...changed});assert.equal(bad.data.success,false);assert.equal(providerReads,before,'failed pins must prevent provider reads');
 }
 authorized=false;const beforeRpc=rpcCalls,beforeReads=providerReads;const denied=await invoke(body);assert.equal(denied.response.status,401);assert.equal(rpcCalls,beforeRpc);assert.equal(providerReads,beforeReads);
});

test('actual admin proof selector requires one explicit customer/provider/account and forwards exact disabled identity',async()=>{
 const source=await readFile('supabase/functions/admin-operator-action/index.ts','utf8');
 const compiled=await transform(takeFunction(source,'resolveRuntimeProofAccount'),{loader:'ts',target:'es2022'});
 const filters:any[]=[],account={customer_id:'customer',account_id:'native',provider:'bybit',environment:'demo',execution_instance_id:'instance',credential_ref:'vault-ref',enabled:false,is_operational:false,execution_enabled:false};
 let rows:any[]=[account],queries=0;
 const db={from(){queries++;const q:any={select:()=>q,eq:(key:string,value:unknown)=>{filters.push([key,value]);return q;},limit:async()=>({data:rows,error:null})};return q;}};
 const select=runInNewContext(compiled.code+'\nresolveRuntimeProofAccount',{RUNTIME_PROOF_TARGETS:{bybit:{environment:'demo'}},RUNTIME_PROOF_ACCOUNT_COLUMNS:'identity',validateRuntimeProofAccount});
 await assert.rejects(select(db,'bybit',{},false),/RUNTIME_PROOF_ACCOUNT_SELECTION_REQUIRED/);assert.equal(queries,0);
 const selected=await select(db,'bybit',{customerId:'customer',accountId:'native'},true);
 assert.equal(selected.enabled,false);const pins=runtimeProofPayload(selected,'bybit');assert.equal(pins.credential_ref,'vault-ref');assert.equal(pins.execution_scope_key,'customer:bybit:native:instance');
 assert.deepEqual(filters,[['provider','bybit'],['environment','demo'],['customer_id','customer'],['account_id','native']]);
 rows=[account,account];await assert.rejects(select(db,'bybit',{customerId:'customer',accountId:'native'},true),/RUNTIME_PROOF_ACCOUNT_SELECTION_REQUIRED/);
});
