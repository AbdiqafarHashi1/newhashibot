import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {customerReleaseDatabase,customerReleaseAccount,owner,other} from './support/customerReleaseDatabase.ts';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {HYRO_INSTANT_PRESET,reviewHyroInstant} from '../../supabase/functions/_shared/hyro-instant-program.ts';
import {cell47BybitClosedPositionSettlement} from '../../supabase/functions/_shared/cell47-bybit.ts';
import {readHyroInstantHistory} from '../../supabase/functions/_shared/hyro-instant-evidence.ts';

function sqlFunction(source:string,name:string){
 const start=source.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));
 assert.ok(start>=0,name);const body=source.indexOf('$$',start),end=source.indexOf('$$;',body+2);
 assert.ok(end>body,name);return source.slice(start,end+3).replace(/^create function/i,'create or replace function');
}
async function fixture(){
 const db=await customerReleaseDatabase();
 await db.exec(`alter table execution_account_runtime_proof add environment text default 'demo',add monitor_status text default 'healthy';
  alter table cell47_account_intents add id uuid primary key default gen_random_uuid(),add customer_id uuid,add boundary timestamptz,add signal jsonb,add venue_execution jsonb,add profile_revision uuid,add priority integer;
  create table cell47_account_locks(execution_account_id uuid,profile_revision uuid,scope text);
  create table cell47_scan_batches(boundary timestamptz,signals jsonb);
  alter table customer_system_certification_runs add certification_reference text,add account_type text,add provider text,add environment text,add signal_id uuid,add execution_intent_id text,add execution_plan_id text,add provider_client_order_id text,add strategy_id text,add strategy_version text,add symbol text,add side text,add requested_quantity numeric,add submitted_quantity numeric,add authorized_risk_pct numeric,add provider_health text,add expires_at timestamptz,add reason_code text;
 `);
 const native=await readFile('supabase/migrations/20261208120000_cell47_crypto_prop.sql','utf8');
 for(const name of ['enqueue_cell47_account_intents','claim_cell47_account_intent'])await db.exec(sqlFunction(native,name));
 await db.exec(sqlFunction(await readFile('supabase/migrations/20261208130000_cell47_execution_authority.sql','utf8'),'authorize_cell47_bybit_entry'));
 await db.exec(await readFile('supabase/migrations/20261212151000_hyro_instant_evidence_cycles.sql','utf8'));
 const a=await customerReleaseAccount(db);
 await db.query("update connected_execution_accounts set provider='bybit' where id=$1",[a.id]);
 const account=(await db.query<any>('select * from connected_execution_accounts where id=$1',[a.id])).rows[0];
 const now=Date.now(),issued=new Date(now-4*86400000);issued.setUTCHours(0,0,0,0);
 const issuance=issued.toISOString();
 const rules=buildCell47AccountSelection(account,HYRO_INSTANT_PRESET,'FUNDED',10000,['C2_DONCHIAN'],owner,false,{actorAuthorized:true});
 const binding={initial_balance:10000,currency:'USDT',issued_at:issuance,contract_reference:'provider-contract',contract_verified:true,automation_permission_reference:'written-account-strategy-permission',automation_permission_verified:true};
 const snapshot=async(balance=10000,positions:any[]=[],time=new Date().toISOString())=>{
  const raw={schema:'bybit-signed-account-snapshot/v1',observed_at:time,wallet:{list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:String(balance),equity:String(balance),totalPositionIM:'0',totalOrderIM:'0',borrowAmount:'0',spotBorrow:'0',bonus:'0',locked:'0',usdValue:String(balance)}]}]},positions,orders:[]};
  await db.query('insert into execution_account_runtime_proof(customer_id,provider,account_id,execution_instance_id,credential_ref,observed_at,account_state) values($1,$2,$3,$4,$5,$6,$7)',[account.customer_id,account.provider,account.account_id,account.execution_instance_id,account.credential_ref,time,JSON.stringify({flat_verified:!positions.length,positions,open_orders:[],bybit_snapshot:raw})]);
  return time;
 };
 const observed=await snapshot();
 const configure=async(actor=owner,b=binding,r=rules)=>(await db.query<any>('select configure_hyro_instant_program($1,$2,$3,$4) value',[actor,a.id,JSON.stringify(r),JSON.stringify(b)])).rows[0].value;
 const configured=await configure();const revision=configured.profile.profile_revision;
 const history=async(transactions:any[]=[],executions:any[]=[],closed:any[]=[],until=observed,from=issuance)=>(await db.query<any>('select record_hyro_instant_history($1,$2,$3,$4,$5,$6,$7) value',[a.id,revision,from,until,JSON.stringify(transactions),JSON.stringify(executions),JSON.stringify(closed)])).rows[0].value;
 const load=async()=>(await db.query<any>('select load_hyro_instant_review_input($1,$2) value',[a.id,revision])).rows[0].value;
 const review=async()=>{const input=await load();const value=reviewHyroInstant(input.evidence);return (await db.query<any>('select record_hyro_instant_review($1,$2,$3,$4,$5) value',[a.id,revision,input.evidence.snapshot_id,input.evidence_hash,JSON.stringify(value)])).rows[0].value;};
 const current=async()=>(await db.query<any>('select hyro_instant_entry_current($1) ok',[a.id])).rows[0].ok;
 const persistSnapshot=async(balance:number)=>{const time=await snapshot(balance);await db.query('select record_hyro_instant_snapshot($1,$2)',[a.id,time]);return time;};
 return {db,a:account,rules,binding,issuance,observed,revision,configure,history,load,review,current,persistSnapshot};
}

test('purchased Hyro Instant uses signed history and bound SQL review before ordinary START and native entry',async()=>{
 const f=await fixture();const {db,a}=f;
 try{
  assert.equal(await f.current(),false);
  assert.equal((await f.review()).state,'EVIDENCE_REQUIRED');
  await assert.rejects(f.configure(other),/ADMIN_REQUIRED/);
  await assert.rejects(f.configure(owner,{...f.binding,initial_balance:11000}),/ISSUANCE_IMMUTABLE/);
  await assert.rejects(f.configure(owner,f.binding,{...f.rules,provider_rules:{...f.rules.provider_rules,daily_loss_limit:.05}}),/SOURCE_PROGRAM/);
  await f.history();assert.equal((await f.load()).evidence.history_complete,true);
  const active=await f.review();assert.equal(active.state,'ACTIVE');assert.equal(active.review.entryAllowed,true);assert.equal(await f.current(),true);
  await db.query("select set_customer_account_runtime($1,$1,$2,'START')",[a.customer_id,a.id]);
  const intent=crypto.randomUUID();await db.query("insert into cell47_account_intents(id,execution_account_id,customer_id,profile_revision,state,boundary,signal) values($1,$2,$3,$4,'PENDING',clock_timestamp(),'{\"symbol\":\"BTCUSDT\",\"engine\":\"C2_DONCHIAN\"}')",[intent,a.id,a.customer_id,f.revision]);
  const execution={qty:1,stop:90,side:'Buy',exposure:{source:'SIGNED_BYBIT_POSITION_LEVERAGE',price:100,initial_margin:10.12,leverage:10,notional:100},order:{symbol:'BTCUSDT',orderLinkId:'c47e'+intent.replaceAll('-',''),side:'Buy',positionIdx:0,qty:'1',stopLoss:'90'}};
  const authorize=(e=execution,risk=.35)=>(db.query<any>('select authorize_cell47_bybit_entry($1,10000,$2,$3) ok',[intent,risk,JSON.stringify(e)]));
  assert.equal((await authorize({...execution,exposure:{...execution.exposure,notional:20100}})).rows[0].ok,false);
  assert.equal((await authorize(execution,.36)).rows[0].ok,false);
  assert.equal((await authorize()).rows[0].ok,true);
  assert.equal((await db.query<any>('select state from cell47_account_intents where id=$1',[intent])).rows[0].state,'UNCERTAIN');
  await db.query('update hyro_instant_bindings set automation_permission_verified=false where execution_account_id=$1',[a.id]);assert.equal(await f.current(),false);
  await db.exec("set request.jwt.claim.role='authenticated'");
  await assert.rejects(f.history(),/SERVICE_ROLE_REQUIRED/);
 }finally{await db.close();}
});

test('complete purchased Instant reward cycle requires native settlements, provider decision and exact signed withdrawal',async()=>{
 const f=await fixture();const {db,a}=f;
 try{
  const tx:any[]=[],executions:any[]=[],closed:any[]=[];let cash=10000;
  for(const [index,pnl] of [-201,250,251].entries()){
   const opened=Date.parse(f.issuance)+(index+1)*86400000+3600000,closedAt=opened+3600000;
   const entryId='entry-'+index,closeId='close-'+index,id=crypto.randomUUID();
   const providerRow={symbol:'BTCUSDT',side:'Sell',orderId:closeId,avgEntryPrice:'100',avgExitPrice:String(100+pnl/10),updatedTime:String(closedAt),closedSize:'10',closedPnl:String(pnl),cumEntryValue:'1000',cumExitValue:String(1000+pnl),openFee:'0',closeFee:'0',execType:'Trade'};
   const settlement=cell47BybitClosedPositionSettlement([providerRow],{signal:{symbol:'BTCUSDT'},venue_execution:{tick:.01,step:.01}},{orderId:entryId,side:'Buy',createdTime:String(opened),cumExecQty:'10',avgPrice:'100'},closedAt);
   await db.query("insert into cell47_account_intents(id,execution_account_id,customer_id,profile_revision,state,boundary,signal,venue_execution) values($1,$2,$3,$4,'CLOSED',$5,'{\"symbol\":\"BTCUSDT\",\"engine\":\"C2_DONCHIAN\"}',$6)",[id,a.id,a.customer_id,f.revision,new Date(opened).toISOString(),JSON.stringify({settlement})]);
   cash+=pnl;tx.push({id:'transaction-'+index,type:'TRADE',currency:'USDT',transactionTime:String(closedAt),symbol:'BTCUSDT',orderId:closeId,change:String(pnl),cashBalance:String(cash),cashFlow:String(pnl),fee:'0',funding:''});
   executions.push({execId:'execution-'+index,orderId:entryId,symbol:'BTCUSDT',execTime:String(opened)});closed.push(providerRow);
  }
  const observed=await f.persistSnapshot(cash);await f.history(tx,executions,closed,observed);
  const waiting=await f.review();assert.equal(waiting.state,'PAYOUT_WAIT');assert.equal(waiting.review.qualifyingTradingDays,3);assert.equal(waiting.review.positionLossWarningCount,1);assert.equal(waiting.review.providerRewardConfirmed,false);assert.equal(await f.current(),false);
  const confirm=async(cycle=waiting.cycle_id)=>db.query<any>("select confirm_hyro_instant_reward($1,$2,$3,'provider-decision-1',true) value",[owner,a.id,cycle]);
  await assert.rejects(confirm(crypto.randomUUID()),/CURRENT_PROVIDER_REVIEW/);
  await confirm();assert.equal((await f.review()).state,'PAYOUT_READY');
  const transferAt=Date.now(),transfer={id:'withdrawal-1',type:'TRANSFER_OUT',currency:'USDT',transactionTime:String(transferAt),change:'-300',cashBalance:'10000',cashFlow:'-300',fee:'',funding:''};
  const after=await f.persistSnapshot(10000);await f.history([transfer],[],[],after,observed);
  assert.equal((await f.load()).evidence.history_complete,false,'unreconciled withdrawal cannot become a new profit baseline');
  const reset=(ids=['withdrawal-1'])=>db.query<any>("select reset_hyro_instant_after_withdrawal($1,$2,$3,'completed-provider-payout',$4) value",[owner,a.id,waiting.cycle_id,ids]);
  await assert.rejects(reset(['unmatched-debit']),/EXACT_SIGNED_WITHDRAWAL/);
  const next=(await reset()).rows[0].value;assert.equal(next.cycle_number,2);assert.equal(next.execution_started,false);
  const fresh=await f.load();assert.equal(fresh.evidence.history_complete,true);assert.equal(fresh.evidence.lifetime_position_loss_warning_count,1);assert.equal(fresh.evidence.withdrawal_reconciled,true);assert.equal(fresh.evidence.prior_payout_confirmed,true);
  assert.equal((await db.query<any>('select runtime_control,execution_enabled from connected_execution_accounts where id=$1',[a.id])).rows[0].execution_enabled,false);
  await assert.rejects(reset(),/CONFIRMED_COMPLETED_PAYOUT/);
  await db.query("select record_hyro_instant_day_equity($1,$2,$3,10000,'provider-utc-opening-equity')",[owner,a.id,new Date(after).toISOString().slice(0,10)]);
  assert.equal((await f.review()).state,'ACTIVE');assert.equal(await f.current(),true);
 }finally{await db.close();}
});

test('signed Instant ledger rejects changed history and invalidates review on unmatched money or identity changes',async()=>{
 const f=await fixture();const {db,a}=f;
 try{
  await f.history();await f.review();assert.equal(await f.current(),true);
  const time=Date.now(),deposit={id:'unexpected-credit',type:'TRANSFER_IN',currency:'USDT',transactionTime:String(time),change:'100',cashBalance:'10100',cashFlow:'100',fee:'',funding:''};
  const observed=await f.persistSnapshot(10100);await f.history([deposit],[],[],observed,f.observed);
  assert.equal((await f.load()).evidence.history_complete,false);assert.equal(await f.current(),false);
  assert.equal((await f.review()).state,'EVIDENCE_REQUIRED');
  await assert.rejects(f.history([{...deposit,cashFlow:'101',change:'101'}],[],[],observed,f.observed),/HISTORY_CONTENT_CONFLICT/);
  await assert.rejects(db.exec('update hyro_instant_history_rows set payload=payload'),/EVIDENCE_IMMUTABLE/);
  await assert.rejects(db.query('delete from hyro_instant_observations where execution_account_id=$1',[a.id]),/EVIDENCE_IMMUTABLE/);
  await db.query("update connected_execution_accounts set provider_account_identity='different-account' where id=$1",[a.id]);
  await assert.rejects(f.load(),/BOUND_PROGRAM/);assert.equal(await f.current(),false);
 }finally{await db.close();}
});

test('ordinary funding remains in the cash ledger and reconciles to its signed settlement instead of an order',async()=>{
 const f=await fixture();const {db,a}=f;
 try{
  const opened=Date.parse(f.issuance)+3600000,funded=opened+7*3600000,closedAt=opened+11*3600000;
  const close={symbol:'BTCUSDT',side:'Sell',orderId:'funded-close',avgEntryPrice:'100',avgExitPrice:'110',updatedTime:String(closedAt),closedSize:'10',closedPnl:'100',cumEntryValue:'1000',cumExitValue:'1100',openFee:'0',closeFee:'0',execType:'Trade'};
  const settlement=cell47BybitClosedPositionSettlement([close],{signal:{symbol:'BTCUSDT'},venue_execution:{tick:.01,step:.01}},{orderId:'funded-entry',side:'Buy',createdTime:String(opened),cumExecQty:'10',avgPrice:'100'},closedAt);
  await db.query("insert into cell47_account_intents(execution_account_id,customer_id,profile_revision,state,boundary,signal,venue_execution) values($1,$2,$3,'CLOSED',$4,'{\"symbol\":\"BTCUSDT\",\"engine\":\"C2_DONCHIAN\"}',$5)",[a.id,a.customer_id,f.revision,new Date(opened).toISOString(),JSON.stringify({settlement})]);
  const fundingExecution={execId:'funding-trade-id',execType:'Funding',orderId:'provider-funding-id',symbol:'BTCUSDT',execTime:String(funded),execFee:'1'};
  const fundingCash={id:'funding-cash-id',type:'SETTLEMENT',currency:'USDT',symbol:'BTCUSDT',tradeId:fundingExecution.execId,transactionTime:String(funded),funding:'-1',fee:'0',cashFlow:'0',change:'-1',cashBalance:'9999'};
  const tradeCash={id:'funded-close-cash',type:'TRADE',currency:'USDT',symbol:'BTCUSDT',orderId:'funded-close',transactionTime:String(closedAt),funding:'',fee:'0',cashFlow:'100',change:'100',cashBalance:'10099'};
  const executions=[{execId:'funded-entry-exec',execType:'Trade',orderId:'funded-entry',symbol:'BTCUSDT',execTime:String(opened)},fundingExecution];
  const observed=await f.persistSnapshot(10099);
  await f.history([tradeCash],executions,[close],observed);assert.equal((await f.load()).evidence.history_complete,false);
  await f.history([fundingCash],executions,[],observed);
  const input=await f.load();assert.equal(input.evidence.history_complete,true);assert.equal(input.evidence.balance,10099);
  const result=await f.review();assert.equal(result.review.cycleProfit,99);assert.equal(result.state,'ACTIVE');assert.equal(await f.current(),true);
 }finally{await db.close();}
});

test('signed Bybit history accepts documented blank non-applicable fields and refuses incomplete pagination',async()=>{
 const from=Date.parse('2026-12-01T00:00:00Z'),to=from+1000;
 const row={id:'tx',type:'TRADE',currency:'USDT',transactionTime:String(from),change:'9.9',cashBalance:'10009.9',cashFlow:'10',fee:'.1',funding:''};
 const read=async(path:string)=>({list:path.includes('transaction')?[row]:[]});
 assert.equal((await readHyroInstantHistory(read,from,to)).transactions.length,1);
 const funding={execId:'funding-id',execType:'Funding',orderId:'',symbol:'BTCUSDT',execTime:String(from),execFee:'.01'};
 assert.equal((await readHyroInstantHistory(async(path)=>({list:path.includes('execution')?[funding]:[]}),from,to)).executions.length,1);
 await assert.rejects(readHyroInstantHistory(async(path)=>({list:path.includes('execution')?[{...funding,execFee:''}]:[]}),from,to),/SIGNED_EXECUTION/);
 await assert.rejects(readHyroInstantHistory(async(path)=>({list:path.includes('transaction')?[{...row,funding:undefined}]:[]}),from,to),/SIGNED_TRANSACTION/);
 await assert.rejects(readHyroInstantHistory(async()=>({list:[],nextPageCursor:'repeated'}),from,to),/CURSOR_REPEATED/);
 await assert.rejects(readHyroInstantHistory(async()=>({list:[],nextPageCursor:crypto.randomUUID()}),from,to),/PAGE_LIMIT/);
 await assert.rejects(readHyroInstantHistory(read,from,from+7*86400000),/WINDOW_INVALID/);
});
