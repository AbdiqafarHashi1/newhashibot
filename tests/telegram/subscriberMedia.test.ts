import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { projectLifecycleCard, projectFreeLifecycleCard, projectSubscriberMediaCard, renderLifecyclePng, renderFreeLifecyclePng, renderSubscriberMediaPng, lifecyclePhotoCaption, subscriberPhotoCaption, lifecycleLevelLayout, lifecycleCardPresentation } from '../../supabase/functions/_shared/subscriber-media-card.ts';
import { processSubscriberMedia, publishTextThenOptionalMedia, TelegramSubscriberPhotoTransport, SupabaseSubscriberMediaArtifacts, type MediaArtifact, type PhotoResult, type MediaStore } from '../../supabase/functions/_shared/subscriber-media-runtime.ts';
import { SupabasePublicationStore } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { mediaSnapshot, freeMediaSnapshot, mediaJob } from './subscriberMedia.fixtures.ts';
import { mediaDisplayGlyph } from '../../supabase/functions/_shared/subscriber-media-display-font.ts';
import { runNativeSignalBatch } from '../../supabase/functions/_shared/vip-engine/native-runtime.ts';
import { emptyNativeState } from '../../supabase/functions/_shared/vip-engine/native-reference.ts';

function decodePng(bytes:Uint8Array) {
  assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  let at=8,width=0,height=0;const idat:Uint8Array[]=[],types:string[]=[];
  while(at<bytes.length){const view=new DataView(bytes.buffer,bytes.byteOffset+at),size=view.getUint32(0),kind=new TextDecoder().decode(bytes.subarray(at+4,at+8));types.push(kind);
    let crc=0xffffffff;for(const b of bytes.subarray(at+4,at+8+size)){crc^=b;for(let bit=0;bit<8;bit++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1;}
    assert.equal(view.getUint32(size+8),(crc^0xffffffff)>>>0,kind+' CRC');
    if(kind==='IHDR'){width=view.getUint32(8);height=view.getUint32(12);assert.equal(bytes[at+16],8);assert.equal(bytes[at+17],2);}
    if(kind==='IDAT')idat.push(bytes.subarray(at+8,at+8+size));at+=size+12;
  }
  assert.deepEqual(types,['IHDR','IDAT','IEND'],'PNG has no hidden payload or descriptive metadata chunks');
  const raw=inflateSync(Buffer.concat(idat));assert.equal(raw.length,(width*3+1)*height);
  for(let y=0;y<height;y++)assert.equal(raw[y*(width*3+1)],0);
  return{width,height,raw};
}

test('VIP cards use original declared levels, source and time; ignore PnL and arbitrary copy',async()=>{
  const source=mediaSnapshot(),card=projectLifecycleCard(source,'vip_crypto');
  assert.equal(card.title,'TP1 reached');assert.deepEqual(card.levels.map(x=>x.value),[100,90,110,120]);assert.equal(card.observedBar?.close,110);
  const caption=lifecyclePhotoCaption(card);assert.match(caption,/Binance spot reference/);assert.match(caption,/13 Dec, 12:00 EAT/);assert.match(caption,/<b>BTC\/USDT · TP1 HIT<\/b>/);assert.doesNotMatch(caption,/3\.7|999999|profit|vip-v1:|Event |Ref HB-/i);
  assert.equal(card.setupId,source.event.payload.setup_id);assert.equal(card.eventId,source.event.id);assert.ok(!caption.includes(card.eventId),'full provenance stays internal');
  const revised=structuredClone(source);revised.event.event_version=2;
  assert.equal(lifecyclePhotoCaption(projectLifecycleCard(revised,'vip_crypto')),caption,'public presentation is stable across event revisions');
  assert.match(caption,/Next target <b>120<\/b>/);assert.equal(lifecycleCardPresentation(card).nextTarget,'120');
  const first=await renderLifecyclePng(card),second=await renderLifecyclePng(projectLifecycleCard({...source,event:{...source.event,payload:{...source.event.payload,net_r:999_000,customer_profit:'SECRET 12345',caption:'Made up profit'}}},'vip_crypto'));
  assert.deepEqual(first.bytes,second.bytes);assert.equal(first.sha256,second.sha256);assert.ok(first.bytes.length<250_000);
  const decoded=decodePng(first.bytes);assert.equal(decoded.width,1200);assert.equal(decoded.height,900);
  assert.deepEqual([...decoded.raw.subarray(1,4)],[5,13,26]);assert.ok(new Set(decoded.raw).size>12,'actual raster has multiple drawn layers');
  assert.notDeepEqual((await renderLifecyclePng(card,{demo:true})).bytes,first.bytes,'design fixtures carry a visible watermark');
});

test('only genuine named target and stop observations are eligible; native/trailing/full aliases remain excluded',()=>{
  const single=mediaSnapshot();delete (single.parent.payload.lifecycle as Record<string,unknown>).tp2;
  assert.equal(projectLifecycleCard(single,'vip_crypto').title,'TP1 reached');
  for(const outcome of ['RUNNER_STOP','TRAIL_STOP','TRAIL_UPDATE','TIME','TIME_EXIT','REGIME_EXIT','UNRESOLVED']){
    const source=mediaSnapshot();source.event.payload.outcome=outcome;assert.throws(()=>projectLifecycleCard(source,'vip_crypto'),/NAMED_OUTCOME_IMAGE_ONLY/);
  }
  for(const management of ['NATIVE_REFERENCE','DAILY_SPOT_TRAIL','FULL_TARGET']){
    const source=mediaSnapshot();(source.parent.payload.lifecycle as Record<string,unknown>).management=management;
    assert.throws(()=>projectLifecycleCard(source,'vip_crypto'),/NAMED_TP1_REQUIRED/);
  }
  for(const eventType of ['VIP_NATIVE_REFERENCE_RESULT','VIP_SPOT_MANAGEMENT','VIP_CONDITIONAL']){
    const source=mediaSnapshot();source.event.event_type=eventType;assert.throws(()=>projectLifecycleCard(source,'vip_crypto'),/NAMED_OUTCOME_IMAGE_ONLY/);
  }
  const collapsed=mediaSnapshot();(collapsed.parent.payload.lifecycle as Record<string,unknown>).tp2=110;
  assert.throws(()=>projectLifecycleCard(collapsed,'vip_crypto'),/NAMED_TP1_REQUIRED/);
  const fx=JSON.parse(JSON.stringify(mediaSnapshot()).replaceAll('BTCUSDT','EURUSD').replaceAll('vip_crypto','vip_forex_gold'));
  fx.event.event_type='VIP_FX_REFERENCE_RESULT';fx.event.payload.kind='BID_CHART_REFERENCE';delete fx.event.payload.level;
  assert.equal(projectLifecycleCard(fx,'vip_forex_gold').level,110,'recorded FX TP1 status refers to the original declared first target');
});

test('TP1 chart has one observed target row and closely spaced original levels have separated labels',()=>{
  const crowded=mediaSnapshot();
  Object.assign(crowded.parent.payload.lifecycle as Record<string,unknown>,{tp1:100.00001,tp2:100.00002});
  Object.assign(crowded.event.payload,{level:100.00001,observed_bar:{at:Date.parse(crowded.event.occurred_at),open:100.000004,high:100.00003,low:99,close:100.00002}});
  const single=mediaSnapshot();delete (single.parent.payload.lifecycle as Record<string,unknown>).tp2;
  for(const source of [mediaSnapshot(),crowded,single]){
    const card=projectLifecycleCard(source,'vip_crypto'),{rows}=lifecycleLevelLayout(card);
    assert.equal(rows.length,card.levels.length,'an observation does not add a fabricated second target row');
    assert.equal(rows.filter(row=>row.label==='TP1 OBSERVED').length,1);
    assert.deepEqual(rows.map(row=>row.value).sort((a,b)=>a-b),card.levels.map(level=>level.value).sort((a,b)=>a-b));
    rows.forEach((row,index)=>{assert.ok(row.labelY>=510&&row.labelY<=690);if(index)assert.ok(row.labelY-rows[index-1].labelY>=28,'labels stay visually separate');});
  }
});

test('unsupported candle/source/identity/level facts fail closed instead of drawing plausible data',()=>{
  for(const mutate of [
    (s:ReturnType<typeof mediaSnapshot>)=>{s.event.payload.level=130;},
    (s:ReturnType<typeof mediaSnapshot>)=>{(s.event.payload.observed_bar as Record<string,unknown>).at=1;},
    (s:ReturnType<typeof mediaSnapshot>)=>{(s.event.payload.observed_bar as Record<string,unknown>).high=99;},
    (s:ReturnType<typeof mediaSnapshot>)=>{s.event.payload.price_basis='Different provider';},
    (s:ReturnType<typeof mediaSnapshot>)=>{s.event.payload.setup_id='vip-v1:OTHER:BTCUSDT:LONG:12';},
    (s:ReturnType<typeof mediaSnapshot>)=>{delete (s.parent.payload.lifecycle as Record<string,unknown>).price_basis;},
  ]){const s=mediaSnapshot();mutate(s);assert.throws(()=>projectLifecycleCard(s,'vip_crypto'));}
  assert.throws(()=>projectLifecycleCard(mediaSnapshot(),'free'),/SEPARATE_REDACTION/);
  assert.throws(()=>projectLifecycleCard(mediaSnapshot(),'vip_forex_gold'),/SCOPE_MISMATCH/);
  const noBars=mediaSnapshot();delete noBars.event.payload.observed_bar;assert.equal(projectLifecycleCard(noBars,'vip_crypto').observedBar,null);
});

test('Free is a separate whitelist: injecting private levels, candles, account data and setup fields changes no PNG bytes or caption',async()=>{
  const source=freeMediaSnapshot(),publicCard=projectFreeLifecycleCard(source),baseline=await renderFreeLifecyclePng(publicCard);
  const injected=structuredClone(source);for(const payload of [injected.event.payload,injected.parent.payload])Object.assign(payload,{entry_price:98123.12345,sl:78654.54321,tp1:123456.75,tp2:234567.65,net_r:99,customer_profit:'PRIVATE SECRET',price_basis:'PRIVATE FEED',observed_bar:mediaSnapshot().event.payload.observed_bar,setup_id:'PRIVATE_SETUP_123456',caption:'LEAK THIS'});
  const safe=projectSubscriberMediaCard(injected,'free'),rendered=await renderSubscriberMediaPng(safe);
  assert.deepEqual(safe,publicCard);assert.deepEqual(rendered.bytes,baseline.bytes);assert.equal(subscriberPhotoCaption(safe),subscriberPhotoCaption(publicCard));
  assert.doesNotMatch(JSON.stringify(safe)+subscriberPhotoCaption(safe),/98123|78654|123456|234567|PRIVATE|vip-v1/);
  assert.equal(decodePng(rendered.bytes).height,760);
  injected.parent.payload.reference='wrong0000000';assert.throws(()=>projectFreeLifecycleCard(injected),/PARENT_MISMATCH/);
  assert.throws(()=>projectFreeLifecycleCard(mediaSnapshot()),/PARENT_MISMATCH/);
});

test('Free TP1 needs its genuine canonical first-target proof and never upgrades a native/full-exit alias',async()=>{
  const source=freeMediaSnapshot();const original=await renderFreeLifecyclePng(projectFreeLifecycleCard(source));
  for(const mutate of [
    (s:ReturnType<typeof freeMediaSnapshot>)=>{delete s.qualification;},
    (s:ReturnType<typeof freeMediaSnapshot>)=>{s.event.payload.outcome='STOP';},
    (s:ReturnType<typeof freeMediaSnapshot>)=>{s.qualification!.event.event_type='VIP_NATIVE_REFERENCE_RESULT';},
    (s:ReturnType<typeof freeMediaSnapshot>)=>{(s.qualification!.parent.payload.lifecycle as Record<string,unknown>).management='FULL_TARGET';},
    (s:ReturnType<typeof freeMediaSnapshot>)=>{s.qualification!.event.payload.level=999;},
    (s:ReturnType<typeof freeMediaSnapshot>)=>{s.qualification!.parent.id='ffffffff-ffff-4fff-8fff-ffffffffffff';},
  ]){const altered=structuredClone(source);mutate(altered);assert.throws(()=>projectFreeLifecycleCard(altered));}
  // Valid private target geometry may differ without changing a single public pixel.
  const privateChange=structuredClone(source),q=privateChange.qualification!;
  Object.assign(q.parent.payload.lifecycle as Record<string,unknown>,{entry_price:200,sl:180,tp1:220,tp2:240});q.event.payload.level=220;
  assert.deepEqual((await renderFreeLifecyclePng(projectFreeLifecycleCard(privateChange))).bytes,original.bytes);
});

test('direct renderer and transport boundaries refuse initial and unproved or forged outcome requests',async()=>{
  const card=projectLifecycleCard(mediaSnapshot(),'vip_crypto');
  for(const outcome of ['CONFIRMED','TP2','STOP','TIME_EXIT'])await assert.rejects(renderLifecyclePng({...card,outcome} as typeof card),/VERIFIED_OUTCOME_IMAGE_REQUIRED/);
  await assert.rejects(renderLifecyclePng({...card}),/VERIFIED_OUTCOME_IMAGE_REQUIRED/,'unverified card objects cannot bypass canonical projection');
  const free=projectFreeLifecycleCard(freeMediaSnapshot());await assert.rejects(renderFreeLifecyclePng({...free,outcome:'TP2'}),/VERIFIED_OUTCOME_IMAGE_REQUIRED/);
  let sent=0;const transport=new TelegramSubscriberPhotoTransport('test',async()=>{sent++;throw Error('must not post');});
  const artifact:MediaArtifact={bytes:new Uint8Array([1]),sha256:'a'.repeat(64),bucket:'phase-o-artifacts',path:'test'};
  for(const outcome of ['TP2','STOP','TRAIL_UPDATE','TIME_EXIT']){const job=mediaJob();job.source_snapshot.event.payload.outcome=outcome;assert.equal((await transport.send(job,artifact,'TP1 reached')).kind,'SUPPRESSED');}
  assert.equal((await transport.send(mediaJob(),artifact,'Guaranteed winner')).kind,'SUPPRESSED');assert.equal(sent,0);
});

test('a legacy claimed row without exact outcome proof is suppressed before storage, reservation or HTTP',async()=>{
  for(const outcome of ['TP2','STOP','TRAIL_UPDATE','REGIME_EXIT']){
    const job=mediaJob();job.source_snapshot.event.payload.outcome=outcome;const states:string[]=[];
    const result=await processSubscriberMedia({workerId:'legacy-fixture',store:{claim:async()=>[job],begin:async()=>{throw Error('must not reserve');},finish:async(_job,r)=>{states.push(r.kind);}},
      artifacts:{save:async()=>{throw Error('must not upload');}},transport:{send:async()=>{throw Error('must not post');}}});
    assert.deepEqual(states,['SUPPRESSED']);assert.equal(result.jobs[0].state,'SUPPRESSED');
  }
});

test('licensed antialiased glyphs remain complete and longest accepted symbols/statuses fit without clipping',async()=>{
  for(const weight of ['regular','bold'] as const)for(const char of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'){
    const glyph=mediaDisplayGlyph(char,weight);assert.ok(glyph.width>0&&glyph.height>0&&glyph.advance>0);assert.ok(glyph.alpha.some(a=>a>0));assert.ok(glyph.alpha.some(a=>a>0&&a<255),'coverage has smooth edges for '+weight+' '+char);
  }
  const source=mediaSnapshot(),symbol='W'.repeat(16)+'USDT';
  source.parent.event_key=source.parent.event_key.replaceAll('BTCUSDT',symbol);source.event.event_key=source.event.event_key.replaceAll('BTCUSDT',symbol);
  const setup=String(source.event.payload.setup_id).replaceAll('BTCUSDT',symbol);
  Object.assign(source.event.payload,{symbol,setup_id:setup});source.parent.payload.setup_id=setup;Object.assign(source.parent.payload.lifecycle as Record<string,unknown>,{symbol,parent_conditional_id:setup});
  const png=await renderLifecyclePng(projectLifecycleCard(source,'vip_crypto'));assert.equal(decodePng(png.bytes).width,1200);
  const free=freeMediaSnapshot();Object.assign(free.event.payload,{symbol});free.parent.payload.symbol=symbol;
  for(const node of [free,free.qualification!]){node.parent.event_key=node.parent.event_key.replaceAll('BTCUSDT',symbol);node.event.event_key=node.event.event_key.replaceAll('BTCUSDT',symbol);}
  const q=free.qualification!,qualifiedSetup=String(q.event.payload.setup_id).replaceAll('BTCUSDT',symbol);
  q.event.payload.symbol=symbol;q.event.payload.setup_id=qualifiedSetup;q.parent.payload.setup_id=qualifiedSetup;
  Object.assign(q.parent.payload.lifecycle as Record<string,unknown>,{symbol,parent_conditional_id:qualifiedSetup});
  const freePng=await renderFreeLifecyclePng(projectFreeLifecycleCard(free));const decoded=decodePng(freePng.bytes);
  const baseline=decodePng((await renderFreeLifecyclePng(projectFreeLifecycleCard(freeMediaSnapshot()))).bytes);
  for(let y=185;y<285;y++){
    const start=y*(1200*3+1)+1+1152*3,end=y*(1200*3+1)+1+1200*3;
    assert.deepEqual(decoded.raw.subarray(start,end),baseline.raw.subarray(start,end),'long symbol respects the reserved right margin');
  }
});

test('actual native scanner records the Binance Spot source on canonical confirmations using an isolated candle feed',async()=>{
  const at=Date.UTC(2026,5,4,9),step=300_000,packets:any[]=[];
  const db={from(table:string){
    if(table==='vip_signal_strategy_controls')return{select:()=>({data:[{strategy_id:'EXT-SPOT-PowerTower',version:'1.0.0',enabled_symbols:['DOGEUSDT'],publication_symbols:['DOGEUSDT'],shadow_enabled:true,publication_enabled:true,release_status:'ELIGIBLE'}]})};
    return{select:()=>({eq:()=>({single:()=>({data:table==='vip_native_signal_state'?{version:0,state:emptyNativeState()}:{state:{}}})}),single:()=>({data:{state:{}}})})};
  },rpc:async(name:string,args:any)=>{assert.equal(name,'commit_native_vip_signal_batch');packets.push(args);return{data:true};}};
  const fetcher:typeof fetch=async request=>{
    const url=new URL(String(request));assert.equal(url.origin+url.pathname,'https://data-api.binance.vision/api/v3/klines');
    const limit=Number(url.searchParams.get('limit')),last=url.searchParams.has('startTime')?Number(url.searchParams.get('startTime')):Math.floor(Number(url.searchParams.get('endTime'))/step)*step;
    return Response.json(Array.from({length:limit},(_,i)=>{const open=last-(limit-1-i)*step;return[open,.1,.101,.099,.1,100,open+step-1,10,10,50,5,0];}));
  };
  const result=await runNativeSignalBatch(db,{mode:'PUBLISH',crypto:true,forex:false,now:at,cryptoBudget:15,fetcher});
  assert.deepEqual(result.errors,[]);const confirmation=packets.flatMap(x=>x.p_events).find(x=>x.signal_status==='CONFIRMED');assert.ok(confirmation);
  assert.equal(confirmation.price_basis,'Binance Spot reference');assert.equal(confirmation.signal_feed,'https://data-api.binance.vision/api/v3/klines');assert.equal(confirmation.signal_data_provider,'BINANCE');
});

test('photo transport posts the real PNG to the exact parent room and stores complete Telegram receipts',async()=>{
  const job=mediaJob(),png=await renderLifecyclePng(projectLifecycleCard(job.source_snapshot,job.destination));
  const artifact={...png,bucket:'phase-o-artifacts',path:'fixture.png'};let calls=0;
  const transport=new TelegramSubscriberPhotoTransport('test-token',async(url,init)=>{
    calls++;assert.match(String(url),/\/sendPhoto$/);assert.equal(init?.method,'POST');const form=init?.body as FormData;
    assert.equal(form.get('chat_id'),job.telegram_chat_id);assert.deepEqual(JSON.parse(String(form.get('reply_parameters'))),{message_id:700,allow_sending_without_reply:false});
    const photo=form.get('photo') as Blob;assert.equal(photo.type,'image/png');assert.deepEqual(new Uint8Array(await photo.arrayBuffer()),png.bytes);
    return new Response(JSON.stringify({ok:true,result:{message_id:702,reply_to_message:{message_id:700},chat:{id:Number(job.telegram_chat_id)},photo:[{file_id:'small',file_unique_id:'u-small'},{file_id:'photo-file',file_unique_id:'photo-unique'}]}}),{status:200});
  });
  assert.deepEqual(await transport.send(job,artifact,subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination))),{kind:'SENT',receipt:{chat_id:job.telegram_chat_id,message_id:'702',reply_to_message_id:'700',file_id:'photo-file',file_unique_id:'photo-unique'}});assert.equal(calls,1);
});

test('ambiguous send, timeout, wrong room and incomplete accepted receipt never become retryable or success',async()=>{
  const job=mediaJob(),artifact:MediaArtifact={bytes:new Uint8Array([1]),sha256:'a'.repeat(64),bucket:'phase-o-artifacts',path:'test'};
  for(const [status,payload] of [[503,{ok:false,description:'unavailable'}],[200,{ok:true,result:{message_id:44,chat:{id:-100999},photo:[{file_id:'x',file_unique_id:'y'}]}}],[200,{ok:true,result:{message_id:44,chat:{id:Number(job.telegram_chat_id)}}}],[200,{ok:true,result:{message_id:44,chat:{id:Number(job.telegram_chat_id)},reply_to_message:{message_id:999},photo:[{file_id:'x',file_unique_id:'y'}]}}]] as const){
    const t=new TelegramSubscriberPhotoTransport('test',async()=>new Response(JSON.stringify(payload),{status}));assert.equal((await t.send(job,artifact,subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination)))).kind,'UNCERTAIN');
  }
  const network=new TelegramSubscriberPhotoTransport('test',async()=>{throw Error('https://api.telegram.org/bot123:secret timeout');});const failed=await network.send(job,artifact,subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination)));assert.equal(failed.kind,'UNCERTAIN');assert.doesNotMatch(JSON.stringify(failed),/secret/);
  const rate=new TelegramSubscriberPhotoTransport('test',async()=>new Response(JSON.stringify({ok:false,error_code:429,parameters:{retry_after:15}}),{status:429}));assert.deepEqual(await rate.send(job,artifact,subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination))),{kind:'RETRY',reason:'TELEGRAM_PHOTO_RATE_LIMIT',retryAfterMs:15_000});
  const reject=new TelegramSubscriberPhotoTransport('test',async()=>new Response(JSON.stringify({ok:false,description:'message to reply not found'}),{status:400}));assert.equal((await reject.send(job,artifact,subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination)))).kind,'DEAD');
});

test('optional image failure preserves completed text; media never runs before text or after a text failure',async()=>{
  const order:string[]=[];const result=await publishTextThenOptionalMedia(async()=>{order.push('text');return[{state:'SENT'}];},async()=>{order.push('media');throw Error('media db unavailable');});
  assert.deepEqual(order,['text','media']);assert.deepEqual(result.deliveries,[{state:'SENT'}]);assert.equal(result.media.status,'UNAVAILABLE');
  let imageCalled=false;await assert.rejects(publishTextThenOptionalMedia(async()=>{throw Error('text unavailable');},async()=>{imageCalled=true;return{status:'COMPLETE',jobs:[]};}),/text unavailable/);assert.equal(imageCalled,false);
});

test('render/storage/lease failures cannot dispatch, and a lost receipt after dispatch is explicitly held',async()=>{
  for(const failure of ['render','storage','lease','receipt','denied'] as const){
    const job=mediaJob();if(failure==='render')job.source_snapshot.event.payload.level=777;
    const events:string[]=[],finished:PhotoResult[]=[];let transportCalls=0;
    const store:MediaStore={claim:async()=>[job],begin:async()=>{events.push('begin');if(failure==='lease')throw Error('connection lost');return failure==='denied'?{allowed:false,reason:'MEDIA_ROOM_CHANGED_OR_UNVERIFIED'}:{allowed:true,chat_id:job.telegram_chat_id,parent_message_id:job.parent_message_id};},finish:async(_j,result)=>{finished.push(result);if(failure==='receipt')throw Error('lost result');}};
    const result=await processSubscriberMedia({store,workerId:'test',artifacts:{save:async(_j,bytes,sha256)=>{events.push('upload');if(failure==='storage')throw Error('storage missing');return{bytes,sha256,bucket:'phase-o-artifacts',path:'test'};}},transport:{send:async()=>{transportCalls++;events.push('send');return{kind:'SENT',receipt:{chat_id:job.telegram_chat_id,message_id:'702',reply_to_message_id:'700',file_id:'photo',file_unique_id:'uniq'}};}}});
    if(failure==='receipt'){assert.equal(transportCalls,1);assert.deepEqual(events,['upload','begin','send']);assert.equal(result.jobs[0].state,'RECONCILIATION_REQUIRED');}
    else{assert.equal(transportCalls,0);assert.equal(result.jobs[0].state,{render:'SUPPRESSED',storage:'RETRY',lease:'RECONCILIATION_REQUIRED',denied:'SUPPRESSED'}[failure]);}
    if(failure==='lease')assert.equal(finished.length,0,'do not roll back a possibly committed SENDING reservation');
  }
});

test('private artifact upload conflicts require a downloaded hash match; public buckets cannot receive private media',async()=>{
  const job=mediaJob(),bytes=new Uint8Array([1,2,3]),hash='a'.repeat(64);let uploaded=false;
  const db={storage:{getBucket:async()=>({data:{public:true}}),from:()=>({upload:async()=>{uploaded=true;return{};}})}};
  await assert.rejects(new SupabaseSubscriberMediaArtifacts(db).save(job,bytes,hash),/PRIVATE_ARTIFACT_BUCKET/);assert.equal(uploaded,false);
  const mismatch={storage:{getBucket:async()=>({data:{public:false}}),from:()=>({upload:async()=>({error:{message:'conflict'}}),download:async()=>({data:new Blob([bytes])})})}};
  await assert.rejects(new SupabaseSubscriberMediaArtifacts(mismatch).save(job,bytes,hash),/HASH_MISMATCH/);
});

test('essential text records only actual response rooms and an optional room-metadata outage cannot retry delivered text',async()=>{
  const calls:string[]=[];const store=new SupabasePublicationStore({rpc:async(name:string)=>{calls.push(name);if(name==='record_canonical_telegram_room')throw Error('optional migration missing');return{data:null,error:null};}});
  await store.finishPart({deliveryId:'p',state:'DELIVERED',messageId:'22',chatId:'-100123'});assert.deepEqual(calls,['finish_canonical_delivery_part','record_canonical_telegram_room']);
  calls.length=0;await store.finishPart({deliveryId:'p',state:'DELIVERED',messageId:'22'});assert.deepEqual(calls,['finish_canonical_delivery_part']);
});

test('a terminal editorial policy denial suppresses the publication instead of deferring it forever',async()=>{
  const calls:{name:string;args:any}[]=[];const row={id:'w',entity_type:'lifecycle_event',entity_id:'e',event_type:'EDITORIAL',event_version:1,destination:'free',customer_id:null,attempt_count:1,lease_token:'l'};
  const db={rpc:async(name:string,args:any)=>{calls.push({name,args});return{name,data:name==='claim_signal_publication_work'?[row]:name==='reserve_editorial_channel_slot'?{allowed:false,terminal:true,reason:'EDITORIAL_DAILY_ALLOWANCE_REACHED'}:null,error:null};}};
  const store=new SupabasePublicationStore(db);store.loadTruth=async()=>({entityType:'lifecycle_event',entityId:'e',eventType:'EDITORIAL',eventVersion:1,occurredAt:new Date().toISOString(),payload:{_publication_hold:'TEST_HOLD'}});
  // Exercise actual terminal branch with a valid existing editorial validator fixture.
  const valid={content_id:'education:test',dedupe_key:'education:test',content_type:'EDUCATION',market_scope:'GENERAL',title:'Position risk',sections:[{body:'Review your position risk before entering.'}],source_ids:['approved:lesson'],generated_at:new Date().toISOString(),expires_at:new Date(Date.now()+3600_000).toISOString(),audience:'free',author_type:'SYSTEM',compliance_state:'APPROVED',requires_approval:false};
  store.loadTruth=async()=>({entityType:'lifecycle_event',entityId:'e',eventType:'EDITORIAL',eventVersion:1,occurredAt:new Date().toISOString(),payload:{editorial:valid}});
  await store.claim({workerId:'test',limit:1,leaseSeconds:60,maxAttempts:3});
  assert.ok(calls.some(x=>x.name==='reserve_editorial_channel_slot'),'fixture must reach the real slot policy');
  assert.ok(calls.some(x=>x.name==='finish_signal_publication_work'&&x.args.p_status==='suppressed'&&x.args.p_reason==='EDITORIAL_DAILY_ALLOWANCE_REACHED'));
  assert.equal(calls.some(x=>x.name==='defer_editorial_publication_work'),false);
});
