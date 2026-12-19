import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildTelegramPresentationPreview,runTelegramPresentationPreview} from '../../supabase/functions/_shared/telegram-presentation-preview.ts';

const RUN='f1111111-1111-4111-8111-111111111111';
const noWait=async()=>{};
function environment(options:{mismatchAt?:number}={}){
 const rows=new Map<string,any>(),calls:any[]=[],writes:string[]=[];
 const db={
  async rpc(name:string){assert.equal(name,'load_hashibot_signal_connections');return{data:{TELEGRAM:{revision:1,verified_revision:1,verified_at:new Date().toISOString(),last_error:null,identity:{},values:{TELEGRAM_BOT_TOKEN:'123456:design-test-only-token'}}},error:null};},
  from(table:string){
   const filters=new Map<string,unknown>();let op='select',value:any;
   const execute=()=>{
    if(table==='telegram_audience_configuration')return{data:{chat_id:'-1001234567890',enabled:true,bot_permission_verified_at:new Date().toISOString()},error:null};
    assert.equal(table,'audit_logs','Preview must never write signal or execution tables');
    if(op==='insert'){writes.push(table);if(rows.has(value.id))return{data:null,error:{code:'23505'}};rows.set(value.id,structuredClone(value));return{data:null,error:null};}
    const id=String(filters.get('id'));
    if(op==='update'){writes.push(table);const old=rows.get(id);if(old)rows.set(id,{...old,...structuredClone(value)});return{data:null,error:null};}
    return{data:rows.get(id)??null,error:null};
   };
   const query:any={select(){return query;},eq(k:string,v:unknown){filters.set(k,v);return query;},maybeSingle:async()=>execute(),insert(v:any){op='insert';value=v;return query;},update(v:any){op='update';value=v;return query;},then(resolve:any,reject:any){return Promise.resolve().then(execute).then(resolve,reject);}};return query;
  },
 };
 const fetcher:typeof fetch=async(url,init)=>{
  const photo=String(url).endsWith('/sendPhoto'),form=init?.body as FormData;
  const body=photo?Object.fromEntries(form.entries()):JSON.parse(String(init?.body));
  const reply=photo&&body.reply_parameters?JSON.parse(String(body.reply_parameters)):body.reply_parameters;
  calls.push({url:String(url),body,reply});assert.equal(body.parse_mode,'HTML');assert.match(String(body.text??body.caption),/DESIGN TEST/);
  assert.equal(reply?.allow_sending_without_reply??false,false);
  const messageId=700+calls.length,chatId=options.mismatchAt===calls.length?'-1009876543210':'-1001234567890';
  return new Response(JSON.stringify({ok:true,result:{message_id:messageId,chat:{id:Number(chatId)},...(photo?{caption:body.caption,caption_entities:[{type:'bold',offset:0,length:1}],photo:[{file_id:'file-'+messageId,file_unique_id:'unique-'+messageId}]}:{text:body.text,entities:[{type:'bold',offset:0,length:1}]}),...(reply?{reply_to_message:{message_id:reply.message_id}}:{})}}),{status:200});
 };
 return{db,fetcher,calls,writes,rows};
}

test('catalogue uses real escaped renderers and covers every promised text/result template',async()=>{
 for(const audience of ['ADMIN','VIP_CRYPTO','VIP_FOREX_GOLD','FREE'] as const){
  const cases=await buildTelegramPresentationPreview(audience);
  const expected=['watch','signal','tp1','tp2','stop','breakeven','time_exit','cancelled','expired','tp1_image','tp2_image','stop_image','brief','news','education','daily_recap','weekly_recap','vip_preview'];
  assert.deepEqual(cases.map(c=>c.key),audience==='ADMIN'?expected:expected.filter(key=>!['stop','breakeven','stop_image'].includes(key)));
  for(const c of cases){assert.match(c.text,/DESIGN TEST · NOT LIVE/);assert(c.text.length<(c.kind==='photo'?1024:1600),c.key);assert.doesNotMatch(c.text,/&lt;b&gt;|api\.bybit|Ref [a-f0-9-]{30}|T\d\d:\d\d:\d\d/);}
  assert.match(cases[0].text,/WAIT/);assert.doesNotMatch(cases[0].text,/<b>[^<]*(?:BUY|SELL)[^<]*<\/b>/);
  assert.match(cases.find(c=>c.key==='signal')!.text,/Entry/);
  assert.match(cases.find(c=>c.key==='signal')!.text,audience==='VIP_FOREX_GOLD'?/2,610/:/95,400/);
  for(const key of ['tp1_image','tp2_image'])assert.equal(cases.find(c=>c.key===key)!.parentKey,'signal');
  if(audience==='ADMIN'){assert.equal(cases.find(c=>c.key==='stop_image')!.parentKey,'stop');assert.equal(cases.find(c=>c.key==='stop')!.parentKey,undefined);}
 }
});

test('preview mode has no network or database mutation and exposes no arbitrary injected copy',async()=>{
 const e=environment();const result=await runTelegramPresentationPreview(e.db,{audience:'FREE',text:'UNTRUSTED CUSTOM TRADE'},e.fetcher,noWait);
 assert.equal(result.mode,'preview');assert.equal(e.calls.length,0);assert.equal(e.writes.length,0);assert.doesNotMatch(JSON.stringify(result),/UNTRUSTED CUSTOM TRADE/);
});

test('Forex design review uses fixed labelled weekday examples even when requested on Saturday',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-19T12:00:00Z')});
 const saturday=await buildTelegramPresentationPreview('VIP_FOREX_GOLD');
 t.mock.timers.setTime(Date.parse('2026-12-21T12:00:00Z'));
 const monday=await buildTelegramPresentationPreview('VIP_FOREX_GOLD');
 for(const key of ['watch','signal']){
  const example=saturday.find(c=>c.key===key)!;
  assert.match(example.text,/DESIGN TEST · NOT LIVE/);
  assert.match(example.text,/16 Dec/);
  assert.equal(example.text,monday.find(c=>c.key===key)!.text);
 }
});

test('live-format smoke records native reply/photo receipts once and only in audit storage',async()=>{
 const e=environment(),request={audience:'VIP_CRYPTO',suite:'smoke',send:true,run_id:RUN};
 const pauses:number[]=[];
 const result=await runTelegramPresentationPreview(e.db,request,e.fetcher,async(ms)=>{pauses.push(ms);});
 assert.equal(result.success,true);assert.equal(result.status,'SENT');assert.equal(e.calls.length,3);
 assert.deepEqual(pauses,[1100,1100]);
 assert.deepEqual(result.receipts.map((r:any)=>r.key),['signal','tp1_image','tp2_image']);
 assert.equal(result.receipts[1].reply_to_message_id,result.receipts[0].message_id);
 assert.equal(result.receipts[2].reply_to_message_id,result.receipts[0].message_id);
 for(const r of result.receipts.filter((r:any)=>r.kind==='photo')){assert.match(r.image_sha256,/^[a-f0-9]{64}$/);assert(r.image_bytes>1000);assert(r.file_unique_id);}
 assert(e.writes.every(t=>t==='audit_logs'));
 const repeated=await runTelegramPresentationPreview(e.db,request,e.fetcher,noWait);assert.equal(repeated.reused,true);assert.equal(e.calls.length,3);
});

test('a mismatched Telegram receipt stops the suite and never resends on a repeated run',async()=>{
 const e=environment({mismatchAt:2}),request={audience:'VIP_CRYPTO',suite:'smoke',send:true,run_id:RUN};
 const result=await runTelegramPresentationPreview(e.db,request,e.fetcher,noWait);
 assert.equal(result.success,false);assert.equal(result.status,'STOPPED_REVIEW_REQUIRED');assert.match(result.error,/RECEIPT_UNCONFIRMED/);assert.equal(result.receipts.length,1);
 await runTelegramPresentationPreview(e.db,request,e.fetcher,noWait);assert.equal(e.calls.length,2);
});

test('Admin smoke keeps labelled stop previews and replies the stop image to its actual Admin text',async()=>{
 const e=environment(),result=await runTelegramPresentationPreview(e.db,{audience:'ADMIN',suite:'smoke',send:true,run_id:RUN},e.fetcher,noWait);
 assert.equal(result.success,true);assert.equal(e.calls.length,4);
 const stop=result.receipts.find((r:any)=>r.key==='stop'),photo=result.receipts.find((r:any)=>r.key==='stop_image');
 assert.ok(stop&&photo);assert.equal(stop.reply_to_message_id,null);assert.equal(photo.reply_to_message_id,stop.message_id);
 assert.equal(photo.chat_id,stop.chat_id);assert.match(photo.text,/DESIGN TEST · NOT LIVE[\s\S]*STOP HIT/);
});

test('the complete demo catalogue is restricted to the configured admin review channel',async()=>{
 const e=environment();await assert.rejects(runTelegramPresentationPreview(e.db,{audience:'FREE',send:true,run_id:RUN},e.fetcher,noWait),/FULL_PRESENTATION_SUITE_USES_ADMIN_CHANNEL/);
 assert.equal(e.calls.length,0);assert.equal(e.writes.length,0);
});
