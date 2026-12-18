import assert from 'node:assert/strict';
import test from 'node:test';
import {renderPublishedWatchStatus,updatePublishedWatchStatus,type PublishedWatchStatus} from '../../supabase/functions/_shared/telegram-watch-status.ts';
import {opportunity,iso,SOURCE_AT} from '../aiPolicy/aiOpportunity.fixtures.ts';

const WORK='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOKEN='123456:watch-status-test-only-token';
const room='-1001234567890';
async function published(status:PublishedWatchStatus['status']='CONFIRMED'):Promise<PublishedWatchStatus>{
 const plan=await opportunity(),at=iso(SOURCE_AT+60_000);
 return{destination:'vip_crypto',chat_id:room,message_id:'700',child_message_id:'701',status,changed_at:at,plan,
  event:{type:status==='CONFIRMED'?'ACTIVE':status==='CANCELLED'?'INVALIDATED':'EXPIRED',at,price:103},
  watch_event:{type:'WATCH',at:iso(SOURCE_AT+10_000),price:null},watch_state:{status:'WATCH',version:1}};
}
type MockOptions={sourceError?:boolean;tokenVerified?:boolean;response?:(body:any)=>Response;networkError?:boolean};
function environment(proof:PublishedWatchStatus|null,options:MockOptions={}){
 const rpcs:string[]=[],calls:{url:string;body:any;method:string|undefined}[]=[];
 const db={async rpc(name:string,args?:Record<string,unknown>){
  rpcs.push(name);
  if(name==='canonical_telegram_watch_status'){
   assert.deepEqual(args,{p_work_id:WORK});return{data:proof,error:options.sourceError?{message:'source unavailable'}:null};
  }
  assert.equal(name,'load_hashibot_signal_connections','status edit may only read the verified token store');
  return{data:{TELEGRAM:{revision:2,verified_revision:options.tokenVerified===false?1:2,verified_at:iso(SOURCE_AT),last_error:null,identity:{},values:{TELEGRAM_BOT_TOKEN:TOKEN}}},error:null};
 }};
 const fetcher:typeof fetch=async(url,init)=>{
  const body=JSON.parse(String(init?.body));calls.push({url:String(url),body,method:init?.method});
  if(options.networkError)throw Error('NETWORK_TIMEOUT');
  return options.response?.(body)??new Response(JSON.stringify({ok:true,result:{message_id:body.message_id,chat:{id:Number(body.chat_id)}}}),{status:200});
 };
 return{db,fetcher,rpcs,calls};
}

test('absent WATCH proof is a no-op and unavailable proof cannot read credentials or reach Telegram',async()=>{
 const e=environment(null);
 assert.deepEqual(await updatePublishedWatchStatus(e.db,WORK,e.fetcher),{status:'NOT_APPLICABLE'});
 assert.deepEqual(e.rpcs,['canonical_telegram_watch_status']);assert.equal(e.calls.length,0);
 const failure=environment(null,{sourceError:true});
 await assert.rejects(updatePublishedWatchStatus(failure.db,WORK,failure.fetcher),/WATCH_STATUS_SOURCE_UNAVAILABLE/);
 assert.deepEqual(failure.rpcs,['canonical_telegram_watch_status']);assert.equal(failure.calls.length,0);
});

test('validated proof edits only the original WATCH with HTML and preserves trigger and invalidation',async()=>{
 const proof=await published('CANCELLED'),before=structuredClone(proof),e=environment(proof);
 const result=await updatePublishedWatchStatus(e.db,WORK,e.fetcher);
 assert.deepEqual(result,{status:'UPDATED',message_id:'700',chat_id:room});assert.equal(e.calls.length,1);
 const call=e.calls[0];assert.equal(call.url,`https://api.telegram.org/bot${TOKEN}/editMessageText`);assert.equal(call.method,'POST');
 assert.equal(call.body.chat_id,room);assert.equal(call.body.message_id,700);assert.equal(call.body.parse_mode,'HTML');assert.equal(call.body.disable_web_page_preview,true);
 assert.match(call.body.text,/<b>🚫 CANCELLED<\/b>/);assert.match(call.body.text,/Original trigger: 5m close above <b>100<\/b>/);
 assert.match(call.body.text,/Original invalidation: <b>95<\/b>/);assert.match(call.body.text,/No trade activated\./);
 assert.doesNotMatch(call.body.text,/103|TP1|TP2|resp-fixture|11111111|<b>BUY/);
 assert.deepEqual(proof,before,'cosmetic status refresh must not rewrite immutable terms or source events');
 assert.deepEqual(e.rpcs,['canonical_telegram_watch_status','load_hashibot_signal_connections']);
});

test('every status is prominent; confirmation becomes history once its entry window closes',async()=>{
 const expected={CONFIRMED:'✅ CONFIRMED',CANCELLED:'🚫 CANCELLED',EXPIRED:'⌛ EXPIRED'};
 for(const status of Object.keys(expected) as PublishedWatchStatus['status'][]){
  const proof=await published(status),text=renderPublishedWatchStatus(proof,SOURCE_AT+60_001);
  assert(text.includes(`<b>${expected[status]}</b>`));assert(text.length<900);assert.match(text,/Original trigger: 5m close above <b>100<\/b>/);
  assert.match(text,/Original invalidation: <b>95<\/b>/);assert.doesNotMatch(text,/TP1|TP2|entry confirmed/i);
  if(status==='CONFIRMED')assert.match(text,/See the confirmation reply for entry details\./);
  else assert.match(text,/No trade activated\./);
 }
 const proof=await published();
 assert.match(renderPublishedWatchStatus(proof,SOURCE_AT+150_000),/Entry window closed\. See the confirmation reply for the signal history\./);
});

test('invalid plan hashes and message identities fail before token lookup or HTTP',async()=>{
 const valid=await published();
 const mutations:[string,(proof:PublishedWatchStatus)=>void][]=[
  ['wrong plan hash',p=>{p.plan.provenance.planHash='0'.repeat(64);}],
  ['changed original trigger',p=>{p.plan.confirmation.price=101;}],
  ['invalid destination',p=>{p.destination='admin';}],
  ['non-numeric room',p=>{p.chat_id='@other_room';}],
  ['zero message ID',p=>{p.message_id='0';}],
  ['unsafe message ID',p=>{p.message_id='9007199254740992';}],
  ['non-integer child ID',p=>{p.child_message_id='1e3';}],
  ['zero child ID',p=>{p.child_message_id='0';}],
  ['same child and parent',p=>{p.child_message_id=p.message_id;}],
 ];
 for(const [name,mutate] of mutations){
  const proof=structuredClone(valid);mutate(proof);const e=environment(proof);
  await assert.rejects(updatePublishedWatchStatus(e.db,WORK,e.fetcher),/WATCH_STATUS_PROOF_INVALID/,name);
  assert.deepEqual(e.rpcs,['canonical_telegram_watch_status'],name);assert.equal(e.calls.length,0,name);
 }
});

test('unverified credentials and mismatched Telegram receipts never report a successful edit',async()=>{
 const proof=await published(),unverified=environment(proof,{tokenVerified:false});
 await assert.rejects(updatePublishedWatchStatus(unverified.db,WORK,unverified.fetcher),/TELEGRAM_BOT_TOKEN_MISSING/);
 assert.equal(unverified.calls.length,0);
 for(const bad of [{chat_id:'-1009999999999',message_id:700},{chat_id:room,message_id:999}]){
  const e=environment(proof,{response:()=>new Response(JSON.stringify({ok:true,result:{message_id:bad.message_id,chat:{id:Number(bad.chat_id)}}}),{status:200})});
  await assert.rejects(updatePublishedWatchStatus(e.db,WORK,e.fetcher),/WATCH_STATUS_EDIT_UNCONFIRMED/);assert.equal(e.calls.length,1);
 }
});

test('Telegram not-modified is accepted as idempotent; other failures do not retry or send a replacement',async()=>{
 const proof=await published(),same=environment(proof,{response:()=>new Response(JSON.stringify({ok:false,description:'Bad Request: message is not modified'}),{status:400})});
 assert.deepEqual(await updatePublishedWatchStatus(same.db,WORK,same.fetcher),{status:'UNCHANGED',message_id:'700',chat_id:room});assert.equal(same.calls.length,1);
 for(const options of [{networkError:true},{response:()=>new Response(JSON.stringify({ok:false,description:'Bad Request: message to edit not found'}),{status:400})}] as MockOptions[]){
  const e=environment(proof,options);await assert.rejects(updatePublishedWatchStatus(e.db,WORK,e.fetcher),/WATCH_STATUS_EDIT_UNCONFIRMED/);
  assert.equal(e.calls.length,1);assert(e.calls.every(call=>call.url.endsWith('/editMessageText')));
 }
});
