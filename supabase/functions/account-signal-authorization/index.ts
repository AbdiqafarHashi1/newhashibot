import {demoManagementReceipt} from '../_shared/demo-entry-followup.ts';
import {signalBotToken} from '../_shared/signal-service-settings.ts';
import {enqueueOwnerPersonalTrials} from '../_shared/owner-crypto-personal-market.ts';
import {enqueueOwnerForexPhase3Trials} from '../_shared/owner-forex-phase3-market.ts';
import {drainOwnerPersonalTrials} from '../_shared/owner-crypto-personal-dispatch.ts';
import {enqueueCustomPropDemo} from '../_shared/cell47-custom-market.ts';
import {publishCell47MarketBatch} from '../_shared/cell47-market.ts';
import {drainCell47Accounts} from '../_shared/cell47-dispatch.ts';
import {refreshConfirmedEntryProvider} from '../_shared/confirmed-entry-provider-refresh.ts';
import {internalFunctionHeaders} from '../_shared/internal-function-headers.ts';
import {observeBinanceSamples} from '../_shared/binance-sampling-monitor.ts';
import {drainAccountDispatch} from '../_shared/account-dispatch.ts';
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {createClient} from 'npm:@supabase/supabase-js@2';
import {authorizeInternalOrAdmin} from '../_shared/internal-auth.ts';
import {authorizeCanonicalAccountSignal,drainProductionAccountAuthorizations} from '../_shared/production-account-authorization.ts';
import {recordObservedAccountPolicyEvidence} from '../_shared/observed-account-policy-evidence.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-hashibot-internal-secret','Content-Type':'application/json'};
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return new Response(JSON.stringify({error:'METHOD_NOT_ALLOWED'}),{status:405,headers});
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}}),auth=await authorizeInternalOrAdmin(req,db);
 if(!auth.ok)return new Response(JSON.stringify({error:auth.error}),{status:auth.status,headers});
 try{
  const body=await req.json();let result;
  if(body.action==='record_observed_evidence'){
   if(!['service_role','hashibot_internal_secret'].includes(auth.method))return new Response(JSON.stringify({error:'PROVIDER_WORKER_REQUIRED'}),{status:403,headers});
   const {action:_action,...input}=body;const keys=['customer_id','execution_account_id','provider','symbol','observed_at','account_context','contract_specification','routing_policy','capabilities','pending_orders'];
   if(Object.keys(input).some(k=>!keys.includes(k)))throw Error('OBSERVED_EVIDENCE_FIELDS_REQUIRED');
   result=await recordObservedAccountPolicyEvidence(db,input);
  }else if(body.action==='drain'||body.action==='drain_ai'){
   if(Object.keys(body).some(k=>k!=='action'))throw Error('CANONICAL_IDENTIFIERS_ONLY');
   // Reuse the authenticated minute wake only. Direct signal wakes never
   // trigger another monitor or wait for an unrelated account.
   if(['cron_pg_token_header','hashibot_cron_token_env'].includes(auth.method)){
    const edge=(globalThis as typeof globalThis & {EdgeRuntime?:{waitUntil(task:Promise<unknown>):void}}).EdgeRuntime;
    edge?.waitUntil(observeBinanceSamples(db).catch(()=>console.warn('BINANCE_SAMPLE_MONITOR_UNAVAILABLE')));
   }
   let ownerForex:unknown=null;
   if(body.action!=='drain_ai')try{ownerForex=await enqueueOwnerForexPhase3Trials(db,Date.now(),{feedIdentity:Deno.env.get('MT5_MARKET_DATA_FEED_ID')??undefined});}catch(error){ownerForex={state:'EVIDENCE_REQUIRED',reason:error instanceof Error?error.message:'OWNER_FOREX_TRIAL_FEED_UNAVAILABLE'};}
   const dispatches:any[]=[];
   const sendApproved=async()=>{
    const sent=await drainAccountDispatch(db,async(plan,version)=>{
    const response=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/binance-testnet-execution`,{method:'POST',headers:{'content-type':'application/json',...internalFunctionHeaders()},body:JSON.stringify({action:'adopt_execution_plan',execution_plan:plan,expected_policy_version:version}),signal:AbortSignal.timeout(25000)});
    const receipt=await response.json().catch(()=>null);if(!receipt||typeof receipt.success!=='boolean')return {accepted:false,uncertain:true,receipt:{reason:'DISPATCH_RECEIPT_UNKNOWN'}};
    return {accepted:response.ok&&receipt.success===true,uncertain:receipt.uncertain===true,receipt:{success:receipt.success,reason:receipt.blocker??receipt.reason??null,execution_plan_id:receipt.execution_plan_id??plan.execution_plan_id,canonical_state:receipt.canonical_state??null,...demoManagementReceipt(receipt.management),...(receipt.entry_timing?{entry_timing:receipt.entry_timing}:{})}};
    });
    dispatches.push(...sent);
   };
   const authorizations=await drainProductionAccountAuthorizations(db,25,account=>refreshConfirmedEntryProvider(db,account),sendApproved);
   // Recover older approved work too. SQL admits one job per account,
   // blocks UNKNOWN receipts and skips jobs leased by concurrent workers.
   await sendApproved();
   let cell47:unknown=null;
   if(body.action!=='drain_ai'&&Deno.env.get('CELL47_NATIVE_ENABLED')==='true'){
    try{
     await publishCell47MarketBatch(db);
     const queued=await db.rpc('enqueue_cell47_account_intents');
     if(queued.error)throw Error('CELL47_QUEUE_UNAVAILABLE');
     try{await enqueueCustomPropDemo(db);}catch(e){console.warn('CUSTOM_PROP_QUEUE_UNAVAILABLE',e instanceof Error?e.message:'UNKNOWN');}
     cell47=await drainCell47Accounts(db,{enableBybit:Deno.env.get('CELL47_BYBIT_EXECUTION_ENABLED')==='true',telegramToken:await signalBotToken(db)});
    }catch{cell47={state:'CELL47_DRAIN_UNAVAILABLE'};}
   }
   let ownerPersonal:unknown=null;
   if(body.action!=='drain_ai'&&Deno.env.get('CELL47_NATIVE_ENABLED')==='true'){
    try{await enqueueOwnerPersonalTrials(db);}catch(e){console.warn('OWNER_PERSONAL_QUEUE_UNAVAILABLE',e instanceof Error?e.message:'UNKNOWN');}
    try{ownerPersonal=await drainOwnerPersonalTrials(db,{enableBybit:Deno.env.get('CELL47_BYBIT_EXECUTION_ENABLED')==='true'});}catch{ownerPersonal={state:'OWNER_PERSONAL_DRAIN_UNAVAILABLE'};}
   }
   result={authorizations,dispatches,cell47,ownerPersonal,ownerForex};
  }else{
   if(Object.keys(body).some(k=>!['customer_id','execution_account_id','signal_id','idempotency_key'].includes(k)))throw Error('CANONICAL_IDENTIFIERS_ONLY');
   result=await authorizeCanonicalAccountSignal(db,{customerId:body.customer_id,accountId:body.execution_account_id,signalId:body.signal_id,idempotencyKey:body.idempotency_key});
  }
  return new Response(JSON.stringify({state:'RECORDED',data:result}),{status:200,headers});
 }catch(error){return new Response(JSON.stringify({state:'BLOCKED',reason:error instanceof Error?error.message:'AUTHORIZATION_FAILED'}),{status:409,headers})}
});
