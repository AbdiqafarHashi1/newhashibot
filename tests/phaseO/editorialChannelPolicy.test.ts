import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {assertEditorialGenerationAllowed,editorialChannelBlockReason} from '../../supabase/functions/_shared/editorial-channel-policy.ts';
import {approvalBinding,deliverApproved,generateDraft,renderProofCardSvg,sha256,type AgentJob,type AgentStore,type Draft} from '../../supabase/functions/_shared/phase-o-agents.ts';

const job:AgentJob={id:'editorial-test',role:'CONTENT_PROOF',task:'EDUCATION',language:'en',campaignId:null,evidenceIds:[],destinationId:'destination',contentType:'TEXT',status:'CLAIMED',attempt:1,maxAttempts:3,leaseToken:'fixture',checkpoint:{}};

test('Telegram non-text editorial jobs are refused before evidence, budget, generation or artifact work',async()=>{
  let evidence=0,budget=0,generation=0,saves=0;
  const store:AgentStore={
    async loadEvidence(){evidence++;return[];},async loadBudget(){budget++;return{remainingUnits:100};},
    async saveDraft(_job,d){saves++;return{id:'draft',jobId:job.id,version:1,content:d.content,contentHash:d.contentHash,destinationId:job.destinationId};},
    async loadApproval(){return null;},async loadDraft(){return null;},async reserveDelivery(){throw Error('No send');},async finishDelivery(){throw Error('No send');},
  };
  const generate=async(platform:string,contentType:AgentJob['contentType'])=>{
    assertEditorialGenerationAllowed(platform,contentType);
    return generateDraft({job:{...job,contentType},store,generator:{async generate(){generation++;return{text:'Wait for confirmation and respect the stop. Decide your maximum loss before entry.',usageUnits:1,model:'fixture'};}}});
  };
  for(const type of ['CHART','PROOF_CARD','VIDEO_BRIEF'] as const)await assert.rejects(generate('TELEGRAM',type),/TELEGRAM_EDITORIAL_TEXT_ONLY/);
  assert.deepEqual({evidence,budget,generation,saves},{evidence:0,budget:0,generation:0,saves:0});
  await generate('TELEGRAM','TEXT');assert.equal(generation,1);assert.equal(saves,1);
  for(const type of ['CHART','PROOF_CARD','VIDEO_BRIEF'] as const)await generate('MANUAL_EXPORT',type);
  assert.equal(generation,4);assert.equal(saves,4);
  // The private export renderers remain available; none authorize a subscriber send.
  assert.match(renderProofCardSvg({title:'Private study',subtitle:'Complete period',period:'Recorded cohort',wins:1,losses:1,unresolved:1,classification:'REPLAY',sourceId:'source'}),/<svg/);
});

test('an old approved artifact cannot pass the Telegram send boundary even under a TEXT job',async()=>{
  const content='Recorded commentary.',draft:Draft={id:'legacy-draft',jobId:job.id,version:1,content,contentHash:await sha256(content),destinationId:'vip',artifactId:'old-approved-svg'};
  const approval={draftId:draft.id,version:1,bindingHash:await approvalBinding(draft),approvedAt:new Date().toISOString()};
  let providerCalls=0;const finishes:{state:string;reason?:string}[]=[];
  const store:AgentStore={async loadEvidence(){return[];},async loadBudget(){return{remainingUnits:1};},async saveDraft(){return draft;},async loadDraft(){return draft;},async loadApproval(){return approval;},
    async reserveDelivery(_draft,part){return part===0?{state:'DELIVERED'}:{state:'SEND',reservationId:'part',token:'lease'};},
    async finishDelivery(_id,_token,state,evidence){finishes.push({state,reason:typeof evidence.reason==='string'?evidence.reason:undefined});}};
  const result=await deliverApproved({draftId:draft.id,store,transport:{async send(input){
    const reason=editorialChannelBlockReason('TELEGRAM','TEXT',input.artifactId);
    if(reason)return{kind:'permanent',reason};
    providerCalls++;return{kind:'accepted',messageId:'fixture'};
  }}});
  assert.equal(result.state,'DEAD');assert.equal(providerCalls,0);assert.deepEqual(finishes,[{state:'DEAD',reason:'TELEGRAM_EDITORIAL_TEXT_ONLY'}]);
  assert.equal(editorialChannelBlockReason('TELEGRAM','TEXT',''),'TELEGRAM_EDITORIAL_TEXT_ONLY');
  assert.equal(editorialChannelBlockReason('TELEGRAM','TEXT',null),null);
  assert.equal(editorialChannelBlockReason('MANUAL_EXPORT','CHART','private-svg'),null);
  assert.equal(editorialChannelBlockReason(undefined,'TEXT'),'EDITORIAL_DESTINATION_UNAVAILABLE');
});

test('worker wires the pre-generation and final send guards and has no legacy document transport',()=>{
  const source=readFileSync('supabase/functions/phase-o-worker/index.ts','utf8');
  const preflight=source.indexOf('assertEditorialGenerationAllowed(target.data.platform,job.contentType)');
  const paid=source.indexOf('const generation=await generateAi');
  assert.ok(preflight>=0&&paid>preflight);
  assert.match(source,/transport:\{async send\(x\)\{const mediaBlock=editorialChannelBlockReason\(dest\.data\.platform,job\.contentType,x\.artifactId\);if\(mediaBlock\)return\{kind:'permanent',reason:mediaBlock\}/);
  assert.doesNotMatch(source,/sendDocument|sendPhoto|form\.set\('document'/);
  assert.match(source,/MANUAL_EXPORT_IS_NOT_PUBLICATION/);
});
