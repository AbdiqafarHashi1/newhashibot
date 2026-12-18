import assert from 'node:assert/strict';
import test from 'node:test';
import { openReceipts,deliverBatch } from '../../scripts/research/commercial-b/private-shadow.ts';
import type { LifecycleEvent } from '../../supabase/functions/_shared/vip-engine/types.ts';

const time=Date.parse('2025-06-05T10:00:00Z');
const base={channel:'vip_crypto',strategy_id:'CR-3',symbol:'BTCUSDT',direction:'LONG',sl:90,tp1:108.5,tp2:116,
  quality_score:88,timestamp_utc:new Date(time).toISOString()} as const;
const id='vip-v1:CR-3:BTCUSDT:LONG:'+time;
const arm:LifecycleEvent={...base,signal_status:'CONDITIONAL',conditional_id:id,projected_entry:100,trigger_condition:'Close above 100',expiry_candles:1};
const confirmed:LifecycleEvent={...base,signal_status:'CONFIRMED',parent_conditional_id:id,entry_price:101,atr:2,regime_tag:'RANGE',ranking_reason:'Rank 1'};
const closes={version:2,events:[],reference_results:[{setupId:id,outcome:'STOP' as const,closedAt:time+900000}]};

test('private fixture stores the provider acknowledgement, drops same-batch watches, and sends one matching stop after restart',async()=>{
 const db=openReceipts(':memory:');const messages:string[]=[];
 const send=async(text:string)=>{messages.push(text);return {messageId:String(messages.length),providerTime:time+3000};};
 const scope='fixture-bot/operator-A';
 try{
  const first={version:1,events:[arm,confirmed],reference_results:[]};
  await deliverBatch(db,scope,first,send,()=>time+3000);
  await deliverBatch(db,scope,first,send,()=>time+4000);
  await assert.rejects(deliverBatch(db,scope,{...closes,version:3},send,()=>time+900001),/Gap/);
  await deliverBatch(db,scope,closes,send,()=>time+900001);
  await deliverBatch(db,scope,closes,send,()=>time+900002);
  assert.equal(messages.length,2);
  const confirmation=messages[0].replace(/<[^>]*>/g,'');
  assert.match(confirmation,/PRIVATE SHADOW/);
  assert.match(confirmation,/BTC\/USDT — BUY/);
  assert.match(confirmation,/✅ CONFIRMED/);
  assert.match(confirmation,/(?:^|\n)🛑 SL: 90(?:\n|$)/);
  assert.match(messages[1],/Stop reached/);
  assert.deepEqual(db.prepare("select message_id,acknowledged_at-at as elapsed from receipts order by at").all()
    .map(r=>[r.message_id,r.elapsed]),[['1',3000],['2',1]]);
 }finally{db.close();}
});

test('an unknown send or expired confirmation cannot produce private performance updates',async()=>{
 const db=openReceipts(':memory:');
 try{
  let attempts=0;
  const uncertain=async()=>{attempts++;throw Error('timeout after possible acceptance');};
  const first={version:1,events:[confirmed],reference_results:[]};
  await deliverBatch(db,'uncertain',first,uncertain,()=>time+1);
  await deliverBatch(db,'uncertain',first,uncertain,()=>time+2);
  await deliverBatch(db,'uncertain',closes,uncertain,()=>time+900001);
  await deliverBatch(db,'late',first,uncertain,()=>time+900000);
  assert.equal(attempts,1);
  assert.deepEqual(db.prepare('select state,reason from receipts order by rowid').all().map(r=>[r.state,r.reason]),
   [['uncertain','transport_or_ack_unknown'],['suppressed','parent_without_receipt'],['suppressed','expired']]);
 }finally{db.close();}
});

test('overlapping receivers cannot suppress an in-flight parent or advance its cursor',async()=>{
 const db=openReceipts(':memory:');
 try{
  let release!:()=>void;
  const waiting=new Promise<void>(done=>{release=done});
  const packet={version:1,events:[confirmed],reference_results:[]};
  const first=deliverBatch(db,'private',packet,async()=>{await waiting;return {messageId:'1',providerTime:time};},()=>time);
  await assert.rejects(deliverBatch(db,'private',packet,async()=>{throw Error('unexpected')},()=>time+1),/already processing/);
  release();await first;
  assert.equal(db.prepare('select state from receipts').get()?.state,'delivered');
 }finally{db.close();}
});
