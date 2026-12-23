import {ownerMethod,appliesTo} from './owner-vip-methods.ts';
import {BYBIT_BASIS,BYBIT_SOURCE,BYBIT_IDENTITY,bybitSymbol,nativeMarket} from './bybit-opportunity-market.ts';
import {AI_PROFILE_FRAME_MS,aiNewOpportunityHorizonAllowed,isAiConsumerProfileBinding,type AiConsumerProfileBinding} from './ai-consumer-profiles.ts';
/** Shared market plan. No account balance, allocation, order permission or invented performance. */
export const AI_OPPORTUNITY_CONTRACT = 'ai-opportunity-plan/v1' as const;
export const AI_FRAME_MS = AI_PROFILE_FRAME_MS;
export type AiOpportunityFrame = keyof typeof AI_FRAME_MS;
export interface AiOpportunityManagement {kind:'FULL_TARGET'|'TP1_THEN_RUNNER';tp1Fraction:number;breakEvenAfterTp1:boolean}
export interface AiStrategyGptCollaboration {
 schema:'strategy-gpt-collaboration/v1'|'owner-rule/v1';candidateKey:string;candidateHash:string;strategyId:string;strategyVersion:string;
 contextRunId:string|null;contextAsOf:string|null;contextExpiresAt:string|null;contextDecision:'APPROVE'|'HOLD'|'MISSING';contextReason:string;candidateCreatedAt:string;
 confirmationBoundary:number;entryLow:number;entryHigh:number;
}
export interface AiOpportunityPlan {
 schema:typeof AI_OPPORTUNITY_CONTRACT;origin:'AI_ORIGIN'|'STRATEGY_GPT';id:string;policyVersion:number;
 market:'crypto'|'forex';symbol:string;sourceSymbol:string;timeframe:AiOpportunityFrame;track:'SCALP'|'INTRADAY'|'SWING';side:'buy'|'sell';
 source:{source:'BYBIT_LINEAR_KLINES'|'BINANCE_SPOT_KLINES'|'BINANCE_USDM_KLINES'|'SIGNAL_FOREX_READER';provider:string;identity:string;priceBasis:string;instrumentType:'SPOT'|'USDT_PERPETUAL'|'FOREX_CFD';observationId:string;closedAt:string};
 confirmation:{kind:'CLOSED_CANDLE';operator:'ABOVE'|'BELOW';price:number};
 decision?:{schema:'bybit-decision/v1'|'binance-analysis/v1'|'strategy-gpt-decision/v1';entryKind:'IMMEDIATE'|'CONDITIONAL';rank:number;rankReason:string;rewardR:number;
  maxSpreadBps:number;maxFundingBps:number;confirmedClose:number;rankExpiresAt:string};
 entry:{kind:'NEXT_OBSERVED_OPEN'|'CURRENT_QUOTE';maxChaseR:number};stop:number;tp1:number;tp2:number;
 management:AiOpportunityManagement;expiresAt:string;maxHoldBars:number;setupFamily:string;thesis:string;invalidationReason:string;evidenceIds:string[];
 /** New plans bind their standard consumer briefs. Old plans remain valid for existing lifecycle management. */
 consumerProfile?:AiConsumerProfileBinding;
 /** Rule-created prices retain the actual, separately timed paid context receipt. */
 collaboration?:AiStrategyGptCollaboration;
 provenance:{generationId:string|null;requestKey:string;responseId:string|null;provider:'openai'|'owner-rule';model:string|null;promptVersion:string;policyHash:string;sourceHash:string;inputHash:string;generatedAt:string;planHash:string};
}
export interface AiExecutionManagement extends AiOpportunityManagement {schema:'ai-execution-management/v1';opportunityId:string;planHash:string;maxHoldingSeconds:number}
export interface AiPriceMapping {schema:'ai-price-mapping/v1';sourceCurrency:string;executionCurrency:string;rate:number;tickSize:number;evidenceId:string;observedAt:string}
export const aiObject=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export const aiTime=(v:unknown):number=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)?Date.parse(v):NaN;
const exact=(v:unknown,keys:string[]):v is Record<string,any>=>aiObject(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v:unknown,max=240):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[<>\u0000-\u001f]/.test(v);
const price=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<1e12;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
/** Legacy next-open admission remains 90 seconds. A completed strategy signal
 * can use a fresh quote within one candle, capped at five minutes. */
export const aiOpportunityEntryWindowMs=(plan:Pick<AiOpportunityPlan,'origin'|'timeframe'>):number=>
 plan.origin==='STRATEGY_GPT'?Math.min(AI_FRAME_MS[plan.timeframe],300000):90000;
/** The paid provenance clock remains the actual GPT receipt. Deterministic
 * collaboration plans carry their later creation clock separately. */
export const aiOpportunityPlanCreatedAt=(plan:Pick<AiOpportunityPlan,'origin'|'collaboration'|'provenance'>):number=>
 aiTime(plan.origin==='STRATEGY_GPT'?plan.collaboration?.candidateCreatedAt:plan.provenance.generatedAt);
export function canonicalAiValue(value:unknown):string {
 let count=0;
 const visit=(v:unknown,depth:number):string=>{
  if(++count>50000||depth>20)throw Error('AI_OPPORTUNITY_HASH_INPUT_INVALID');
  if(v===null||typeof v==='boolean'||typeof v==='string')return JSON.stringify(v);
  if(typeof v==='number'&&Number.isFinite(v))return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(x=>visit(x,depth+1)).join(',')+']';
  if(aiObject(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+visit(v[k],depth+1)).join(',')+'}';
  throw Error('AI_OPPORTUNITY_HASH_INPUT_INVALID');
 };return visit(value,0);
}
export async function aiOpportunityHash(value:unknown):Promise<string>{
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalAiValue(value)));
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function validateAiOpportunityPlan(value:unknown):asserts value is AiOpportunityPlan {
 const ranked=aiObject(value)&&Object.hasOwn(value,'decision');
 const profiled=aiObject(value)&&Object.hasOwn(value,'consumerProfile');
 const collaborated=aiObject(value)&&Object.hasOwn(value,'collaboration');
 if(!exact(value,['schema','origin','id','policyVersion','market','symbol','sourceSymbol','timeframe','track','side','source','confirmation','entry','stop','tp1','tp2','management','expiresAt','maxHoldBars','setupFamily','thesis','invalidationReason','evidenceIds','provenance',...(profiled?['consumerProfile']:[]),...(ranked?['decision']:[]),...(collaborated?['collaboration']:[])]))throw Error('AI_OPPORTUNITY_PLAN_INVALID');
 const p=value as AiOpportunityPlan,w=AI_FRAME_MS[p.timeframe],s=p.source,m=p.management,v=p.provenance;
 if(profiled&&!isAiConsumerProfileBinding(p.consumerProfile))throw Error('AI_OPPORTUNITY_CONSUMER_PROFILE_INVALID');
 if(p.schema!==AI_OPPORTUNITY_CONTRACT||!['AI_ORIGIN','STRATEGY_GPT'].includes(p.origin)||!uuid(p.id)||!Number.isInteger(p.policyVersion)||p.policyVersion<1||!['crypto','forex'].includes(p.market)||!w||!['SCALP','INTRADAY','SWING'].includes(p.track)||!['buy','sell'].includes(p.side)||!/^[A-Z0-9]{3,24}$/.test(p.symbol)||!/^[A-Za-z0-9_.-]{3,40}$/.test(p.sourceSymbol))throw Error('AI_OPPORTUNITY_SCOPE_INVALID');
 const collaboration=p.collaboration;
 const rule=collaboration?.schema==='owner-rule/v1';
 if(rule&&(!ownerMethod(p.setupFamily)||!appliesTo(p.setupFamily,p.track,p.sourceSymbol,p.market)||
    collaboration.strategyId!==p.setupFamily||s?.source!==BYBIT_SOURCE||s.provider!=='BYBIT'||s.identity!==BYBIT_IDENTITY||
    m?.kind!=='FULL_TARGET'||m.tp1Fraction!==1||m.breakEvenAfterTp1!==false||p.tp1!==p.tp2||
    p.decision?.rank!==6||p.decision.rankReason!=='OWNER_RULE_DEMO'||
    !(collaboration.contextDecision==='MISSING'?collaboration.contextRunId===null&&collaboration.contextAsOf===null&&collaboration.contextExpiresAt===null:
      ['HOLD','APPROVE'].includes(collaboration.contextDecision)&&uuid(collaboration.contextRunId)&&
      Number.isFinite(aiTime(collaboration.contextAsOf))&&Number.isFinite(aiTime(collaboration.contextExpiresAt)))))
   throw Error('OWNER_RULE_BINDING_INVALID');
 if((p.origin==='STRATEGY_GPT')!==collaborated||collaborated&&(!exact(collaboration,['schema','candidateKey','candidateHash','strategyId','strategyVersion','contextRunId','contextAsOf','contextExpiresAt','contextDecision','contextReason','candidateCreatedAt','confirmationBoundary','entryLow','entryHigh'])
  ||(!rule&&collaboration.schema!=='strategy-gpt-collaboration/v1')||!text(collaboration.candidateKey,240)||!hash(collaboration.candidateHash)||!text(collaboration.strategyId,100)||!text(collaboration.strategyVersion,40)||!text(collaboration.contextReason,rule?1000:600)
  ||(!rule&&(!uuid(collaboration.contextRunId)||collaboration.contextDecision!=='APPROVE'||!Number.isFinite(aiTime(collaboration.contextAsOf))||!Number.isFinite(aiTime(collaboration.contextExpiresAt))))
  ||![collaboration.confirmationBoundary,collaboration.entryLow,collaboration.entryHigh].every(price)||collaboration.entryLow>collaboration.entryHigh
  ||!Number.isFinite(aiTime(collaboration.candidateCreatedAt))||(!rule&&(aiTime(collaboration.contextAsOf)>aiTime(v?.generatedAt)||aiTime(v?.generatedAt)>aiTime(collaboration.candidateCreatedAt)
  ||aiTime(collaboration.contextExpiresAt)<=aiTime(collaboration.candidateCreatedAt)||aiTime(collaboration.contextExpiresAt)-aiTime(collaboration.contextAsOf)>3600000
  ||aiTime(p.expiresAt)>aiTime(collaboration.contextExpiresAt)))||!profiled||!ranked||p.decision?.entryKind!=='IMMEDIATE'||!['bybit-decision/v1','strategy-gpt-decision/v1'].includes(p.decision?.schema??'')))throw Error('AI_STRATEGY_GPT_COLLABORATION_INVALID');
 if(!exact(s,['source','provider','identity','priceBasis','instrumentType','observationId','closedAt'])||!text(s.provider,80)||!text(s.identity,500)||!text(s.priceBasis,160)||!text(s.observationId,240)||!Number.isFinite(aiTime(s.closedAt))||aiTime(s.closedAt)%w!==0)throw Error('AI_OPPORTUNITY_SOURCE_INVALID');
 const d=p.decision;
 const analysis=d?.schema==='binance-analysis/v1';
 const generic=d?.schema==='strategy-gpt-decision/v1';
 if(generic){
  if(p.origin!=='STRATEGY_GPT'||!profiled||!exact(d,['schema','entryKind','rank','rankReason','rewardR','maxSpreadBps','maxFundingBps','confirmedClose','rankExpiresAt'])
   ||d.entryKind!=='IMMEDIATE'||!Number.isInteger(d.rank)||d.rank<1||d.rank>6||!text(d.rankReason,400)||d.rankReason.length<8
   ||!price(d.rewardR)||!price(d.confirmedClose)||!price(d.maxSpreadBps)||d.maxSpreadBps>10||typeof d.maxFundingBps!=='number'||!Number.isFinite(d.maxFundingBps)||d.maxFundingBps<0||d.maxFundingBps>30
   ||!Number.isFinite(aiTime(d.rankExpiresAt))||aiTime(d.rankExpiresAt)>aiTime(p.expiresAt)||aiTime(d.rankExpiresAt)<=aiOpportunityPlanCreatedAt(p)
   ||(p.market==='crypto'&&!((s.source==='BINANCE_SPOT_KLINES'&&s.instrumentType==='SPOT')||(s.source==='BINANCE_USDM_KLINES'&&s.instrumentType==='USDT_PERPETUAL')))
   ||(p.market==='forex'&&(s.source!=='SIGNAL_FOREX_READER'||s.instrumentType!=='FOREX_CFD')))
   throw Error('AI_STRATEGY_GPT_DECISION_INVALID');
 }else if(s.source===BYBIT_SOURCE||analysis){
  if(!profiled||!ranked||!exact(d,['schema','entryKind','rank','rankReason','rewardR','maxSpreadBps','maxFundingBps','confirmedClose','rankExpiresAt'])
   ||(!analysis&&d.schema!=='bybit-decision/v1')||!['IMMEDIATE','CONDITIONAL'].includes(d.entryKind)||!Number.isInteger(d.rank)||d.rank<1||d.rank>6||!text(d.rankReason,400)||d.rankReason.length<8
   ||!price(d.rewardR)||!price(d.confirmedClose)||!price(d.maxSpreadBps)||d.maxSpreadBps>10||!price(d.maxFundingBps)||d.maxFundingBps>30
   ||!Number.isFinite(aiTime(d.rankExpiresAt))||aiTime(d.rankExpiresAt)>aiTime(p.expiresAt)||aiTime(d.rankExpiresAt)<=aiOpportunityPlanCreatedAt(p)
   ||(analysis?s.provider!=='BINANCE'||s.source!=='BINANCE_USDM_KLINES'||p.market!=='crypto'||p.track==='SWING'||
     s.identity!=='https://fapi.binance.com/fapi/v1/klines'||s.priceBasis!=='Binance USDT perpetual trade price · reference':
     s.provider!=='BYBIT'||s.identity!==BYBIT_IDENTITY||s.priceBasis!==BYBIT_BASIS)||s.instrumentType!=='USDT_PERPETUAL'||nativeMarket(p.sourceSymbol)!==p.market||bybitSymbol(p.symbol)!==p.sourceSymbol)
   throw Error('AI_BYBIT_DECISION_INVALID');
 }else if(ranked||p.track==='SWING'||(p.market==='crypto'&&!((s.source==='BINANCE_SPOT_KLINES'&&s.instrumentType==='SPOT')||(s.source==='BINANCE_USDM_KLINES'&&s.instrumentType==='USDT_PERPETUAL')))||(p.market==='forex'&&(s.source!=='SIGNAL_FOREX_READER'||s.instrumentType!=='FOREX_CFD')))throw Error('AI_OPPORTUNITY_INSTRUMENT_INVALID');
 if(!exact(p.confirmation,['kind','operator','price'])||p.confirmation.kind!=='CLOSED_CANDLE'||p.confirmation.operator!==(p.side==='buy'?'ABOVE':'BELOW')||!price(p.confirmation.price)||!exact(p.entry,['kind','maxChaseR'])||p.entry.kind!==(d?.entryKind==='IMMEDIATE'?'CURRENT_QUOTE':'NEXT_OBSERVED_OPEN')||!price(p.entry.maxChaseR)||p.entry.maxChaseR>1||![p.stop,p.tp1,p.tp2].every(price))throw Error('AI_OPPORTUNITY_GEOMETRY_INVALID');
 const direction=p.side==='buy'?1:-1;
 if(direction*(p.confirmation.price-p.stop)<=0||direction*(p.tp1-p.confirmation.price)<=0||direction*(p.tp2-p.tp1)<0)throw Error('AI_OPPORTUNITY_GEOMETRY_INVALID');
 if(collaboration&&(direction*(p.confirmation.price-collaboration.confirmationBoundary)<=0
  ||(direction===1?collaboration.entryLow<=Math.max(p.stop,collaboration.confirmationBoundary)||collaboration.entryHigh>=p.tp1:
   collaboration.entryHigh>=Math.min(p.stop,collaboration.confirmationBoundary)||collaboration.entryLow<=p.tp1)))throw Error('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID');
 if(!exact(m,['kind','tp1Fraction','breakEvenAfterTp1'])||typeof m.breakEvenAfterTp1!=='boolean'||(m.kind==='FULL_TARGET'?(m.tp1Fraction!==1||m.breakEvenAfterTp1||p.tp1!==p.tp2):(m.kind!=='TP1_THEN_RUNNER'||!price(m.tp1Fraction)||m.tp1Fraction>=1||p.tp1===p.tp2)))throw Error('AI_OPPORTUNITY_MANAGEMENT_INVALID');
 if(d){
  const reward=direction*(m.tp1Fraction*p.tp1+(1-m.tp1Fraction)*p.tp2-p.confirmation.price)/Math.abs(p.confirmation.price-p.stop);
  const confirmed=p.origin==='STRATEGY_GPT'?d.confirmedClose===p.confirmation.price:direction*(d.confirmedClose-p.confirmation.price)>0;
  if(Math.abs(reward-d.rewardR)>0.011||d.entryKind==='IMMEDIATE'&&(!confirmed||aiTime(p.expiresAt)>aiTime(s.closedAt)+aiOpportunityEntryWindowMs(p)))
   throw Error('AI_BYBIT_CONFIRMATION_OR_REWARD_INVALID');
 }
 if(!Number.isInteger(p.maxHoldBars)||p.maxHoldBars<1||(p.track!=='SWING'&&p.maxHoldBars*w>86400000)||(p.track==='SCALP'&&(p.timeframe==='1h'||p.maxHoldBars*w>14400000)))throw Error('AI_OPPORTUNITY_HORIZON_INVALID');
 // Historical unprofiled INTRADAY/5m plans keep their immutable management.
 // Every newly generated/profiled plan uses the same horizon rule as admission.
 if(profiled&&!aiNewOpportunityHorizonAllowed(p.track,p.timeframe,p.maxHoldBars))throw Error('AI_OPPORTUNITY_HORIZON_INVALID');
 if(!text(p.setupFamily,100)||!text(p.thesis,600)||!text(p.invalidationReason,400)||!Array.isArray(p.evidenceIds)||p.evidenceIds.length<1||p.evidenceIds.length>12||new Set(p.evidenceIds).size!==p.evidenceIds.length||p.evidenceIds.some(id=>!text(id,240))||!p.evidenceIds.includes(s.observationId))throw Error('AI_OPPORTUNITY_REASONING_INVALID');
 if(!exact(v,['generationId','requestKey','responseId','provider','model','promptVersion','policyHash','sourceHash','inputHash','generatedAt','planHash'])||![v.policyHash,v.sourceHash,v.inputHash,v.planHash].every(hash)
   ||(rule?v.provider!=='owner-rule'||v.promptVersion!=='owner-rule/v1'||v.model!==null||v.generationId!==null||v.responseId!==null||
     v.inputHash!==collaboration.candidateHash||v.generatedAt!==collaboration.candidateCreatedAt||v.requestKey!=='owner-rule:'+v.inputHash:
     !uuid(v.generationId)||v.provider!=='openai'||!text(v.responseId,200)||!text(v.model,100)||!text(v.promptVersion,100)||v.requestKey!=='ai-opportunity:'+v.inputHash))throw Error('AI_OPPORTUNITY_PROVENANCE_INVALID');
 const generated=aiTime(v.generatedAt),created=aiOpportunityPlanCreatedAt(p),expiry=aiTime(p.expiresAt),closed=aiTime(s.closedAt);
 if(!Number.isFinite(generated)||!Number.isFinite(created)||created<closed||created-closed>(p.origin==='STRATEGY_GPT'?aiOpportunityEntryWindowMs(p):w+120000)||!Number.isFinite(expiry)||expiry<=created||expiry>closed+Math.min(8*w,86400000))throw Error('AI_OPPORTUNITY_EXPIRY_INVALID');
}
export async function verifyAiOpportunityPlanHash(plan:AiOpportunityPlan):Promise<boolean>{
 validateAiOpportunityPlan(plan);
 const copy=structuredClone(plan);copy.provenance.planHash='';
 return await aiOpportunityHash(copy)===plan.provenance.planHash;
}
export function validateAiExecutionManagement(value:unknown):asserts value is AiExecutionManagement {
 if(!exact(value,['schema','opportunityId','planHash','kind','tp1Fraction','breakEvenAfterTp1','maxHoldingSeconds'])||value.schema!=='ai-execution-management/v1'||!uuid(value.opportunityId)||!hash(value.planHash)||!Number.isInteger(value.maxHoldingSeconds)||value.maxHoldingSeconds<300||value.maxHoldingSeconds>259200||typeof value.breakEvenAfterTp1!=='boolean'||(value.kind==='FULL_TARGET'?(value.tp1Fraction!==1||value.breakEvenAfterTp1):(value.kind!=='TP1_THEN_RUNNER'||!price(value.tp1Fraction)||value.tp1Fraction>=1)))throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');
}
export function aiManagementForOpportunity(plan:AiOpportunityPlan):AiExecutionManagement {
 validateAiOpportunityPlan(plan);if(plan.decision?.schema==='binance-analysis/v1')throw Error('AI_ANALYSIS_ONLY');
 // Management is a pure immutable artifact. Account admission separately requires
 // the private admin-demo mirror authority for STRATEGY_GPT plans.
 return {schema:'ai-execution-management/v1',opportunityId:plan.id,planHash:plan.provenance.planHash,...plan.management,maxHoldingSeconds:plan.maxHoldBars*AI_FRAME_MS[plan.timeframe]/1000};
}
export function aiMappedPrice(plan:AiOpportunityPlan,value:number,role:'STOP'|'TP1'|'TP2',mapping:AiPriceMapping):number {
 if(!exact(mapping,['schema','sourceCurrency','executionCurrency','rate','tickSize','evidenceId','observedAt'])||mapping.schema!=='ai-price-mapping/v1'||!/^[A-Z]{3,8}$/.test(mapping.sourceCurrency)||!/^[A-Z]{3,8}$/.test(mapping.executionCurrency)||mapping.sourceCurrency!==(plan.source.instrumentType==='USDT_PERPETUAL'||plan.market==='crypto'?'USDT':plan.symbol.slice(-3))||mapping.sourceCurrency===mapping.executionCurrency&&mapping.rate!==1||typeof mapping.rate!=='number'||!Number.isFinite(mapping.rate)||mapping.rate<=0||mapping.rate>1000000||typeof mapping.tickSize!=='number'||!Number.isFinite(mapping.tickSize)||mapping.tickSize<=0||!text(mapping.evidenceId,240)||!Number.isFinite(aiTime(mapping.observedAt))||!price(value)||!['STOP','TP1','TP2'].includes(role))throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');
 const units=value*mapping.rate/mapping.tickSize;if(!Number.isFinite(units)||units<=0||units>Number.MAX_SAFE_INTEGER)throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');
 const up=role==='STOP'?plan.side==='buy':plan.side==='sell';
 const near=Math.round(units),stable=Math.abs(units-near)<=Math.max(1,Math.abs(units))*Number.EPSILON*4?near:units;
 const result=(up?Math.ceil(stable):Math.floor(stable))*mapping.tickSize;if(!Number.isFinite(result)||result<=0)throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');return result;
}
/** Shared provider/adoption validator. Source hash verification remains mandatory upstream. */
export function immutableAiManagement(executionPlan:any):AiExecutionManagement|null {
 const strategy=executionPlan?.strategy_plan,origin=strategy?.provenance?.ai_origin,m=executionPlan?.ai_management;
 if(!origin&&!m)return null;
 const e=strategy?.evidence?.strategy_specific?.ai_origin,p=e?.plan;
 try{validateAiOpportunityPlan(p);}catch{throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');}
 const expected=aiManagementForOpportunity(p);
 const mapping=origin?.priceMapping;
 const mapped=(value:number,role:'STOP'|'TP1'|'TP2')=>mapping===undefined?value:aiMappedPrice(p,value,role,mapping);
 const stop=mapped(p.stop,'STOP'),tp1=mapped(p.tp1,'TP1'),tp2=mapped(p.tp2,'TP2'),confirmation=p.confirmation.price*(mapping?.rate??1),sign=p.side==='buy'?1:-1;
 if(sign*(confirmation-stop)<=0||sign*(tp1-confirmation)<=0||sign*(tp2-tp1)<0||p.management.kind==='TP1_THEN_RUNNER'&&tp1===tp2)throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');
 const equivalent=(value:unknown,expected:number)=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value-expected)<=Math.max(1,Math.abs(expected))*1e-12;
 if(!aiObject(m)||!aiObject(e.management)||canonicalAiValue(m)!==canonicalAiValue(expected)||origin?.opportunityId!==p.id||origin?.planHash!==p.provenance.planHash||origin?.sourcePolicyVersion!==p.policyVersion||canonicalAiValue(e.management)!==canonicalAiValue(p.management)||!equivalent(strategy?.risk_proposal?.initial_stop,stop)||!equivalent(strategy?.risk_proposal?.tp1,tp1)||!equivalent(strategy?.risk_proposal?.tp2,tp2)||strategy?.risk_proposal?.maximum_holding?.bars!==p.maxHoldBars||strategy?.risk_proposal?.maximum_holding?.timeframe!==p.timeframe)throw Error('AI_IMMUTABLE_MANAGEMENT_REQUIRED');
 return structuredClone(m) as AiExecutionManagement;
}
