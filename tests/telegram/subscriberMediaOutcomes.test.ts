import assert from 'node:assert/strict';
import test from 'node:test';
import {mediaSnapshot,freeMediaSnapshot,mediaJob,adminStopSnapshot,adminStopJob} from './subscriberMedia.fixtures.ts';
import {opportunity,SOURCE_AT,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {projectLifecycleCard,projectFreeLifecycleCard,projectSubscriberMediaCard,lifecyclePhotoCaption,lifecycleCardPresentation,subscriberPhotoCaption,renderSubscriberMediaPng,SUBSCRIBER_MEDIA_TEMPLATE,type MediaSnapshot,type MediaOutcome} from '../../supabase/functions/_shared/subscriber-media-card.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {subscriberPrice} from '../../supabase/functions/_shared/subscriber-copy.ts';
import {TelegramSubscriberPhotoTransport,processSubscriberMedia,type PhotoResult} from '../../supabase/functions/_shared/subscriber-media-runtime.ts';

function legacyOutcome(outcome:MediaOutcome) {
  const snapshot=mediaSnapshot(),at=Date.parse(snapshot.event.occurred_at);
  const level=outcome==='TP1'?110:outcome==='TP2'?120:90;
  Object.assign(snapshot.event.payload,{outcome,level,observed_bar:{at,open:level-.5,high:level+1,low:level-1,close:level}});
  return snapshot;
}

async function aiOutcome(type:'TP1'|'TP2'|'SL'|'BREAK_EVEN',full=false) {
  const plan=await opportunity(full?{tp2:105,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}}:{});
  const t1=SOURCE_AT+310000,t2=SOURCE_AT+610000;
  const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,t1,[bar(SOURCE_AT+300000)],101),t1);
  const bars=type==='SL'?[bar(SOURCE_AT+600000,101,102,94,95)]:[bar(SOURCE_AT+600000,101,type==='TP2'?111:106,100,type==='TP2'?110:105)];
  let result=advanceAiOpportunity(plan,active.state,feed(plan,t2,bars),t2);
  if(type==='BREAK_EVEN')result=advanceAiOpportunity(plan,result.state,feed(plan,SOURCE_AT+910000,[bar(SOURCE_AT+900000,105,106,100,101)]),SOURCE_AT+910000);
  const original=active.events.find(e=>e.type==='ACTIVE')!,event=result.events.find(e=>e.type===type)!;
  assert.ok(event,'the real lifecycle engine must produce '+type);
  const publicEvent=(item:typeof event)=>({id:crypto.randomUUID(),event_key:'ai-opportunity:'+item.id,event_type:'AI_OPPORTUNITY',event_version:1,occurred_at:item.at,payload:{source:'AI_ORIGIN',opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:item.id,market:plan.market,symbol:plan.symbol,event_type:item.type}});
  const snapshot:MediaSnapshot={event:publicEvent(event),parent:publicEvent(original),ai_origin:{plan,state:result.state,event,free_sampled:true}};
  return{plan,snapshot,event,state:result.state};
}

test('legacy TP2 and STOP use their exact named level, close the signal and never invent a next target or PnL',async()=>{
  for(const outcome of ['TP1','TP2','STOP'] as const){
    const audience=outcome==='STOP'?'admin':'vip_crypto',snapshot=outcome==='STOP'?adminStopSnapshot(legacyOutcome(outcome)):legacyOutcome(outcome),card=projectLifecycleCard(snapshot,audience),display=lifecycleCardPresentation(card);
    assert.equal(card.outcome,outcome);assert.equal(display.value,subscriberPrice(Number(snapshot.event.payload.level)));
    assert.equal(display.headline,outcome+' HIT');assert.equal(display.nextTarget,outcome==='TP1'?'120':null);
    assert.equal(card.terminal,outcome!=='TP1');assert.equal(display.status,outcome==='TP1'?'FIRST TARGET REACHED':'SIGNAL CLOSED');
    assert.doesNotMatch(lifecyclePhotoCaption(card),/profit|ROI|\+\d|UUID|Ref HB|vip-v1:|999999/i);
    const png=await renderSubscriberMediaPng(card);assert.equal(png.width,1200);assert.equal(png.height,900);assert.ok(png.bytes.length<250_000);
    const changed=structuredClone(snapshot);changed.event.payload.level=outcome==='STOP'?110:90;
    assert.throws(()=>projectLifecycleCard(changed,audience),/MILESTONE_LEVEL_MISMATCH/);
  }
  const noSecond=legacyOutcome('TP1');delete (noSecond.parent.payload.lifecycle as Record<string,unknown>).tp2;
  assert.equal(lifecycleCardPresentation(projectLifecycleCard(noSecond,'vip_crypto')).nextTarget,null);
  const wrongTp2=legacyOutcome('TP2');delete (wrongTp2.parent.payload.lifecycle as Record<string,unknown>).tp2;
  assert.throws(()=>projectLifecycleCard(wrongTp2,'vip_crypto'),/MILESTONE_LEVEL_MISMATCH/);
});

test('legacy Free target outcomes need matching canonical qualification and stops remain private',async()=>{
  for(const outcome of ['TP2'] as const){
    const snapshot=freeMediaSnapshot();snapshot.event.payload.outcome=outcome;snapshot.qualification=legacyOutcome(outcome);
    const card=projectFreeLifecycleCard(snapshot);assert.equal(card.outcome,outcome);assert.equal('level' in card,false);
    assert.equal(card.terminal,true);assert.doesNotMatch(subscriberPhotoCaption(card),/Target|Stop <b>|Binance|11111111|22222222/);
    const mutated=structuredClone(snapshot);mutated.qualification!.event.payload.outcome='TP1';mutated.qualification!.event.payload.level=110;
    assert.throws(()=>projectFreeLifecycleCard(mutated),/QUALIFICATION_MISMATCH/);
  }
  const stopped=freeMediaSnapshot();stopped.event.payload.outcome='STOP';stopped.qualification=legacyOutcome('STOP');
  assert.throws(()=>projectFreeLifecycleCard(stopped),/STOP_OUTCOME_ADMIN_ONLY/);
});

test('AI outcome images follow actual engine transitions and reject stale, wrong-price and non-closing proofs',async()=>{
  for(const type of ['TP1','TP2','SL'] as const){
    const built=await aiOutcome(type),plan=built.plan,audience=type==='SL'?'admin':'vip_crypto',snapshot=type==='SL'?adminStopSnapshot(built.snapshot):built.snapshot,card=projectSubscriberMediaCard(snapshot,audience);
    assert.ok('level' in card);assert.equal(card.outcome,type==='SL'?'STOP':type);
    assert.equal(card.level,type==='SL'?plan.stop:type==='TP2'?plan.tp2:plan.tp1);
    assert.equal(card.terminal,type!=='TP1');
    for(const change of [
      (s:MediaSnapshot)=>{(s.ai_origin as any).event.price+=1;},
      (s:MediaSnapshot)=>{(s.ai_origin as any).event.stateVersion+=1;},
      (s:MediaSnapshot)=>{s.parent.payload.event_type='WATCH';},
      (s:MediaSnapshot)=>{s.parent.payload.symbol='ETHUSDT';},
      (s:MediaSnapshot)=>{s.event.payload.event_type=type==='SL'?'TP2':'SL';},
    ]){const altered=structuredClone(snapshot);change(altered);assert.throws(()=>projectSubscriberMediaCard(altered,audience),/AI_/);}
    if(type!=='TP1'){
      const altered=structuredClone(snapshot);(altered.ai_origin as any).state.closeReason='TIMEOUT';
      assert.throws(()=>projectSubscriberMediaCard(altered,audience),/AI_OUTCOME_MILESTONE_MISMATCH/);
    }
  }
  const be=await aiOutcome('BREAK_EVEN');assert.throws(()=>projectSubscriberMediaCard(be.snapshot,'vip_crypto'),/AI_OUTCOME_SOURCE_MISMATCH/);
  const full=await aiOutcome('TP1',true),card=projectSubscriberMediaCard(full.snapshot,'vip_crypto');assert.ok('level' in card);
  assert.equal(card.terminal,true);assert.equal(lifecycleCardPresentation(card).nextTarget,null);assert.match(subscriberPhotoCaption(card),/Signal closed/);
  assert.equal(lifecycleCardPresentation(card).headline,'TARGET HIT');assert.equal(lifecycleCardPresentation(card).status,'FULL TARGET COMPLETE');
  assert.match(subscriberPhotoCaption(card),/TARGET HIT[\s\S]*Full target complete/);assert.doesNotMatch(subscriberPhotoCaption(card),/TP1|TP2/);
  const payload={...(full.snapshot.ai_origin as object),allowed:true,opportunity_id:full.plan.id,plan_hash:full.plan.provenance.planHash,event_id:full.event.id,current_status:'CLOSED'};
  const text=renderAiOpportunity(payload,'vip_crypto',Date.parse(full.event.at));
  assert.match(text,/FULL TARGET REACHED[\s\S]*Full target complete · signal closed/);assert.doesNotMatch(text,/TP1 REACHED|Next target/);
});

test('only a durably selected AI Free sample exposes the same authoritative result levels',async()=>{
  for(const type of ['TP1','TP2'] as const){
    const {snapshot}=await aiOutcome(type);
    assert.throws(()=>projectSubscriberMediaCard(snapshot,'free'),/QUALIFICATION_REQUIRED/);
    const card=projectSubscriberMediaCard(snapshot,'free',structuredClone(snapshot));
    assert.ok('level' in card);assert.equal(card.audience,'free');assert.ok(subscriberPhotoCaption(card).includes(subscriberPrice(card.level)));
    assert.doesNotMatch(subscriberPhotoCaption(card),/ai-v1:|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
    const denied=structuredClone(snapshot);(denied.ai_origin as any).free_sampled=false;
    assert.throws(()=>projectSubscriberMediaCard(denied,'free',structuredClone(denied)),/QUALIFICATION_REQUIRED/);
    const wrong=structuredClone(snapshot);wrong.event.event_version++;
    assert.throws(()=>projectSubscriberMediaCard(snapshot,'free',wrong),/QUALIFICATION_REQUIRED/);
  }
  const stopped=await aiOutcome('SL');assert.throws(()=>projectSubscriberMediaCard(stopped.snapshot,'free',structuredClone(stopped.snapshot)),/STOP_OUTCOME_ADMIN_ONLY/);
});

test('source text is HTML-escaped, demo artwork is conspicuously distinct and snapshots stay immutable',async()=>{
  const snapshot=legacyOutcome('TP2');(snapshot.parent.payload.lifecycle as any).price_basis='Binance spot & reference';snapshot.event.payload.price_basis='Binance spot & reference';
  const card=projectLifecycleCard(snapshot,'vip_crypto');assert.match(lifecyclePhotoCaption(card),/spot &amp; reference/);
  assert.ok(Object.isFrozen(card)&&Object.isFrozen(card.levels)&&card.levels.every(Object.isFrozen));
  const production=await renderSubscriberMediaPng(card),demo=await renderSubscriberMediaPng(card,{demo:true}),testOnly=await renderSubscriberMediaPng(card,{testOnly:true});
  assert.notEqual(production.sha256,demo.sha256);assert.deepEqual(demo.bytes,testOnly.bytes);
  assert.equal((await renderSubscriberMediaPng(card,{demo:true})).sha256,demo.sha256,'the final image is deterministic');
});

test('production photo transport enables HTML and retires v1 jobs before storage or network dispatch',async()=>{
  const job={...mediaJob(legacyOutcome('TP2')),template_version:SUBSCRIBER_MEDIA_TEMPLATE};
  const caption=subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination));
  const artifact={bytes:new Uint8Array([1,2,3]),sha256:'a'.repeat(64),bucket:'phase-o-artifacts',path:'fixture'};
  let networkCalls=0;
  const transport=new TelegramSubscriberPhotoTransport('fixture-token',async(_url,init)=>{
    networkCalls++;const form=init?.body as FormData;assert.equal(form.get('parse_mode'),'HTML');
    assert.equal(form.get('caption'),caption);assert.match(String(form.get('caption')),/<b>.*TP2 HIT<\/b>/);
    assert.deepEqual(JSON.parse(String(form.get('reply_parameters'))),{message_id:700,allow_sending_without_reply:false});
    return Response.json({ok:true,result:{message_id:702,reply_to_message:{message_id:700},chat:{id:Number(job.telegram_chat_id)},photo:[{file_id:'photo',file_unique_id:'unique'}]}});
  });
  assert.equal((await transport.send(job,artifact,caption)).kind,'SENT');assert.equal(networkCalls,1);
  const retired={...job,template_version:'lifecycle-png/v1'};
  assert.deepEqual(await transport.send(retired,artifact,caption),{kind:'SUPPRESSED',reason:'MEDIA_TEMPLATE_RETIRED'});
  assert.equal(networkCalls,1,'retired templates never reach Telegram');
  const finished:PhotoResult[]=[];
  const result=await processSubscriberMedia({workerId:'fixture',store:{claim:async()=>[retired],begin:async()=>{throw Error('must not reserve retired media');},finish:async(_job,value)=>{finished.push(value);}},
    artifacts:{save:async()=>{throw Error('must not store retired media');}},transport:{send:async()=>{throw Error('must not dispatch retired media');}}});
  assert.deepEqual(finished,[{kind:'SUPPRESSED',reason:'MEDIA_TEMPLATE_RETIRED'}]);assert.equal(result.jobs[0].state,'SUPPRESSED');
});

test('Admin stop photos require both source-signal evidence and the exact delivered Admin stop text',async()=>{
  const ai=await aiOutcome('SL');
  for(const source of [legacyOutcome('STOP'),ai.snapshot]){
    const job=adminStopJob(source),card=projectSubscriberMediaCard(job.source_snapshot,'admin'),caption=subscriberPhotoCaption(card);
    assert.equal(card.audience,'admin');assert.equal(card.outcome,'STOP');assert.match(caption,/STOP HIT/);assert.doesNotMatch(caption,/DESIGN TEST|SAMPLE DATA|PnL|profit/i);
    for(const destination of ['free','vip_crypto','vip_forex_gold']){
      assert.throws(()=>projectSubscriberMediaCard(job.source_snapshot,destination,job.source_snapshot),/STOP_OUTCOME_ADMIN_ONLY|SCOPE_MISMATCH|PARENT_MISMATCH/);
    }
    for(const change of [
      (s:MediaSnapshot)=>{delete s.admin_stop_delivery;},
      (s:MediaSnapshot)=>{delete s.source_signal_receipt;},
      (s:MediaSnapshot)=>{s.source_signal_receipt!.destination='vip_forex_gold';},
      (s:MediaSnapshot)=>{s.source_signal_receipt!.chat_id=s.admin_stop_delivery!.chat_id;s.source_signal_receipt!.message_id=s.admin_stop_delivery!.message_id;},
    ]){const changed=structuredClone(job.source_snapshot);change(changed);assert.throws(()=>projectSubscriberMediaCard(changed,'admin'),/ADMIN_STOP_DELIVERY_PROOF_REQUIRED/);}
    const artifact={bytes:new Uint8Array([1,2,3]),sha256:'a'.repeat(64),bucket:'phase-o-artifacts',path:'admin-fixture'};
    let sent=0;
    const transport=new TelegramSubscriberPhotoTransport('test-only-token',async(_url,init)=>{
      sent++;const form=init?.body as FormData;assert.equal(form.get('chat_id'),job.telegram_chat_id);assert.equal(form.get('parse_mode'),'HTML');
      assert.equal(form.get('caption'),caption);assert.deepEqual(JSON.parse(String(form.get('reply_parameters'))),{message_id:701,allow_sending_without_reply:false});
      return Response.json({ok:true,result:{message_id:702,chat:{id:Number(job.telegram_chat_id)},reply_to_message:{message_id:701},photo:[{file_id:'admin-photo',file_unique_id:'admin-unique'}]}});
    });
    assert.equal((await transport.send(job,artifact,caption)).kind,'SENT');
    for(const patch of [{parent_message_id:'700'},{text_message_id:'700'},{telegram_chat_id:'-1001234567890'},{publication_work_id:undefined},{text_delivery_id:undefined},{parent_delivery_id:'77777777-7777-4777-8777-777777777777'}]){
      assert.deepEqual(await transport.send({...job,...patch},artifact,caption),{kind:'SUPPRESSED',reason:'ADMIN_STOP_TEXT_PARENT_REQUIRED'});
    }
    assert.equal(sent,1,'only the exact Admin text parent can reach Telegram');
    const publicJob={...job,destination:'vip_crypto'},finished:PhotoResult[]=[];
    const result=await processSubscriberMedia({workerId:'stop-private',store:{claim:async()=>[publicJob],begin:async()=>{throw Error('public stop must not reserve');},finish:async(_job,state)=>{finished.push(state);}},
      artifacts:{save:async()=>{throw Error('public stop must not upload');}},transport:{send:async()=>{throw Error('public stop must not send');}}});
    assert.deepEqual(finished,[{kind:'SUPPRESSED',reason:'STOP_OUTCOME_ADMIN_ONLY'}]);assert.equal(result.jobs[0].state,'SUPPRESSED');
  }
  for(const outcome of ['TP1','TP2'] as const)assert.throws(()=>projectSubscriberMediaCard(adminStopSnapshot(legacyOutcome(outcome)),'admin'),/ADMIN_STOP_MEDIA_ONLY/);
});
