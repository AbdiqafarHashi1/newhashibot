import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {providerReadFinancials} from '../../supabase/functions/_shared/provider-read-financials.ts';
import {bybitNativeProtectionProof} from '../../supabase/functions/_shared/bybit-native-protection-proof.ts';
import {collectBybitPages} from '../../supabase/functions/_shared/bybit-managed-protection.ts';
import {admitProviderPositions} from '../../supabase/functions/_shared/provider-snapshot-admission.ts';
import {resolveReadOnlyProviderCredential} from '../../supabase/functions/_shared/provider-read-only-credentials.ts';

const observedAt='2026-12-16T04:00:00.000Z';
const binanceWallet={multiAssetsMargin:false,totalWalletBalance:'1000',totalMarginBalance:'997.5',totalUnrealizedProfit:'-2.5',totalInitialMargin:'25',totalMaintMargin:'2',availableBalance:'972.5',updateTime:Date.parse(observedAt)};
const bybitWallet={list:[{accountType:'UNIFIED',totalWalletBalance:'1000',totalEquity:'997.5',totalPerpUPL:'-2.5',totalInitialMargin:'25',totalMaintenanceMargin:'2',totalAvailableBalance:'972.5',coin:[{coin:'USDT',walletBalance:'500'}]}]};

test('signed wallet summaries preserve observed financial units, losses, zero margins and provider time',()=>{
 const binance=providerReadFinancials('binance',binanceWallet,observedAt);
 assert.equal(binance.availability,'COMPLETE');assert.equal(binance.balance,1000);assert.equal(binance.equity,997.5);
 assert.equal(binance.floating_pnl,-2.5);assert.equal(binance.initial_margin,25);assert.equal(binance.available_balance,972.5);
 assert.equal(binance.currency,'USDT');assert.equal(binance.provider_updated_at,observedAt);assert.equal(binance.observed_at,observedAt);
 assert.equal(providerReadFinancials('binance',{...binanceWallet,multiAssetsMargin:true},observedAt).currency,'USD');
 const bybit=providerReadFinancials('bybit',bybitWallet,observedAt);
 assert.equal(bybit.balance,1000);assert.equal(bybit.currency,'USD');assert.equal(bybit.provider_updated_at,null);
 assert.equal(bybit.floating_pnl,-2.5);assert.equal(bybit.availability,'COMPLETE');
 const flat=providerReadFinancials('binance',{...binanceWallet,totalInitialMargin:'0',totalMaintMargin:'0',totalUnrealizedProfit:'0'},observedAt);
 assert.equal(flat.initial_margin,0);assert.equal(flat.floating_pnl,0);assert.equal(flat.availability,'COMPLETE');
});

test('absent, malformed and partial financial observations stay unavailable instead of fabricated zero or coin fallback',()=>{
 for(const payload of [null,{},[],{list:[]},{list:[{},{}]}]){
  const proof=providerReadFinancials('bybit',payload,observedAt);
  assert.equal(proof.balance,null);assert.equal(proof.equity,null);assert.equal(proof.availability,'UNAVAILABLE');
 }
 const partial=providerReadFinancials('binance',{...binanceWallet,totalWalletBalance:'',totalMarginBalance:null,totalInitialMargin:false,totalMaintMargin:'NaN',availableBalance:undefined,multiAssetsMargin:undefined,updateTime:0},observedAt);
 assert.equal(partial.balance,null);assert.equal(partial.equity,null);assert.equal(partial.initial_margin,null);assert.equal(partial.maintenance_margin,null);
 assert.equal(partial.available_balance,null);assert.equal(partial.currency,null);assert.equal(partial.provider_updated_at,null);assert.equal(partial.floating_pnl,-2.5);
 assert.equal(partial.availability,'PARTIAL');assert.ok(partial.unavailable_fields.includes('currency'));
 const coinOnly=providerReadFinancials('bybit',{list:[{coin:[{coin:'USDT',walletBalance:'500'}]}]},observedAt);
 assert.equal(coinOnly.balance,null);assert.equal(coinOnly.equity,null);
});

test('actual Binance proof binds the requested account and exposes direct GET totals without writes',async()=>{
 const source=await readFile('supabase/functions/binance-testnet-execution/index.ts','utf8');
 const begin=source.indexOf('async function proveProviderReadOnly('),end=source.indexOf('\nfunction truthSideFromRow',begin);
 assert.ok(begin>=0&&end>begin);
 const compiled=await transform(source.slice(begin,end),{loader:'ts',target:'es2022'});
 const calls:any[]=[],selection={customerId:'customer',accountId:'native-account',environment:'testnet',executionInstanceId:'instance',credentialRef:'vault-ref',executionScopeKey:'customer:binance:native-account:instance'},ownership={customer_id:'customer',account_id:'native-account',execution_instance_id:'instance',credential_ref:'vault-ref',environment:'testnet',execution_scope_key:'customer:binance:native-account:instance'};
 const prove=runInNewContext(compiled.code+'\nproveProviderReadOnly',{
  bybitExecutionEnvironment:()=> 'demo',providerReadFinancials,OperatorCredentialResolutionError:class extends Error{},
  resolveReadOnlyProviderCredential,
  withEdgeProviderCredential:async(_credential:any,fn:any)=>fn(),fetchProviderExposure:async()=>({wallet_reachable:true,positions:[],open_orders:[],error:null}),
  activeExposurePositions:(_provider:any,positions:any)=>positions,
  binanceRequest:async(method:string,path:string,_params:any,signed:boolean)=>{assert.equal(method,'GET');assert.equal(path,'/fapi/v2/account');assert.equal(signed,true);return binanceWallet;},
 });
 const db={from(){throw Error('READ_ONLY_PROOF_ATTEMPTED_DATABASE_MUTATION')},rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:[{api_key:'fixture',api_secret:'fixture'}],error:null};}};
 const result=await prove(db,'binance',selection);
 assert.equal(calls.length,1);assert.equal(calls[0].name,'inspect_execution_account_credentials');assert.equal(calls[0].args.p_execution_scope_key,selection.executionScopeKey);assert.equal(calls[0].args.p_credential_ref,'vault-ref');
 assert.equal(result.success,true);assert.equal(result.read_only,true);assert.equal(result.mutations_attempted,0);
 assert.equal(result.financials.balance,1000);assert.equal(result.financials.floating_pnl,-2.5);assert.equal(result.financials.currency,'USDT');
 assert.equal(result.account.execution_scope_key,ownership.execution_scope_key);assert.equal(result.owned_lifecycle_verified,false);
 assert.equal(result.account.credential_ref,'vault-ref');assert.equal(result.account.customer_id,'customer');assert.equal(result.account.environment,'testnet');
 assert.equal(result.protection_evidence_scope,'LEGACY_ORDER_PRESENCE_ONLY');
});

test('actual dedicated Bybit proof returns scoped wallet totals and exhausts native position and order pages',async()=>{
 const source=await readFile('supabase/functions/bybit-demo-execution/index.ts','utf8');
 const compiled=await transform(source.slice(source.indexOf('Deno.serve(')),{loader:'ts',target:'es2022'});
 const selections:any[]=[],reads:any[]=[],owner={customer_id:'customer',account_id:'native-account',execution_instance_id:'instance',credential_ref:'vault-ref',environment:'demo',execution_scope_key:'customer:bybit:native-account:instance'};
 const position={symbol:'BTCUSDT',side:'Buy',positionIdx:0,size:'1',markPrice:'100',stopLoss:'95',takeProfit:'110',tpslMode:'Full'};
 let handler:any;
 runInNewContext(compiled.code,{
  Deno:{serve:(fn:any)=>{handler=fn}},Response,Request,URL,headers:{'Content-Type':'application/json'},PAIR_B_DIAGNOSTIC_ACTION:'diagnose_bybit_demo_pair_b',
  createClient:()=>({from(){throw Error('READ_ONLY_PROOF_ATTEMPTED_DATABASE_MUTATION')},rpc:async(name:string,args:any)=>{selections.push({name,args});return {data:[{api_key:'fixture',api_secret:'fixture'}],error:null};}}),readEnv:()=> undefined,
  BybitReadError:class extends Error{},OperatorCredentialResolutionError:class extends Error{},
  authorizeInternalOrAdmin:async()=>({ok:true}),resolveBybitEnvironment:()=> 'demo',resolveBybitBaseUrl:()=> 'https://api-demo.bybit.com',serverClock:async()=>({delta:0}),
  resolveReadOnlyProviderCredential,
  credentialMetadata:async()=>({source:'explicit_account'}),withEdgeProviderCredential:async(_credential:any,fn:any)=>fn(),
  signedGet:async(input:any)=>{
   reads.push({path:input.path,cursor:input.params.cursor});
   if(input.path.endsWith('wallet-balance'))return bybitWallet;
   if(input.path.endsWith('position/list'))return input.params.cursor?{list:[position]}:{list:[],nextPageCursor:'positions-next'};
   if(input.path.endsWith('order/realtime'))return input.params.cursor?{list:[]}:{list:[],nextPageCursor:'orders-next'};
   throw Error('UNEXPECTED_PROVIDER_READ');
  },collectBybitPages,admitProviderPositions,bybitNativeProtectionProof,providerReadFinancials,
 });
 const response=await handler(new Request('https://project.supabase.co/functions/v1/bybit-demo-execution',{method:'POST',body:JSON.stringify({action:'prove_bybit_trade_management',customer_id:'customer',account_id:'native-account',environment:'demo',execution_instance_id:'instance',credential_ref:'vault-ref',execution_scope_key:owner.execution_scope_key})}));
 const result=await response.json();
 assert.equal(result.success,true,JSON.stringify(result));
 assert.equal(selections.length,1);assert.equal(selections[0].name,'inspect_execution_account_credentials');assert.equal(selections[0].args.p_environment,'demo');assert.equal(selections[0].args.p_execution_scope_key,owner.execution_scope_key);
 assert.equal(reads.length,5);assert.equal(result.financials.balance,1000);assert.equal(result.financials.equity,997.5);assert.equal(result.financials.currency,'USD');
 assert.equal(result.positions_found,1);assert.equal(result.protection[0].state,'protected');assert.equal(result.protection[0].owned_lifecycle_verified,false);
 assert.equal(result.mutations_attempted,0);assert.equal(result.read_only,true);assert.equal(result.account.execution_scope_key,owner.execution_scope_key);
 assert.equal(result.account.credential_ref,'vault-ref');assert.equal(result.account.customer_id,'customer');assert.equal(result.account.environment,'demo');
});
