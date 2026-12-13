import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reservationFixture} from './reservation.fixtures.ts';
import {reconcileAiReservationObservation} from '../../supabase/functions/_shared/ai-reservation-runtime.ts';
import {edgeScopeKey} from '../../supabase/functions/_shared/execution-ownership.ts';

async function scenario(mt5=false){
 const f=await reservationFixture(mt5),scope=edgeScopeKey({customer_id:'customer',account_id:'native',execution_instance_id:'instance',provider:'binance'});
 const account={id:'account',customer_id:'customer',account_id:'native',provider_account_identity:'native',provider:mt5?'MT5_PROP':'binance',environment:mt5?'demo':'testnet',execution_instance_id:'instance',credential_ref:'secret-reference'};
 Object.assign(f.context,{balance:10000,equity:10000,free_margin:9000});
 if(f.tracked.cryptoOrder)f.tracked.cryptoOrder.execution_scope_key=scope;
 const evidence={id:'policy-proof',execution_account_id:'account',customer_id:'customer',provider:mt5?'MT5_PROP':'BINANCE',execution_instance_id:'instance',credential_ref:'secret-reference',observed_at:f.now,account_context:f.context,source_reference:(mt5?'mt5:':'crypto:')+'native-proof',contract_specification:{account_currency:'USD'}};
 const native=mt5?{id:'native-proof',account_id:'native',owner_id:'customer',bridge_id:'bridge',captured_at:f.now,balance:10000,equity:10000,free_margin:9000,read_status:{positions:true,orders:true},positions:[{ticket:'12',identifier:'12',symbol:'BTCUSD',side:'BUY',quantity:.5,entry_price:100}],orders:[]}:
  {id:'native-proof',account_id:'native',customer_id:'customer',provider:'binance',environment:'testnet',execution_scope_key:scope,execution_instance_id:'instance',credential_ref:'secret-reference',monitor_status:'healthy',observed_at:f.now,account_state:{native_reads:{positions:true,orders:true},account_total_wallet_balance:10000,account_total_margin_balance:10000,account_available_balance:9000,open_binance_positions:[{symbol:'BTCUSDT',positionAmt:'1',entryPrice:'100',positionSide:'BOTH'}],open_binance_orders:[]}};
 const data:Record<string,any[]>={connected_execution_accounts:[account],account_policy_evidence:[evidence],ai_execution_reservations:[f.tracked.reservation],certified_runtime_artifacts:[{account_id:'account',execution_plan:f.tracked.executionPlan}],
  [mt5?'mt5_account_snapshots':'execution_account_runtime_proof']:[native],
  [mt5?'mt5_account_execution_truth':'execution_orders']:[mt5?f.tracked.mt5Truth:f.tracked.cryptoOrder],mt5_accounts:[{id:'native',user_id:'customer',bridge_id:'bridge'}]};
 const reads:{table:string;filters:[string,string,any][]}[]=[],marked:any[]=[];
 let failCommit=false;
 const loaded=structuredClone({provider_evidence_id:evidence.id,observed_at:evidence.observed_at,context:f.context});
 const field=(r:any,key:string)=>key.split('->>').reduce((x,k)=>x?.[k],r);
 const db={rpc:async(name:string,args:any)=>{
  if(name==='load_production_account_authorization_input'){assert.deepEqual(args,{p_customer_id:'customer',p_account_id:'account',p_signal_id:'signal'});return {data:loaded,error:null};}
  assert.equal(name,'mark_ai_execution_reservations_observed');marked.push(args);return {data:null,error:failCommit?{message:'snapshot changed under lock'}:null};
 },from:(table:string)=>{
  const filters:[string,string,any][]=[];reads.push({table,filters});let limit=Infinity;
  const result=()=>({data:(data[table]??[]).filter(r=>filters.every(([op,key,v])=>op==='eq'?field(r,key)===v:v.includes(field(r,key)))).slice(0,limit),error:null});
  const q:any={select:()=>q,eq:(key:string,v:any)=>{filters.push(['eq',key,v]);return q;},in:(key:string,v:any[])=>{filters.push(['in',key,v]);return q;},order:()=>q,limit:(n:number)=>{limit=n;return q;},maybeSingle:async()=>{const r=result();return {data:r.data.length===1?r.data[0]:null,error:r.data.length>1?{message:'multiple rows'}:null};},then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject)};
  return q;
 }};
 return {f,data,reads,marked,loaded,run:()=>reconcileAiReservationObservation(db,{customerId:'customer',accountId:'account',signalId:'signal'},f.now),failCommit:()=>{failCommit=true;}};
}

test('production reconciliation joins exact native scope and sends only proved decision IDs to the locked RPC',async()=>{
 const s=await scenario();assert.deepEqual(await s.run(),{observedDecisionIds:['decision'],providerEvidenceId:'policy-proof'});
 assert.deepEqual(s.marked,[{p_customer:'customer',p_account:'account',p_decision_ids:['decision'],p_provider_evidence_id:'policy-proof'}]);
 const proof=s.reads.find(r=>r.table==='execution_account_runtime_proof')!;
 for(const [key,value] of [['customer_id','customer'],['account_id','native'],['execution_instance_id','instance'],['credential_ref','secret-reference'],['environment','testnet']])assert.ok(proof.filters.some(([op,k,v])=>op==='eq'&&k===key&&v===value));
 assert.ok(s.reads.find(r=>r.table==='ai_execution_reservations')!.filters.some(([op,key,v])=>op==='in'&&key==='state'&&v.includes('OBSERVED')));
});
test('an OBSERVED reservation with missing current fill proof is explicitly reset by an empty observation set',async()=>{
 const s=await scenario();s.f.tracked.reservation.state='OBSERVED';s.f.tracked.cryptoOrder!.raw_exchange_response.ai_monitor.entry_fill.fill_order_id=null;
 assert.deepEqual((await s.run()).observedDecisionIds,[]);assert.deepEqual(s.marked[0].p_decision_ids,[]);
});
test('native snapshot changes and account credential mismatch cannot mark reservations observed',async()=>{
 for(const change of [(s:any)=>s.data.execution_account_runtime_proof[0].observed_at='2030-01-01T09:00:00Z',(s:any)=>s.data.account_policy_evidence[0].credential_ref='different-credential',(s:any)=>s.data.execution_account_runtime_proof[0].account_state.account_available_balance=8000]){
  const s=await scenario();change(s);await assert.rejects(s.run(),/AI_RESERVATION_/);assert.equal(s.marked.length,0);
 }
});
test('incomplete native position or order reads retain financial reservations',async()=>{
 const s=await scenario();s.data.execution_account_runtime_proof[0].account_state.native_reads.orders=false;
 assert.deepEqual((await s.run()).observedDecisionIds,[]);assert.deepEqual(s.marked[0].p_decision_ids,[]);
});
test('MT5 reconciliation joins exact bridge, native child IDs and actual closed-TP1 receipts',async()=>{
 const s=await scenario(true);assert.deepEqual((await s.run()).observedDecisionIds,['decision']);
 s.data.mt5_accounts[0].bridge_id='repaired-bridge';await assert.rejects(s.run(),/NATIVE_BRIDGE_CHANGED/);assert.equal(s.marked.length,1);
});
test('a failed locked observation commit does not report capital released',async()=>{
 const s=await scenario();s.failCommit();await assert.rejects(s.run(),/AI_RESERVATION_OBSERVATION_NOT_COMMITTED/);
});
